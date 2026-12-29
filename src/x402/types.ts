/** x402 payment requirements parsed from a 402 response */
export interface PaymentRequirements {
  facilitator: string;
  paymentAddress: string;
  amount: string;
  currency: string;
  chainId: number;
  resource?: string;
  nonce?: string;
  issuedAt?: number;
  expiresAt?: number;
  bodyHash?: string;
  extra?: Record<string, unknown>;
}

export interface PaymentProofPayload {
  facilitator: string;
  paymentAddress: string;
  amount: string;
  currency: string;
  chainId: number;
  payer: string;
  resource?: string;
  nonce?: string;
  issuedAt?: number;
  expiresAt?: number;
  bodyHash?: string;
  timestamp: number;
}

/** Explicit EIP-3009 token and EIP-712 domain for exact EVM payments. */
export interface X402V2Token {
  asset: string;
  decimals: number;
  name: string;
  version: string;
}

/** Options for an x402 pay-and-fetch request */
export interface PayAndFetchOptions {
  maxPayment: string;
  /** Opt in to V2. Requires chainId. maxPayment is in human token units. */
  x402V2?: X402V2Token & { payTo: string };
  /** Optional expected chain ID, as a number, decimal string, or hex string. */
  chainId?: number | string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** Result of an x402 pay-and-fetch request */
export interface PayAndFetchResult {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** V2 settlement transaction hash reported by the server, or the legacy proof. */
  paymentHash?: string;
}
