import { describe, expect, it, vi } from 'vitest';
import { limitedFetch, rateLimitFromEnv } from '../limited-fetch';
import { DEFAULT_RATE_LIMIT } from '../rate-limiter';

const fakeLimiter = () => {
  const release = vi.fn();
  return { release, acquire: vi.fn(async () => release), pause: vi.fn() };
};

describe('limitedFetch', () => {
  it('takes a slot for each request and gives it back, even when the request fails', async () => {
    const limiter = fakeLimiter();
    await limitedFetch(async () => new Response('{}'), limiter)('https://api.test/x');
    expect(limiter.release).toHaveBeenCalledTimes(1);
    const failing = limitedFetch(async () => {
      throw new TypeError('fetch failed');
    }, limiter);
    await expect(failing('https://api.test/x')).rejects.toThrow('fetch failed');
    expect(limiter.acquire).toHaveBeenCalledTimes(2);
    expect(limiter.release).toHaveBeenCalledTimes(2);
    expect(limiter.pause).not.toHaveBeenCalled();
  });

  it('pauses everything after a 429 for Retry-After, or 1 s without one', async () => {
    const limiter = fakeLimiter();
    const answers = [
      new Response('', { status: 429, headers: { 'retry-after': '3' } }),
      new Response('', { status: 429 }),
    ];
    const fetch = limitedFetch(async () => answers.shift() as Response, limiter);
    await fetch('https://api.test/x');
    expect(limiter.pause).toHaveBeenLastCalledWith(3_000);
    await fetch('https://api.test/x');
    expect(limiter.pause).toHaveBeenLastCalledWith(1_000);
  });

  it('starts the timeout after the wait for a slot and keeps the rest of the request', async () => {
    const waited = AbortSignal.abort();
    const inner = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response('{}'));
    await limitedFetch(inner, fakeLimiter())('https://api.test/x', {
      method: 'POST',
      body: 'b',
      signal: waited,
    });
    const init = inner.mock.calls[0]?.[1];
    expect(init).toMatchObject({ method: 'POST', body: 'b' });
    expect(init?.signal?.aborted).toBe(false);
  });
});

describe('rateLimitFromEnv', () => {
  it('reads the limits, 0 turns one off, malformed values keep the default', () => {
    const read = (value: string) =>
      rateLimitFromEnv({
        THNDR_MAX_CONCURRENT_REQUESTS: value,
        THNDR_REQUESTS_PER_SECOND: value,
        THNDR_REQUEST_BURST: value,
      });
    expect(rateLimitFromEnv({})).toEqual(DEFAULT_RATE_LIMIT);
    expect(read('2.5')).toEqual({ maxConcurrent: 2, requestsPerSecond: 2.5, burst: 2 });
    expect(read('0')).toEqual({ maxConcurrent: 0, requestsPerSecond: 0, burst: 1 });
    for (const bad of ['', ' ', '-1', 'fast', 'Infinity']) expect(read(bad)).toEqual(DEFAULT_RATE_LIMIT);
  });
});
