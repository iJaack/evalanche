import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSigner } from '../../src/wallet/signer';
import { X402Client } from '../../src/x402/client';
import { X402Facilitator } from '../../src/x402/facilitator';
import type { PaymentRequirements } from '../../src/x402/types';

const url = 'https://example.invalid/api?view=summary';
const requirements: PaymentRequirements = {
  facilitator: 'mock-facilitator',
  paymentAddress: 'mock-payee',
  amount: '0.01',
  currency: 'ETH',
  chainId: 8453,
  nonce: 'mock-nonce',
  resource: '/api',
};
const invalidAmounts = ['0', '-0.01', '', 'NaN', '1e-2', '0x1', 'Infinity', ' 0.01 ', '0.0100000000000000001', 1] as const;

function mockSigner() {
  const signMessage = vi.fn().mockResolvedValue('mock-signature');
  const signer = { address: 'mock-payer', signMessage } as unknown as AgentSigner;
  return { signer, signMessage };
}

function mockChallenge(fields: Record<string, unknown>) {
  return vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(new Response(null, {
      status: 402,
      headers: { 'x-payment-requirements': JSON.stringify({ ...requirements, ...fields }) },
    }))
    .mockResolvedValueOnce(new Response('fixture response'));
}

afterEach(() => vi.restoreAllMocks());

describe('X402Client pre-signing validation', () => {
  it.each(invalidAmounts)('rejects invalid requirement amount %j before signing or retrying', async (amount) => {
    const { signer, signMessage } = mockSigner();
    const fetch = mockChallenge({ amount });

    await expect(new X402Client(signer).payAndFetch(url, { maxPayment: '1' })).rejects.toThrow(/invalid payment amount/i);
    expect(signMessage).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([1, 8453.5, '8e3', '0', '9007199254740993'])(
    'rejects wrong or invalid requirement chain %j before signing or retrying',
    async (chainId) => {
      const { signer, signMessage } = mockSigner();
      const fetch = mockChallenge({ chainId });

      await expect(new X402Client(signer).payAndFetch(url, {
        maxPayment: '1',
        chainId: 8453,
      })).rejects.toThrow(/chain/i);
      expect(signMessage).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    'https://other.invalid/api',
    'https://example.invalid:444/api',
    'https://example.invalid/other',
    'https://example.invalid/API',
    '//other.invalid/api',
    '/\\other.invalid/api',
    undefined,
  ])('rejects a challenge for resource %j before signing or retrying', async (resource) => {
    const { signer, signMessage } = mockSigner();
    const fetch = mockChallenge({ resource });

    await expect(new X402Client(signer).payAndFetch(url, { maxPayment: '1' })).rejects.toThrow(/resource/i);
    expect(signMessage).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['/api', 'https://EXAMPLE.INVALID:443/api/?view=full#details'])(
    'accepts equivalent resource %j and normalizes the signed chain',
    async (resource) => {
      const { signer, signMessage } = mockSigner();
      const fetch = mockChallenge({ resource, chainId: '0x2105' });

      const result = await new X402Client(signer).payAndFetch(url, { maxPayment: '0.01', chainId: '8453' });

      expect(result.status).toBe(200);
      expect(JSON.parse(signMessage.mock.calls[0][0])).toMatchObject({ resource, chainId: 8453 });
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );
});

describe('X402Facilitator pre-signing validation', () => {
  it.each(invalidAmounts)('rejects invalid requirement amount %j before direct signing', async (amount) => {
    const { signer, signMessage } = mockSigner();

    await expect(new X402Facilitator(signer).createPaymentProof({
      ...requirements,
      amount: amount as string,
    })).rejects.toThrow(/invalid payment amount/i);
    expect(signMessage).not.toHaveBeenCalled();
  });

  it.each([1, 8453.5])('rejects wrong or invalid requirement chain %j before direct signing', async (chainId) => {
    const { signer, signMessage } = mockSigner();

    await expect(new X402Facilitator(signer).createPaymentProof({
      ...requirements,
      chainId,
    }, { chainId: 8453 })).rejects.toThrow(/chain/i);
    expect(signMessage).not.toHaveBeenCalled();
  });

  it('rejects a resource that differs from the direct caller’s request before signing', async () => {
    const { signer, signMessage } = mockSigner();

    await expect(new X402Facilitator(signer).createPaymentProof({
      ...requirements,
      resource: '/other',
    }, { url })).rejects.toThrow(/resource/i);
    expect(signMessage).not.toHaveBeenCalled();
  });
});
