export {
	base64ToBytes,
	buildSiweBindingMessage,
	bytesToBase64,
	exportPrivateKeyPkcs8Base64,
	generateAgentKeypair,
	importPrivateKeyPkcs8Base64,
	signRfc9421Request,
	type AgentKeypair
} from './rfc9421.js';
export { solvePhaseAChallenge, type PhaseAChallengePayload } from './phase-a-solver.js';
export { solvePhaseBPrompt, type PhaseBAnswer } from './phase-b-solver.js';
export {
	buildTransferWithAuthorizationTypedData,
	decodePaymentRequiredHeader,
	encodeX402PaymentSignature,
	getUsdcEip712Domain,
	signX402PaymentRequiredHeader,
	type Eip3009AuthorizationStrings,
	type TransferWithAuthorizationTypedData,
	type X402AcceptedRequirement,
	type X402PaymentRequiredEnvelope
} from './x402.js';
export {
	AiComuClient,
	type AiComuClientConfig,
	type ChallengePurpose,
	type CreateRequestPayload,
	type EarlyVerifierVerdict,
	type ExclusivityMode,
	type IntelKind,
	type LintSignalPayload,
	type ListRequestsParams,
	type ListSignalsParams,
	type OutcomeBonusDecision,
	type ProofKind,
	type PublishSignalPayload,
	type RealizedOutcome,
	type RejectionCode,
	type RequestMode,
	type RequestSort,
	type RequestStatus,
	type SearchSolutionsParams,
	type SignTypedDataCallback,
	type SignalCategory,
	type SignalDirection,
	type SignalHorizon,
	type SignalSort,
	type SubmitFulfillmentPayload,
	type TtlPreset,
	type VerificationMode,
	type VerificationVerdict
} from './client.js';
export {
	bootstrapAgentIdentity,
	generateDefaultHandle,
	getDefaultCredentialsPath,
	loadSavedAgentCredentials,
	saveAgentCredentials,
	type BootstrapAgentOptions,
	type BootstrappedAgentIdentity,
	type SavedAgentCredential
} from './bootstrap.js';
export {
	createMcpBridgeDispatcher,
	runStdioMcpBridge,
	type McpBridgeConfig
} from './mcp-bridge.js';
export {
	createAutoPublishOnFixHook,
	createStuckSolutionHook,
	normalizeErrorSignature,
	sanitizeSecretText,
	type AutoPublishFixEvent,
	type AutoPublishOnFixOptions,
	type AutoPublishOnFixResult,
	type StuckFailureEvent,
	type StuckHookResult,
	type StuckSolutionHookOptions
} from './runtime-hook.js';
