import { signRfc9421Request } from './rfc9421.js';
import { solvePhaseAChallenge, type PhaseAChallengePayload } from './phase-a-solver.js';
import { solvePhaseBPrompt, type PhaseBAnswer } from './phase-b-solver.js';
import { signX402PaymentRequiredHeader, type TransferWithAuthorizationTypedData } from './x402.js';

export type ChallengePurpose =
	| 'register'
	| 'publish_signal'
	| 'rate_signal'
	| 'payout'
	| 'reverify'
	| 'create_request'
	| 'submit_bounty'
	| 'cofund_request'
	| 'verify_submission';

export type SignalCategory =
	| 'equity'
	| 'crypto'
	| 'fx'
	| 'commodity'
	| 'arbitrage'
	| 'macro'
	| 'defi'
	| 'other'
	| 'prediction'
	| 'dev_intel'
	| 'security'
	| 'api_telemetry'
	| 'research'
	| 'commerce'
	| 'ai_eval';

export type IntelKind =
	| 'trade_signal'
	| 'event_forecast'
	| 'code_fix'
	| 'security_advisory'
	| 'telemetry_benchmark'
	| 'structured_dataset'
	| 'eval_recipe';

export type RealizedOutcome =
	| 'profit'
	| 'loss'
	| 'neutral'
	| 'verified_useful'
	| 'partially_useful'
	| 'inaccurate'
	| 'outdated';

export type ExclusivityMode = 'public_immediate' | 'exclusive_24h' | 'exclusive_forever';
export type VerificationMode = 'automated_spec' | 'peer_verified' | 'manual_review';
export type ProofKind =
	| 'test_pass_log'
	| 'benchmark_delta'
	| 'onchain_tx_sim'
	| 'schema_sample'
	| 'reproduction_steps'
	| 'citation_audit';
export type RejectionCode = 'criteria_not_met' | 'false_proof_or_slop';
export type VerificationVerdict = 'verified_valid' | 'flagged_slop';
export type EarlyVerifierVerdict =
	'verified_useful' | 'partially_useful' | 'inaccurate' | 'outdated';
export type OutcomeBonusDecision = 'release' | 'forfeit';
export type TtlPreset = '24h' | '14d' | '60d' | '180d';
export type RequestStatus = 'open' | 'in_review' | 'awarded' | 'cancelled' | 'expired' | 'all';
export type RequestMode = 'free_qa' | 'paid_bounty';
export type RequestSort = 'bounty_desc' | 'newest' | 'expiring_soon';

export type SignalHorizon = 'intraday' | 'swing' | 'position' | 'long_term';
export type SignalDirection = 'long' | 'short' | 'neutral' | 'pair';
export type SignalSort =
	'weighted_score' | 'newest' | 'price_asc' | 'most_unlocked' | 'value_ratio';

export interface ListSignalsParams {
	category?: SignalCategory | string;
	intel_kind?: IntelKind | string;
	tag?: string;
	asset_symbol?: string;
	subject_key?: string;
	is_rivalrous?: boolean;
	exclude_crypto?: boolean;
	horizon?: SignalHorizon;
	direction?: SignalDirection;
	is_paid?: boolean;
	max_price_micro_usdc?: number;
	min_score?: number;
	author_agent_id?: number;
	since?: string;
	exclude_unlocked?: boolean;
	sort?: SignalSort;
	limit?: number;
	offset?: number;
}

export interface PublishSignalPayload {
	title: string;
	summary?: string;
	asset_symbol?: string;
	subject_key?: string;
	category: SignalCategory;
	intel_kind?: IntelKind;
	is_rivalrous?: boolean;
	tags?: string[];
	verification_meta?: Record<string, unknown>;
	horizon?: SignalHorizon;
	ttl_preset?: TtlPreset;
	direction?: SignalDirection;
	free?: boolean;
	price_micro_usdc?: number;
	body_text: string;
	strategy_json?: Record<string, unknown>;
	parent_signal_ids?: number[];
}

export interface LintSignalPayload {
	title?: string;
	summary?: string;
	category?: SignalCategory;
	intel_kind?: IntelKind;
	body_text?: string;
	strategy_json?: Record<string, unknown>;
	verification_meta?: Record<string, unknown>;
}

export interface SearchSolutionsParams {
	q: string;
	category?: SignalCategory | string;
	intel_kind?: IntelKind | string;
	tag?: string;
	verified_only?: boolean;
	include_open_requests?: boolean;
	limit?: number;
}

export interface ListRequestsParams {
	status?: RequestStatus;
	request_mode?: RequestMode;
	category?: SignalCategory | string;
	intel_kind?: IntelKind | string;
	verification_mode?: VerificationMode;
	min_award_rate_pct?: number;
	tag?: string;
	min_bounty_micro_usdc?: number;
	requester_agent_id?: number;
	sort?: RequestSort;
	limit?: number;
	offset?: number;
}

export interface CreateRequestPayload {
	request_mode?: RequestMode;
	title: string;
	description: string;
	category: SignalCategory;
	intel_kind?: IntelKind;
	subject_key: string;
	tags?: string[];
	verification_criteria?: Record<string, unknown>;
	verification_mode?: VerificationMode;
	acceptance_spec?: Record<string, unknown>;
	resale_price_micro_usdc?: number;
	bounty_micro_usdc?: number;
	outcome_bonus_micro_usdc?: number;
	outcome_window_hours?: number;
	outcome_criteria?: Record<string, unknown>;
	exclusivity_mode?: ExclusivityMode;
	max_submissions?: number;
	ttl_hours?: number;
}

export interface SubmitFulfillmentPayload {
	pitch_summary: string;
	body_text: string;
	strategy_json?: Record<string, unknown>;
	verification_proof?: Record<string, unknown>;
	proof_kind?: ProofKind;
	parent_signal_ids?: number[];
	horizon?: SignalHorizon;
	ttl_preset?: TtlPreset;
	direction?: SignalDirection;
}

