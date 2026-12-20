/** Limits for the requests this process sends to Thndr. A value of 0 turns that limit off. */
export interface RateLimit {
  /** Requests in flight at once. */
  maxConcurrent: number;
  /** Sustained request rate. */
  requestsPerSecond: number;
  /** Requests that may start at once before the sustained rate applies (token bucket size). */
  burst: number;
}

/**
 * Generous by design: a burst covers any single tool call at full speed (time-sensitive reads are never slowed), and
 * only sustained fan-outs (e.g. resolving dozens of instruments) are spread out before Thndr answers 429.
 */
export const DEFAULT_RATE_LIMIT: RateLimit = Object.freeze({
  maxConcurrent: 8,
  requestsPerSecond: 10,
  burst: 20,
});

/** Gives back the slot taken by `acquire`. Calling it more than once has no further effect. */
export type Release = () => void;

/**
 * One limiter shared by every Thndr HTTP client of a process: a token bucket (sustained rate with a burst) plus a cap
 * on requests in flight. Waiters are served first come, first served. After a 429, `pause` holds every new request
 * back until Thndr's `Retry-After` has passed, so the process backs off as a whole instead of request by request.
 */
export class RequestLimiter {
  private readonly limit: RateLimit;
  private tokens: number;
  private refilledAt: number;
  private active = 0;
  private pausedUntil = 0;
  private readonly waiting: Array<(release: Release) => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    limit: RateLimit = DEFAULT_RATE_LIMIT,
    private readonly now: () => number = Date.now,
  ) {
    this.limit = {
      maxConcurrent: Math.max(0, Math.floor(limit.maxConcurrent)),
      requestsPerSecond: Math.max(0, limit.requestsPerSecond),
      burst: Math.max(1, Math.floor(limit.burst)),
    };
    this.tokens = this.limit.burst;
    this.refilledAt = this.now();
  }

  /** Resolves with a release function once the request may be sent. */
  acquire(): Promise<Release> {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      this.pump();
    });
  }

  /** Holds back every request not yet sent for `ms` (a 429's `Retry-After`). */
  pause(ms: number): void {
    if (!(ms > 0)) return;
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms);
  }

  private pump(): void {
    if (this.timer) return; // a wake-up is already scheduled and will serve the queue
    while (this.waiting.length > 0) {
      const now = this.now();
      if (now < this.pausedUntil) {
        this.wakeIn(this.pausedUntil - now);
        return;
      }
      if (this.limit.maxConcurrent > 0 && this.active >= this.limit.maxConcurrent) return; // a release pumps again
      if (this.limit.requestsPerSecond > 0) {
        this.refill(now);
        if (this.tokens < 1) {
          this.wakeIn(((1 - this.tokens) / this.limit.requestsPerSecond) * 1_000);
          return;
        }
        this.tokens -= 1;
      }
      this.active += 1;
      (this.waiting.shift() as (release: Release) => void)(this.releaser());
    }
  }

  private refill(now: number): void {
    const elapsed = Math.max(0, now - this.refilledAt) / 1_000;
    this.tokens = Math.min(this.limit.burst, this.tokens + elapsed * this.limit.requestsPerSecond);
    this.refilledAt = now;
  }

  private wakeIn(ms: number): void {
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.pump();
      },
      Math.max(1, Math.ceil(ms)),
    );
  }

  private releaser(): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      this.pump();
    };
  }
}
