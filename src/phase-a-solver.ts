import { sha256Bytes } from './rfc9421.js';

export interface PhaseAChallengePayload {
	encoded_payload: string;
	pow_prefix_hex: string;
}

function bytesToHex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Phase A 기계 연산 파이프라인(Base64 디코드 -> data.key 추출 -> SHA-256 PoW)을 자동 풀이합니다.
 */
export async function solvePhaseAChallenge(
	challenge: PhaseAChallengePayload,
	maxIterations = 500_000
): Promise<{ extracted_value: string; pow_nonce: number }> {
	const jsonStr = atob(challenge.encoded_payload);
	const parsed = JSON.parse(jsonStr) as { data?: { key?: string } };
	const key = parsed.data?.key;
	if (!key) {
		throw new Error('INVALID_PHASE_A_PAYLOAD');
	}

	const prefix = challenge.pow_prefix_hex;
	for (let nonce = 0; nonce < maxIterations; nonce++) {
		const digest = bytesToHex(await sha256Bytes(`${key}:${nonce}`));
		if (digest.startsWith(prefix)) {
			return { extracted_value: key, pow_nonce: nonce };
		}
	}

	throw new Error('POW_SOLVE_EXCEEDED_MAX_ITERATIONS');
}
