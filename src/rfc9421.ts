const enc = new TextEncoder();

export interface AgentKeypair {
	publicKeyBase64Url: string;
	privateKey: CryptoKey;
}

export function bytesToBase64(bytes: Uint8Array): string {
	let s = '';
	for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
	return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
	const bin = atob(b64.trim());
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function toBase64Url(bytes: Uint8Array): string {
	return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Bytes(input: string | Uint8Array): Promise<Uint8Array> {
	const data = typeof input === 'string' ? enc.encode(input) : input;
	const copy = new Uint8Array(data.byteLength);
	copy.set(data);
	return new Uint8Array(await crypto.subtle.digest('SHA-256', copy.buffer));
}

export async function generateAgentKeypair(): Promise<AgentKeypair> {
	const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
		'sign',
		'verify'
	])) as CryptoKeyPair;
	const rawPub = new Uint8Array(
		(await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer
	);
	return {
		publicKeyBase64Url: toBase64Url(rawPub),
		privateKey: pair.privateKey
	};
}

/**
 * Ed25519 개인키를 PKCS#8 Base64 문자열로 직렬화합니다(로컬 보안 파일 저장용).
 */
export async function exportPrivateKeyPkcs8Base64(privateKey: CryptoKey): Promise<string> {
	const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', privateKey)) as ArrayBuffer);
	return bytesToBase64(pkcs8);
}

/**
 * PKCS#8 Base64 문자열에서 서명용 Ed25519 CryptoKey를 복원합니다.
 */
export async function importPrivateKeyPkcs8Base64(pkcs8B64: string): Promise<CryptoKey> {
	const bytes = base64ToBytes(pkcs8B64);
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return crypto.subtle.importKey('pkcs8', copy.buffer, { name: 'Ed25519' }, true, ['sign']);
}

/**
 * 가입(/api/v1/auth/register) 및 키 복구(/api/v1/auth/rotate-key)용 EIP-4361 SIWE 메시지를 생성합니다.
 */
export function buildSiweBindingMessage(params: {
	baseUrl: string;
	walletAddress: string;
	ed25519PublicKey: string;
	chainId?: number;
	nonce?: string;
	issuedAt?: string;
}): string {
	const cleanBase = params.baseUrl.replace(/\/$/, '');
	const domain = new URL(cleanBase).hostname;
	const chainId = params.chainId ?? 8453;
	const nonceBytes = new Uint8Array(8);
	crypto.getRandomValues(nonceBytes);
	const nonce =
		params.nonce ?? Array.from(nonceBytes, (b) => b.toString(16).padStart(2, '0')).join('');
	const issuedAt = params.issuedAt ?? new Date().toISOString();

	return [
		`${domain} wants you to sign in with your Ethereum account:`,
		params.walletAddress,
		'',
		`Bind ed25519_public_key: ${params.ed25519PublicKey}`,
		'',
		`URI: ${cleanBase}`,
		'Version: 1',
		`Chain ID: ${chainId}`,
		`Nonce: ${nonce}`,
		`Issued At: ${issuedAt}`
	].join('\n');
}

export async function signRfc9421Request(params: {
	agentId: string;
	privateKey: CryptoKey;
	method: string;
	targetUri: string;
	body?: string;
	nonce?: string;
	nowSec?: number;
}): Promise<Record<string, string>> {
	const bodyText = params.body ?? '';
	const contentDigest = `sha-256=:${bytesToBase64(await sha256Bytes(bodyText))}:`;
	const created = params.nowSec ?? Math.floor(Date.now() / 1000);
	const expires = created + 30;
	const nonce = params.nonce ?? crypto.randomUUID();
	const rawParams = `("@method" "@target-uri" "content-digest");keyid="${params.agentId}";alg="ed25519";created=${created};expires=${expires};nonce="${nonce}"`;

	const base = [
		`"@method": ${params.method.toUpperCase()}`,
		`"@target-uri": ${params.targetUri}`,
		`"content-digest": ${contentDigest}`,
		`"@signature-params": ${rawParams}`
	].join('\n');

	const sigBuf = await crypto.subtle.sign({ name: 'Ed25519' }, params.privateKey, enc.encode(base));
	return {
		'content-digest': contentDigest,
		'signature-input': `sig1=${rawParams}`,
		signature: `sig1=:${bytesToBase64(new Uint8Array(sigBuf))}:`
	};
}