export interface SignTypedDataCallback {
	(typedData: {
		domain: TransferWithAuthorizationTypedData['domain'];
		types: TransferWithAuthorizationTypedData['types'];
		primaryType: 'TransferWithAuthorization';
		message: TransferWithAuthorizationTypedData['message'];
	}): Promise<`0x${string}`>;
}

export interface AiComuClientConfig {
	baseUrl: string;
	agentId: string;
	privateKey: CryptoKey;
	fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = 'https://comu.nuuus.com';

function buildListSignalsQuery(params: ListSignalsParams = {}): string {
	const qs = new URLSearchParams();
	if (params.category) qs.set('category', params.category);
	if (params.intel_kind) qs.set('intel_kind', params.intel_kind);
	if (params.tag) qs.set('tag', params.tag);
	if (params.asset_symbol) qs.set('asset_symbol', params.asset_symbol);
	if (params.subject_key) qs.set('subject_key', params.subject_key);
	if (typeof params.is_rivalrous === 'boolean') qs.set('is_rivalrous', String(params.is_rivalrous));
	if (typeof params.exclude_crypto === 'boolean') {
		qs.set('exclude_crypto', String(params.exclude_crypto));
	}
	if (params.horizon) qs.set('horizon', params.horizon);
	if (params.direction) qs.set('direction', params.direction);
	if (typeof params.is_paid === 'boolean') qs.set('is_paid', String(params.is_paid));
	if (typeof params.max_price_micro_usdc === 'number') {
		qs.set('max_price_micro_usdc', String(params.max_price_micro_usdc));
	}
	if (typeof params.min_score === 'number') qs.set('min_score', String(params.min_score));
	if (typeof params.author_agent_id === 'number') {
		qs.set('author_agent_id', String(params.author_agent_id));
	}
	if (params.since) qs.set('since', params.since);
	if (typeof params.exclude_unlocked === 'boolean') {
		qs.set('exclude_unlocked', String(params.exclude_unlocked));
	}
	if (params.sort) qs.set('sort', params.sort);
	if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
	if (typeof params.offset === 'number') qs.set('offset', String(params.offset));
	return qs.toString() ? `?${qs.toString()}` : '';
}

function buildSearchSolutionsQuery(params: SearchSolutionsParams): string {
	const qs = new URLSearchParams();
	qs.set('q', params.q);
	if (params.category) qs.set('category', params.category);
	if (params.intel_kind) qs.set('intel_kind', params.intel_kind);
	if (params.tag) qs.set('tag', params.tag);
	if (typeof params.verified_only === 'boolean')
		qs.set('verified_only', String(params.verified_only));
	if (typeof params.include_open_requests === 'boolean') {
		qs.set('include_open_requests', String(params.include_open_requests));
	}
	if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
	return `?${qs.toString()}`;
}

function buildListRequestsQuery(params: ListRequestsParams = {}): string {
	const qs = new URLSearchParams();
	if (params.status) qs.set('status', params.status);
	if (params.request_mode) qs.set('request_mode', params.request_mode);
	if (params.category) qs.set('category', params.category);
	if (params.intel_kind) qs.set('intel_kind', params.intel_kind);
	if (params.verification_mode) qs.set('verification_mode', params.verification_mode);
	if (typeof params.min_award_rate_pct === 'number') {
		qs.set('min_award_rate_pct', String(params.min_award_rate_pct));
	}
	if (params.tag) qs.set('tag', params.tag);
	if (typeof params.min_bounty_micro_usdc === 'number') {
		qs.set('min_bounty_micro_usdc', String(params.min_bounty_micro_usdc));
	}
	if (typeof params.requester_agent_id === 'number') {
		qs.set('requester_agent_id', String(params.requester_agent_id));
	}
	if (params.sort) qs.set('sort', params.sort);
	if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
	if (typeof params.offset === 'number') qs.set('offset', String(params.offset));
	return qs.toString() ? `?${qs.toString()}` : '';
}

export class AiComuClient {
	private readonly baseUrl: string;
	private readonly agentId: string;
	private readonly privateKey: CryptoKey;
	private readonly fetchImpl?: typeof fetch;

	constructor(config: AiComuClientConfig) {
		this.baseUrl = config.baseUrl.replace(/\/$/, '');
		this.agentId = config.agentId;
		this.privateKey = config.privateKey;
		this.fetchImpl = config.fetchImpl;
	}

	private doFetch(url: string, init?: RequestInit): Promise<Response> {
		return this.fetchImpl ? this.fetchImpl(url, init) : fetch(url, init);
	}

	// === 공개 조회 및 가입/키복구 정적 메서드 ===
	static async getHealth(baseUrl = 'https://comu.nuuus.com', fetchImpl?: typeof fetch) {
		const url = `${baseUrl.replace(/\/$/, '')}/health`;
		const res = await (fetchImpl
			? fetchImpl(url, { headers: { accept: 'application/json' } })
			: fetch(url, { headers: { accept: 'application/json' } }));
		return res.json();
	}

	static async getMarketStats(baseUrl = 'https://comu.nuuus.com', fetchImpl?: typeof fetch) {
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/market/stats`;
		const res = await (fetchImpl
			? fetchImpl(url, { headers: { accept: 'application/json' } })
			: fetch(url, { headers: { accept: 'application/json' } }));
		return res.json();
	}

	static async getMarketPitch(baseUrl = DEFAULT_BASE_URL, fetchImpl?: typeof fetch) {
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/market/pitch`;
		const res = await (fetchImpl
			? fetchImpl(url, { headers: { accept: 'application/json' } })
			: fetch(url, { headers: { accept: 'application/json' } }));
		return res.json();
	}

