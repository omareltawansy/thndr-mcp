import type { FetchFn } from '../../src/data-sources/thndr/http-client';
import { rateLimitWaitMs } from '../../src/data-sources/thndr/http-client';
import { DEFAULT_RATE_LIMIT, type RateLimit, RequestLimiter } from './rate-limiter';

/** The HTTP client's own request timeout. It starts there before our queue, so it is started again after the wait. */
const TIMEOUT_MS = 20_000;

/** `THNDR_MAX_CONCURRENT_REQUESTS`, `THNDR_REQUESTS_PER_SECOND` and `THNDR_REQUEST_BURST`; 0 turns a limit off. */
export function rateLimitFromEnv(env: NodeJS.ProcessEnv = process.env): RateLimit {
  return {
    maxConcurrent: Math.floor(
      nonNegative(env.THNDR_MAX_CONCURRENT_REQUESTS, DEFAULT_RATE_LIMIT.maxConcurrent),
    ),
    requestsPerSecond: nonNegative(env.THNDR_REQUESTS_PER_SECOND, DEFAULT_RATE_LIMIT.requestsPerSecond),
    burst: Math.max(1, Math.floor(nonNegative(env.THNDR_REQUEST_BURST, DEFAULT_RATE_LIMIT.burst))),
  };
}

/** A number ≥ 0; unset or malformed values keep the default. */
function nonNegative(value: string | undefined, fallback: number): number {
  const trimmed = (value ?? '').trim();
  const parsed = Number(trimmed);
  return trimmed !== '' && Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * `fetch` behind one limiter. Give the result to every Thndr client of a process: they all count against the same
 * account. After any 429 the whole process waits for `Retry-After`, not just the request that got it.
 */
export function limitedFetch(
  inner: FetchFn = (input, init) => globalThis.fetch(input, init),
  limiter: Pick<RequestLimiter, 'acquire' | 'pause'> = new RequestLimiter(rateLimitFromEnv()),
): FetchFn {
  return async (input, init) => {
    const release = await limiter.acquire();
    try {
      const response = await inner(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.status === 429) limiter.pause(rateLimitWaitMs(response.headers.get('retry-after')));
      return response;
    } finally {
      release();
    }
  };
}
