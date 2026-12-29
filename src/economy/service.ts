import { randomBytes } from 'crypto';
import { verifyMessage } from 'ethers';
import { EvalancheError, EvalancheErrorCode } from '../utils/errors';
import { X402Facilitator } from '../x402/facilitator';
import type { PaymentProofPayload, PaymentRequirements, X402V2Token } from '../x402/types';
import { assertSafeUrl } from '../utils/safe-fetch';
import { exactRequirements } from '../x402/v2';
import { V2Seller, type V2Facilitator } from '../x402/v2-server';
import { normalizePaymentChainId, parsePaymentAmount } from '../x402/validation';

interface PaymentChallenge {
  path: string;
  chainId: number;
  expiresAt: number;
  bodyHash?: string;
  state: 'available' | 'reserved' | 'used';
}

/** Configuration for a payment-gated endpoint */
export interface ServiceEndpoint {
  /** URL path for this endpoint (e.g. "/audit") */
  path: string;
  /** Price per call in human-readable units (e.g. "0.01" for 0.01 ETH) */
  price: string;
  /** Currency symbol (e.g. "ETH", "AVAX") */
  currency: string;
  /** Chain ID where payments are accepted */
  chainId: number;
  /** The handler function that produces the response content */
  handler: (body?: string) => Promise<string> | string;
  /** Use V2 exact EIP-3009 payments at this canonical HTTPS resource. */
  x402V2?: X402V2Token & { resourceUrl: string };
  /**
   * Verification mode for incoming proofs. `settled` requires the host-level
   * settlement verifier to confirm payment before serving. `signed-intent`
   * preserves the old behavior and should only be used for trusted peers.
   */
  paymentMode?: 'settled' | 'signed-intent';
}

export interface SettlementVerificationRequest {
  payload: PaymentProofPayload;
  endpoint: Omit<ServiceEndpoint, 'handler'>;
  path: string;
  payer: string;
  body?: string;
}

export type SettlementVerifier = (
  request: SettlementVerificationRequest,
) => Promise<{ valid: boolean; reason?: string }> | { valid: boolean; reason?: string };

export interface AgentServiceHostOptions {
  settlementVerifier?: SettlementVerifier;
  /** Trusted V2 facilitator, e.g. an @x402/core HTTPFacilitatorClient. */
  facilitatorClient?: V2Facilitator;
}

/** A received and verified payment */
export interface ReceivedPayment {
  /** Payer's address */
  from: string;
  /** Amount in human-readable units */
  amount: string;
  /** Currency symbol */
  currency: string;
  /** Chain ID */
  chainId: number;
  /** Endpoint path that was paid for */
  path: string;
  /** Unix timestamp (ms) when the payment was received */
  timestamp: number;
}

/** Revenue summary */
export interface RevenueSummary {
  /** Total number of paid requests served */
  totalRequests: number;
  /** Payments grouped by endpoint path */
  byEndpoint: Record<string, { count: number; payments: ReceivedPayment[] }>;
}

/**
 * AgentServiceHost enables an agent to serve payment-gated endpoints.
 * This is the server-side complement to x402 — instead of paying for content,
 * this agent RECEIVES payment and provides content.
 *
 * Flow (from the caller's perspective):
 * 1. Caller hits the endpoint
 * 2. Agent responds with 402 + payment requirements
 * 3. Caller signs a payment proof and retries
 * 4. Agent verifies the proof signature and serves the response
 *
 * Usage:
 * ```ts
 * const host = new AgentServiceHost('0xAgentAddress');
 *
 * host.serve({
 *   path: '/audit',
 *   price: '0.01',
 *   currency: 'ETH',
 *   chainId: 8453,
 *   handler: async (body) => JSON.stringify({ result: 'audit complete' }),
 * });
 *
 * // When a request comes in:
 * const response = await host.handleRequest('/audit', undefined, paymentProof);
 * ```
 */
export class AgentServiceHost {
  private static readonly CHALLENGE_TTL_MS = 5 * 60 * 1000;
  private readonly _agentAddress: string;
  private readonly _seller?: V2Seller;
  private readonly _settlementVerifier?: SettlementVerifier;
  private readonly _endpoints: Map<string, ServiceEndpoint> = new Map();
  private readonly _payments: ReceivedPayment[] = [];
  private readonly _challenges = new Map<string, PaymentChallenge>();

  constructor(agentAddress: string, options: AgentServiceHostOptions = {}) {
    this._agentAddress = agentAddress;
    if (options.facilitatorClient) this._seller = new V2Seller(options.facilitatorClient);
    this._settlementVerifier = options.settlementVerifier;
  }

