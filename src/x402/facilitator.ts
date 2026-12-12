import { createHash } from 'crypto';
import { parseEther } from 'ethers';
import type { AgentSigner } from '../wallet/signer';
import type { PaymentProofPayload, PaymentRequirements } from './types';
import { EvalancheError, EvalancheErrorCode } from '../utils/errors';
import { normalizePaymentChainId, normalizePaymentResource, parsePaymentAmount } from './validation';

function requirePaymentAmount(amount: string): bigint {
  const parsed = parsePaymentAmount(amount);
  if (parsed === undefined) {
    throw new EvalancheError('Invalid payment amount', EvalancheErrorCode.X402_PAYMENT_FAILED);
  }
  return parsed;
}

/**
 * Handles x402 facilitator interactions — creating and signing payments.
 */
export class X402Facilitator {
  private readonly wallet: AgentSigner;

  constructor(wallet: AgentSigner) {
    this.wallet = wallet;
  }

  /**
   * Create a signed payment proof for x402 requirements.
   * @param requirements - Payment requirements from the 402 response
   * @param request - Optional request body, expected chain ID, and URL to bind before signing
   * @returns Base64-encoded signed payment proof
   */
  async createPaymentProof(
    requirements: PaymentRequirements,
    request?: { body?: string; chainId?: number | string; url?: string },
  ): Promise<string> {
    requirePaymentAmount(requirements.amount);
    const chainId = normalizePaymentChainId(requirements.chainId);
    if (chainId === undefined) {
      throw new EvalancheError('Invalid payment chain ID', EvalancheErrorCode.X402_PAYMENT_FAILED);
    }
    if (request?.chainId !== undefined && chainId !== normalizePaymentChainId(request.chainId)) {
      throw new EvalancheError('Payment chain does not match the requested chain', EvalancheErrorCode.X402_PAYMENT_FAILED);
    }

    const target = normalizePaymentResource(request?.url);
    if (request?.url !== undefined && !target?.origin) {
      throw new EvalancheError('Invalid requested payment resource URL', EvalancheErrorCode.X402_PAYMENT_FAILED);
    }
    if (requirements.resource !== undefined) {
      const resource = normalizePaymentResource(requirements.resource, target?.origin);
      if (!resource || (target && (resource.origin !== target.origin || resource.path !== target.path))) {
        throw new EvalancheError('Payment resource does not match the requested URL', EvalancheErrorCode.X402_PAYMENT_FAILED);
      }
    } else if (requirements.nonce !== undefined) {
      throw new EvalancheError('Payment challenge is missing its resource', EvalancheErrorCode.X402_PAYMENT_FAILED);
    }

    try {
      const payload: PaymentProofPayload = {
        facilitator: requirements.facilitator,
        paymentAddress: requirements.paymentAddress,
        amount: requirements.amount,
        currency: requirements.currency,
        chainId,
        payer: this.wallet.address,
        resource: requirements.resource,
        nonce: requirements.nonce,
        issuedAt: requirements.issuedAt,
        expiresAt: requirements.expiresAt,
        bodyHash: requirements.bodyHash ?? X402Facilitator.hashBody(request?.body),
        timestamp: Date.now(),
      };

      const message = JSON.stringify(payload);
      const signature = await this.wallet.signMessage(message);

      const proof = Buffer.from(
        JSON.stringify({ payload, signature }),
      ).toString('base64');

      return proof;
    } catch (error) {
      throw new EvalancheError(
        'Failed to create x402 payment proof',
        EvalancheErrorCode.X402_PAYMENT_FAILED,
        error instanceof Error ? error : undefined,
      );
    }
  }

  /**
   * Validate that payment requirements don't exceed the max payment amount.
   * @param requirements - Payment requirements
   * @param maxPayment - Maximum payment in human-readable units (e.g. '0.01')
   * @returns true if within limits
   */
  static validatePaymentLimit(requirements: PaymentRequirements, maxPayment: string): boolean {
    const required = requirePaymentAmount(requirements.amount);
    const max = parseEther(maxPayment);
    return required <= max;
  }

  static hashBody(body?: string): string | undefined {
    if (body === undefined) return undefined;
    return createHash('sha256').update(body).digest('hex');
  }
}
