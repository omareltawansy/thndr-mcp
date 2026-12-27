import { defineConfig } from 'vitest/config';

/** Upstream's config only looks in src/. Run with: npx vitest run --config extras/vitest.config.ts */
export default defineConfig({
  test: { include: ['extras/**/__tests__/**/*.test.ts'], environment: 'node', restoreMocks: true },
});