  /**
   * Register a payment-gated endpoint.
   * If an endpoint with the same path already exists, it is replaced.
   */
  serve(endpoint: ServiceEndpoint): void {
    if (!endpoint.path || !endpoint.handler) {
      throw new EvalancheError(
        'Endpoint requires path, price, and handler',
        EvalancheErrorCode.DISCOVERY_ERROR,
      );
    }
    // The parser accepts extra trailing zeros. Limit the configured price to 18 fractional digits.
    if (parsePaymentAmount(endpoint.price) === undefined || (endpoint.price.split('.')[1]?.length ?? 0) > 18) {
      throw new EvalancheError(
        'Endpoint price must be a positive decimal string with at most 18 fractional digits',
        EvalancheErrorCode.DISCOVERY_ERROR,
      );
    }
    const chainId = normalizePaymentChainId(endpoint.chainId);
    if (chainId === undefined) {
      throw new EvalancheError('Endpoint requires a valid chain ID', EvalancheErrorCode.DISCOVERY_ERROR);
    }
    if (endpoint.x402V2) {
      const resource = assertSafeUrl(endpoint.x402V2.resourceUrl);
      if (!this._seller || endpoint.paymentMode === 'signed-intent' ||
          resource.pathname !== endpoint.path || resource.hash || resource.username || resource.password) {
        throw new EvalancheError(
          'V2 requires a facilitator, settlement and a matching resource URL',
          EvalancheErrorCode.DISCOVERY_ERROR,
        );
      }
      exactRequirements(endpoint.x402V2, chainId, this._agentAddress, endpoint.price);
      endpoint = { ...endpoint, x402V2: Object.freeze({ ...endpoint.x402V2, resourceUrl: resource.href }) };
    }
    this._endpoints.set(endpoint.path, { ...endpoint, chainId });
  }

  /** Remove an endpoint by path. Returns true if found and removed. */
  unserve(path: string): boolean {
    return this._endpoints.delete(path);
  }

  /** List all active endpoints (without handler functions) */
  listEndpoints(): Array<Omit<ServiceEndpoint, 'handler'>> {
    return Array.from(this._endpoints.values()).map(({ handler, ...rest }) => rest);
  }

  /**
   * Handle an incoming request to a payment-gated endpoint.
   *
   * - If no payment proof: returns a 402 challenge with requirements.
   * - If valid payment proof: executes the handler and returns the content.
   * - If invalid proof: returns an error.
   *
   * @param path - Endpoint path
   * @param body - Optional request body
   * @param paymentProof - PAYMENT-SIGNATURE for V2, x-payment-proof for legacy
   * @returns Object with status code and body
   */
  async handleRequest(
    path: string,
    body?: string,
    paymentProof?: string,
  ): Promise<{ status: number; headers: Record<string, string>; body: string }> {
    const endpoint = this._endpoints.get(path);
    if (!endpoint) {
      return { status: 404, headers: {}, body: JSON.stringify({ error: `No endpoint at ${path}` }) };
    }

    let payer: string;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (endpoint.x402V2) {
      const result = await this._seller!.accept({
        x402Version: 2,
        resource: { url: endpoint.x402V2.resourceUrl, mimeType: 'application/json' },
        accepts: [exactRequirements(endpoint.x402V2, endpoint.chainId, this._agentAddress, endpoint.price)],
      }, paymentProof);
      if ('status' in result) return result;
      payer = result.payer;
      Object.assign(headers, result.headers);
    } else {
      if (!paymentProof) {
        const requirements = this._createRequirements(path, body, endpoint);
        return {
          status: 402,
          headers: { 'x-payment-requirements': JSON.stringify(requirements) },
          body: JSON.stringify({ error: 'Payment required', requirements }),
        };
      }
      const verification = await this._verifyPaymentProof(paymentProof, endpoint, path, body);
      if (!verification.valid) {
        return { status: 403, headers: {}, body: JSON.stringify({ error: verification.reason }) };
      }
      payer = verification.payer!;
    }

    // Record the payment
    this._payments.push({
      from: payer,
      amount: endpoint.price,
      currency: endpoint.currency,
      chainId: endpoint.chainId,
      path,
      timestamp: Date.now(),
    });

    // Execute the handler
    try {
      return { status: 200, headers, body: await endpoint.handler(body) };
    } catch (error) {
      if (!endpoint.x402V2) throw error;
      // Preserve the receipt even when the paid handler fails.
      return { status: 500, headers, body: JSON.stringify({ error: 'Handler failed after settlement' }) };
    }
  }

  /** Get revenue summary across all endpoints */
  getRevenue(): RevenueSummary {
    const byEndpoint: RevenueSummary['byEndpoint'] = {};

    for (const payment of this._payments) {
      if (!byEndpoint[payment.path]) {
        byEndpoint[payment.path] = { count: 0, payments: [] };
      }
      byEndpoint[payment.path].count++;
      byEndpoint[payment.path].payments.push(payment);
    }

    return {
      totalRequests: this._payments.length,
      byEndpoint,
    };
  }

  /** Get total payments received */
  get paymentCount(): number {
    return this._payments.length;
  }

