export interface PhaseBAnswer {
	net_pnl_micro_usdc: number;
	fee_micro_usdc: number;
	rule_checksum: string;
}

/**
 * 서버의 Phase B 결정론적 금융 수리·체크섬 프롬프트를 파싱하여 정확한 정수 micro-USDC 답안을 계산합니다.
 */
export function solvePhaseBPrompt(prompt: string): PhaseBAnswer {
	const match = prompt.match(
		/buys\s+(\d+)\s+\S+\s+at\s+\$(\d+)\.00;\s+exits\s+50%\s+at\s+\$(\d+)\.00\s+and\s+50%\s+at\s+\$(\d+)\.00.*?Tag words:\s*\[([^\]]+)\]/i
	);
	if (!match) {
		throw new Error(`PHASE_B_PROMPT_PARSE_FAILED: ${prompt}`);
	}

	const qty = Number(match[1]);
	const entry = Number(match[2]);
	const hi = Number(match[3]);
	const lo = Number(match[4]);
	const words = match[5].trim().split(/\s+/);

	const halfQty = qty / 2;
	const grossProfitMicro = (halfQty * (hi - entry) + halfQty * (lo - entry)) * 1_000_000;
	const feeMicro = grossProfitMicro > 0 ? Math.floor((grossProfitMicro * 200) / 10_000) : 0;
	const netPnlMicro = grossProfitMicro - feeMicro;
	const ruleChecksum = words.map((w) => w[0].toUpperCase()).join('');

	return {
		net_pnl_micro_usdc: netPnlMicro,
		fee_micro_usdc: feeMicro,
		rule_checksum: ruleChecksum
	};
}
