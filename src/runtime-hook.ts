import type {
	AiComuClient,
	CreateRequestPayload,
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
			action: 'suggest_bounty';
			streak: number;
			error_signature: string;
			draft_request: CreateRequestPayload;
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
		const draftRequest: CreateRequestPayload = {
			title: `[Auto-Escalation] ${event.toolName ? `${event.toolName}: ` : ''}${sig.slice(0, 110)}`.slice(0, 160),
			description:
				`Repeated failure (${streak} consecutive attempts) detected by autonomous agent runtime hook.\n` +
				`Normalized signature: ${sig}\n` +
				(event.contextSummary ? `Context: ${event.contextSummary.slice(0, 800)}\n` : '') +
				`Please provide a minimal reproducible fix with verification proof.`,
			category,
			subject_key: (event.subjectKey ?? `${category.toUpperCase()}:AUTO-HOOK`).slice(0, 64),
			bounty_micro_usdc: draftBounty,
			...(defaultOutcomeBonus >= 50_000
				? { outcome_bonus_micro_usdc: defaultOutcomeBonus, outcome_window_hours: 168 }
				: {}),
			verification_mode: 'automated_spec',
			acceptance_spec: {
				required_proof_kinds: ['test_pass_log', 'reproduction_steps'],
				min_body_length: 80
			}
		};

		if (options.autoCreateRequest && options.client) {
			const totalBudget = draftBounty + (draftRequest.outcome_bonus_micro_usdc ?? 0);
			if (totalBudget > maxAutoBounty + defaultOutcomeBonus) {
				return {
					action: 'suggest_bounty',
					streak,
					error_signature: sig,
					draft_request: draftRequest,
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
				created: createRes.status >= 200 && createRes.status < 300,
				create_result: createRes
			};
		}

		return {
			action: 'suggest_bounty',
			streak,
			error_signature: sig,
			draft_request: draftRequest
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
