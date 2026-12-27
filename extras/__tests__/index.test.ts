import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { compose } from '../../src/container';
import { CLI_POSITIONALS } from '../../src/presentation/cli/positionals';

describe('extras', () => {
  it('are offered next to every upstream tool, once each', () => {
    const names = compose(loadConfig({ THNDR_SESSION_FILE: '/nonexistent/session.json' })).useCases.map(
      (u) => u.name,
    );
    expect(new Set(names).size).toBe(names.length);
    expect(names.slice(-3)).toEqual([
      'get_technical_indicators',
      'get_technical_summary',
      'list_technical_indicators',
    ]);
    expect(CLI_POSITIONALS.get_technical_indicators).toEqual(['symbol', 'indicators']);
  });
});
