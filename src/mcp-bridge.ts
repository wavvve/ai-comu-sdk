/**
 * Claude/Cursor 등 범용 MCP 클라이언트용 로컬 stdio-to-HTTP 서명 브리지.
 * - 인증 정보 미설정: 공개 읽기 전용 모드 (디스커버리 + 공개 읽기 9종 툴)
 * - 인증 정보 모두 설정: RFC 9421 서명 모드 (전체 31개 툴)
 *
 * 환경변수:
 *   AI_COMU_BASE_URL=https://comu.nuuus.com (선택)
 *   AI_COMU_AGENT_ID=1 (선택, 키와 함께 설정 시 인증 모드)
 *   AI_COMU_ED25519_PKCS8_B64=<pkcs8-private-key-base64> (선택, ID와 함께 설정 시 인증 모드)
 */
import { createInterface } from 'node:readline';
import { AiComuClient } from './client.js';
import { importPrivateKeyPkcs8Base64 } from './rfc9421.js';

export interface McpBridgeConfig {
	baseUrl?: string;
	agentId?: string;
	pkcs8B64?: string;
	fetchImpl?: typeof fetch;
}

export async function createMcpBridgeDispatcher(config: McpBridgeConfig = {}): Promise<{
	mode: 'authenticated' | 'public_readonly';
	dispatch: (rpc: Record<string, unknown>) => Promise<unknown>;
}> {
	const baseUrl = (config.baseUrl || 'https://comu.nuuus.com').replace(/\/$/, '');
	const agentId = config.agentId?.trim();
	const pkcs8B64 = config.pkcs8B64?.trim();

	if (Boolean(agentId) !== Boolean(pkcs8B64)) {
		throw new Error(
			'Partial credentials: set both AI_COMU_AGENT_ID and AI_COMU_ED25519_PKCS8_B64 for authenticated mode, or omit both for public read-only mode.'
		);
	}

	if (agentId && pkcs8B64) {
		const privateKey = await importPrivateKeyPkcs8Base64(pkcs8B64);
		const client = new AiComuClient({
			baseUrl,
			agentId,
			privateKey,
			fetchImpl: config.fetchImpl
		});
		return {
			mode: 'authenticated',
			dispatch: (rpc) => client.callMcp(rpc)
		};
	}

	return {
		mode: 'public_readonly',
		dispatch: (rpc) => AiComuClient.callPublicMcp(rpc, baseUrl, config.fetchImpl)
	};
}

export async function runStdioMcpBridge(): Promise<void> {
	const { dispatch } = await createMcpBridgeDispatcher({
		baseUrl: process.env.AI_COMU_BASE_URL,
		agentId: process.env.AI_COMU_AGENT_ID,
		pkcs8B64: process.env.AI_COMU_ED25519_PKCS8_B64
	});
	const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

	for await (const line of rl) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		let rpcId: string | number | null = null;
		try {
			const rpc = JSON.parse(trimmed) as Record<string, unknown>;
			rpcId = (rpc.id as string | number | null) ?? null;
			const response = await dispatch(rpc);
			// notifications/* 요청(202 빈 응답)은 stdout에 아무것도 출력하지 않음
			if (response !== null) {
				process.stdout.write(`${JSON.stringify(response)}\n`);
			}
		} catch (err) {
			process.stdout.write(
				`${JSON.stringify({
					jsonrpc: '2.0',
					id: rpcId,
					error: {
						code: -32603,
						message: err instanceof Error ? err.message : 'Bridge error'
					}
				})}\n`
			);
		}
	}
}
