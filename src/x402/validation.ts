import { parseEther } from 'ethers';

/** Parse a positive decimal amount exactly in 18-decimal base units. */
export function parsePaymentAmount(value: unknown): bigint | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const amount = parseEther(value);
    return amount > 0n ? amount : undefined;
  } catch {
    return undefined;
  }
}

export function normalizePaymentChainId(value: unknown): number | undefined {
  const chainId = typeof value === 'string' && /^(?:[0-9]+|0x[0-9a-f]+)$/i.test(value)
    ? Number(value)
    : value;
  return typeof chainId === 'number' && Number.isSafeInteger(chainId) && chainId > 0
    ? chainId
    : undefined;
}

/** Compare HTTP(S) origin and case-sensitive path, ignoring query, fragment and one trailing slash. */
export function normalizePaymentResource(
  value: unknown,
  requestOrigin?: string,
): { origin?: string; path: string } | undefined {
  if (typeof value !== 'string' || /[\s\\]/.test(value)) return undefined;
  const isPath = value.startsWith('/') && !value.startsWith('//');
  if (!isPath && !/^https?:\/\//i.test(value)) return undefined;
  try {
    const url = isPath ? new URL(value, requestOrigin ?? 'https://x402.invalid') : new URL(value);
    if (url.username || url.password) return undefined;
    return {
      origin: isPath ? requestOrigin : url.origin,
      path: url.pathname.replace(/\/$/, '') || '/',
    };
  } catch {
    return undefined;
  }
}
