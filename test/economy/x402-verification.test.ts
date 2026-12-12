import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentServiceHost } from '../../src/economy/service';

vi.mock('ethers', async (importOriginal) => ({
  ...await importOriginal<typeof import('ethers')>(),
  verifyMessage: vi.fn().mockReturnValue('mock-payer'),
}));

describe('AgentServiceHost x402 verification', () => {
  const path = '/example';
  const settlementVerifier = vi.fn();
  const handler = vi.fn();
  let host: AgentServiceHost;

  beforeEach(() => {
    settlementVerifier.mockReset().mockResolvedValue({ valid: true });
    handler.mockReset().mockResolvedValue('fixture response');
    host = new AgentServiceHost('mock-payee', { settlementVerifier });
    registerEndpoint();
  });

  afterEach(() => vi.useRealTimers());

  function registerEndpoint(chainId = 8453) {
    host.serve({ path, price: '0.01', currency: 'ETH', chainId, handler });
  }

  async function challenge() {
    const response = await host.handleRequest(path);
    expect(response.status).toBe(402);
    return JSON.parse(response.headers['x-payment-requirements']) as Record<string, unknown>;
  }

  function redeem(requirements: Record<string, unknown>, fields?: Record<string, unknown>) {
    const proof = Buffer.from(JSON.stringify({
      payload: { ...requirements, payer: 'mock-payer', ...fields },
      signature: 'mock-signature',
    })).toString('base64');
    return host.handleRequest(path, undefined, proof);
  }

  it('reports an already redeemed challenge and skips settlement and the handler', async () => {
    const requirements = await challenge();
    expect((await redeem(requirements)).status).toBe(200);

    const duplicate = await redeem(requirements);
    expect(duplicate.status).toBe(403);
    expect(JSON.parse(duplicate.body).error).toMatch(/already been used/i);
    expect(settlementVerifier).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(host.paymentCount).toBe(1);
  });

  it('admits only one redemption while settlement is pending', async () => {
    let finishSettlement!: (result: { valid: boolean }) => void;
    const pending = new Promise<{ valid: boolean }>((resolve) => {
      finishSettlement = resolve;
    });
    settlementVerifier.mockReturnValue(pending);
    const requirements = await challenge();
    const attempts = Array.from({ length: 5 }, () => redeem(requirements));
    finishSettlement({ valid: true });

    const results = await Promise.all(attempts);
    expect(results.map((result) => result.status)).toEqual([200, 403, 403, 403, 403]);
    for (const result of results.slice(1)) {
      expect(JSON.parse(result.body).error).toMatch(/already being verified/i);
    }
    expect(settlementVerifier).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(host.paymentCount).toBe(1);
  });

  it.each(['declines', 'throws', 'rejects'])('releases the challenge when settlement %s', async (failure) => {
    if (failure === 'declines') {
      settlementVerifier.mockResolvedValueOnce({ valid: false, reason: 'No matching payment' });
    } else if (failure === 'throws') {
      settlementVerifier.mockImplementationOnce(() => { throw new Error('test failure'); });
    } else {
      settlementVerifier.mockRejectedValueOnce(new Error('test failure'));
    }

    const requirements = await challenge();
    const response = await redeem(requirements);
    expect(response.status).toBe(403);
    expect(JSON.parse(response.body).error).toBe(
      failure === 'declines' ? 'No matching payment' : 'Settlement verification failed',
    );
    expect(handler).not.toHaveBeenCalled();

    expect((await redeem(requirements)).status).toBe(200);
    expect(settlementVerifier).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('keeps a settled challenge consumed when the handler fails', async () => {
    handler.mockRejectedValueOnce(new Error('handler failure'));
    const requirements = await challenge();
    await expect(redeem(requirements)).rejects.toThrow('handler failure');

    const response = await redeem(requirements);
    expect(response.status).toBe(403);
    expect(JSON.parse(response.body).error).toMatch(/already been used/i);
    expect(settlementVerifier).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(host.paymentCount).toBe(1);
  });

  it('expires redeemed and unredeemed challenges at their original TTL', async () => {
    vi.useFakeTimers();
    const redeemed = await challenge();
    const unredeemed = await challenge();
    expect((await redeem(redeemed)).status).toBe(200);
    vi.advanceTimersByTime(5 * 60 * 1000);

    for (const requirements of [redeemed, unredeemed]) {
      const response = await redeem(requirements);
      expect(response.status).toBe(403);
      expect(JSON.parse(response.body).error).toMatch(/expired/i);
    }
    expect(settlementVerifier).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each(['0', '-0.01', '', 'NaN', '1e-2', '0x1', 'Infinity', ' 0.01 ', '0.0100000000000000001', 1])(
    'rejects invalid proof amount %j before settlement',
    async (amount) => {
      const response = await redeem(await challenge(), { amount });
      expect(response.status).toBe(403);
      expect(JSON.parse(response.body).error).toMatch(/invalid payment amount/i);
      expect(settlementVerifier).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it('rejects a proof one base unit below the endpoint price', async () => {
    const response = await redeem(await challenge(), { amount: '0.009999999999999999' });
    expect(response.status).toBe(403);
    expect(JSON.parse(response.body).error).toMatch(/insufficient payment/i);
    expect(settlementVerifier).not.toHaveBeenCalled();
  });

  it.each([1, 8453.5, '8e3', '0', '9007199254740993'])(
    'rejects wrong or invalid proof chain %j before settlement',
    async (chainId) => {
      const response = await redeem(await challenge(), { chainId });
      expect(response.status).toBe(403);
      expect(JSON.parse(response.body).error).toMatch(/wrong chain/i);
      expect(settlementVerifier).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it.each(['8453', '0x2105'])('accepts equivalent proof chain %j as a number for settlement', async (chainId) => {
    expect((await redeem(await challenge(), { chainId })).status).toBe(200);
    expect(settlementVerifier).toHaveBeenCalledWith(
      expect.objectContaining({ payload: expect.objectContaining({ chainId: 8453 }) }),
    );
  });

  it('binds the chain issued in the challenge across endpoint replacement', async () => {
    const requirements = await challenge();
    registerEndpoint(1);

    const response = await redeem(requirements, { chainId: 1 });
    expect(response.status).toBe(403);
    expect(JSON.parse(response.body).error).toMatch(/wrong chain/i);
    expect(settlementVerifier).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(['/other', 'https://other.invalid/example', undefined])(
    'rejects a proof for resource %j on the registered route',
    async (resource) => {
      const response = await redeem(await challenge(), { resource });
      expect(response.status).toBe(403);
      expect(JSON.parse(response.body).error).toMatch(/requested path/i);
      expect(settlementVerifier).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
    },
  );
});
