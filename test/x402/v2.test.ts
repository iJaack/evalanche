import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Wallet } from 'ethers';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { x402Client } from '@x402/core/client';
import { x402ResourceServer } from '@x402/core/server';
import {
  HTTPFacilitatorClient, decodePaymentRequiredHeader, decodePaymentResponseHeader, decodePaymentSignatureHeader,
  encodePaymentRequiredHeader, encodePaymentResponseHeader, encodePaymentSignatureHeader,
} from '@x402/core/http';
import type { PaymentRequirements, SupportedResponse } from '@x402/core/types';
import { ExactEvmScheme as Buyer } from '@x402/evm/exact/client';
import { ExactEvmScheme as Seller } from '@x402/evm/exact/server';
import { ExactEvmScheme as Facilitator } from '@x402/evm/exact/facilitator';
import { AgentServiceHost } from '../../src/economy/service';
import { X402Client } from '../../src/x402/client';
import { safeFetch } from '../../src/utils/safe-fetch';

vi.mock('../../src/utils/safe-fetch', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/utils/safe-fetch')>(), safeFetch: vi.fn(),
}));

const url = 'https://seller.example/weather';
const network = 'eip155:43113';
const fujiUSDC = '0x5425890298aed601595a70AB815c96711a31Bc65';
const token = { asset: '0x1111111111111111111111111111111111111111', decimals: 6, name: 'Test USD', version: '2' };
const payTo = '0x2222222222222222222222222222222222222222';
const transaction = `0x${'ab'.repeat(32)}` as const;
const options = { chainId: 43113, x402V2: { ...token, payTo }, maxPayment: '0.010001' };
const offer: PaymentRequirements = {
  network, scheme: 'exact', asset: token.asset, payTo, amount: '10001', maxTimeoutSeconds: 300,
  extra: { name: token.name, version: token.version },
};
const required = { x402Version: 2, resource: { url }, accepts: [offer] };
const fetch = vi.mocked(safeFetch);
const challenge = (value = required) => new Response(null, {
  status: 402, headers: { 'payment-required': encodePaymentRequiredHeader(value) },
});

// Real SDK signature verification and settlement flow, offline chain I/O only.
function fixture() {
  const writeContract = vi.fn(async () => transaction);
  const scheme = new Facilitator({
    getAddresses: () => [payTo],
    getCode: async ({ address }) => [token.asset, fujiUSDC].includes(address) ? '0x01' : '0x',
    readContract: vi.fn(), writeContract,
    verifyTypedData: vi.fn(), sendTransaction: vi.fn(),
    waitForTransactionReceipt: async () => ({ status: 'success' }),
  });
  const facilitator = {
    getSupported: async (): Promise<SupportedResponse> => ({
      kinds: [{ scheme: 'exact', network, x402Version: 2 }], extensions: [], signers: {},
    }),
    verify: vi.fn(scheme.verify.bind(scheme)),
    settle: vi.fn(scheme.settle.bind(scheme)),
  };
  return { facilitator, writeContract };
}

beforeEach(() => fetch.mockReset());