  /**
   * Verify a base64-encoded x402 payment proof.
   * Bind the signed payment to the issued challenge and reserve it before settlement.
   */
  private async _verifyPaymentProof(
    proof: string,
    endpoint: ServiceEndpoint,
    path: string,
    body?: string,
  ): Promise<{ valid: boolean; payer?: string; reason?: string }> {
    try {
      const decoded = JSON.parse(Buffer.from(proof, 'base64').toString('utf-8'));
      const { payload, signature } = decoded as {
        payload?: PaymentProofPayload;
        signature?: string;
      };

      if (!payload || !signature) {
        return { valid: false, reason: 'Missing payload or signature in proof' };
      }

      this._cleanupChallenges();

      const challenge = payload.nonce ? this._challenges.get(payload.nonce) : undefined;
      if (!payload.nonce || !challenge) {
        return { valid: false, reason: 'Unknown or expired payment challenge' };
      }
      if (challenge.state === 'used') {
        return { valid: false, reason: 'Payment proof has already been used' };
      }
      if (challenge.state === 'reserved') {
        return { valid: false, reason: 'Payment challenge is already being verified' };
      }
      if (payload.expiresAt && Date.now() > payload.expiresAt) {
        return { valid: false, reason: 'Payment proof has expired' };
      }

      // Verify the signature recovers to a valid address
      const message = JSON.stringify(payload);
      const recoveredAddress = verifyMessage(message, signature);
      if (payload.payer && payload.payer.toLowerCase() !== recoveredAddress.toLowerCase()) {
        return { valid: false, reason: 'Payment proof payer does not match signature' };
      }

      // Check payment is addressed to this agent
      if (payload.paymentAddress?.toLowerCase() !== this._agentAddress.toLowerCase()) {
        return { valid: false, reason: 'Payment not addressed to this agent' };
      }

      const chainId = normalizePaymentChainId(payload.chainId);
      if (endpoint.chainId !== challenge.chainId) {
        return { valid: false, reason: 'Wrong chain: endpoint chain changed since the challenge was issued' };
      }
      if (chainId === undefined || chainId !== challenge.chainId) {
        return { valid: false, reason: `Wrong chain: expected ${challenge.chainId}, got ${payload.chainId}` };
      }
      if (payload.currency !== endpoint.currency) {
        return { valid: false, reason: `Wrong currency: expected ${endpoint.currency}, got ${payload.currency ?? 'unknown'}` };
      }
      if (payload.resource !== path || challenge.path !== path) {
        return { valid: false, reason: `Payment proof does not match requested path ${path}` };
      }

      const actualBodyHash = X402Facilitator.hashBody(body);
      if ((challenge.bodyHash ?? payload.bodyHash ?? actualBodyHash) !== actualBodyHash) {
        return { valid: false, reason: 'Payment proof does not match request body' };
      }

      const paidAmount = parsePaymentAmount(payload.amount);
      const requiredAmount = parsePaymentAmount(endpoint.price);
      if (paidAmount === undefined) {
        return { valid: false, reason: 'Invalid payment amount' };
      }
      if (requiredAmount === undefined) {
        return { valid: false, reason: 'Invalid endpoint price' };
      }
      if (paidAmount < requiredAmount) {
        return { valid: false, reason: `Insufficient payment: expected ${endpoint.price} ${endpoint.currency}, got ${payload.amount}` };
      }

      // The state check and reservation are synchronous. Retain the challenge until its TTL.
      challenge.state = 'reserved';
      try {
        if (endpoint.paymentMode !== 'signed-intent') {
          if (!this._settlementVerifier) {
            return { valid: false, reason: 'Settlement verification is not configured' };
          }
          const { handler, ...publicEndpoint } = endpoint;
          const settlement = await this._settlementVerifier({
            payload: { ...payload, chainId },
            endpoint: publicEndpoint,
            path,
            payer: recoveredAddress,
            body,
          });
          if (settlement.valid !== true) {
            return { valid: false, reason: settlement.reason ?? 'Settlement verification failed' };
          }
        }

        // Settlement stays consumed even if the application handler later fails.
        challenge.state = 'used';
        return { valid: true, payer: recoveredAddress };
      } catch {
        return { valid: false, reason: 'Settlement verification failed' };
      } finally {
        if (challenge.state === 'reserved') challenge.state = 'available';
      }
    } catch {
      return { valid: false, reason: 'Invalid payment proof format' };
    }
  }

  private _createRequirements(
    path: string,
    body: string | undefined,
    endpoint: ServiceEndpoint,
  ): PaymentRequirements {
    this._cleanupChallenges();
    const nonce = randomBytes(16).toString('hex');
    const issuedAt = Date.now();
    const expiresAt = issuedAt + AgentServiceHost.CHALLENGE_TTL_MS;
    const bodyHash = X402Facilitator.hashBody(body);

    this._challenges.set(nonce, { path, chainId: endpoint.chainId, expiresAt, bodyHash, state: 'available' });

    return {
      facilitator: this._agentAddress,
      paymentAddress: this._agentAddress,
      amount: endpoint.price,
      currency: endpoint.currency,
      chainId: endpoint.chainId,
      resource: path,
      nonce,
      issuedAt,
      expiresAt,
      bodyHash,
    };
  }

  private _cleanupChallenges(): void {
    const now = Date.now();
    for (const [nonce, challenge] of this._challenges) {
      if (challenge.expiresAt <= now) {
        this._challenges.delete(nonce);
      }
    }
  }
}