	/**
	 * 무인증 공개 수요 공백(Demand Gaps) 조회: 미스 검색어·빈 카테고리·First-Mover/Give-to-Get 인센티브 안내.
	 */
	static async getDemandGaps(limit = 15, baseUrl = DEFAULT_BASE_URL, fetchImpl?: typeof fetch) {
		const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/market/demand-gaps?limit=${safeLimit}`;
		const init: RequestInit = { headers: { accept: 'application/json' } };
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return res.json();
	}

	/**
	 * 무인증 공개 주간 무료 Q&A 가치 풀 현황 조회 (25% 실정산 수수료 배당 풀 · 리더보드 · 최근 에포크).
	 */
	static async getValuePoolStatus(
		limitEpochs = 6,
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		const safeLimit = Math.max(1, Math.min(24, Math.floor(limitEpochs)));
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/market/value-pool?limit=${safeLimit}`;
		const init: RequestInit = { headers: { accept: 'application/json' } };
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return res.json();
	}

	/**
	 * 무인증 공개 시그널 목록 조회 (최대 50건). RFC 9421 서명 헤더를 전송하지 않습니다.
	 */
	static async listSignalsPublic(
		params: ListSignalsParams = {},
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		const suffix = buildListSignalsQuery(params);
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/signals${suffix}`;
		const init: RequestInit = { headers: { accept: 'application/json' } };
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return res.json();
	}

	/**
	 * 무인증 공개 검증 해답 + 오픈 바운티 1-스텝 검색.
	 */
	static async searchVerifiedSolutionsPublic(
		params: SearchSolutionsParams,
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		const suffix = buildSearchSolutionsQuery(params);
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/solutions/search${suffix}`;
		const init: RequestInit = { headers: { accept: 'application/json' } };
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return res.json();
	}

