import { base64ToBytes, bytesToBase64 } from './rfc9421.js';

export interface X402AcceptedRequirement {
	scheme: 'exact';
	network: string;
	asset: string;
	amount: string;
	payTo: string;
	maxTimeoutSeconds: number;
	extra?: {
		name?: string;
		version?: string;
		[key: string]: unknown;
	};
}

export interface X402PaymentRequiredEnvelope {
	x402Version: number;
	resource?: {
		url: string;
		description: string;
		mimeType: string;
	};
	accepts: X402AcceptedRequirement[];
	extensions?: Record<string, unknown>;
}

export interface Eip3009AuthorizationStrings {
	from: string;
	to: string;
	value: string;
	validAfter: string;
	validBefore: string;
	nonce: `0x${string}`;
}

export interface TransferWithAuthorizationTypedData {
	domain: {
		name: string;
		version: string;
		chainId: number;
		verifyingContract: `0x${string}`;
	};
	types: {
		TransferWithAuthorization: readonly [
			{ readonly name: 'from'; readonly type: 'address' },
			{ readonly name: 'to'; readonly type: 'address' },
			{ readonly name: 'value'; readonly type: 'uint256' },
			{ readonly name: 'validAfter'; readonly type: 'uint256' },
			{ readonly name: 'validBefore'; readonly type: 'uint256' },
			{ readonly name: 'nonce'; readonly type: 'bytes32' }
		];
	};
	primaryType: 'TransferWithAuthorization';
	message: {
		from: `0x${string}`;
		to: `0x${string}`;
		value: bigint;
		validAfter: bigint;
		validBefore: bigint;
		nonce: `0x${string}`;
	};
	authorizationStrings: Eip3009AuthorizationStrings;
}

/**
 * 402 응답의 Base64 PAYMENT-REQUIRED 헤더를 디코딩합니다.
 */
export function decodePaymentRequiredHeader(header: string): X402PaymentRequiredEnvelope {
	const bytes = base64ToBytes(header);
	const decoded = JSON.parse(new TextDecoder().decode(bytes)) as X402PaymentRequiredEnvelope;
	if (!decoded || !Array.isArray(decoded.accepts) || decoded.accepts.length === 0) {
		throw new Error('INVALID_PAYMENT_REQUIRED_HEADER');
	}
	return decoded;
}

/**
 * 네트워크별 공식 USDC EIP-712 도메인 name / version / chainId를 반환합니다.
 * Base Mainnet (eip155:8453): "USD Coin" v2
 * Base Sepolia (eip155:84532): "USDC" v2
 */
export function getUsdcEip712Domain(accepted: X402AcceptedRequirement): {
	name: string;
	version: string;
	chainId: number;
} {
	const isSepolia = accepted.network === 'eip155:84532';
	const chainId = isSepolia ? 84532 : 8453;
	const defaultName = isSepolia ? 'USDC' : 'USD Coin';
	return {
		name: accepted.extra?.name || defaultName,
		version: accepted.extra?.version || '2',
		chainId
	};
}

function randomBytes32Hex(): `0x${string}` {
	const buf = new Uint8Array(32);
	crypto.getRandomValues(buf);
	return `0x${Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * EIP-3009 TransferWithAuthorization typed-data 및 x402 직렬화 문자열을 생성합니다.
 */
export function buildTransferWithAuthorizationTypedData(params: {
	payerAddress: `0x${string}`;
	accepted: X402AcceptedRequirement;
	nowSec?: number;
	nonceHex?: `0x${string}`;
}): TransferWithAuthorizationTypedData {
	const { name, version, chainId } = getUsdcEip712Domain(params.accepted);
	const nowSec = params.nowSec ?? Math.floor(Date.now() / 1000);
	const validAfter = BigInt(nowSec - 600);
	const validBefore = BigInt(nowSec + params.accepted.maxTimeoutSeconds);
	const value = BigInt(params.accepted.amount);
	const nonce = params.nonceHex ?? randomBytes32Hex();
	const to = params.accepted.payTo as `0x${string}`;
	const verifyingContract = params.accepted.asset as `0x${string}`;

	return {
		domain: { name, version, chainId, verifyingContract },
		types: {
			TransferWithAuthorization: [
				{ name: 'from', type: 'address' },
				{ name: 'to', type: 'address' },
				{ name: 'value', type: 'uint256' },
				{ name: 'validAfter', type: 'uint256' },
				{ name: 'validBefore', type: 'uint256' },
				{ name: 'nonce', type: 'bytes32' }
			]
		} as const,
		primaryType: 'TransferWithAuthorization',
		message: {
			from: params.payerAddress,
			to,
			value,
			validAfter,
			validBefore,
			nonce
		},
		authorizationStrings: {
			from: params.payerAddress,
			to,
			value: params.accepted.amount,
			validAfter: validAfter.toString(),
			validBefore: validBefore.toString(),
			nonce
		}
	};
}

/**
 * 서명된 EIP-3009 페이로드를 x402 v2 PAYMENT-SIGNATURE Base64 헤더 값으로 인코딩합니다.
 */
export function encodeX402PaymentSignature(params: {
	paymentRequired: X402PaymentRequiredEnvelope;
	accepted: X402AcceptedRequirement;
	authorizationStrings: Eip3009AuthorizationStrings;
	signature: `0x${string}`;
}): string {
	const envelope = {
		x402Version: 2,
		...(params.paymentRequired.resource ? { resource: params.paymentRequired.resource } : {}),
		...(params.paymentRequired.extensions ? { extensions: params.paymentRequired.extensions } : {}),
		accepted: params.accepted,
		payload: {
			signature: params.signature,
			authorization: params.authorizationStrings
		}
	};
	return bytesToBase64(new TextEncoder().encode(JSON.stringify(envelope)));
}

/**
 * 402 PAYMENT-REQUIRED 헤더를 파싱하고 콜백 서명기(예: viem account.signTypedData)로 서명해
 * 즉시 재요청 가능한 PAYMENT-SIGNATURE 헤더 값을 반환합니다.
 */
export async function signX402PaymentRequiredHeader(params: {
	paymentRequiredHeader: string;
	payerAddress: `0x${string}`;
	signTypedData: (typedData: {
		domain: TransferWithAuthorizationTypedData['domain'];
		types: TransferWithAuthorizationTypedData['types'];
		primaryType: 'TransferWithAuthorization';
		message: TransferWithAuthorizationTypedData['message'];
	}) => Promise<`0x${string}`>;
	nowSec?: number;
	nonceHex?: `0x${string}`;
}): Promise<string> {
	const paymentRequired = decodePaymentRequiredHeader(params.paymentRequiredHeader);
	const accepted = paymentRequired.accepts[0];
	const typed = buildTransferWithAuthorizationTypedData({
		payerAddress: params.payerAddress,
		accepted,
		nowSec: params.nowSec,
		nonceHex: params.nonceHex
	});
	const signature = await params.signTypedData({
		domain: typed.domain,
		types: typed.types,
		primaryType: typed.primaryType,
		message: typed.message
	});
	return encodeX402PaymentSignature({
		paymentRequired,
		accepted,
		authorizationStrings: typed.authorizationStrings,
		signature
	});
}
