import { describe, expect, it } from 'vitest';
import { loadConfig, THNDRX_RUNTIME_VERSION } from '../config';
import { DEFAULT_RATE_LIMIT } from '../data-sources/thndr/rate-limiter';

describe('loadConfig', () => {
  it('uses defaults', () => {
    const c = loadConfig({ HOME: '/home/u' });
    expect(c).toMatchObject({
      apiBaseUrl: 'https://prod.thndr.app',
      webBaseUrl: 'https://x.thndr.app/api',
      runtimeVersion: THNDRX_RUNTIME_VERSION,
      language: 'en',
      logLevel: 'info',
    });
    expect(c.sessionFile).toMatch(/thndr-mcp[/\\]session\.json$/);
    expect(c.userAgent).toContain('thndr-mcp');
    expect(c.deviceName).toBe('thndr-mcp');
    expect(c.loginOnDemand).toBe(true);
    expect(c.rateLimit).toEqual(DEFAULT_RATE_LIMIT);
  });

  it('honours overrides', () => {
    const c = loadConfig({
      THNDR_API_BASE_URL: 'https://a',
      THNDR_WEB_BASE_URL: 'https://b',
      THNDR_RUNTIME_VERSION: '9.9.9',
      THNDR_LANGUAGE: 'ar',
      THNDR_SESSION_FILE: '/tmp/s.json',
      THNDR_LOG_LEVEL: 'debug',
      THNDR_USER_AGENT: 'ua',
      THNDR_DEVICE_NAME: 'my-laptop',
      THNDR_LOGIN_ON_DEMAND: 'off',
      THNDR_MAX_CONCURRENT_REQUESTS: '4',
      THNDR_REQUESTS_PER_SECOND: '2.5',
      THNDR_REQUEST_BURST: '6',
    });
    expect(c).toEqual({
      apiBaseUrl: 'https://a',
      webBaseUrl: 'https://b',
      runtimeVersion: '9.9.9',
      language: 'ar',
      sessionFile: '/tmp/s.json',
      logLevel: 'debug',
      userAgent: 'ua',
      deviceName: 'my-laptop',
      loginOnDemand: false,
      rateLimit: { maxConcurrent: 4, requestsPerSecond: 2.5, burst: 6 },
    });
  });

  it('keeps login on demand unless it is switched off', () => {
    for (const value of ['off', 'OFF', '0', 'no', ' false ']) {
      expect(loadConfig({ THNDR_LOGIN_ON_DEMAND: value }).loginOnDemand).toBe(false);
    }
    for (const value of ['', 'on', 'maybe']) {
      expect(loadConfig({ THNDR_LOGIN_ON_DEMAND: value }).loginOnDemand).toBe(true);
    }
  });

  it('turns a rate limit off with 0 and keeps the default for malformed values', () => {
    expect(
      loadConfig({
        THNDR_MAX_CONCURRENT_REQUESTS: '0',
        THNDR_REQUESTS_PER_SECOND: '0',
        THNDR_REQUEST_BURST: '0',
      }).rateLimit,
    ).toEqual({ maxConcurrent: 0, requestsPerSecond: 0, burst: 1 });
    expect(
      loadConfig({
        THNDR_MAX_CONCURRENT_REQUESTS: '2.7',
        THNDR_REQUESTS_PER_SECOND: '0.5',
        THNDR_REQUEST_BURST: '0.5',
      }).rateLimit,
    ).toEqual({ maxConcurrent: 2, requestsPerSecond: 0.5, burst: 1 });
    for (const value of ['', ' ', '-1', 'fast', 'Infinity']) {
      expect(
        loadConfig({
          THNDR_MAX_CONCURRENT_REQUESTS: value,
          THNDR_REQUESTS_PER_SECOND: value,
          THNDR_REQUEST_BURST: value,
        }).rateLimit,
      ).toEqual(DEFAULT_RATE_LIMIT);
    }
  });
});