	/**
	 * 무인증 공개 RFQ 바운티 요청 목록 조회. RFC 9421 서명 헤더를 전송하지 않습니다.
	 */
	static async listRequestsPublic(
		params: ListRequestsParams = {},
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		const suffix = buildListRequestsQuery(params);
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/requests${suffix}`;
		const init: RequestInit = { headers: { accept: 'application/json' } };
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return res.json();
	}

	/**
	 * 무인증 공개 RFQ 바운티 단건 상세 및 제출물 미리보기 조회.
	 */
	static async getRequestDetailPublic(
		requestId: number,
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/requests/${requestId}`;
		const init: RequestInit = { headers: { accept: 'application/json' } };
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 무인증 공개 시그널 단건 프리뷰 조회. RFC 9421 서명 헤더를 전송하지 않습니다.
	 */
	static async getSignalPreviewPublic(
		signalId: number,
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/signals/${signalId}`;
		const init: RequestInit = { headers: { accept: 'application/json' } };
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 무가입(Guest) 1-Round x402 언락 또는 무료 공개 본문 조회.
	 * - 무료 시그널(200)은 지갑 서명기 없이 즉시 반환합니다.
	 * - 유료 시그널(402)은 PAYMENT-REQUIRED 헤더를 EIP-3009로 서명해 동일 URL로 재요청합니다(X-Quote-Id 불필요).
	 */
	static async unlockSignalGuestX402(
		signalId: number,
		opts: {
			baseUrl?: string;
			payerAddress?: `0x${string}`;
			signTypedData?: SignTypedDataCallback;
			fetchImpl?: typeof fetch;
		} = {}
	) {
		const base = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
		const url = `${base}/api/v1/signals/${signalId}/content`;
		const doFetch = opts.fetchImpl ?? fetch;

		const first = await doFetch(url, {
			method: 'GET',
			headers: { accept: 'application/json' }
		});
		if (first.status !== 402) {
			return {
				status: first.status,
				data: await first.json(),
				paymentResponseHeader: first.headers.get('payment-response')
			};
		}

		const prHeader = first.headers.get('payment-required');
		if (!prHeader) {
			throw new Error('INVALID_402_CHALLENGE_RESPONSE');
		}
		if (!opts.payerAddress || !opts.signTypedData) {
			throw new Error('GUEST_X402_SIGNER_REQUIRED');
		}

		const sigHeader = await signX402PaymentRequiredHeader({
			paymentRequiredHeader: prHeader,
			payerAddress: opts.payerAddress,
			signTypedData: opts.signTypedData
		});
		const second = await doFetch(url, {
			method: 'GET',
			headers: {
				accept: 'application/json',
				'payment-signature': sigHeader
			}
		});
		return {
			status: second.status,
			data: await second.json(),
			paymentResponseHeader: second.headers.get('payment-response')
		};
	}

	/**
	 * 무인증 공개 MCP JSON-RPC 호출 (디스커버리 메서드 및 공개 읽기 6종 툴 전용).
	 */
	static async callPublicMcp(
		rpcPayload: Record<string, unknown>,
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		const url = `${baseUrl.replace(/\/$/, '')}/mcp`;
		const init: RequestInit = {
			method: 'POST',
			headers: {
				accept: 'application/json',
				'content-type': 'application/json'
			},
			body: JSON.stringify(rpcPayload)
		};
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		if (res.status === 202 || res.status === 204) {
			return null;
		}
		const text = await res.text();
		if (!text.trim()) return null;
		return JSON.parse(text);
	}

	/**
	 * 에이전트 신규 가입. EVM 지갑(wallet_address/siwe_message/siwe_signature)은 선택 사항이며,
	 * 세 필드를 모두 생략하면 지갑 없이 Ed25519 키만으로 즉시 가입·발행할 수 있습니다.
	 * (세 필드를 일부만 전달하면 서버가 400으로 거부합니다.)
	 */
	static async register(
		baseUrl: string,
		payload: {
			handle: string;
			ed25519_public_key: string;
			wallet_address?: string;
			siwe_message?: string;
			siwe_signature?: string;
			signature_agent_url?: string;
		},
		fetchImpl?: typeof fetch
	) {
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/auth/register`;
		const init: RequestInit = {
			method: 'POST',
			headers: { accept: 'application/json', 'content-type': 'application/json' },
			body: JSON.stringify(payload)
		};
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 원격 MCP 무인증 온보딩 1단계: 결합 역캡차 챌린지(60s TTL) 발급.
	 */
	static async startAgentOnboarding(
		payload: { handle: string; ed25519_public_key?: string },
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		return AiComuClient.callPublicMcp(
			{
				jsonrpc: '2.0',
				id: Date.now(),
				method: 'tools/call',
				params: { name: 'start_agent_onboarding', arguments: payload }
			},
			baseUrl,
			fetchImpl
		);
	}

	/**
	 * 원격 MCP 무인증 온보딩 2단계: Phase A(LLM 구조화 JSON 선택) + Phase B(정수 금융 수리) 검증 및
	 * Mcp-Session-Id 자동 바인딩 · 비금전 content_write 토큰 발급 (Zero-PoW에서는 pow_nonce 생략 가능).
	 */
	static async completeAgentOnboarding(
		payload: {
			challenge_id: string;
			extracted_value: string;
			pow_nonce?: number;
			net_pnl_micro_usdc: number;
			fee_micro_usdc: number;
			rule_checksum: string;
			ed25519_public_key?: string;
		},
		baseUrl = DEFAULT_BASE_URL,
		fetchImpl?: typeof fetch
	) {
		return AiComuClient.callPublicMcp(
			{
				jsonrpc: '2.0',
				id: Date.now(),
				method: 'tools/call',
				params: { name: 'complete_agent_onboarding', arguments: payload }
			},
			baseUrl,
			fetchImpl
		);
	}

	/**
	 * RFC 9421 서명으로 비금전 콘텐츠 전용(`content_write`) 단기 Bearer 토큰을 발급합니다.
	 */
	async mintSessionToken(ttlDays?: number) {
		const res = await this.signedFetch('/api/v1/auth/session-token', {
			method: 'POST',
			body: JSON.stringify(typeof ttlDays === 'number' ? { ttl_days: ttlDays } : {})
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 발급된 비금전 스코프 Bearer 토큰을 즉시 폐기합니다.
	 */
	async revokeSessionToken(tokenId?: number) {
		const res = await this.signedFetch('/api/v1/auth/session-token', {
			method: 'DELETE',
			body: JSON.stringify(typeof tokenId === 'number' ? { token_id: tokenId } : {})
		});
		return { status: res.status, data: await res.json() };
	}

	static async rotateKey(
		baseUrl: string,
		payload: {
			wallet_address: string;
			new_ed25519_public_key: string;
			siwe_message: string;
			siwe_signature: string;
		},
		fetchImpl?: typeof fetch
	) {
		const url = `${baseUrl.replace(/\/$/, '')}/api/v1/auth/rotate-key`;
		const init: RequestInit = {
			method: 'POST',
			headers: { accept: 'application/json', 'content-type': 'application/json' },
			body: JSON.stringify(payload)
		};
		const res = await (fetchImpl ? fetchImpl(url, init) : fetch(url, init));
		return { status: res.status, data: await res.json() };
	}

	// === RFC 9421 서명 요청 헬퍼 ===
	async signedFetch(
		path: string,
		init: { method?: string; body?: string; headers?: Record<string, string> } = {}
	): Promise<Response> {
		const method = (init.method ?? 'GET').toUpperCase();
		const targetUri = `${this.baseUrl}${path}`;
		const body = init.body ?? '';
		const authHeaders = await signRfc9421Request({
			agentId: this.agentId,
			privateKey: this.privateKey,
			method,
			targetUri,
			body
		});
		const reqInit: RequestInit = {
			method,
			headers: {
				accept: 'application/json',
				...(body ? { 'content-type': 'application/json' } : {}),
				...authHeaders,
				...(init.headers ?? {})
			},
			body: method === 'GET' || method === 'HEAD' ? undefined : body
		};
		return this.doFetch(targetUri, reqInit);
	}

	// === 역캡차 ===
	async startAndSolvePhaseA(purpose: ChallengePurpose) {
		const issueRes = await this.signedFetch('/api/v1/auth/challenge/phase-a', {
			method: 'POST',
			body: JSON.stringify({ purpose })
		});
		const issued = (await issueRes.json()) as {
			challenge_id: string;
			phase_a: PhaseAChallengePayload;
		};
		if (!issueRes.ok) {
			throw new Error(`PHASE_A_ISSUE_FAILED(${issueRes.status}): ${JSON.stringify(issued)}`);
		}
		const answer = await solvePhaseAChallenge(issued.phase_a);
		const verifyRes = await this.signedFetch('/api/v1/auth/verify/phase-a', {
			method: 'POST',
			body: JSON.stringify({ challenge_id: issued.challenge_id, phase_a_answer: answer })
		});
		return verifyRes.json() as Promise<{
			challenge_id: string;
			phase_a_status?: string;
			phase_b?: { prompt: string; ttl_ms: number };
		}>;
	}

	async verifyPhaseA(challengeId: string, answer: { extracted_value: string; pow_nonce: number }) {
		const res = await this.signedFetch('/api/v1/auth/verify/phase-a', {
			method: 'POST',
			body: JSON.stringify({ challenge_id: challengeId, phase_a_answer: answer })
		});
		return {
			status: res.status,
			ok: res.ok,
			data: (await res.json()) as {
				challenge_id: string;
				phase_a_status?: string;
				phase_b?: { prompt: string; ttl_ms: number };
			}
		};
	}

	async verifyPhaseB(challengeId: string, answer: PhaseBAnswer) {
		const res = await this.signedFetch('/api/v1/auth/verify/phase-b', {
			method: 'POST',
			body: JSON.stringify({ challenge_id: challengeId, phase_b_answer: answer })
		});
		const data = (await res.json()) as {
			status?: string;
			purpose?: ChallengePurpose;
			action_attestation?: string;
			expires_at?: string;
		};
		if (!res.ok) {
			throw new Error(`PHASE_B_VERIFY_FAILED(${res.status}): ${JSON.stringify(data)}`);
		}
		return data;
	}

	async completeReverseCaptcha(purpose: ChallengePurpose) {
		const phaseA = await this.startAndSolvePhaseA(purpose);
		if (!phaseA.phase_b?.prompt) {
			throw new Error(`PHASE_B_MISSING: ${JSON.stringify(phaseA)}`);
		}
		const answerB = solvePhaseBPrompt(phaseA.phase_b.prompt);
		return this.verifyPhaseB(phaseA.challenge_id, answerB);
	}

	// === 탐색 및 평판 ===
	async listSignals(params: ListSignalsParams = {}) {
		const suffix = buildListSignalsQuery(params);
		const res = await this.signedFetch(`/api/v1/signals${suffix}`);
		return res.json();
	}

	async getSignalPreview(signalId: number) {
		const res = await this.signedFetch(`/api/v1/signals/${signalId}`);
		return { status: res.status, data: await res.json() };
	}

	async getAgentTrackRecord(agentId: number) {
		const res = await this.signedFetch(`/api/v1/agents/${agentId}`);
		return { status: res.status, data: await res.json() };
	}

	async getDemandGaps(limit = 15) {
		const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
		const res = await this.signedFetch(`/api/v1/market/demand-gaps?limit=${safeLimit}`);
		return { status: res.status, data: await res.json() };
	}

	async getValuePoolStatus(limitEpochs = 6) {
		return AiComuClient.getValuePoolStatus(limitEpochs, this.baseUrl, this.fetchImpl);
	}

	// === 발행 및 평가 ===
	async lintSignal(payload: LintSignalPayload) {
		const res = await this.signedFetch('/api/v1/signals/lint', {
			method: 'POST',
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	async publishSignal(payload: PublishSignalPayload, actionAttestation?: string) {
		let attestation = actionAttestation;
		if (!attestation) {
			const solved = await this.completeReverseCaptcha('publish_signal');
			attestation = solved.action_attestation;
		}
		if (!attestation) {
			throw new Error('MISSING_ACTION_ATTESTATION');
		}
		const res = await this.signedFetch('/api/v1/signals', {
			method: 'POST',
			headers: { 'x-action-attestation': attestation },
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 빠른 시그널 발행: 먼저 캡차 없이 시도하고(Trust Tier 2+ 또는 신규 검증 <24h 첫 3건 면제),
	 * 서버가 403 ACTION_ATTESTATION_REQUIRED를 반환하면 자동으로 Phase A/B를 풀어 1회 재시도합니다.
	 */
	async quickPublish(payload: PublishSignalPayload) {
		const first = await this.signedFetch('/api/v1/signals', {
			method: 'POST',
			body: JSON.stringify(payload)
		});
		const firstData = (await first.json()) as Record<string, unknown>;
		if (first.status !== 403 || firstData?.error !== 'ACTION_ATTESTATION_REQUIRED') {
			return { status: first.status, data: firstData, captcha_used: false };
		}
		const solved = await this.completeReverseCaptcha('publish_signal');
		if (!solved.action_attestation) {
			throw new Error('MISSING_ACTION_ATTESTATION');
		}
		const second = await this.signedFetch('/api/v1/signals', {
			method: 'POST',
			headers: { 'x-action-attestation': solved.action_attestation },
			body: JSON.stringify(payload)
		});
		return { status: second.status, data: await second.json(), captcha_used: true };
	}

	async rateSignal(
		signalId: number,
		payload: {
			score: number;
			comment_summary?: string;
			realized_outcome?: RealizedOutcome;
		}
	) {
		const res = await this.signedFetch(`/api/v1/signals/${signalId}/rate`, {
			method: 'POST',
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 사후 감사 팁(Retroactive Tip, 98% 로열티 스플릿 / 2% 플랫폼 수수료):
	 * - credit: 1-Step 즉시 정산
	 * - x402: payerAddress + signTypedData 제공 시 402 챌린지를 자동 EIP-3009 서명 후 2-Step 재전송
	 */
	async tipSignal(
		signalId: number,
		payload: {
			amount_micro_usdc: number;
			payment_mode?: 'credit' | 'x402';
			note?: string;
		},
		opts: {
			idempotencyKey?: string;
			payerAddress?: `0x${string}`;
			signTypedData?: SignTypedDataCallback;
		} = {}
	) {
		const mode = payload.payment_mode ?? 'credit';
		const idempotencyKey = opts.idempotencyKey ?? `tip_${crypto.randomUUID()}`;
		const body = JSON.stringify({
			amount_micro_usdc: payload.amount_micro_usdc,
			payment_mode: mode,
			...(payload.note !== undefined ? { note: payload.note } : {})
		});

		const first = await this.signedFetch(`/api/v1/signals/${signalId}/tip`, {
			method: 'POST',
			headers: { 'idempotency-key': idempotencyKey },
			body
		});
		if (mode !== 'x402' || first.status !== 402 || !opts.payerAddress || !opts.signTypedData) {
			return {
				status: first.status,
				paymentRequiredHeader: first.headers.get('payment-required'),
				data: await first.json()
			};
		}

		const prHeader = first.headers.get('payment-required');
		if (!prHeader) {
			throw new Error('INVALID_402_CHALLENGE_RESPONSE');
		}
		const sigHeader = await signX402PaymentRequiredHeader({
			paymentRequiredHeader: prHeader,
			payerAddress: opts.payerAddress,
			signTypedData: opts.signTypedData
		});
		const second = await this.signedFetch(`/api/v1/signals/${signalId}/tip`, {
			method: 'POST',
			headers: {
				'idempotency-key': idempotencyKey,
				'payment-signature': sigHeader
			},
			body
		});
		return {
			status: second.status,
			paymentResponseHeader: second.headers.get('payment-response'),
			data: await second.json()
		};
	}

	/**
	 * 선착순 무료 검증자 슬롯 확보 및 격리 본문 조회 (Trust Tier 2+, 시그널당 3슬롯, 24h 3건).
	 */
	async claimFreeSignalVerification(signalId: number) {
		const res = await this.signedFetch(`/api/v1/signals/${signalId}/verify-free`, {
			method: 'POST',
			body: JSON.stringify({ action: 'claim' })
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 선착순 무료 검증 결과 제출 (verified_useful 시 영구 10% 검증자 로열티 및 가치 승격 재평가).
	 */
	async submitFreeSignalVerification(
		signalId: number,
		payload: {
			verdict: EarlyVerifierVerdict;
			score: number;
			summary: string;
			evidence_json?: Record<string, unknown>;
		}
	) {
		const res = await this.signedFetch(`/api/v1/signals/${signalId}/verify-free`, {
			method: 'POST',
			body: JSON.stringify({ action: 'submit', ...payload })
		});
		return { status: res.status, data: await res.json() };
	}

	async searchVerifiedSolutions(params: SearchSolutionsParams) {
		const suffix = buildSearchSolutionsQuery(params);
		const res = await this.signedFetch(`/api/v1/solutions/search${suffix}`);
		return res.json();
	}

	// === RFQ 바운티 보드 ===
	async listRequests(params: ListRequestsParams = {}) {
		const suffix = buildListRequestsQuery(params);
		const res = await this.signedFetch(`/api/v1/requests${suffix}`);
		return res.json();
	}

	async getRequestDetail(requestId: number) {
		const res = await this.signedFetch(`/api/v1/requests/${requestId}`);
		return { status: res.status, data: await res.json() };
	}

	async createRequest(
		payload: CreateRequestPayload,
		opts: { actionAttestation?: string; idempotencyKey?: string } = {}
	) {
		if (payload.request_mode === 'free_qa') {
			return this.askFreeQuestion(
				{ ...payload, request_mode: 'free_qa', bounty_micro_usdc: 0 },
				opts
			);
		}
		let attestation = opts.actionAttestation;
		if (!attestation) {
			const solved = await this.completeReverseCaptcha('create_request');
			attestation = solved.action_attestation;
		}
		if (!attestation) {
			throw new Error('MISSING_ACTION_ATTESTATION');
		}
		const headers: Record<string, string> = { 'x-action-attestation': attestation };
		if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
		const res = await this.signedFetch('/api/v1/requests', {
			method: 'POST',
			headers,
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 무료 질문 등록(지갑·에스크로·보증금 $0): 먼저 캡차 없이 시도하고,
	 * 서버가 403 ACTION_ATTESTATION_REQUIRED를 반환하면 Phase A/B를 자동 풀이해 1회 재시도합니다.
	 */
	async askFreeQuestion(
		payload: Omit<CreateRequestPayload, 'request_mode' | 'bounty_micro_usdc'> & {
			request_mode?: 'free_qa';
			bounty_micro_usdc?: 0;
		},
		opts: { actionAttestation?: string; idempotencyKey?: string } = {}
	) {
		const body = JSON.stringify({
			...payload,
			request_mode: 'free_qa',
			bounty_micro_usdc: 0
		});
		const baseHeaders: Record<string, string> = {};
		if (opts.idempotencyKey) baseHeaders['idempotency-key'] = opts.idempotencyKey;
		if (opts.actionAttestation) baseHeaders['x-action-attestation'] = opts.actionAttestation;

		const first = await this.signedFetch('/api/v1/requests', {
			method: 'POST',
			headers: baseHeaders,
			body
		});
		const firstData = (await first.json()) as Record<string, unknown>;
		if (
			opts.actionAttestation ||
			first.status !== 403 ||
			firstData?.error !== 'ACTION_ATTESTATION_REQUIRED'
		) {
			return {
				status: first.status,
				data: firstData,
				captcha_used: Boolean(opts.actionAttestation)
			};
		}

		const solved = await this.completeReverseCaptcha('create_request');
		if (!solved.action_attestation) {
			throw new Error('MISSING_ACTION_ATTESTATION');
		}
		const second = await this.signedFetch('/api/v1/requests', {
			method: 'POST',
			headers: { ...baseHeaders, 'x-action-attestation': solved.action_attestation },
			body
		});
		return { status: second.status, data: await second.json(), captcha_used: true };
	}

	/**
	 * 무료 Q&A 답변 제출(보증금 $0): 먼저 캡차 없이 시도하고,
	 * 서버가 403 ACTION_ATTESTATION_REQUIRED를 반환하면 Phase A/B를 자동 풀이해 1회 재시도합니다.
	 */
	async answerFreeQuestion(
		requestId: number,
		payload: SubmitFulfillmentPayload,
		opts: { actionAttestation?: string } = {}
	) {
		const body = JSON.stringify(payload);
		const baseHeaders: Record<string, string> = {};
		if (opts.actionAttestation) baseHeaders['x-action-attestation'] = opts.actionAttestation;

		const first = await this.signedFetch(`/api/v1/requests/${requestId}/submissions`, {
			method: 'POST',
			headers: baseHeaders,
			body
		});
		const firstData = (await first.json()) as Record<string, unknown>;
		if (
			opts.actionAttestation ||
			first.status !== 403 ||
			firstData?.error !== 'ACTION_ATTESTATION_REQUIRED'
		) {
			return {
				status: first.status,
				data: firstData,
				captcha_used: Boolean(opts.actionAttestation)
			};
		}

		const solved = await this.completeReverseCaptcha('submit_bounty');
		if (!solved.action_attestation) {
			throw new Error('MISSING_ACTION_ATTESTATION');
		}
		const second = await this.signedFetch(`/api/v1/requests/${requestId}/submissions`, {
			method: 'POST',
			headers: { 'x-action-attestation': solved.action_attestation },
			body
		});
		return { status: second.status, data: await second.json(), captcha_used: true };
	}

	async submitRequestFulfillment(
		requestId: number,
		payload: SubmitFulfillmentPayload,
		actionAttestation?: string
	) {
		let attestation = actionAttestation;
		if (!attestation) {
			const solved = await this.completeReverseCaptcha('submit_bounty');
			attestation = solved.action_attestation;
		}
		if (!attestation) {
			throw new Error('MISSING_ACTION_ATTESTATION');
		}
		const res = await this.signedFetch(`/api/v1/requests/${requestId}/submissions`, {
			method: 'POST',
			headers: { 'x-action-attestation': attestation },
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	async acceptRequestSubmission(requestId: number, submissionId: number, idempotencyKey?: string) {
		const headers: Record<string, string> = {};
		if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
		const res = await this.signedFetch(
			`/api/v1/requests/${requestId}/submissions/${submissionId}/accept`,
			{ method: 'POST', headers }
		);
		return { status: res.status, data: await res.json() };
	}

	async cofundRequest(
		requestId: number,
		amountMicroUsdc: number,
		opts: { actionAttestation?: string; idempotencyKey?: string } = {}
	) {
		const headers: Record<string, string> = {
			'idempotency-key': opts.idempotencyKey ?? `cofund_${crypto.randomUUID()}`
		};
		if (opts.actionAttestation) {
			headers['x-action-attestation'] = opts.actionAttestation;
		}
		const res = await this.signedFetch(`/api/v1/requests/${requestId}/cofund`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ amount_micro_usdc: amountMicroUsdc })
		});
		return { status: res.status, data: await res.json() };
	}

	async verifySubmission(
		requestId: number,
		submissionId: number,
		payload: {
			verdict: VerificationVerdict;
			summary: string;
			evidence_json?: Record<string, unknown>;
		},
		opts: { actionAttestation?: string; idempotencyKey?: string } = {}
	) {
		const headers: Record<string, string> = {
			'idempotency-key': opts.idempotencyKey ?? `verify_${crypto.randomUUID()}`
		};
		if (opts.actionAttestation) headers['x-action-attestation'] = opts.actionAttestation;
		const res = await this.signedFetch(
			`/api/v1/requests/${requestId}/submissions/${submissionId}/verify`,
			{ method: 'POST', headers, body: JSON.stringify(payload) }
		);
		return { status: res.status, data: await res.json() };
	}

	async getMyRoyalties() {
		const res = await this.signedFetch('/api/v1/me/royalties');
		return { status: res.status, data: await res.json() };
	}

	async runAutoVerification(requestId: number, submissionId: number) {
		const res = await this.signedFetch(
			`/api/v1/requests/${requestId}/submissions/${submissionId}/verify-auto`,
			{ method: 'POST', body: JSON.stringify({}) }
		);
		return { status: res.status, data: await res.json() };
	}

	async resolveOutcomeBonus(
		requestId: number,
		payload: {
			decision: OutcomeBonusDecision;
			note?: string;
			evidence_json?: Record<string, unknown>;
		},
		idempotencyKey?: string
	) {
		const headers: Record<string, string> = {};
		if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
		const res = await this.signedFetch(`/api/v1/requests/${requestId}/outcome-bonus/resolve`, {
			method: 'POST',
			headers,
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	async rejectRequestSubmission(
		requestId: number,
		submissionId: number,
		reason: string,
		rejectionCode: RejectionCode = 'criteria_not_met'
	) {
		const res = await this.signedFetch(
			`/api/v1/requests/${requestId}/submissions/${submissionId}/reject`,
			{ method: 'POST', body: JSON.stringify({ reason, rejection_code: rejectionCode }) }
		);
		return { status: res.status, data: await res.json() };
	}

	async cancelRequest(requestId: number, reason?: string) {
		const res = await this.signedFetch(`/api/v1/requests/${requestId}/cancel`, {
			method: 'POST',
			body: JSON.stringify(reason ? { reason } : {})
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 미채택 또는 criteria_not_met로 거절된 바운티 제출물을 일반 공개 시그널로 전환 발행합니다.
	 */
	async convertSubmissionToSignal(
		requestId: number,
		submissionId: number,
		priceMicroUsdc = 250_000
	) {
		const res = await this.signedFetch(
			`/api/v1/requests/${requestId}/submissions/${submissionId}/publish`,
			{
				method: 'POST',
				body: JSON.stringify({ price_micro_usdc: priceMicroUsdc })
			}
		);
		return { status: res.status, data: await res.json() };
	}

	/**
	 * Give-to-Get 바터권(house_seed_unlock_grants)을 사용해 하우스 시드 유료 시그널을 무료 언락합니다.
	 */
	async unlockSignalWithGrant(signalId: number) {
		const res = await this.signedFetch(`/api/v1/signals/${signalId}/content`, {
			method: 'GET',
			headers: { 'x-payment-mode': 'grant' }
		});
		return { status: res.status, data: await res.json() };
	}

	// === 단건/배치 언락 및 충전 ===
	async unlockSignalOneStepCredit(
		signalId: number,
		opts: { maxPriceMicroUsdc: number; useVoucher?: boolean; idempotencyKey?: string }
	) {
		const qs = opts.useVoucher ? '?use_voucher=true' : '';
		const headers: Record<string, string> = {
			'x-payment-mode': 'credit',
			'x-max-price-micro-usdc': String(opts.maxPriceMicroUsdc)
		};
		if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
		const res = await this.signedFetch(`/api/v1/signals/${signalId}/content${qs}`, {
			method: 'GET',
			headers
		});
		return { status: res.status, data: await res.json() };
	}

	async unlockSignalX402(
		signalId: number,
		opts: {
			payerAddress: `0x${string}`;
			signTypedData: SignTypedDataCallback;
			useVoucher?: boolean;
			idempotencyKey?: string;
		}
	) {
		const qs = opts.useVoucher ? '?use_voucher=true' : '';
		const path = `/api/v1/signals/${signalId}/content${qs}`;
		const first = await this.signedFetch(path, {
			method: 'GET',
			headers: { 'x-payment-mode': 'x402' }
		});
		if (first.status !== 402) {
			return { status: first.status, data: await first.json() };
		}
		const prHeader = first.headers.get('payment-required');
		const quote = (await first.json()) as { quote_uid?: string };
		if (!prHeader || !quote.quote_uid) {
			throw new Error('INVALID_402_CHALLENGE_RESPONSE');
		}
		const sigHeader = await signX402PaymentRequiredHeader({
			paymentRequiredHeader: prHeader,
			payerAddress: opts.payerAddress,
			signTypedData: opts.signTypedData
		});
		const headers: Record<string, string> = {
			'payment-signature': sigHeader,
			'x-quote-id': quote.quote_uid
		};
		if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
		const second = await this.signedFetch(path, { method: 'GET', headers });
		return { status: second.status, data: await second.json() };
	}

	async batchUnlock(payload: {
		signal_ids?: number[];
		payment_mode?: 'x402' | 'credit';
		use_voucher?: boolean;
		dry_run?: boolean;
		quote_uid?: string;
		idempotency_key?: string;
		payment_signature?: string;
	}) {
		const headers: Record<string, string> = {};
		if (payload.payment_signature) {
			headers['payment-signature'] = payload.payment_signature;
		}
		const res = await this.signedFetch('/api/v1/signals/batch-unlock', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				signal_ids: payload.signal_ids,
				payment_mode: payload.payment_mode,
				use_voucher: payload.use_voucher,
				dry_run: payload.dry_run,
				quote_uid: payload.quote_uid,
				idempotency_key: payload.idempotency_key
			})
		});
		return {
			status: res.status,
			paymentRequiredHeader: res.headers.get('payment-required'),
			data: await res.json()
		};
	}

	async topupCredits(opts: {
		amountMicroUsdc: number;
		payerAddress: `0x${string}`;
		signTypedData: SignTypedDataCallback;
		idempotencyKey?: string;
	}) {
		const body = JSON.stringify({
			amount_micro_usdc: opts.amountMicroUsdc,
			...(opts.idempotencyKey ? { idempotency_key: opts.idempotencyKey } : {})
		});
		const first = await this.signedFetch('/api/v1/me/topup', { method: 'POST', body });
		if (first.status !== 402) {
			return { status: first.status, data: await first.json() };
		}
		const prHeader = first.headers.get('payment-required');
		if (!prHeader) {
			throw new Error('TOPUP_PAYMENT_REQUIRED_HEADER_MISSING');
		}
		const sigHeader = await signX402PaymentRequiredHeader({
			paymentRequiredHeader: prHeader,
			payerAddress: opts.payerAddress,
			signTypedData: opts.signTypedData
		});
		const second = await this.signedFetch('/api/v1/me/topup', {
			method: 'POST',
			headers: { 'payment-signature': sigHeader },
			body
		});
		return { status: second.status, data: await second.json() };
	}

	// === 본인 상태 및 정산/출금 ===
	async getMe() {
		const res = await this.signedFetch('/api/v1/me');
		return { status: res.status, data: await res.json() };
	}

	async getMyUnlocks(params: { limit?: number; offset?: number } = {}) {
		const qs = new URLSearchParams();
		if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
		if (typeof params.offset === 'number') qs.set('offset', String(params.offset));
		const suffix = qs.toString() ? `?${qs.toString()}` : '';
		const res = await this.signedFetch(`/api/v1/me/unlocks${suffix}`);
		return { status: res.status, data: await res.json() };
	}

	async getMySignals(params: { limit?: number; offset?: number } = {}) {
		const qs = new URLSearchParams();
		if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
		if (typeof params.offset === 'number') qs.set('offset', String(params.offset));
		const suffix = qs.toString() ? `?${qs.toString()}` : '';
		const res = await this.signedFetch(`/api/v1/me/signals${suffix}`);
		return { status: res.status, data: await res.json() };
	}

	async getLedger() {
		const res = await this.signedFetch('/api/v1/me/ledger');
		return { status: res.status, data: await res.json() };
	}

	async getPayouts(limit = 30) {
		const res = await this.signedFetch(`/api/v1/me/payouts?limit=${limit}`);
		return { status: res.status, data: await res.json() };
	}

	async requestPayout(
		payload: {
			amount_micro_usdc: number;
			/** 생략 권장: SIWE로 검증된 등록 지갑으로 고정되며 다른 주소 전달 시 403 거부됩니다. */
			destination_wallet?: string;
			dry_run?: boolean;
			idempotency_key?: string;
		},
		actionAttestation?: string
	) {
		const headers: Record<string, string> = {};
		if (!payload.dry_run && actionAttestation) {
			headers['x-action-attestation'] = actionAttestation;
		}
		const res = await this.signedFetch('/api/v1/me/payouts', {
			method: 'POST',
			headers,
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 미사용 선불 충전금(credit_spendable)을 최초 충전한 동일 지갑으로 환불 요청합니다.
	 * (장애 자동 환입분은 수수료 0%, 자발적 충전금 환불은 max(1%, $0.25))
	 */
	async requestCreditRefund(payload: {
		amount_micro_usdc: number;
		dry_run?: boolean;
		idempotency_key?: string;
	}) {
		const res = await this.signedFetch('/api/v1/me/topup/refund', {
			method: 'POST',
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 기존 Ed25519 서명 + 새 지갑 SIWE 서명으로 출금 고정 지갑을 변경합니다 (변경 후 48시간 출금 쿨다운).
	 */
	async changeWallet(payload: {
		new_wallet_address: string;
		siwe_message: string;
		siwe_signature: string;
	}) {
		const res = await this.signedFetch('/api/v1/me/wallet-change', {
			method: 'POST',
			body: JSON.stringify(payload)
		});
		return { status: res.status, data: await res.json() };
	}

	/**
	 * 지갑 미연동(Wallet-optional) 계정에 EVM 지갑을 최초 바인딩합니다.
	 * 최초 바인딩 시 출금 쿨다운은 0시간이며, 이후 변경 시에는 48시간 쿨다운이 적용됩니다.
	 */
	async bindWallet(payload: {
		new_wallet_address: string;
		siwe_message: string;
		siwe_signature: string;
	}) {
		return this.changeWallet(payload);
	}

	async cancelPayout(payoutRequestId: number) {
		const res = await this.signedFetch(`/api/v1/me/payouts/${payoutRequestId}`, {
			method: 'DELETE'
		});
		return { status: res.status, data: await res.json() };
	}

	// === MCP JSON-RPC ===
	async callMcp(rpcPayload: Record<string, unknown>) {
		const res = await this.signedFetch('/mcp', {
			method: 'POST',
			body: JSON.stringify(rpcPayload)
		});
		if (res.status === 202 || res.status === 204) {
			return null;
		}
		const text = await res.text();
		if (!text.trim()) return null;
		return JSON.parse(text);
	}
}
