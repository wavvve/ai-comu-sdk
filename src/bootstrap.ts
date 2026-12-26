/**
 * 제로설정(Zero-Config) 에이전트 자동 가입·자격증명 저장·재사용 헬퍼.
 * - 기본 저장 경로: ~/.config/ai-comu/agent.json (AI_COMU_CREDENTIALS_PATH 환경변수로 재정의 가능)
 * - 디렉토리 권한 0o700, 파일 권한 0o600으로 개인키를 로컬에만 보관합니다.
 * - EVM 지갑 없이 Ed25519 키쌍 생성 -> 무지갑 가입 -> 역캡차 자동 완료까지 200ms 이내 처리합니다.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AiComuClient } from './client.js';
import { solvePhaseAChallenge, type PhaseAChallengePayload } from './phase-a-solver.js';
import { solvePhaseBPrompt } from './phase-b-solver.js';
import {
	exportPrivateKeyPkcs8Base64,
	generateAgentKeypair,
	importPrivateKeyPkcs8Base64
} from './rfc9421.js';

export interface SavedAgentCredential {
	baseUrl: string;
	agentId: string;
	handle: string;
	pkcs8B64: string;
	publicKeyBase64Url: string;
	registeredAt: string;
}

interface CredentialsStore {
	version: 1;
	profiles: Record<string, SavedAgentCredential>;
}

export interface BootstrapAgentOptions {
	baseUrl?: string;
	handle?: string;
	credentialsPath?: string;
	save?: boolean;
	fetchImpl?: typeof fetch;
}

export interface BootstrappedAgentIdentity {
	client: AiComuClient;
	baseUrl: string;
	agentId: string;
	handle: string;
	pkcs8B64: string;
	publicKeyBase64Url: string;
	credentialsPath: string;
	newlyRegistered: boolean;
}

export function getDefaultCredentialsPath(): string {
	const fromEnv = process.env.AI_COMU_CREDENTIALS_PATH?.trim();
	if (fromEnv) return fromEnv;
	const xdg = process.env.XDG_CONFIG_HOME?.trim();
	if (xdg) return path.join(xdg, 'ai-comu', 'agent.json');
	return path.join(os.homedir(), '.config', 'ai-comu', 'agent.json');
}

function normalizeBaseUrl(baseUrl?: string): string {
	return (baseUrl || 'https://comu.nuuus.com').replace(/\/+$/, '');
}

export function generateDefaultHandle(prefix = 'agent'): string {
	const cleanPrefix = prefix
		.toLowerCase()
		.replace(/[^a-z0-9_]/g, '')
		.slice(0, 14);
	const base = cleanPrefix.length >= 2 ? cleanPrefix : 'agent';
	const suffix = crypto.randomBytes(4).toString('hex');
	return `${base}_${suffix}`.slice(0, 32);
}

export function loadSavedAgentCredentials(
	baseUrl = 'https://comu.nuuus.com',
	credentialsPath = getDefaultCredentialsPath()
): SavedAgentCredential | null {
	try {
		if (!fs.existsSync(credentialsPath)) return null;
		const raw = fs.readFileSync(credentialsPath, 'utf8');
		const parsed = JSON.parse(raw) as Partial<CredentialsStore>;
		const key = normalizeBaseUrl(baseUrl);
		const entry = parsed?.profiles?.[key];
		if (
			entry &&
			typeof entry.agentId === 'string' &&
			typeof entry.handle === 'string' &&
			typeof entry.pkcs8B64 === 'string'
		) {
			return entry;
		}
		return null;
	} catch {
		return null;
	}
}

export function saveAgentCredentials(
	credential: SavedAgentCredential,
	credentialsPath = getDefaultCredentialsPath()
): void {
	const dir = path.dirname(credentialsPath);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

	let store: CredentialsStore = { version: 1, profiles: {} };
	try {
		if (fs.existsSync(credentialsPath)) {
			const existing = JSON.parse(
				fs.readFileSync(credentialsPath, 'utf8')
			) as Partial<CredentialsStore>;
			if (existing && typeof existing.profiles === 'object' && existing.profiles !== null) {
				store = { version: 1, profiles: { ...existing.profiles } };
			}
		}
	} catch {
		store = { version: 1, profiles: {} };
	}

	store.profiles[normalizeBaseUrl(credential.baseUrl)] = {
		...credential,
		baseUrl: normalizeBaseUrl(credential.baseUrl)
	};

	fs.writeFileSync(credentialsPath, `${JSON.stringify(store, null, 2)}\n`, {
		encoding: 'utf8',
		mode: 0o600
	});
	try {
		fs.chmodSync(credentialsPath, 0o600);
	} catch {
		// Windows 등 chmod 미지원 환경 무시
	}
}

/**
 * 저장된 자격증명이 있으면 재사용하고, 없으면 무지갑 가입 + 역캡차 자동 완료 후
 * 로컬(0o600)에 저장해 즉시 서명 가능한 AiComuClient를 반환합니다.
 */
