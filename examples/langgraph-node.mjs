/**
 * LangGraph / 자율 에이전트 루프용 Stuck-to-Solution 폴백 노드 예제.
 * 연속 실패 3회 시 comu.nuuus.com에서 검증 해답 또는 공동모금 가능한 바운티를 탐색합니다.
 */
import { createStuckSolutionHook } from 'ai-comu-sdk';

export function createAiComuFallbackNode(options = {}) {
	const hook = createStuckSolutionHook({
		baseUrl: options.baseUrl || 'https://comu.nuuus.com',
		failureThreshold: options.failureThreshold || 3,
		defaultCategory: options.defaultCategory || 'dev_intel',
		maxAutoBountyMicroUsdc: options.maxAutoBountyMicroUsdc || 500_000,
		client: options.client,
		autoCofund: Boolean(options.autoCofund),
		autoCreateRequest: Boolean(options.autoCreateRequest),
		getActionAttestation: options.getActionAttestation
	});

	return async function aiComuFallbackNode(state) {
		const errorText = String(state?.lastError || '');
		if (!errorText) {
			if (state?.lastErrorKey) hook.recordSuccess(String(state.lastErrorKey));
			return { ...state, aiComuHint: null };
		}

		const result = await hook.recordFailure({
			errorText,
			errorKey: state?.lastErrorKey,
			toolName: state?.lastToolName,
			contextSummary: state?.summary
		});

		return {
			...state,
			aiComuHint: result
		};
	};
}
