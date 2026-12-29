import { isDeepStrictEqual } from 'node:util';
import { HTTPFacilitatorClient, type FacilitatorClient } from '@x402/core/http';
import type { PaymentPayload, PaymentRequirements, SettleResponse, VerifyResponse } from '@x402/core/types';
import type { ExactEIP3009Payload } from '@x402/evm';
import { getAddress } from 'ethers';
import { safeFetch } from '../utils/safe-fetch';
import { checkReceipt } from './v2';

const origin = 'https://facilitator.ultravioletadao.xyz';

function isExactEvm(kind: { scheme: string; network: string }) {
  return kind.scheme === 'exact' && /^eip155:[1-9]\d*$/.test(kind.network);
}

/** Opt-in Ultravioleta x402 V2 facilitator for EVM exact payments (EIP-3009). */
export class UltravioletaFacilitatorClient implements FacilitatorClient {
  async getSupported() {
    const supported = await new HTTPFacilitatorClient({ url: origin }).getSupported();
    return {
      ...supported,
      kinds: supported.kinds.filter(kind => kind.x402Version === 2 && isExactEvm(kind)),
    };
  }

  async verify(payment: PaymentPayload, offer: PaymentRequirements): Promise<VerifyResponse> {
    const { result, payer } = await this.request('verify', payment, offer);
    if (typeof result.isValid !== 'boolean') throw new Error('Invalid Ultravioleta verification');
    return {
      isValid: result.isValid,
      payer,
      invalidReason: typeof result.invalidReason === 'string' ? result.invalidReason : undefined,
    };
  }

  async settle(payment: PaymentPayload, offer: PaymentRequirements): Promise<SettleResponse> {
    const { result, payer } = await this.request('settle', payment, offer);
    const transaction = result.transaction ?? result.transactionHash;
    if (result.success !== true || result.network !== offer.network || typeof transaction !== 'string' ||
        (result.amount != null && typeof result.amount !== 'string') ||
        (result.transaction != null && result.transactionHash != null &&
         result.transaction !== result.transactionHash)) {
      throw new Error('Unconfirmed Ultravioleta settlement');
    }
    const receipt: SettleResponse = {
      success: true, network: offer.network, transaction, payer, amount: result.amount ?? undefined,
    };
    checkReceipt(receipt, offer, (payment.payload as ExactEIP3009Payload).authorization.from);
    return receipt;
  }

  private async request(action: 'verify' | 'settle', payment: PaymentPayload, accepted: PaymentRequirements) {
    const { x402Version, payload } = payment;
    const auth = (payload as ExactEIP3009Payload).authorization;
    if (x402Version !== 2 || !payment.resource?.url || !isExactEvm(accepted) ||
        (accepted.extra?.assetTransferMethod ?? 'eip3009') !== 'eip3009' ||
        !isDeepStrictEqual(payment.accepted, accepted) || !auth || auth.value !== accepted.amount ||
        getAddress(auth.to) !== getAddress(accepted.payTo)) {
      throw new Error('Expected a matching x402 V2 exact EVM payment');
    }
    const expectedPayer = getAddress(auth.from);
    // Ultravioleta requires both fields at both levels instead of paymentRequirements.
    const resource = { description: '', mimeType: 'application/json', ...payment.resource };
    const paymentPayload = { x402Version, resource, accepted, payload };
    const response = await safeFetch(`${origin}/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ x402Version, paymentPayload, resource, accepted }),
      timeoutMs: 14_000, maxBytes: 65_536, redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`Ultravioleta ${action} failed (HTTP ${response.status})`);
    }
    const result = await response.json() as Record<string, unknown>;
    const payer = result?.payer ?? undefined;
    if (!result || typeof result !== 'object' || (result.retryable != null && result.retryable !== false) ||
        (payer !== undefined && (typeof payer !== 'string' || getAddress(payer) !== expectedPayer))) {
      throw new Error(`Unconfirmed Ultravioleta ${action} response`);
    }
    return { result, payer };
  }
}
