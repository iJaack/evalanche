import { isDeepStrictEqual } from 'node:util';
import {
  decodePaymentSignatureHeader, encodePaymentRequiredHeader, encodePaymentResponseHeader,
  type FacilitatorClient,
} from '@x402/core/http';
import { PaymentPayloadV2Schema } from '@x402/core/schemas';
import type { PaymentPayload, PaymentRequired } from '@x402/core/types';
import type { ExactEIP3009Payload } from '@x402/evm';
import { getAddress, isHexString } from 'ethers';
import { checkReceipt } from './v2';

export type V2Facilitator = Pick<FacilitatorClient, 'verify' | 'settle'>;

function error(status: number, message: string) {
  return { status, headers: {}, body: JSON.stringify({ error: message }) };
}

/** Per-host reservations span endpoints and survive ambiguous settlement until expiry. */
export class V2Seller {
  private readonly reserved = new Map<string, number>();

  constructor(private readonly facilitator: V2Facilitator) {}

  async accept(required: PaymentRequired, signature?: string): Promise<
    | { status: number; headers: Record<string, string>; body: string }
    | { payer: string; headers: Record<string, string> }
  > {
    if (!signature) {
      return {
        ...error(402, 'Payment required'),
        headers: { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader(required) },
      };
    }

    const [offer] = required.accepts;
    let payload: PaymentPayload;
    let payer: string;
    let key: string;
    let expires: number;
    const now = Math.floor(Date.now() / 1000);
    try {
      payload = decodePaymentSignatureHeader(signature);
      PaymentPayloadV2Schema.parse(payload);
      const auth = (payload.payload as ExactEIP3009Payload).authorization;
      payer = getAddress(auth.from);
      expires = Number(auth.validBefore);
      if (payload.resource?.url !== required.resource.url ||
          !isDeepStrictEqual(payload.accepted, offer) ||
          !isHexString(payload.payload.signature) || !isHexString(auth.nonce, 32) ||
          getAddress(auth.to) !== offer.payTo || auth.value !== offer.amount ||
          !Number.isSafeInteger(expires) || expires <= now || expires > now + offer.maxTimeoutSeconds + 30) {
        return error(403, 'Payment does not match endpoint');
      }
      key = [offer.network, offer.asset, payer, auth.nonce.toLowerCase()].join(':');
    } catch {
      return error(403, 'Invalid PAYMENT-SIGNATURE');
    }

    for (const [nonce, expiry] of this.reserved) {
      if (expiry <= now) this.reserved.delete(nonce);
    }
    if (this.reserved.has(key)) return error(409, 'Payment already submitted');
    this.reserved.set(key, expires);
    let settling = false;
    try {
      const verification = await this.facilitator.verify(payload, offer);
      if (verification.isValid !== true ||
          (verification.payer !== undefined && getAddress(verification.payer) !== payer)) {
        return error(403, 'Payment verification failed');
      }
      settling = true;
      const receipt = await this.facilitator.settle(payload, offer);
      checkReceipt(receipt, offer, payer);
      return { payer, headers: { 'PAYMENT-RESPONSE': encodePaymentResponseHeader(receipt) } };
    } catch {
      return error(502, settling ? 'Check settlement before retrying' : 'Payment verification unavailable');
    } finally {
      if (!settling) this.reserved.delete(key);
    }
  }
}
