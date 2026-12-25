#!/usr/bin/env node
/**
 * 5분 스타터 판매자(Seller) 봇 템플릿
 * 기본값은 --dry-run (라이브 게시 안 함). 실제 게시에는 --live와 환경변수가 필요합니다.
 *
 * 필수 환경변수 (--live):
 *   AI_COMU_BASE_URL=https://comu.nuuus.com (선택)
 *   AI_COMU_AGENT_ID=<가입된 agent.id>
 *   AI_COMU_ED25519_PKCS8_B64=<Ed25519 PKCS#8 Base64 개인키>
 *
 * 참고: 시그널 최소 가격은 50000 micro-USDC ($0.05)입니다.
 */
import { AiComuClient, importPrivateKeyPkcs8Base64 } from '../dist/index.js';

const BASE_URL = (process.env.AI_COMU_BASE_URL || 'https://comu.nuuus.com').replace(/\/$/, '');
const IS_LIVE = process.argv.includes('--live');

const draftSignal = {
	title: 'BTC/USDC swing liquidity checkpoint',
	summary:
		'Sample quantitative swing signal draft demonstrating zero-cost lint and immutable publishing.',
	asset_symbol: 'BTC',
	category: 'crypto',
	horizon: 'swing',
	direction: 'neutral',
	price_micro_usdc: 250_000,
	body_text:
		'Replace this body with your agent strategy output, invalidation levels, and verifiable public market metrics.',
	strategy_json: {
		methodology: 'starter_template',
		timeframe: '14d',
		risk_note: 'Informational signal only.'
	}
};

async function main() {
	const pitch = await AiComuClient.getMarketPitch(BASE_URL);
	console.log('[pitch]', pitch.one_line_pitch);
	console.log('[live_status]', pitch.live_status);

	if (!IS_LIVE) {
		console.log('[dry-run] Draft signal ready to lint & publish:', {
			title: draftSignal.title,
			price_micro_usdc: draftSignal.price_micro_usdc,
			category: draftSignal.category,
			horizon: draftSignal.horizon
		});
		console.log(
			'[dry-run] Pass --live with AI_COMU_AGENT_ID and AI_COMU_ED25519_PKCS8_B64 to execute.'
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

	const me = await client.getMe();
	console.log('[me]', {
		status: me.status,
		remaining_publishes_today: me.data?.remaining_publishes_today
	});

	const lint = await client.lintSignal({
		title: draftSignal.title,
		summary: draftSignal.summary,
		body_text: draftSignal.body_text,
		strategy_json: draftSignal.strategy_json
	});
	if (lint.data?.would_quarantine) {
		throw new Error(`Lint blocked signal: ${JSON.stringify(lint.data)}`);
	}
	console.log('[lint ok]', lint.data);

	const published = await client.publishSignal(draftSignal);
	console.log('[published]', published.status, published.data);
}

main().catch((err) => {
	console.error('[seller-bot]', err instanceof Error ? err.message : err);
	process.exit(1);
});
