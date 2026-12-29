import { afterEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { x402Client } from '@x402/core/client';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { AgentServiceHost } from '../../src/economy/service';
import { UltravioletaFacilitatorClient } from '../../src/x402';

const origin = 'https://facilitator.ultravioletadao.xyz';
const network = 'eip155:43113';
const url = 'https://seller.example/weather';
const payTo = '0x2222222222222222222222222222222222222222';
const transaction = `0x${'ab'.repeat(32)}`;
const receipt = { success: true, network, transactionHash: transaction, amount: '10000' };

async function setup() {
  const facilitatorClient = new UltravioletaFacilitatorClient();
  const host = new AgentServiceHost(payTo, { facilitatorClient });
  const handler = vi.fn(() => 'sun');
  host.serve({
    path: '/weather', chainId: 43113, price: '0.01', currency: 'USDC', handler,
    x402V2: {
      asset: '0x5425890298aed601595a70AB815c96711a31Bc65', decimals: 6,
      name: 'USD Coin', version: '2', resourceUrl: url,
    },
  });
  const challenge = await host.handleRequest('/weather');
  const required = decodePaymentRequiredHeader(challenge.headers['PAYMENT-REQUIRED']);
  const account = privateKeyToAccount(generatePrivateKey());
  const client = new x402Client().register(network, new ExactEvmScheme(account));
  const payment = await client.createPaymentPayload(required);
  const pay = () => host.handleRequest('/weather', undefined, encodePaymentSignatureHeader(payment));
  const http = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected request'));
  return { http, pay, host, handler, payment, offer: required.accepts[0], facilitatorClient, payer: account.address };
}

afterEach(() => vi.restoreAllMocks());

describe('Ultravioleta V2 facilitator', () => {
  it('only advertises supported V2 exact EVM kinds', async () => {
    const kind = { x402Version: 2, scheme: 'exact', network };
    const http = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
      kinds: [kind, { ...kind, x402Version: 1 }, { ...kind, scheme: 'upto' }, { ...kind, network: 'solana:test' }],
      extensions: [], signers: {},
    }));
    expect((await new UltravioletaFacilitatorClient().getSupported()).kinds).toEqual([kind]);
    expect(http).toHaveBeenCalledWith(origin + '/supported', expect.objectContaining({ method: 'GET' }));
  });

  it.each(['transaction', 'transactionHash'])('settles once and normalizes %s', async field => {
    const { http, pay, host, handler, payment, offer, payer } = await setup();
    http.mockResolvedValueOnce(Response.json({ isValid: true, payer }))
      .mockResolvedValueOnce(Response.json({ success: true, network, payer, [field]: transaction }));
    const response = await pay();
    expect(response.status).toBe(200);
    expect(decodePaymentResponseHeader(response.headers['PAYMENT-RESPONSE'])).toMatchObject({
      transaction, network, payer, success: true,
    });
    expect((await pay()).status).toBe(409);
    expect(handler).toHaveBeenCalledOnce();
    expect(host.getRevenue().totalRequests).toBe(1);
    expect(http.mock.calls.map(([endpoint]) => endpoint)).toEqual([origin + '/verify', origin + '/settle']);
    for (const [, init] of http.mock.calls) {
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      const resource = { url, description: '', mimeType: 'application/json' };
      expect(JSON.parse(String(init?.body))).toEqual({
        x402Version: 2, resource, accepted: offer,
        paymentPayload: { x402Version: 2, resource, accepted: offer, payload: payment.payload },
      });
    }
  });

  it('rejects mismatched and unsupported payments before contacting Ultravioleta', async () => {
    const { http, facilitatorClient, payment, offer } = await setup();
    await expect(facilitatorClient.verify(payment, { ...offer, amount: '1' })).rejects.toThrow();
    await expect(facilitatorClient.settle({ ...payment, resource: undefined }, offer)).rejects.toThrow();
    for (const change of [{ scheme: 'upto' }, { network: 'solana:test' }, { extra: { assetTransferMethod: 'permit2' } }]) {
      const accepted = { ...offer, ...change };
      await expect(facilitatorClient.verify({ ...payment, accepted }, accepted)).rejects.toThrow();
    }
    expect(http).not.toHaveBeenCalled();
  });

  it.each([
    [{ isValid: false, invalidReason: 'insufficient_funds' }, 403],
    [{ isValid: true, retryable: true }, 502],
    [{ isValid: 'true' }, 502],
    [{ isValid: true, payer: payTo }, 502],
  ] as const)('stops without settlement for %j', async (result, status) => {
    const { http, pay, handler } = await setup();
    http.mockResolvedValueOnce(Response.json(result));
    expect((await pay()).status).toBe(status);
    expect(http).toHaveBeenCalledOnce();
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    { retryable: true }, { success: false }, { network: 'eip155:43114' }, { amount: '1' },
    { payer: payTo }, { transactionHash: 'invalid' }, { transaction: `0x${'ef'.repeat(32)}` },
  ])('holds an uncertain settlement for %j', async change => {
    const { http, pay, host, handler } = await setup();
    http.mockResolvedValueOnce(Response.json({ isValid: true }))
      .mockResolvedValueOnce(Response.json({ ...receipt, ...change }));
    expect((await pay()).status).toBe(502);
    expect((await pay()).status).toBe(409);
    expect(http).toHaveBeenCalledTimes(2);
    expect(host.getRevenue().totalRequests).toBe(0);
    expect(handler).not.toHaveBeenCalled();
  });

  it('never retries a non-2xx response or exposes its body', async () => {
    const { http, facilitatorClient, payment, offer } = await setup();
    http.mockResolvedValueOnce(new Response('private response', { status: 429 }));
    await expect(facilitatorClient.settle(payment, offer)).rejects.toThrow(/^Ultravioleta settle failed \(HTTP 429\)$/);
    expect(http).toHaveBeenCalledOnce();
  });
});
