import type { MarketDataDependencies } from '../../src/application/market-data/dependencies';
import { dataMarket } from '../../src/application/market-data/services/snapshot-market';
import { type CandleResolution, historyWindow, RESOLUTION_MS } from '../../src/domain/market-data/candle';
import {
  type CloseGranularity,
  type CloseSpan,
  closeGranularity,
  spanCovering,
} from '../../src/domain/market-data/close-series';
import type { Instrument } from '../../src/domain/market-data/instrument';
import { MARKET_PROFILES, type Market, marketSupports } from '../../src/domain/shared-kernel/market';
import type { IndicatorSeries } from './indicators/catalog';
import { marketDayOf } from './market-day';

const DAY_MS = 86_400_000;
/** The longest regular session Thndr serves candles for (EGX 10:00–14:30). */
const SESSION_MS = 4.5 * 3_600_000;
const INTRADAY: ReadonlySet<CandleResolution> = new Set(['1min', '5min', '10min', '1h']);

/** Bars per year at a spacing (about 252 trading days). */
const BARS_PER_YEAR: Readonly<Record<CloseGranularity | CandleResolution, number>> = {
  '1min': 252 * 270,
  '5min': 252 * 54,
  '10min': 252 * 27,
  '1h': 252 * 5,
  '1d': 252,
  '1w': 52,
  intraday: 252 * 54,
  hourly: 252 * 5,
  daily: 252,
  weekly: 52,
  monthly: 12,
  unknown: 252,
};

/** Bars per year expected before fetching (the 52-week warm-up depends on it). */
/** Whether bars of this resolution are shorter than a session. */
export function isIntradayResolution(resolution: CandleResolution): boolean {
  return INTRADAY.has(resolution);
}

export function expectedBarsPerYear(resolution: CandleResolution): number {
  return BARS_PER_YEAR[resolution];
}

/** A price series ready for the indicators, with what it is made of. */
export interface LoadedSeries {
  readonly instrument: Instrument;
  /** `candles` (Egypt: open, high, low, close, volume) or `closes` (other markets: closing prices only). */
  readonly kind: 'candles' | 'closes';
  readonly resolution: CandleResolution;
  /** Spacing of the bars: the resolution for candles, the spacing Thndr chose for closes. */
  readonly granularity: CandleResolution | CloseGranularity;
  /** Thndr's chart span, for closes. */
  readonly span: CloseSpan | null;
  readonly series: IndicatorSeries;
}

/** Calendar time that holds `bars` bars at `resolution`, with room for weekends, holidays and short sessions. */
function lookback(resolution: CandleResolution, bars: number): number {
  if (INTRADAY.has(resolution)) {
    const sessions = Math.ceil((bars * RESOLUTION_MS[resolution]) / SESSION_MS);
    return (sessions * 1.6 + 4) * DAY_MS;
  }
  return bars * RESOLUTION_MS[resolution] * (resolution === '1w' ? 1.1 : 1.6) + 4 * DAY_MS;
}

/**
 * Application service shared by the technical-indicator use cases (see design.md): loads the latest `bars` bars of an
 * instrument, as candles where Thndr serves them (Egypt) and as closing prices elsewhere.
 */
export class PriceSeriesLoader {
  constructor(private readonly deps: Pick<MarketDataDependencies, 'repository' | 'resolver' | 'clock'>) {}

  async load(
    symbol: string,
    market: Market,
    resolution: CandleResolution,
    bars: number,
  ): Promise<LoadedSeries> {
    const now = this.deps.clock.now();
    const window = historyWindow(new Date(now.getTime() - lookback(resolution, bars)), now, now);
    const instrument = await this.deps.resolver.resolve(symbol, market);
    const home = dataMarket(instrument.market);
    const timeZone = MARKET_PROFILES[home].timeZone;

    if (!marketSupports(home, 'candles')) {
      const span = spanCovering(window.from, now);
      const points = [...(await this.deps.repository.getCloses(instrument.id, home, span))]
        .filter((p) => p.time <= now)
        .sort((a, b) => a.time.getTime() - b.time.getTime())
        .slice(-bars);
      const granularity = closeGranularity(points);
      return {
        instrument,
        kind: 'closes',
        resolution,
        granularity,
        span,
        series: {
          time: points.map((p) => p.time),
          close: points.map((p) => p.close),
          open: null,
          high: null,
          low: null,
          volume: null,
          sessions: points.map((p) => marketDayOf(p.time, timeZone)),
          intraday: granularity === 'intraday' || granularity === 'hourly',
          barsPerYear: BARS_PER_YEAR[granularity],
        },
      };
    }

    const candles = [
      ...(await this.deps.repository.getCandles(instrument.id, resolution, window.from, window.to)),
    ]
      .sort((a, b) => a.time.getTime() - b.time.getTime())
      .slice(-bars);
    return {
      instrument,
      kind: 'candles',
      resolution,
      granularity: resolution,
      span: null,
      series: {
        time: candles.map((c) => c.time),
        close: candles.map((c) => c.close),
        open: candles.map((c) => c.open),
        high: candles.map((c) => c.high),
        low: candles.map((c) => c.low),
        volume: candles.map((c) => c.volume),
        sessions: candles.map((c) => marketDayOf(c.time, timeZone)),
        intraday: INTRADAY.has(resolution),
        barsPerYear: BARS_PER_YEAR[resolution],
      },
    };
  }
}
