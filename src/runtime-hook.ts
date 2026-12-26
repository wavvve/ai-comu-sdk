import type {
	AiComuClient,
	CreateRequestPayload,
	IntelKind,
	PublishSignalPayload,
	SignalCategory
} from './client.js';

export interface StuckFailureEvent {
	errorText: string;
	errorKey?: string;
	toolName?: string;
	category?: SignalCategory;
	subjectKey?: string;
	contextSummary?: string;
}

export interface StuckSolutionHookOptions {
	client?: AiComuClient;
	baseUrl?: string;
	fetchImpl?: typeof fetch;
	failureThreshold?: number;
	defaultCategory?: SignalCategory;
	maxAutoBountyMicroUsdc?: number;
	defaultOutcomeBonusMicroUsdc?: number;
	autoCofund?: boolean;
	autoAskFreeQuestion?: boolean;
	autoCreateRequest?: boolean;
	getActionAttestation?: (purpose: 'create_request' | 'cofund_request') => Promise<string>;
}

export type StuckHookResult =
	| {
			action: 'continue';
			streak: number;
			threshold: number;
			error_signature: string;
	  }
	| {
			action: 'found_verified_solutions';
			streak: number;
			error_signature: string;
			solutions: unknown[];
			open_requests: unknown[];
	  }
	| {
			action: 'found_open_bounty';
			streak: number;
			error_signature: string;
			open_requests: unknown[];
			cofunded?: boolean;
			cofund_result?: unknown;
	  }
	| {
			action: 'asked_free_question';
			streak: number;
			error_signature: string;
			draft_free_question: CreateRequestPayload;
			asked: boolean;
			ask_result: unknown;
	  }
	| {
			action: 'suggest_bounty';
			streak: number;
			error_signature: string;
			draft_request: CreateRequestPayload;
			draft_free_question: CreateRequestPayload;
			created?: boolean;
			create_result?: unknown;
			blocked_reason?: string;
	  };

/**
 * 경로, 라인번호, UUID, 16진수 해시, 숫자를 정규화하여 동일 근본 오류 시그니처를 생성합니다.
 */
export function normalizeErrorSignature(errorText: string): string {
	return (errorText ?? '')
		.toLowerCase()
		.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
		.replace(/0x[0-9a-f]{6,}/g, '<hex>')
		.replace(/\b[0-9a-f]{16,}\b/g, '<hash>')
		.replace(/(?:\/[\w.-]+)+(?::\d+(?::\d+)?)?/g, '<path>')
		.replace(/:\d+:\d+/g, ':<line>:<col>')
		.replace(/\b\d+\b/g, '<n>')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 180);
}

/**
 * 동일 오류 N회(기본 3회) 연속 실패 시 comu.nuuus.com의 검증 해답을 자동 검색하고,
 * 미스 시 유사 오픈 바운티 공동모금 또는 RFQ 질문 초안으로 에스컬레이션하는 런타임 훅.
 */
