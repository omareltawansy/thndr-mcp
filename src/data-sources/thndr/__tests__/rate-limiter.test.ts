import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RATE_LIMIT, type Release, RequestLimiter } from '../rate-limiter';

/** Acquires `count` slots and reports how many were granted so far. */
function acquireMany(limiter: RequestLimiter, count: number) {
  const granted: Release[] = [];
  for (let i = 0; i < count; i++) void limiter.acquire().then((release) => granted.push(release));
  return granted;
}

describe('RequestLimiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets a whole burst through at once, then spreads the rest at the sustained rate', async () => {
    const limiter = new RequestLimiter({ maxConcurrent: 0, requestsPerSecond: 10, burst: 3 }, Date.now);
    const granted = acquireMany(limiter, 5);
    await vi.advanceTimersByTimeAsync(0);
    expect(granted).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(100);
    expect(granted).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(100);
    expect(granted).toHaveLength(5);
  });

  it('refills the bucket while idle, up to the burst size', async () => {
    const limiter = new RequestLimiter({ maxConcurrent: 0, requestsPerSecond: 10, burst: 2 }, Date.now);
    acquireMany(limiter, 2);
    await vi.advanceTimersByTimeAsync(10_000);
    const granted = acquireMany(limiter, 3);
    await vi.advanceTimersByTimeAsync(0);
    expect(granted).toHaveLength(2);
  });

  it('caps requests in flight and serves the next waiter on release, first come first served', async () => {
    const limiter = new RequestLimiter({ maxConcurrent: 2, requestsPerSecond: 0, burst: 1 }, Date.now);
    const order: number[] = [];
    const releases: Release[] = [];
    for (const id of [1, 2, 3, 4]) {
      void limiter.acquire().then((release) => {
        order.push(id);
        releases.push(release);
      });
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([1, 2]);
    releases[0]?.();
    releases[0]?.(); // a second release of the same slot changes nothing
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([1, 2, 3]);
    releases[1]?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([1, 2, 3, 4]);
  });

  it('holds every new request back while paused after a 429', async () => {
    const limiter = new RequestLimiter({ maxConcurrent: 0, requestsPerSecond: 0, burst: 1 }, Date.now);
    limiter.pause(2_000);
    limiter.pause(500); // a shorter pause never cuts a longer one short
    limiter.pause(0);
    const granted = acquireMany(limiter, 2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(granted).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(granted).toHaveLength(2);
  });

  it('is unlimited with both limits off, and defaults to the generous limits', async () => {
    const unlimited = new RequestLimiter({ maxConcurrent: 0, requestsPerSecond: 0, burst: 0 });
    const granted = acquireMany(unlimited, 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(granted).toHaveLength(100);

    const defaults = new RequestLimiter();
    const first = acquireMany(defaults, DEFAULT_RATE_LIMIT.maxConcurrent + 1);
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveLength(DEFAULT_RATE_LIMIT.maxConcurrent);
  });
});