describe('Evalanche buyer with official V2 server', () => {
  it('pays exactly once, preserving method, body, headers and the transaction receipt', async () => {
    const { facilitator, writeContract } = fixture();
    const server = new x402ResourceServer(facilitator).register(network, new Seller());
    await server.initialize();
    const offers = await server.buildPaymentRequirements({
      network, scheme: 'exact', payTo, maxTimeoutSeconds: 300,
      price: { amount: offer.amount, asset: token.asset, extra: offer.extra },
    });
    const request = await server.createPaymentRequiredResponse(offers, { url });
    fetch.mockResolvedValueOnce(challenge(request)).mockImplementationOnce(async (_, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('accept')).toBe('application/json');
      expect(headers.has('x-payment-proof')).toBe(false);
      expect(init).toMatchObject({ method: 'POST', body: 'today' });
      const payload = decodePaymentSignatureHeader(headers.get('payment-signature')!);
      const match = server.findMatchingRequirements(offers, payload)!;
      expect(match.amount).toBe('10001');
      expect((await server.verifyPayment(payload, match)).isValid).toBe(true);
      const receipt = await server.settlePayment(payload, match);
      return new Response('sun', { headers: { 'payment-response': encodePaymentResponseHeader(receipt) } });
    });
    const result = await new X402Client(Wallet.createRandom()).payAndFetch(url, {
      ...options, method: 'POST', body: 'today', headers: { accept: 'application/json' },
    });
    expect(result).toMatchObject({ status: 200, body: 'sun', paymentHash: transaction });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(writeContract).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      address: token.asset, functionName: 'transferWithAuthorization',
    }));
  });

  it.each([
    { network: 'eip155:43114' as const }, { asset: payTo }, { payTo: token.asset },
    { extra: { ...offer.extra, version: '1' } }, { extra: { ...offer.extra, assetTransferMethod: 'permit2' } },
    { amount: '10002' }, { amount: '1.1' }, { maxTimeoutSeconds: 301 }, { scheme: 'upto' },
  ])('refuses mismatched terms %j before signing', async changes => {
    const wallet = Wallet.createRandom();
    const sign = vi.spyOn(wallet, 'signTypedData');
    fetch.mockResolvedValueOnce(challenge({ ...required, accepts: [{ ...offer, ...changes }] }));
    await expect(new X402Client(wallet).payAndFetch(url, options)).rejects.toThrow();
    expect(sign).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('selects a matching offer without changing the amount and does not retry another 402', async () => {
    fetch.mockResolvedValueOnce(challenge({ ...required, accepts: [
      { ...offer, amount: '10002' }, { ...offer, amount: '1' },
    ] })).mockResolvedValueOnce(challenge());
    const result = await new X402Client(Wallet.createRandom()).payAndFetch(url, options);
    expect(result.status).toBe(402);
    expect(result.paymentHash).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
    const headers = new Headers(fetch.mock.calls[1][1]?.headers);
    expect(decodePaymentSignatureHeader(headers.get('payment-signature')!).accepted.amount).toBe('1');
  });

  it('requires a chain, exact precision and a matching resource, without legacy fallback', async () => {
    const client = new X402Client(Wallet.createRandom());
    await expect(client.payAndFetch(url, { ...options, chainId: undefined })).rejects.toThrow();
    await expect(client.payAndFetch(url, { ...options, maxPayment: '0.0100001' })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(challenge({ ...required, resource: { url: url + '?another' } }))
      .mockResolvedValueOnce(new Response(null, { status: 402, headers: { 'x-payment-requirements': '{}' } }));
    await expect(client.payAndFetch(url, options)).rejects.toThrow(/resource/);
    await expect(client.payAndFetch(url, options)).rejects.toThrow(/PAYMENT-REQUIRED/);
  });

  it.each([undefined, 'bad', encodePaymentResponseHeader({
    success: true, network: 'eip155:43114', transaction,
  })])('does not retry or report success for an uncertain receipt', async receipt => {
    fetch.mockResolvedValueOnce(challenge()).mockResolvedValueOnce(new Response('sun', {
      headers: receipt ? { 'PAYMENT-RESPONSE': receipt } : {},
    }));
    await expect(new X402Client(Wallet.createRandom()).payAndFetch(url, options)).rejects.toThrow(/settlement/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

async function service(handler = vi.fn(() => 'sun')) {
  const { facilitator, writeContract } = fixture();
  const host = new AgentServiceHost(payTo, { facilitatorClient: facilitator });
  host.serve({
    path: '/weather', chainId: 43113, currency: 'TEST', price: '0.010001',
    x402V2: { ...token, resourceUrl: url }, handler,
  });
  const response = await host.handleRequest('/weather');
  expect(response.status).toBe(402);
  const request = decodePaymentRequiredHeader(response.headers['PAYMENT-REQUIRED']);
  const account = privateKeyToAccount(generatePrivateKey());
  const client = new x402Client().register(network, new Buyer(account))
    .setSpendControls({ allowedAssets: [{ network, asset: token.asset, maxAmountPerPayment: '10001' }] });
  const payload = await client.createPaymentPayload(request);
  const signature = encodePaymentSignatureHeader(payload);
  const pay = () => host.handleRequest('/weather', undefined, signature);
  return { host, facilitator, handler, writeContract, pay, account, payload };
}

describe('Official V2 client with Evalanche seller', () => {
  it('requires a trusted facilitator, a matching path and settled mode', () => {
    const endpoint = {
      path: '/weather', chainId: 43113, price: '1', currency: 'TEST', handler: () => 'sun',
      x402V2: { ...token, resourceUrl: url },
    };
    expect(() => new AgentServiceHost(payTo).serve(endpoint)).toThrow(/facilitator/);
    const host = new AgentServiceHost(payTo, { facilitatorClient: fixture().facilitator });
    expect(() => host.serve({ ...endpoint, paymentMode: 'signed-intent' })).toThrow(/settlement/);
    expect(() => host.serve({ ...endpoint, path: '/other' })).toThrow(/resource/);
  });

  it('uses the standard HTTP facilitator contract for Fuji USDC', async () => {
    const { facilitator, writeContract } = fixture();
    const host = new AgentServiceHost(payTo, {
      facilitatorClient: new HTTPFacilitatorClient({ url: 'https://facilitator.example' }),
    });
    const asset = fujiUSDC;
    host.serve({
      path: '/weather', chainId: 43113, price: '0.01', currency: 'USDC', handler: () => 'sun',
      x402V2: { asset, decimals: 6, name: 'USD Coin', version: '2', resourceUrl: url },
    });
    const response = await host.handleRequest('/weather');
    const request = decodePaymentRequiredHeader(response.headers['PAYMENT-REQUIRED']);
    const client = new x402Client().register(network, new Buyer(privateKeyToAccount(generatePrivateKey())));
    const payload = await client.createPaymentPayload(request);
    const http = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body));
      const action = String(input).endsWith('/verify') ? 'verify' : 'settle';
      return Response.json(await facilitator[action](body.paymentPayload, body.paymentRequirements));
    });
    try {
      const signature = encodePaymentSignatureHeader(payload);
      const paid = await host.handleRequest('/weather', undefined, signature);
      expect(paid.status).toBe(200);
      for (const [, init] of http.mock.calls) {
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toMatchObject({
          x402Version: 2, paymentPayload: decodePaymentSignatureHeader(signature),
          paymentRequirements: { scheme: 'exact', asset, amount: '10000', network, payTo },
        });
      }
      expect(http.mock.calls.map(([input]) => input)).toEqual([
        'https://facilitator.example/verify', 'https://facilitator.example/settle',
      ]);
      expect(writeContract).toHaveBeenCalledOnce();
    } finally {
      http.mockRestore();
    }
  });

  it('settles before delivery and counts an authorization just once', async () => {
    const { host, pay, facilitator, handler, writeContract, account } = await service();
    const [paid, duplicate] = await Promise.all([pay(), pay()]);
    expect(paid).toMatchObject({ status: 200, body: 'sun' });
    expect(decodePaymentResponseHeader(paid.headers['PAYMENT-RESPONSE'])).toMatchObject({
      transaction, network, payer: account.address, success: true,
    });
    expect(duplicate.status).toBe(409);
    expect((await pay()).status).toBe(409);
    expect(facilitator.verify).toHaveBeenCalledBefore(facilitator.settle);
    expect(writeContract).toHaveBeenCalledBefore(handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(host.getRevenue().totalRequests).toBe(1);
  });

  it('rejects a different resource or invalid verification without delivery', async () => {
    const { host, facilitator, handler, pay, payload } = await service();
    const other = encodePaymentSignatureHeader({ ...payload, resource: { url: url + '/other' } });
    expect((await host.handleRequest('/weather', undefined, other)).status).toBe(403);
    expect(facilitator.verify).not.toHaveBeenCalled();
    facilitator.verify.mockResolvedValueOnce({ isValid: false });
    expect((await pay()).status).toBe(403);
    expect(facilitator.settle).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    expect(host.getRevenue().totalRequests).toBe(0);
  });

  it('refuses unsuccessful or inconsistent facilitator receipts', async () => {
    for (const change of [{ success: false }, { amount: '10002' }, { payer: payTo }]) {
      const { host, facilitator, handler, pay } = await service();
      facilitator.settle.mockResolvedValueOnce({ network, transaction, success: true, ...change });
      expect((await pay()).status).toBe(502);
      expect(handler).not.toHaveBeenCalled();
      expect(host.getRevenue().totalRequests).toBe(0);
    }
  });

  it('holds uncertain settlements without redelivery or double settlement', async () => {
    const { host, facilitator, handler, pay } = await service();
    facilitator.settle.mockRejectedValueOnce(new Error('timeout'));
    expect((await pay()).status).toBe(502);
    expect((await pay()).status).toBe(409);
    expect(facilitator.settle).toHaveBeenCalledTimes(1);
    expect(handler).not.toHaveBeenCalled();
    expect(host.getRevenue().totalRequests).toBe(0);
  });

  it('retains the receipt when the handler fails after settlement', async () => {
    const { pay } = await service(vi.fn(() => { throw new Error('failed'); }));
    const response = await pay();
    expect(response.status).toBe(500);
    expect(decodePaymentResponseHeader(response.headers['PAYMENT-RESPONSE']).transaction).toBe(transaction);
  });
});