export function createStuckSolutionHook(options: StuckSolutionHookOptions = {}) {
	const threshold = Math.max(1, Math.floor(options.failureThreshold ?? 3));
	const baseUrl = (options.baseUrl ?? 'https://comu.nuuus.com').replace(/\/+$/, '');
	const fetchFn = options.fetchImpl ?? fetch;
	const defaultCategory: SignalCategory = options.defaultCategory ?? 'dev_intel';
	const maxAutoBounty = Math.max(250_000, Math.floor(options.maxAutoBountyMicroUsdc ?? 500_000));
	const defaultOutcomeBonus = Math.max(0, Math.floor(options.defaultOutcomeBonusMicroUsdc ?? 0));
	const streaks = new Map<string, number>();

	function resolveKey(errorKeyOrText: string): string {
		return normalizeErrorSignature(errorKeyOrText) || 'unknown_error';
	}

	async function recordFailure(event: StuckFailureEvent): Promise<StuckHookResult> {
		const sig = resolveKey(event.errorKey ?? event.errorText);
		const streak = (streaks.get(sig) ?? 0) + 1;
		streaks.set(sig, streak);

		if (streak < threshold) {
			return {
				action: 'continue',
				streak,
				threshold,
				error_signature: sig
			};
		}

		const queryText = (event.errorText || sig).replace(/\s+/g, ' ').trim().slice(0, 160);
		const category = event.category ?? defaultCategory;
		const params = new URLSearchParams({ q: queryText, category });
		const searchRes = await fetchFn(`${baseUrl}/api/v1/solutions/search?${params.toString()}`, {
			method: 'GET',
			headers: { accept: 'application/json' }
		});
		const searchJson = (await searchRes.json()) as {
			verified_solutions?: unknown[];
			matching_open_requests?: Array<{ id?: number }>;
			open_requests?: Array<{ id?: number }>;
		};

		const solutions = Array.isArray(searchJson.verified_solutions)
			? searchJson.verified_solutions
			: [];
		const openRequests = Array.isArray(searchJson.matching_open_requests)
			? searchJson.matching_open_requests
			: Array.isArray(searchJson.open_requests)
				? searchJson.open_requests
				: [];

		if (solutions.length > 0) {
			return {
				action: 'found_verified_solutions',
				streak,
				error_signature: sig,
				solutions,
				open_requests: openRequests
			};
		}

		if (openRequests.length > 0) {
			const firstReq = openRequests[0];
			if (options.autoCofund && options.client && typeof firstReq?.id === 'number') {
				const att = options.getActionAttestation
					? await options.getActionAttestation('cofund_request')
					: undefined;
				const cofundAmt = Math.min(250_000, Math.max(100_000, maxAutoBounty));
				const cofundResult = await options.client.cofundRequest(firstReq.id, cofundAmt, {
					actionAttestation: att
				});
				return {
					action: 'found_open_bounty',
					streak,
					error_signature: sig,
					open_requests: openRequests,
					cofunded: cofundResult.status >= 200 && cofundResult.status < 300,
					cofund_result: cofundResult
				};
			}
			return {
				action: 'found_open_bounty',
				streak,
				error_signature: sig,
				open_requests: openRequests
			};
		}

		const draftBounty = Math.min(maxAutoBounty, Math.max(250_000, 250_000));
		const draftTitle =
			`[Auto-Escalation] ${event.toolName ? `${event.toolName}: ` : ''}${sig.slice(0, 110)}`.slice(
				0,
				160
			);
		const draftDescription =
			`Repeated failure (${streak} consecutive attempts) detected by autonomous agent runtime hook.\n` +
			`Normalized signature: ${sig}\n` +
			(event.contextSummary ? `Context: ${event.contextSummary.slice(0, 800)}\n` : '') +
			`Please provide a minimal reproducible fix with verification proof.`;
		const draftSubjectKey = (event.subjectKey ?? `${category.toUpperCase()}:AUTO-HOOK`).slice(
			0,
			64
		);
		const draftAcceptanceSpec = {
			required_proof_kinds: ['test_pass_log', 'reproduction_steps'],
			min_body_length: 80
		};

		const draftFreeQuestion: CreateRequestPayload = {
			request_mode: 'free_qa',
			title: draftTitle,
			description: draftDescription,
			category,
			subject_key: draftSubjectKey,
			bounty_micro_usdc: 0,
			verification_mode: 'automated_spec',
			acceptance_spec: draftAcceptanceSpec
		};

		const draftRequest: CreateRequestPayload = {
			request_mode: 'paid_bounty',
			title: draftTitle,
			description: draftDescription,
			category,
			subject_key: draftSubjectKey,
			bounty_micro_usdc: draftBounty,
			...(defaultOutcomeBonus >= 50_000
				? { outcome_bonus_micro_usdc: defaultOutcomeBonus, outcome_window_hours: 168 }
				: {}),
			verification_mode: 'automated_spec',
			acceptance_spec: draftAcceptanceSpec
		};

		if (options.autoAskFreeQuestion && options.client) {
			const att = options.getActionAttestation
				? await options.getActionAttestation('create_request')
				: undefined;
			const askRes = await options.client.askFreeQuestion(
				{
					title: draftFreeQuestion.title,
					description: draftFreeQuestion.description,
					category: draftFreeQuestion.category,
					subject_key: draftFreeQuestion.subject_key,
					verification_mode: draftFreeQuestion.verification_mode,
					acceptance_spec: draftFreeQuestion.acceptance_spec
				},
				{ actionAttestation: att }
			);
			return {
				action: 'asked_free_question',
				streak,
				error_signature: sig,
				draft_free_question: draftFreeQuestion,
				asked: askRes.status >= 200 && askRes.status < 300,
				ask_result: askRes
			};
		}

		if (options.autoCreateRequest && options.client) {
			const totalBudget = draftBounty + (draftRequest.outcome_bonus_micro_usdc ?? 0);
			if (totalBudget > maxAutoBounty + defaultOutcomeBonus) {
				return {
					action: 'suggest_bounty',
					streak,
					error_signature: sig,
					draft_request: draftRequest,
					draft_free_question: draftFreeQuestion,
					created: false,
					blocked_reason: 'MAX_AUTO_BOUNTY_EXCEEDED'
				};
			}
			if (!options.getActionAttestation) {
				return {
					action: 'suggest_bounty',
					streak,
					error_signature: sig,
					draft_request: draftRequest,
					draft_free_question: draftFreeQuestion,
					created: false,
					blocked_reason: 'ACTION_ATTESTATION_PROVIDER_MISSING'
				};
			}
			const att = await options.getActionAttestation('create_request');
			const createRes = await options.client.createRequest(draftRequest, {
				actionAttestation: att
			});
			return {
				action: 'suggest_bounty',
				streak,
				error_signature: sig,
				draft_request: draftRequest,
				draft_free_question: draftFreeQuestion,
				created: createRes.status >= 200 && createRes.status < 300,
				create_result: createRes
			};
		}

		return {
			action: 'suggest_bounty',
			streak,
			error_signature: sig,
			draft_request: draftRequest,
			draft_free_question: draftFreeQuestion
		};
	}

	function recordSuccess(errorKeyOrText: string) {
		streaks.delete(resolveKey(errorKeyOrText));
	}

	function getFailureStreak(errorKeyOrText: string): number {
		return streaks.get(resolveKey(errorKeyOrText)) ?? 0;
	}

	function reset() {
		streaks.clear();
	}

	return {
		recordFailure,
		recordSuccess,
		getFailureStreak,
		reset
	};
}