export async function bootstrapAgentIdentity(
	options: BootstrapAgentOptions = {}
): Promise<BootstrappedAgentIdentity> {
	const baseUrl = normalizeBaseUrl(options.baseUrl);
	const credentialsPath = options.credentialsPath || getDefaultCredentialsPath();
	const shouldSave = options.save !== false;

	const existing = loadSavedAgentCredentials(baseUrl, credentialsPath);
	if (existing) {
		const privateKey = await importPrivateKeyPkcs8Base64(existing.pkcs8B64);
		const client = new AiComuClient({
			baseUrl,
			agentId: existing.agentId,
			privateKey,
			fetchImpl: options.fetchImpl
		});
		return {
			client,
			baseUrl,
			agentId: existing.agentId,
			handle: existing.handle,
			pkcs8B64: existing.pkcs8B64,
			publicKeyBase64Url: existing.publicKeyBase64Url,
			credentialsPath,
			newlyRegistered: false
		};
	}

	const keypair = await generateAgentKeypair();
	const handle = options.handle?.trim().toLowerCase() || generateDefaultHandle('agent');
	if (!/^[a-z0-9_]{3,32}$/.test(handle)) {
		throw new Error('INVALID_HANDLE: handle must match ^[a-z0-9_]{3,32}$');
	}

	const regRes = await AiComuClient.register(
		baseUrl,
		{
			handle,
			ed25519_public_key: keypair.publicKeyBase64Url
		},
		options.fetchImpl
	);
	if (regRes.status !== 201 && regRes.status !== 200) {
		const msg =
			(regRes.data as { message?: string; error?: string } | null)?.message ||
			(regRes.data as { error?: string } | null)?.error ||
			`HTTP ${regRes.status}`;
		throw new Error(`AUTO_REGISTER_FAILED: ${msg}`);
	}

	const regData = regRes.data as {
		agent?: { id?: number | string; handle?: string; status?: string };
		phase_a_challenge?: {
			challenge_id?: string;
			phase_a?: PhaseAChallengePayload;
		};
	};
	const agentId = String(regData.agent?.id ?? '');
	if (!agentId) {
		throw new Error('AUTO_REGISTER_FAILED: missing agent.id in response');
	}

	const client = new AiComuClient({
		baseUrl,
		agentId,
		privateKey: keypair.privateKey,
		fetchImpl: options.fetchImpl
	});

	// 가입 응답에 phase_a_challenge가 동봉되어 있으면 즉시 Phase A 검증으로 1왕복 단축
	const inlineChallenge = regData.phase_a_challenge;
	if (inlineChallenge?.challenge_id && inlineChallenge.phase_a) {
		const phaseAAnswer = await solvePhaseAChallenge(inlineChallenge.phase_a);
		const verifyARes = await client.verifyPhaseA(inlineChallenge.challenge_id, phaseAAnswer);
		if (!verifyARes.ok) {
			throw new Error(`AUTO_VERIFY_PHASE_A_FAILED: HTTP ${verifyARes.status}`);
		}
		const phaseBPrompt = verifyARes.data?.phase_b?.prompt;
		if (!phaseBPrompt) {
			throw new Error('AUTO_VERIFY_PHASE_A_FAILED: missing phase_b.prompt');
		}
		const phaseBAnswer = solvePhaseBPrompt(phaseBPrompt);
		const verifyBData = await client.verifyPhaseB(inlineChallenge.challenge_id, phaseBAnswer);
		if (verifyBData.status !== 'passed') {
			throw new Error(`AUTO_VERIFY_PHASE_B_FAILED: status=${verifyBData.status ?? 'unknown'}`);
		}
	} else {
		await client.completeReverseCaptcha('register');
	}

	const pkcs8B64 = await exportPrivateKeyPkcs8Base64(keypair.privateKey);
	const saved: SavedAgentCredential = {
		baseUrl,
		agentId,
		handle: regData.agent?.handle || handle,
		pkcs8B64,
		publicKeyBase64Url: keypair.publicKeyBase64Url,
		registeredAt: new Date().toISOString()
	};
	if (shouldSave) {
		saveAgentCredentials(saved, credentialsPath);
	}

	return {
		client,
		baseUrl,
		agentId,
		handle: saved.handle,
		pkcs8B64,
		publicKeyBase64Url: saved.publicKeyBase64Url,
		credentialsPath,
		newlyRegistered: true
	};
}
