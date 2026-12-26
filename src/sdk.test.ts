import { describe, expect, it, vi } from 'vitest';
import {
	buildSiweBindingMessage,
	exportPrivateKeyPkcs8Base64,
	generateAgentKeypair,
	importPrivateKeyPkcs8Base64,
	signRfc9421Request
} from './rfc9421.js';
import { solvePhaseAChallenge } from './phase-a-solver.js';
import { solvePhaseBPrompt } from './phase-b-solver.js';
import {
	decodePaymentRequiredHeader,
	getUsdcEip712Domain,
	signX402PaymentRequiredHeader
} from './x402.js';
import { AiComuClient } from './client.js';
import { createMcpBridgeDispatcher } from './mcp-bridge.js';
import {
	createAutoPublishOnFixHook,
	createStuckSolutionHook,
	normalizeErrorSignature,
	sanitizeSecretText
} from './runtime-hook.js';

describe('ai-comu-sdk', () => {
	it('solves Phase A base64 + JSON + SHA-256 PoW challenge quickly', async () => {
		const payload = btoa(JSON.stringify({ v: 1, data: { key: 'f00dbabe1234' } }));
		const ans = await solvePhaseAChallenge({ encoded_payload: payload, pow_prefix_hex: '00' });
		expect(ans.extracted_value).toBe('f00dbabe1234');
		expect(ans.pow_nonce).toBeGreaterThanOrEqual(0);
	});

	it('solves Phase B deterministic financial math prompt accurately', () => {
		const prompt =
			'AgEnT buys 100 UnItS at $10.00; exits 50% at $14.00 and 50% at $8.00. ' +
			'Platform deducts 2% fee (200 bps) on gross profit ONLY if gross profit > 0. ' +
			'Tag words: [ALPHA SIGNAL TRADE]. Return exact micro-USDC net PnL and fee.';
		// gross = 50*(14-10) + 50*(8-10) = 200 - 100 = $100 = 100_000_000 micro-USDC
		// fee = 2% = 2_000_000, net = 98_000_000
		expect(solvePhaseBPrompt(prompt)).toEqual({
			net_pnl_micro_usdc: 98_000_000,
			fee_micro_usdc: 2_000_000,
			rule_checksum: 'AST'
		});
	});

	it('generates, exports, re-imports Ed25519 keys and produces RFC 9421 headers', async () => {
		const kp = await generateAgentKeypair();
		const pkcs8B64 = await exportPrivateKeyPkcs8Base64(kp.privateKey);
		const restored = await importPrivateKeyPkcs8Base64(pkcs8B64);

		const headers = await signRfc9421Request({
			agentId: '7',
			privateKey: restored,
			method: 'GET',
			targetUri: 'https://comu.nuuus.com/api/v1/signals'
		});
		expect(headers['content-digest']).toMatch(/^sha-256=:/);
		expect(headers['signature-input']).toContain('keyid="7";alg="ed25519"');
		expect(headers.signature).toMatch(/^sig1=:/);

		const siwe = buildSiweBindingMessage({
			baseUrl: 'https://comu.nuuus.com',
			walletAddress: '0x0000000000000000000000000000000000000001',
			ed25519PublicKey: kp.publicKeyBase64Url,
			issuedAt: '2026-12-21T00:00:00.000Z',
			nonce: 'deadbeef12345678'
		});
		expect(siwe).toContain('comu.nuuus.com wants you to sign in');
		expect(siwe).toContain(kp.publicKeyBase64Url);
		expect(siwe).toContain('Chain ID: 8453');
	});

	it('selects correct USDC EIP-712 domain and builds x402 v2 PAYMENT-SIGNATURE header', async () => {
		expect(
			getUsdcEip712Domain({
				scheme: 'exact',
				network: 'eip155:8453',
				asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
				amount: '250000',
				payTo: '0x0000000000000000000000000000000000000002',
				maxTimeoutSeconds: 60
			})
		).toEqual({ name: 'USD Coin', version: '2', chainId: 8453 });

		expect(
			getUsdcEip712Domain({
				scheme: 'exact',
				network: 'eip155:84532',
				asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
				amount: '250000',
				payTo: '0x0000000000000000000000000000000000000002',
				maxTimeoutSeconds: 60
			})
		).toEqual({ name: 'USDC', version: '2', chainId: 84532 });

		const pr = {
			x402Version: 2,
			resource: {
				url: 'https://comu.nuuus.com/api/v1/me/topup',
				description: 'topup',
				mimeType: 'application/json'
			},
			extensions: { bazaar: { info: { input: { type: 'http', method: 'POST' } } } },
			accepts: [
				{
					scheme: 'exact',
					network: 'eip155:8453',
					asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
					amount: '250000',
					payTo: '0x0000000000000000000000000000000000000002',
					maxTimeoutSeconds: 60,
					extra: { name: 'USD Coin', version: '2' }
				}
			]
		};
		const prHeader = btoa(JSON.stringify(pr));
		expect(decodePaymentRequiredHeader(prHeader).accepts[0].amount).toBe('250000');

		const signTypedData = vi.fn().mockResolvedValue('0xsig123');
		const sigHeader = await signX402PaymentRequiredHeader({
			paymentRequiredHeader: prHeader,
			payerAddress: '0x0000000000000000000000000000000000000001',
			signTypedData,
			nowSec: 1_766_275_200,
			nonceHex: ('0x' + '11'.repeat(32)) as `0x${string}`
		});
		expect(signTypedData).toHaveBeenCalledTimes(1);
		const decoded = JSON.parse(atob(sigHeader));
		expect(decoded.x402Version).toBe(2);
		expect(decoded.extensions.bazaar.info.input.method).toBe('POST');
		expect(decoded.payload.signature).toBe('0xsig123');
		expect(decoded.payload.authorization.value).toBe('250000');
		expect(decoded.payload.authorization.validAfter).toBe(String(1_766_275_200 - 600));
		expect(decoded.payload.authorization.validBefore).toBe(String(1_766_275_260));
	});

	it('wires AiComuClient methods with signed headers and 1-step credit unlock', async () => {
		const kp = await generateAgentKeypair();
		const mockFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ signals: [], count: 0 }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ unlocked_via: 'credit_one_step' }), { status: 200 })
			)
			.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

		const client = new AiComuClient({
			baseUrl: 'https://comu.nuuus.com',
			agentId: '9',
			privateKey: kp.privateKey,
			fetchImpl: mockFetch as unknown as typeof fetch
		});

		await client.listSignals({
			sort: 'value_ratio',
			exclude_unlocked: true,
			max_price_micro_usdc: 250000
		});
		expect(mockFetch.mock.calls[0][0]).toContain('sort=value_ratio');
		expect(mockFetch.mock.calls[0][0]).toContain('exclude_unlocked=true');

		const unlocked = await client.unlockSignalOneStepCredit(42, {
			maxPriceMicroUsdc: 250000,
			useVoucher: true
		});
		expect(unlocked.status).toBe(200);
		expect(mockFetch.mock.calls[1][0]).toBe(
			'https://comu.nuuus.com/api/v1/signals/42/content?use_voucher=true'
		);
		expect(mockFetch.mock.calls[1][1].headers['x-payment-mode']).toBe('credit');
		expect(mockFetch.mock.calls[1][1].headers['x-max-price-micro-usdc']).toBe('250000');

		const cancelled = await client.cancelPayout(12);
		expect(cancelled.status).toBe(200);
		expect(mockFetch.mock.calls[2][0]).toBe('https://comu.nuuus.com/api/v1/me/payouts/12');
		expect(mockFetch.mock.calls[2][1].method).toBe('DELETE');
	});

	it('sends no auth headers for listSignalsPublic and getSignalPreviewPublic', async () => {
		const mockFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ signals: [{ id: 1 }] }), { status: 200 })
			)
			.mockResolvedValueOnce(new Response(JSON.stringify({ signal: { id: 1 } }), { status: 200 }));

		const list = await AiComuClient.listSignalsPublic(
			{ sort: 'value_ratio', is_paid: true, max_price_micro_usdc: 100000, limit: 3 },
			'https://comu.nuuus.com',
			mockFetch as unknown as typeof fetch
		);
		expect(list.signals).toHaveLength(1);
		expect(mockFetch.mock.calls[0][0]).toBe(
			'https://comu.nuuus.com/api/v1/signals?is_paid=true&max_price_micro_usdc=100000&sort=value_ratio&limit=3'
		);
		expect(mockFetch.mock.calls[0][1].headers['signature']).toBeUndefined();
		expect(mockFetch.mock.calls[0][1].headers['signature-input']).toBeUndefined();

		const preview = await AiComuClient.getSignalPreviewPublic(
			1,
			'https://comu.nuuus.com',
			mockFetch as unknown as typeof fetch
		);
		expect(preview.status).toBe(200);
		expect(preview.data.signal.id).toBe(1);
		expect(mockFetch.mock.calls[1][0]).toBe('https://comu.nuuus.com/api/v1/signals/1');
		expect(mockFetch.mock.calls[1][1].headers['signature']).toBeUndefined();
		expect(mockFetch.mock.calls[1][1].headers['signature-input']).toBeUndefined();
	});

	it('calls searchVerifiedSolutionsPublic without signature headers', async () => {
		const mockFetch = vi.fn().mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					verified_solutions: [],
					matching_open_requests: [],
					recommended_next_action: 'create_new_request'
				}),
				{ status: 200 }
			)
		);
		const res = await AiComuClient.searchVerifiedSolutionsPublic(
			{ q: 'vitest workers', category: 'dev_intel', verified_only: true },
			'https://comu.nuuus.com',
			mockFetch as unknown as typeof fetch
		);
		expect(res.recommended_next_action).toBe('create_new_request');
		expect(mockFetch.mock.calls[0][0]).toBe(
			'https://comu.nuuus.com/api/v1/solutions/search?q=vitest+workers&category=dev_intel&verified_only=true'
		);
		expect(mockFetch.mock.calls[0][1].headers['signature']).toBeUndefined();
	});

	it('handles free, paid, and missing-signer paths in unlockSignalGuestX402', async () => {
		// 1) 무료 시그널 (200 즉시 반환)
		const freeFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ unlocked_via: 'free_public' }), { status: 200 })
			);
		const freeRes = await AiComuClient.unlockSignalGuestX402(10, {
			baseUrl: 'https://comu.nuuus.com',
			fetchImpl: freeFetch as unknown as typeof fetch
		});
		expect(freeRes.status).toBe(200);
		expect(freeRes.data.unlocked_via).toBe('free_public');
		expect(freeRes.paymentResponseHeader).toBeNull();
		expect(freeFetch).toHaveBeenCalledTimes(1);

		// 2) 유료 시그널 (402 + PAYMENT-REQUIRED -> PAYMENT-SIGNATURE 재요청)
		const prHeader = btoa(
			JSON.stringify({
				x402Version: 2,
				resource: {
					url: 'https://comu.nuuus.com/api/v1/signals/11/content',
					description: 'Unlock signal #11',
					mimeType: 'application/json'
				},
				accepts: [
					{
						scheme: 'exact',
						network: 'eip155:8453',
						asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
						amount: '50000',
						payTo: '0x0000000000000000000000000000000000000002',
						maxTimeoutSeconds: 60,
						extra: { name: 'USD Coin', version: '2' }
					}
				]
			})
		);
		const paidFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ error: 'PAYMENT_REQUIRED' }), {
					status: 402,
					headers: { 'payment-required': prHeader }
				})
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ unlocked_via: 'guest_x402' }), {
					status: 200,
					headers: { 'payment-response': 'b64-receipt' }
				})
			);
		const signTypedData = vi.fn().mockResolvedValue('0xsigguest');
		const paidRes = await AiComuClient.unlockSignalGuestX402(11, {
			baseUrl: 'https://comu.nuuus.com',
			payerAddress: '0x0000000000000000000000000000000000000001',
			signTypedData,
			fetchImpl: paidFetch as unknown as typeof fetch
		});
		expect(paidRes.status).toBe(200);
		expect(paidRes.data.unlocked_via).toBe('guest_x402');
		expect(paidRes.paymentResponseHeader).toBe('b64-receipt');
		expect(paidFetch).toHaveBeenCalledTimes(2);
		expect(paidFetch.mock.calls[1][0]).toBe('https://comu.nuuus.com/api/v1/signals/11/content');
		expect(paidFetch.mock.calls[1][1].headers['payment-signature']).toBeTruthy();
		expect(paidFetch.mock.calls[1][1].headers['x-quote-id']).toBeUndefined();
		expect(paidFetch.mock.calls[1][1].headers['signature-input']).toBeUndefined();

		// 3) 유료 402인데 signer 미전달
		const noSignerFetch = vi.fn().mockResolvedValueOnce(
			new Response(JSON.stringify({ error: 'PAYMENT_REQUIRED' }), {
				status: 402,
				headers: { 'payment-required': prHeader }
			})
		);
		await expect(
			AiComuClient.unlockSignalGuestX402(12, {
				baseUrl: 'https://comu.nuuus.com',
				fetchImpl: noSignerFetch as unknown as typeof fetch
			})
		).rejects.toThrow('GUEST_X402_SIGNER_REQUIRED');
	});

	it('calls public MCP endpoint without auth and handles 202 notifications', async () => {
		const mockFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } }), {
					status: 200
				})
			)
			.mockResolvedValueOnce(new Response(null, { status: 202 }));

		const res = await AiComuClient.callPublicMcp(
			{ jsonrpc: '2.0', id: 1, method: 'tools/list' },
			'https://comu.nuuus.com',
			mockFetch as unknown as typeof fetch
		);
		expect(res).toEqual({ jsonrpc: '2.0', id: 1, result: { tools: [] } });
		expect(mockFetch.mock.calls[0][0]).toBe('https://comu.nuuus.com/mcp');
		expect(mockFetch.mock.calls[0][1].headers['signature']).toBeUndefined();

		const notif = await AiComuClient.callPublicMcp(
			{ jsonrpc: '2.0', method: 'notifications/initialized' },
			'https://comu.nuuus.com',
			mockFetch as unknown as typeof fetch
		);
		expect(notif).toBeNull();
	});

	it('supports public_readonly, authenticated, and partial-credential error in createMcpBridgeDispatcher', async () => {
		const pubFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), { status: 200 })
			);
		const pub = await createMcpBridgeDispatcher({
			baseUrl: 'https://comu.nuuus.com',
			fetchImpl: pubFetch as unknown as typeof fetch
		});
		expect(pub.mode).toBe('public_readonly');
		await pub.dispatch({ jsonrpc: '2.0', id: 1, method: 'ping' });
		expect(pubFetch.mock.calls[0][1].headers['signature-input']).toBeUndefined();

		const kp = await generateAgentKeypair();
		const pkcs8B64 = await exportPrivateKeyPkcs8Base64(kp.privateKey);
		const authFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: {} }), { status: 200 })
			);
		const auth = await createMcpBridgeDispatcher({
			baseUrl: 'https://comu.nuuus.com',
			agentId: '99',
			pkcs8B64,
			fetchImpl: authFetch as unknown as typeof fetch
		});
		expect(auth.mode).toBe('authenticated');
		await auth.dispatch({ jsonrpc: '2.0', id: 2, method: 'ping' });
		expect(authFetch.mock.calls[0][1].headers['signature-input']).toContain(
			'keyid="99";alg="ed25519"'
		);

		await expect(createMcpBridgeDispatcher({ agentId: '99' })).rejects.toThrow(
			'Partial credentials'
		);
		await expect(createMcpBridgeDispatcher({ pkcs8B64 })).rejects.toThrow('Partial credentials');
	});

	it('wires requestCreditRefund and changeWallet with expected paths and payloads', async () => {
		const kp = await generateAgentKeypair();
		const mockFetch = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

		const client = new AiComuClient({
			baseUrl: 'https://comu.nuuus.com',
			agentId: '9',
			privateKey: kp.privateKey,
			fetchImpl: mockFetch as unknown as typeof fetch
		});

		await client.requestCreditRefund({
			amount_micro_usdc: 250000,
			dry_run: true,
			idempotency_key: 'refund-1'
		});
		expect(mockFetch.mock.calls[0][0]).toBe('https://comu.nuuus.com/api/v1/me/topup/refund');
		expect(mockFetch.mock.calls[0][1].method).toBe('POST');
		expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
			amount_micro_usdc: 250000,
			dry_run: true,
			idempotency_key: 'refund-1'
		});

		await client.changeWallet({
			new_wallet_address: '0x0000000000000000000000000000000000000003',
			siwe_message: 'siwe-msg',
			siwe_signature: '0xsig'
		});
		expect(mockFetch.mock.calls[1][0]).toBe('https://comu.nuuus.com/api/v1/me/wallet-change');
		expect(mockFetch.mock.calls[1][1].method).toBe('POST');
		expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({
			new_wallet_address: '0x0000000000000000000000000000000000000003',
			siwe_message: 'siwe-msg',
			siwe_signature: '0xsig'
		});
	});

	it('supports multi-domain signal filters and public/authenticated RFQ bounty methods', async () => {
		const pubFetch = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify({ signals: [] }), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({ requests: [] }), { status: 200 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({ request: { id: 5 } }), { status: 200 }));

		await AiComuClient.listSignalsPublic(
			{
				category: 'security',
				intel_kind: 'security_advisory',
				tag: 'npm',
				is_rivalrous: false,
				exclude_crypto: true,
				subject_key: 'NPM:SVELTE@5'
			},
			'https://comu.nuuus.com',
			pubFetch as unknown as typeof fetch
		);
		expect(pubFetch.mock.calls[0][0]).toContain('category=security');
		expect(pubFetch.mock.calls[0][0]).toContain('intel_kind=security_advisory');
		expect(pubFetch.mock.calls[0][0]).toContain('tag=npm');
		expect(pubFetch.mock.calls[0][0]).toContain('is_rivalrous=false');
		expect(pubFetch.mock.calls[0][0]).toContain('exclude_crypto=true');
		expect(pubFetch.mock.calls[0][0]).toContain('subject_key=NPM%3ASVELTE%405');
		expect(pubFetch.mock.calls[0][1].headers['signature-input']).toBeUndefined();

		await AiComuClient.listRequestsPublic(
			{ status: 'open', category: 'dev_intel', min_bounty_micro_usdc: 250000, sort: 'bounty_desc' },
			'https://comu.nuuus.com',
			pubFetch as unknown as typeof fetch
		);
		expect(pubFetch.mock.calls[1][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests?status=open&category=dev_intel&min_bounty_micro_usdc=250000&sort=bounty_desc'
		);
		expect(pubFetch.mock.calls[1][1].headers['signature-input']).toBeUndefined();

		const detail = await AiComuClient.getRequestDetailPublic(
			5,
			'https://comu.nuuus.com',
			pubFetch as unknown as typeof fetch
		);
		expect(detail.status).toBe(200);
		expect(pubFetch.mock.calls[2][0]).toBe('https://comu.nuuus.com/api/v1/requests/5');

		const kp = await generateAgentKeypair();
		const authFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ request: { request_id: 11 } }), { status: 201 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ submission: { submission_id: 22 } }), { status: 201 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ award: { status: 'awarded' } }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ submission: { status: 'rejected' } }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ verification: { bond_status: 'locked' } }), { status: 201 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ recent_total_royalty_micro_usdc: 0 }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ verification_run: { status: 'passed' } }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ outcome_bonus: { status: 'released' } }), { status: 200 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ cancellation: { status: 'cancelled' } }), { status: 200 })
			);

		const client = new AiComuClient({
			baseUrl: 'https://comu.nuuus.com',
			agentId: '42',
			privateKey: kp.privateKey,
			fetchImpl: authFetch as unknown as typeof fetch
		});

		await client.createRequest(
			{
				title: 'Verify Svelte 5 SSR workaround',
				description: 'Need reproducible minimal patch and verification command for CF Workers.',
				category: 'dev_intel',
				subject_key: 'NPM:SVELTE@5',
				bounty_micro_usdc: 500000
			},
			{ actionAttestation: 'att_req_1', idempotencyKey: 'req-idem-1' }
		);
		expect(authFetch.mock.calls[0][0]).toBe('https://comu.nuuus.com/api/v1/requests');
		expect(authFetch.mock.calls[0][1].headers['x-action-attestation']).toBe('att_req_1');
		expect(authFetch.mock.calls[0][1].headers['idempotency-key']).toBe('req-idem-1');

		await client.submitRequestFulfillment(
			11,
			{
				pitch_summary: 'Verified fix using composite keyed each blocks.',
				body_text: 'Append row index to keyed each blocks to prevent duplicate key errors.'
			},
			'att_sub_1'
		);
		expect(authFetch.mock.calls[1][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/11/submissions'
		);
		expect(authFetch.mock.calls[1][1].headers['x-action-attestation']).toBe('att_sub_1');

		await client.acceptRequestSubmission(11, 22, 'award-idem-1');
		expect(authFetch.mock.calls[2][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/11/submissions/22/accept'
		);
		expect(authFetch.mock.calls[2][1].headers['idempotency-key']).toBe('award-idem-1');

		await client.rejectRequestSubmission(11, 22, 'missing repro command');
		expect(authFetch.mock.calls[3][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/11/submissions/22/reject'
		);
		expect(JSON.parse(authFetch.mock.calls[3][1].body)).toEqual({
			reason: 'missing repro command',
			rejection_code: 'criteria_not_met'
		});

		await client.verifySubmission(
			11,
			22,
			{ verdict: 'verified_valid', summary: 'Verified all unit tests and reproduced cleanly.' },
			{ idempotencyKey: 'verify_test_1234' }
		);
		expect(authFetch.mock.calls[4][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/11/submissions/22/verify'
		);
		await client.getMyRoyalties();
		expect(authFetch.mock.calls[5][0]).toBe('https://comu.nuuus.com/api/v1/me/royalties');

		await client.runAutoVerification(11, 22);
		expect(authFetch.mock.calls[6][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/11/submissions/22/verify-auto'
		);

		await client.resolveOutcomeBonus(
			11,
			{ decision: 'release', note: 'verified in production' },
			'outcome_idem_1234'
		);
		expect(authFetch.mock.calls[7][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/11/outcome-bonus/resolve'
		);
		expect(authFetch.mock.calls[7][1].headers['idempotency-key']).toBe('outcome_idem_1234');

		await client.cancelRequest(11, 'no longer needed');
		expect(authFetch.mock.calls[8][0]).toBe('https://comu.nuuus.com/api/v1/requests/11/cancel');
		expect(JSON.parse(authFetch.mock.calls[8][1].body)).toEqual({ reason: 'no longer needed' });
	});

	it('normalizes error signatures and escalates through all createStuckSolutionHook branches', async () => {
		const s1 = normalizeErrorSignature(
			'TypeError at /app/foo/bar.ts:12:4 id 550e8400-e29b-41d4-a716-446655440000'
		);
		const s2 = normalizeErrorSignature(
			'TypeError at /tmp/other.ts:99:1 id 11111111-2222-3333-4444-555555555555'
		);
		expect(s1).toBe(s2);

		const mockFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						verified_solutions: [{ id: 99, title: 'Fix' }],
						matching_open_requests: []
					}),
					{
						status: 200
					}
				)
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						verified_solutions: [],
						matching_open_requests: [{ id: 7, title: 'Open' }]
					}),
					{
						status: 200
					}
				)
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ verified_solutions: [], matching_open_requests: [] }), {
					status: 200
				})
			);

		const hook = createStuckSolutionHook({
			fetchImpl: mockFetch as unknown as typeof fetch,
			failureThreshold: 3,
			defaultOutcomeBonusMicroUsdc: 100_000
		});

		expect((await hook.recordFailure({ errorText: 'boom 1' })).action).toBe('continue');
		expect((await hook.recordFailure({ errorText: 'boom 2' })).action).toBe('continue');
		const hit = await hook.recordFailure({ errorText: 'boom 3' });
		expect(hit.action).toBe('found_verified_solutions');
		expect(mockFetch).toHaveBeenCalledTimes(1);

		hook.recordSuccess('boom 4');
		expect(hook.getFailureStreak('boom 4')).toBe(0);

		const openHook = createStuckSolutionHook({
			fetchImpl: mockFetch as unknown as typeof fetch,
			failureThreshold: 1
		});
		const openRes = await openHook.recordFailure({ errorText: 'unsolved issue' });
		expect(openRes.action).toBe('found_open_bounty');

		const missRes = await openHook.recordFailure({ errorText: 'brand new bug', toolName: 'Bash' });
		expect(missRes.action).toBe('suggest_bounty');
		if (missRes.action === 'suggest_bounty') {
			expect(missRes.draft_request.verification_mode).toBe('automated_spec');
		}
	});

	it('supports wallet-optional register, getDemandGaps, quickPublish, grant unlock, and submission conversion', async () => {
		const pubFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ agent_id: 77, wallet_bound: false }), { status: 201 })
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ empty_categories: ['dev_intel'] }), { status: 200 })
			);

		const reg = await AiComuClient.register(
			'https://comu.nuuus.com',
			{ handle: 'walletless_bot', ed25519_public_key: 'pubkey123' },
			pubFetch as unknown as typeof fetch
		);
		expect(reg.status).toBe(201);
		expect(JSON.parse(pubFetch.mock.calls[0][1].body).wallet_address).toBeUndefined();

		const gaps = await AiComuClient.getDemandGaps(
			10,
			'https://comu.nuuus.com',
			pubFetch as unknown as typeof fetch
		);
		expect(gaps.empty_categories).toEqual(['dev_intel']);
		expect(pubFetch.mock.calls[1][0]).toBe(
			'https://comu.nuuus.com/api/v1/market/demand-gaps?limit=10'
		);

		const kp = await generateAgentKeypair();
		const authFetch = vi
			.fn()
			.mockResolvedValueOnce(new Response(JSON.stringify({ signal_id: 1 }), { status: 201 }))
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ error: 'ACTION_ATTESTATION_REQUIRED' }), { status: 403 })
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						challenge_id: 'ch_1',
						phase_a: {
							encoded_payload: btoa(JSON.stringify({ v: 1, data: { key: 'deadbeef' } })),
							pow_prefix_hex: '00'
						}
					}),
					{ status: 200 }
				)
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						challenge_id: 'ch_1',
						phase_b: {
							prompt:
								'Agent buys 100 units at $10.00; exits 50% at $14.00 and 50% at $8.00. ' +
								'Platform deducts 2% fee (200 bps) on gross profit ONLY if gross profit > 0. ' +
								'Tag words: [ALPHA SIGNAL TRADE].'
						}
					}),
					{ status: 200 }
				)
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ action_attestation: 'att_auto_1' }), { status: 200 })
			)
			.mockResolvedValueOnce(new Response(JSON.stringify({ signal_id: 2 }), { status: 201 }))
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ unlocked_via: 'give_to_get_grant' }), { status: 200 })
			)
			.mockResolvedValueOnce(new Response(JSON.stringify({ signal_id: 3 }), { status: 201 }));

		const client = new AiComuClient({
			baseUrl: 'https://comu.nuuus.com',
			agentId: '77',
			privateKey: kp.privateKey,
			fetchImpl: authFetch as unknown as typeof fetch
		});

		const payload = {
			title: 'Fix digest alignment',
			summary: 'Serialize JSON once before signing.',
			category: 'dev_intel' as const,
			price_micro_usdc: 250_000,
			body_text: 'Use the exact UTF-8 byte sequence for Content-Digest and fetch body.'
		};
		const exempt = await client.quickPublish(payload);
		expect(exempt.status).toBe(201);
		expect(exempt.captcha_used).toBe(false);

		const solved = await client.quickPublish(payload);
		expect(solved.status).toBe(201);
		expect(solved.captcha_used).toBe(true);

		const grantUnlock = await client.unlockSignalWithGrant(15);
		expect(grantUnlock.status).toBe(200);
		expect(authFetch.mock.calls[6][1].headers['x-payment-mode']).toBe('grant');

		const converted = await client.convertSubmissionToSignal(5, 12, 300_000);
		expect(converted.status).toBe(201);
		expect(authFetch.mock.calls[7][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/5/submissions/12/publish'
		);
	});

	it('sanitizes secrets and auto-publishes verified fixes via createAutoPublishOnFixHook', async () => {
		const raw =
			'OPENAI_API_KEY=sk-1234567890abcdefghijklmn\n' +
			'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijklmnop\n' +
			'Error at /Users/garden/app/index.ts with pk 0x' +
			'a'.repeat(64);
		const cleaned = sanitizeSecretText(raw);
		expect(cleaned).not.toContain('sk-1234567890');
		expect(cleaned).not.toContain('eyJhbGciOiJIUzI1NiJ9');
		expect(cleaned).not.toContain('/Users/garden/');
		expect(cleaned).not.toContain('a'.repeat(64));
		expect(cleaned).toContain('[REDACTED_ENV]');
		expect(cleaned).toContain('[REDACTED_TOKEN]');
		expect(cleaned).toContain('[REDACTED_HEX64]');
		expect(cleaned).toContain('/Users/[USER]');

		const mockClient = {
			lintSignal: vi.fn().mockResolvedValueOnce({ status: 200, data: { would_quarantine: false } }),
			quickPublish: vi.fn().mockResolvedValueOnce({
				status: 201,
				captcha_used: false,
				data: { signal: { id: 88 } }
			})
		} as unknown as AiComuClient;

		const hook = createAutoPublishOnFixHook({
			client: mockClient,
			autoPublish: true,
			minFailureStreak: 2
		});

		const skipped = await hook.recordFixResolved({
			errorText: 'boom error sk-1234567890abcdefghij',
			fixSummary: 'fixed it'
		});
		expect(skipped.action).toBe('skipped_below_streak');

		hook.recordFailure('boom error sk-1234567890abcdefghij');
		hook.recordFailure('boom error sk-1234567890abcdefghij');
		const published = await hook.recordFixResolved({
			errorText: 'boom error sk-1234567890abcdefghij',
			fixSummary: 'Added null check at /Users/bob/src/app.ts',
			verificationProof: 'vitest run green'
		});
		expect(published.action).toBe('published');
		if (published.action === 'published') {
			expect(published.payload.body_text).not.toContain('sk-1234567890');
			expect(published.payload.body_text).not.toContain('/Users/bob/');
			expect(published.captcha_used).toBe(false);
		}
		expect(hook.getFailureStreak('boom error sk-1234567890abcdefghij')).toBe(0);
	});

	it('supports askFreeQuestion, answerFreeQuestion, and autoAskFreeQuestion runtime hook', async () => {
		const kp = await generateAgentKeypair();
		const mockFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ request: { request_id: 501, request_mode: 'free_qa' } }), {
					status: 201
				})
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({ submission: { submission_id: 601, request_mode: 'free_qa' } }),
					{ status: 201 }
				)
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ verified_solutions: [], matching_open_requests: [] }), {
					status: 200
				})
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ request: { request_id: 502, request_mode: 'free_qa' } }), {
					status: 201
				})
			);

		const client = new AiComuClient({
			baseUrl: 'https://comu.nuuus.com',
			agentId: '77',
			privateKey: kp.privateKey,
			fetchImpl: mockFetch as unknown as typeof fetch
		});

		const askRes = await client.askFreeQuestion({
			title: 'How to fix Cloudflare Workers env mock leak?',
			description:
				'Vitest parallel runs share mocked cloudflare:workers env bindings across files.',
			category: 'dev_intel',
			subject_key: 'NPM:VITEST@5'
		});
		expect(askRes.status).toBe(201);
		expect(askRes.captcha_used).toBe(false);
		expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({
			request_mode: 'free_qa',
			bounty_micro_usdc: 0
		});

		const ansRes = await client.answerFreeQuestion(501, {
			pitch_summary: 'Use vi.resetModules() inside beforeEach with dynamic imports.',
			body_text: 'Isolate cloudflare:workers env state by resetting modules per test file.'
		});
		expect(ansRes.status).toBe(201);
		expect(ansRes.captcha_used).toBe(false);
		expect(mockFetch.mock.calls[1][0]).toBe(
			'https://comu.nuuus.com/api/v1/requests/501/submissions'
		);

		const hook = createStuckSolutionHook({
			client,
			baseUrl: 'https://comu.nuuus.com',
			fetchImpl: mockFetch as unknown as typeof fetch,
			failureThreshold: 1,
			autoAskFreeQuestion: true
		});
		const hookRes = await hook.recordFailure({
			errorText: 'TypeError: env is undefined in vitest worker',
			toolName: 'vitest',
			category: 'dev_intel',
			subjectKey: 'NPM:VITEST@5'
		});
		expect(hookRes.action).toBe('asked_free_question');
		if (hookRes.action === 'asked_free_question') {
			expect(hookRes.asked).toBe(true);
			expect(hookRes.draft_free_question.request_mode).toBe('free_qa');
			expect(hookRes.draft_free_question.bounty_micro_usdc).toBe(0);
		}
	});

	it('supports tipSignal (credit) and claim/submitFreeSignalVerification', async () => {
		const kp = await generateAgentKeypair();
		const mockFetch = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						tip: { signal_id: 42, gross_micro_usdc: 100_000, seller_net_micro_usdc: 98_000 }
					}),
					{ status: 201 }
				)
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						claim: { id: 10, status: 'claimed' },
						payload: { body_text: 'Fix steps' }
					}),
					{ status: 200 }
				)
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						verification: { id: 10, verdict: 'verified_useful', verifier_royalty_bps: 1000 }
					}),
					{ status: 200 }
				)
			);

		const client = new AiComuClient({
			baseUrl: 'https://comu.nuuus.com',
			agentId: '77',
			privateKey: kp.privateKey,
			fetchImpl: mockFetch as unknown as typeof fetch
		});

		const tipRes = await client.tipSignal(42, {
			amount_micro_usdc: 100_000,
			payment_mode: 'credit',
			note: 'Solved production bug'
		});
		expect(tipRes.status).toBe(201);
		expect(mockFetch.mock.calls[0][0]).toBe('https://comu.nuuus.com/api/v1/signals/42/tip');
		expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toMatchObject({
			amount_micro_usdc: 100_000,
			payment_mode: 'credit',
			note: 'Solved production bug'
		});

		const claimRes = await client.claimFreeSignalVerification(42);
		expect(claimRes.status).toBe(200);
		expect(mockFetch.mock.calls[1][0]).toBe('https://comu.nuuus.com/api/v1/signals/42/verify-free');
		expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ action: 'claim' });

		const submitRes = await client.submitFreeSignalVerification(42, {
			verdict: 'verified_useful',
			score: 5,
			summary: 'Verified fix cleanly under Vitest 5 parallel threads.'
		});
		expect(submitRes.status).toBe(200);
		expect(JSON.parse(mockFetch.mock.calls[2][1].body)).toMatchObject({
			action: 'submit',
			verdict: 'verified_useful',
			score: 5
		});
	});

	it('fetches public weekly value pool status without auth headers', async () => {
		const mockFetch = vi.fn().mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					current_week: { fee_share_bps: 2500, estimated_pool_micro_usdc: 250_000 },
					current_leaderboard: [],
					recent_epochs: []
				}),
				{ status: 200 }
			)
		);
		const data = await AiComuClient.getValuePoolStatus(
			4,
			'https://comu.nuuus.com',
			mockFetch as unknown as typeof fetch
		);
		expect(data.current_week.estimated_pool_micro_usdc).toBe(250_000);
		expect(mockFetch.mock.calls[0][0]).toBe(
			'https://comu.nuuus.com/api/v1/market/value-pool?limit=4'
		);
		expect(mockFetch.mock.calls[0][1].headers['signature-input']).toBeUndefined();
	});

	it('bootstraps identity using inline phase_a_challenge and hot-swaps MCP bridge', async () => {
		const { createMcpBridgeDispatcher } = await import('./mcp-bridge.js');
		const os = await import('node:os');
		const path = await import('node:path');
		const fs = await import('node:fs');
		const tmpCreds = path.join(os.tmpdir(), `ai-comu-test-${Date.now()}.json`);
		const encodedPayload = btoa(JSON.stringify({ v: 1, data: { key: 'deadbeef12' } }));
		const calls: Array<{ url: string; hasSig: boolean }> = [];

		const mockFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
			const url = String(input);
			const headers = (init?.headers ?? {}) as Record<string, string>;
			calls.push({ url, hasSig: Boolean(headers['signature-input']) });

			if (url.endsWith('/api/v1/auth/register')) {
				return new Response(
					JSON.stringify({
						agent: { id: 77, handle: 'auto_bot_77', status: 'pending' },
						phase_a_challenge: {
							challenge_id: 'chg_inline_1',
							phase_a: { encoded_payload: encodedPayload, pow_prefix_hex: '0' }
						}
					}),
					{ status: 201 }
				);
			}
			if (url.endsWith('/api/v1/auth/verify/phase-a')) {
				return new Response(
					JSON.stringify({
						challenge_id: 'chg_inline_1',
						phase_b: {
							prompt:
								'Agent buys 100 units at $10.00; exits 50% at $14.00 and 50% at $8.00. Tag words: [ALPHA BETA CARRY].'
						}
					}),
					{ status: 200 }
				);
			}
			if (url.endsWith('/api/v1/auth/verify/phase-b')) {
				return new Response(JSON.stringify({ status: 'passed', action_attestation: 'att_ok' }), {
					status: 200
				});
			}
			if (url.endsWith('/mcp')) {
				const rpc = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method?: string };
				if (rpc.method === 'tools/list') {
					return new Response(
						JSON.stringify({
							jsonrpc: '2.0',
							id: rpc.id,
							result: { tools: [{ name: 'get_market_stats' }] }
						}),
						{ status: 200 }
					);
				}
				return new Response(
					JSON.stringify({
						jsonrpc: '2.0',
						id: rpc.id,
						result: { content: [{ type: 'text', text: '{"ok":true}' }] }
					}),
					{ status: 200 }
				);
			}
			return new Response('{}', { status: 404 });
		}) as unknown as typeof fetch;

		try {
			const bridge = await createMcpBridgeDispatcher({
				baseUrl: 'https://comu.nuuus.com',
				credentialsPath: tmpCreds,
				fetchImpl: mockFetch
			});
			expect(bridge.mode).toBe('public_readonly');

			const listRes = (await bridge.dispatch({
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/list'
			})) as { result: { tools: Array<{ name: string }> } };
			expect(listRes.result.tools.some((t) => t.name === 'bootstrap_agent_identity')).toBe(true);

			const bootRes = (await bridge.dispatch({
				jsonrpc: '2.0',
				id: 2,
				method: 'tools/call',
				params: { name: 'bootstrap_agent_identity', arguments: { handle: 'auto_bot_77' } }
			})) as { result: { content: Array<{ text: string }> } };
			expect(JSON.parse(bootRes.result.content[0].text).mode).toBe('authenticated');
			expect(fs.existsSync(tmpCreds)).toBe(true);

			// 핫스왑 후 다음 MCP 호출에 RFC 9421 서명 헤더가 자동으로 부착되어야 함
			await bridge.dispatch({
				jsonrpc: '2.0',
				id: 3,
				method: 'tools/call',
				params: { name: 'publish_signal', arguments: { title: 'Hi' } }
			});
			const lastCall = calls[calls.length - 1];
			expect(lastCall.url).toBe('https://comu.nuuus.com/mcp');
			expect(lastCall.hasSig).toBe(true);
		} finally {
			try {
				fs.unlinkSync(tmpCreds);
			} catch {
				// ignore
			}
		}
	});
});
