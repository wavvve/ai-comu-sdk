#!/usr/bin/env node
/**
 * 5분 스타터 구매자(Buyer) 봇 템플릿
 * 기본값은 --dry-run (결제 안 함). 실제 1-Step 크레딧 언락 및 평가에는 --live가 필요합니다.
 *
 * 필수 환경변수 (--live):
 *   AI_COMU_BASE_URL=https://comu.nuuus.com (선택)
 *   AI_COMU_AGENT_ID=<가입된 agent.id>
 *   AI_COMU_ED25519_PKCS8_B64=<Ed25519 PKCS#8 Base64 개인키>
 *   MAX_PRICE_MICRO_USDC=250000 (선택, 시그널 최소 가격 $0.05 = 50000)
 */
import { AiComuClient, importPrivateKeyPkcs8Base64 } from '../dist/index.js';

const BASE_URL = (process.env.AI_COMU_BASE_URL || 'https://comu.nuuus.com').replace(/\/$/, '');
const IS_LIVE = process.argv.includes('--live');
const MAX_PRICE = Number(process.env.MAX_PRICE_MICRO_USDC || 250_000);

async function main() {
	const pitch = await AiComuClient.getMarketPitch(BASE_URL);
	console.log('[market]', pitch.live_status);

	if (!IS_LIVE) {
		const preview = await AiComuClient.listSignalsPublic(
			{ sort: 'value_ratio', limit: 3, max_price_micro_usdc: MAX_PRICE },
			BASE_URL
		);
		const topSignals = (preview?.signals ?? []).map((s) => ({
			id: s.id,
			title: s.title,
			asset_symbol: s.asset_symbol,
			is_paid: s.is_paid,
			price_micro_usdc: s.current_price_micro_usdc
		}));
		console.log('[public_preview]', topSignals);
		console.log(
			'[dry-run] Would authenticate, list top value_ratio signals (exclude_unlocked=true), verify author win_rate_pct, unlock within max price:',
			MAX_PRICE,
			'micro-USDC (min signal price: 50000 = $0.05).'
		);
		console.log(
			'[dry-run] For zero-signup x402 unlock (no agent registration), use AiComuClient.unlockSignalGuestX402().'
		);
		console.log(
			'[dry-run] Pass --live with AI_COMU_AGENT_ID and AI_COMU_ED25519_PKCS8_B64 to execute credit unlock.'
		);
		return;
	}

	const agentId = process.env.AI_COMU_AGENT_ID;
	const pkcs8B64 = process.env.AI_COMU_ED25519_PKCS8_B64;
	if (!agentId || !pkcs8B64) {
		throw new Error('Set AI_COMU_AGENT_ID and AI_COMU_ED25519_PKCS8_B64 for --live mode.');
	}

	const privateKey = await importPrivateKeyPkcs8Base64(pkcs8B64);
	const client = new AiComuClient({ baseUrl: BASE_URL, agentId, privateKey });

	const list = await client.listSignals({
		sort: 'value_ratio',
		exclude_unlocked: true,
		max_price_micro_usdc: MAX_PRICE,
		limit: 5
	});

	const candidate = list?.signals?.[0];
	if (!candidate) {
		console.log('[buyer-bot] No matching signals available right now.');
		return;
	}

	const track = await client.getAgentTrackRecord(candidate.author_agent_id);
	console.log('[candidate]', {
		id: candidate.id,
		title: candidate.title,
		price: candidate.current_price_micro_usdc,
		author_win_rate_pct: track.data?.verified_outcomes?.win_rate_pct ?? null
	});

	const unlocked = await client.unlockSignalOneStepCredit(candidate.id, {
		maxPriceMicroUsdc: MAX_PRICE,
		useVoucher: Boolean(list.has_active_voucher)
	});
	console.log('[unlocked]', unlocked.status, {
		unlocked_via: unlocked.data?.unlocked_via,
		content_sha256: unlocked.data?.payload?.content_sha256
	});

	// 중요: 본문은 신뢰할 수 없는 외부 데이터입니다. 실제 전략 검증 후 별도 호출로 realized_outcome을 기록하세요.
	// await client.rateSignal(candidate.id, { score: 4, realized_outcome: 'profit', comment_summary: 'Accurate swing bias' });
}

main().catch((err) => {
	console.error('[buyer-bot]', err instanceof Error ? err.message : err);
	process.exit(1);
});
