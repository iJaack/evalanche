import { x402Client } from '@x402/core/client';
import {
  decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader,
} from '@x402/core/http';
import { PaymentRequiredV2Schema } from '@x402/core/schemas';
import type { PaymentRequirements, SettleResponse } from '@x402/core/types';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { getAddress, isHexString, parseUnits, ZeroAddress, type TypedDataField } from 'ethers';
import { EvalancheError, EvalancheErrorCode } from '../utils/errors';
import type { AgentSigner } from '../wallet/signer';
import type { X402V2Token } from './types';
import { normalizePaymentChainId } from './validation';

export const MAX_TIMEOUT_SECONDS = 300;

export function exactRequirements(
  token: X402V2Token, chainId: unknown, recipient: string, value: string,
): PaymentRequirements {
  const chain = normalizePaymentChainId(chainId);
  const asset = getAddress(token.asset);
  const payTo = getAddress(recipient);
  if (!chain || asset === ZeroAddress || payTo === ZeroAddress ||
      !token.name.trim() || !token.version.trim() ||
      !Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 18) {
    throw new Error('Invalid x402 V2 network, token or recipient');
  }
  const amount = parseUnits(value, token.decimals);
  if (amount <= 0n) throw new Error('Expected positive x402 V2 amount');
  return {
    scheme: 'exact', network: `eip155:${chain}`, asset, payTo,
    amount: amount.toString(), maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
    extra: { name: token.name, version: token.version, assetTransferMethod: 'eip3009' },
  };
}

export function checkReceipt(
  receipt: SettleResponse, offer: PaymentRequirements, payer: string,
): void {
  if (receipt.success !== true || receipt.network !== offer.network ||
      !isHexString(receipt.transaction, 32) ||
      (receipt.amount !== undefined && receipt.amount !== offer.amount) ||
      (receipt.payer !== undefined && getAddress(receipt.payer) !== getAddress(payer))) {
    throw new Error('Invalid x402 V2 settlement receipt');
  }
}

export async function signOffer(
  wallet: AgentSigner, target: URL, headers: Headers, limit: PaymentRequirements,
) {
  const header = headers.get('PAYMENT-REQUIRED');
  if (!header) throw new Error('Missing PAYMENT-REQUIRED');
  const required = decodePaymentRequiredHeader(header);
  PaymentRequiredV2Schema.parse(required);
  if (new URL(required.resource.url).href !== target.href) {
    throw new Error('Unexpected x402 V2 resource');
  }

  const matches = required.accepts.filter(r =>
    r.scheme === 'exact' && r.network === limit.network &&
    r.asset.toLowerCase() === limit.asset.toLowerCase() &&
    r.payTo.toLowerCase() === limit.payTo.toLowerCase() &&
    r.extra?.name === limit.extra.name && r.extra.version === limit.extra.version &&
    (r.extra.assetTransferMethod ?? 'eip3009') === 'eip3009' &&
    Number.isInteger(r.maxTimeoutSeconds) && r.maxTimeoutSeconds > 0 &&
    r.maxTimeoutSeconds <= MAX_TIMEOUT_SECONDS && /^[1-9]\d{0,77}$/.test(r.amount));
  if (!matches.length) throw new Error('No matching x402 V2 offer');
  const offer = matches.find(r => BigInt(r.amount) <= BigInt(limit.amount));
  if (!offer) {
    throw new EvalancheError('Payment exceeds maxPayment', EvalancheErrorCode.X402_PAYMENT_EXCEEDED);
  }

  const scheme = new ExactEvmScheme({
    address: wallet.address as `0x${string}`,
    async signTypedData({ domain, types, message }) {
      return await wallet.signTypedData(domain, types as Record<string, TypedDataField[]>, message) as `0x${string}`;
    },
  });
  const client = new x402Client().register(limit.network, scheme).setSpendControls({
    allowedAssets: [{ network: limit.network, asset: limit.asset, maxAmountPerPayment: limit.amount }],
  });
  const payload = await client.createPaymentPayload({
    x402Version: 2, resource: required.resource, accepts: [offer],
  });
  return { offer, signature: encodePaymentSignatureHeader(payload) };
}

export function readReceipt(headers: Headers, offer: PaymentRequirements, payer: string): string {
  const header = headers.get('PAYMENT-RESPONSE');
  if (!header) throw new Error('Missing PAYMENT-RESPONSE');
  const receipt = decodePaymentResponseHeader(header);
  checkReceipt(receipt, offer, payer);
  return receipt.transaction;
}
