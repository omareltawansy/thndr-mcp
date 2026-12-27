/**
 * Everything this fork adds to upstream (armaaar/thndr-mcp). `src/container.ts` is the only upstream file that knows
 * about it: it wraps `fetch` in `limitedFetch` and appends `extraUseCases`. See README.md in this folder.
 */
import type { MarketDataDependencies } from '../src/application/market-data/dependencies';
import type { UseCase } from '../src/application/use-case';
import { CLI_POSITIONALS } from '../src/presentation/cli/positionals';
import { GetTechnicalIndicators } from './technicals/get-technical-indicators';
import { GetTechnicalSummary } from './technicals/get-technical-summary';
import { ListTechnicalIndicators } from './technicals/list-technical-indicators';

export { limitedFetch } from './rate-limit/limited-fetch';

// Lets the CLI take these as plain arguments (`thndr get-technical-indicators COMI rsi`) instead of flags.
Object.assign(CLI_POSITIONALS, {
  get_technical_indicators: ['symbol', 'indicators'],
  get_technical_summary: ['symbols'],
});

export function extraUseCases(market: MarketDataDependencies): UseCase[] {
  return [new GetTechnicalIndicators(market), new GetTechnicalSummary(market), new ListTechnicalIndicators()];
}
