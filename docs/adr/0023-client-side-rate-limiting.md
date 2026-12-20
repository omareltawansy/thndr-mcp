# 0023. Client-side rate limiting, generous by default

- Status: Accepted
- Date: 2026-12-20

## Context

Thndr rate-limits its private API (429 answers, including on `/auth/refresh`). Some use cases fan out: resolving every
instrument of a watchlist, alert list or trading-metrics report sends one request per instrument, all at once. A large
account can therefore trip the limit, and until now each request only retried itself once after its own 429 while the
other requests kept hitting Thndr.

At the same time the server is used for time-sensitive reads (prices, order book, positions just before a trade in
the Thndr app), so a limiter must never slow an ordinary tool call down.

## Decision

We will send every Thndr request of a process through one shared `RequestLimiter` (`data-sources/thndr/rate-limiter.ts`),
wired in the composition root for all HTTP clients, since they all count against the same account:

- a token bucket with a **burst of 20** and a sustained **10 requests/second**, and at most **8 requests in flight**.
  A single tool call (typically 1–5 requests) always fits in the burst and goes out at full speed; only long fan-outs
  are spread out;
- after any 429 the limiter **pauses every new request** for Thndr's `Retry-After` (capped at 5 s, else 1 s), so the
  process backs off as a whole. Reads are still retried once, as before; writes are not;
- a slot is taken only once the access token is in hand, so a token refresh never waits behind the request that
  needed it, and is held until the response headers arrive (reading the body does not count). A queued request
  cannot be withdrawn: a cancelled tool call keeps its place, which is harmless with these limits;
- the limits are configurable (`THNDR_MAX_CONCURRENT_REQUESTS`, `THNDR_REQUESTS_PER_SECOND`, `THNDR_REQUEST_BURST`);
  `0` turns the concurrency or rate limit off (the burst is at least 1).

## Consequences

- Fan-outs over dozens of instruments take a few seconds instead of failing with 429.
- Ordinary calls are unaffected; users who need more throughput can raise or remove the limits.
- The limiter is per process: an MCP server and a CLI running at the same time each have their own budget.
