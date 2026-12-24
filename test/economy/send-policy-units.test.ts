import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEther } from 'ethers';
import { Evalanche } from '../../src/agent';
import type { SpendingPolicy } from '../../src/economy/types';

const TO = '0x2222222222222222222222222222222222222222';

function setup(policy: SpendingPolicy) {
  const agent = new Evalanche({ privateKey: `0x${'11'.repeat(32)}`, network: 'fuji' });
  agent.setPolicy(policy);
  const broadcast = vi.fn().mockResolvedValue({ hash: `0x${'ab'.repeat(32)}`, receipt: {} });
  (agent as unknown as { transactionBuilder: { send: unknown } }).transactionBuilder.send = broadcast;
  return { agent, broadcast };
}

describe('send() checks the policy in wei', () => {
  afterEach(() => vi.restoreAllMocks());

  it('blocks a whole-AVAX amount above the per-transaction cap', async () => {
    const { agent, broadcast } = setup({ maxPerTransaction: parseEther('0.1').toString() });
    await expect(agent.send({ to: TO, value: '5' })).rejects.toThrow();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it('allows a decimal amount within the cap and sends it unchanged', async () => {
    const { agent, broadcast } = setup({ maxPerTransaction: parseEther('0.1').toString() });
    await agent.send({ to: TO, value: '0.1' });
    expect(broadcast).toHaveBeenCalledWith({ to: TO, value: '0.1' });
    await expect(agent.send({ to: TO, value: '0.11' })).rejects.toThrow();
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('counts the amount being sent against the hourly budget', async () => {
    const { agent, broadcast } = setup({ maxPerHour: parseEther('3').toString() });
    await agent.send({ to: TO, value: '2' });
    await expect(agent.send({ to: TO, value: '2' })).rejects.toThrow();
    expect(broadcast).toHaveBeenCalledTimes(1);
  });

  it('simulates the amount that will be sent', async () => {
    const { agent, broadcast } = setup({ simulateBeforeSend: true });
    const call = vi.spyOn(agent.provider, 'call').mockResolvedValue('0x');
    vi.spyOn(agent.provider, 'estimateGas').mockResolvedValue(21000n);
    await agent.send({ to: TO, value: '0.1' });
    expect(call.mock.calls[0][0].value).toBe(parseEther('0.1'));
    expect(broadcast).toHaveBeenCalledTimes(1);
  });
});