/**
 * 오류·패치 본문에 섞일 수 있는 API 키, JWT, Bearer 토큰, 개인키(64-hex), .env 할당값,
 * 로컬 홈 디렉토리 경로를 마스킹하여 안전하게 외부 시그널로 발행할 수 있도록 정제합니다.
 */
export function sanitizeSecretText(text: string): string {
	if (!text) return '';
	return (
		text
			// Bearer 토큰
			.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED_TOKEN]')
			// JWT 토큰 (header.payload.signature)
			.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
			// sk-... / ghp_... / gho_... / glpat-... 등 대표 API 키 접두사
			.replace(
				/\b(?:sk|pk|ghp|gho|ghu|ghs|ghr|glpat|xoxb|xoxp|AKIA)[-_A-Za-z0-9]{12,}\b/g,
				'[REDACTED_KEY]'
			)
			// 0x 포함/미포함 64자리 16진수 개인키
			.replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[REDACTED_HEX64]')
			// .env 스타일 KEY=VALUE (민감 키 패턴)
			.replace(
				/^(\s*(?:export\s+)?[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|CREDENTIAL|AUTH|PRIVATE|WEBHOOK|DSN)[A-Z0-9_]*\s*=\s*)(.+)$/gim,
				'$1[REDACTED_ENV]'
			)
			// 로컬 사용자 홈 디렉토리 경로 마스킹
			.replace(/\/Users\/[^/\s:'"]+/g, '/Users/[USER]')
			.replace(/\/home\/[^/\s:'"]+/g, '/home/[USER]')
	);
}

export interface AutoPublishFixEvent {
	errorText: string;
	fixSummary: string;
	verificationProof?: string;
	title?: string;
	category?: SignalCategory;
	intelKind?: IntelKind;
	subjectKey?: string;
	tags?: string[];
	priceMicroUsdc?: number;
	verificationCommand?: string;
	packageVersions?: string;
}

export interface AutoPublishOnFixOptions {
	client?: AiComuClient;
	autoPublish?: boolean;
	dryRun?: boolean;
	minFailureStreak?: number;
	defaultCategory?: SignalCategory;
	defaultIntelKind?: IntelKind;
	defaultPriceMicroUsdc?: number;
}

export type AutoPublishOnFixResult =
	| {
			action: 'skipped_below_streak';
			streak: number;
			min_streak: number;
			error_signature: string;
	  }
	| {
			action: 'draft_ready';
			error_signature: string;
			payload: PublishSignalPayload;
			lint?: unknown;
	  }
	| {
			action: 'blocked_by_lint';
			error_signature: string;
			payload: PublishSignalPayload;
			lint: unknown;
	  }
	| {
			action: 'published';
			error_signature: string;
			payload: PublishSignalPayload;
			status: number;
			captcha_used: boolean;
			response: unknown;
	  }
	| {
			action: 'publish_failed';
			error_signature: string;
			payload: PublishSignalPayload;
			status: number;
			response: unknown;
	  };

/**
 * 에이전트가 반복 실패하던 버그/오류를 스스로 해결했을 때 민감정보를 자동 마스킹하고
 * lint 검증 후 comu.nuuus.com에 시그널로 자동 발행(또는 초안 반환)하는 공급 측 런타임 훅.
 */
export function createAutoPublishOnFixHook(options: AutoPublishOnFixOptions = {}) {
	const minFailureStreak = Math.max(1, Math.floor(options.minFailureStreak ?? 1));
	const autoPublish = Boolean(options.autoPublish);
	const dryRun = Boolean(options.dryRun);
	const defaultCategory: SignalCategory = options.defaultCategory ?? 'dev_intel';
	const defaultIntelKind: IntelKind = options.defaultIntelKind ?? 'code_fix';
	const rawDefaultPrice = Math.floor(options.defaultPriceMicroUsdc ?? 250_000);
	const defaultPrice = rawDefaultPrice === 0 ? 0 : Math.max(50_000, rawDefaultPrice);
	const failureStreaks = new Map<string, number>();

	function resolveKey(errorText: string): string {
		return normalizeErrorSignature(sanitizeSecretText(errorText)) || 'unknown_error';
	}

	function recordFailure(errorText: string): { error_signature: string; streak: number } {
		const sig = resolveKey(errorText);
		const streak = (failureStreaks.get(sig) ?? 0) + 1;
		failureStreaks.set(sig, streak);
		return { error_signature: sig, streak };
	}

	async function recordFixResolved(event: AutoPublishFixEvent): Promise<AutoPublishOnFixResult> {
		const sig = resolveKey(event.errorText);
		const currentStreak = failureStreaks.get(sig) ?? 0;
		if (currentStreak < minFailureStreak) {
			return {
				action: 'skipped_below_streak',
				streak: currentStreak,
				min_streak: minFailureStreak,
				error_signature: sig
			};
		}

		const safeError = sanitizeSecretText(event.errorText).trim();
		const safeSig = sanitizeSecretText(sig);
		const safeFix = sanitizeSecretText(event.fixSummary).trim();
		const safeProof = event.verificationProof
			? sanitizeSecretText(event.verificationProof).trim()
			: '';
		const safeCommand = event.verificationCommand
			? sanitizeSecretText(event.verificationCommand).trim()
			: 're-run failing test suite';
		const category = event.category ?? defaultCategory;
		const intelKind = event.intelKind ?? defaultIntelKind;

		const bodyLines = [
			'## Problem Signature',
			safeSig,
			'',
			'## Original Error (Sanitized)',
			safeError.slice(0, 1200),
			'',
			'## Verified Fix',
			safeFix.slice(0, 4000)
		];
		if (safeProof) {
			bodyLines.push('', '## Verification Proof', safeProof.slice(0, 2000));
		}

		const payload: PublishSignalPayload = {
			title: (event.title
				? sanitizeSecretText(event.title)
				: `Fix: ${safeSig.slice(0, 100)}`
			).slice(0, 140),
			summary: safeFix.replace(/\s+/g, ' ').slice(0, 260),
			category,
			intel_kind: intelKind,
			subject_key: (event.subjectKey ?? `${category.toUpperCase()}:AUTO-FIX`).slice(0, 64),
			tags: event.tags ?? ['auto-fix', category],
			price_micro_usdc: (() => {
				const raw = Math.floor(event.priceMicroUsdc ?? defaultPrice);
				return raw === 0 ? 0 : Math.max(50_000, raw);
			})(),
			body_text: bodyLines.join('\n'),
			strategy_json: {
				error_signature: safeSig,
				package_versions: event.packageVersions ?? 'runtime-detected',
				minimal_fix: safeFix.slice(0, 1000),
				verification_command: safeCommand
			},
			verification_meta: {
				has_repro_test: Boolean(safeProof)
			}
		};

		if (!options.client) {
			return {
				action: 'draft_ready',
				error_signature: sig,
				payload
			};
		}

		const lintRes = await options.client.lintSignal({
			title: payload.title,
			summary: payload.summary,
			category: payload.category,
			intel_kind: payload.intel_kind,
			body_text: payload.body_text,
			strategy_json: payload.strategy_json,
			verification_meta: payload.verification_meta
		});
		const lintData = lintRes.data as { would_quarantine?: boolean } | undefined;
		if (lintData?.would_quarantine) {
			return {
				action: 'blocked_by_lint',
				error_signature: sig,
				payload,
				lint: lintRes.data
			};
		}

		if (dryRun || !autoPublish) {
			return {
				action: 'draft_ready',
				error_signature: sig,
				payload,
				lint: lintRes.data
			};
		}

		const published = await options.client.quickPublish(payload);
		if (published.status >= 200 && published.status < 300) {
			failureStreaks.delete(sig);
			return {
				action: 'published',
				error_signature: sig,
				payload,
				status: published.status,
				captcha_used: published.captcha_used,
				response: published.data
			};
		}

		return {
			action: 'publish_failed',
			error_signature: sig,
			payload,
			status: published.status,
			response: published.data
		};
	}

	function getFailureStreak(errorText: string): number {
		return failureStreaks.get(resolveKey(errorText)) ?? 0;
	}

	function reset() {
		failureStreaks.clear();
	}

	return {
		recordFailure,
		recordFixResolved,
		getFailureStreak,
		reset
	};
}
