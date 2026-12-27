import { z } from 'zod';
import { FeatureDisabledError } from '../../src/application/errors';
import { marketInput, symbolInput } from '../../src/application/inputs';
import type { MarketDataDependencies } from '../../src/application/market-data/dependencies';
import { type InputOf, Query } from '../../src/application/use-case';
import { CANDLE_RESOLUTIONS, type CandleResolution } from '../../src/domain/market-data/candle';
import { type Market, parseMarket } from '../../src/domain/shared-kernel/market';
import {
  buildIndicatorReport,
  type IndicatorResult,
  MAX_FETCH_BARS,
  maxWarmup,
  parseIndicatorList,
  seriesNotes,
  type UnavailableIndicator,
} from './indicator-report';
import {
  expectedBarsPerYear,
  isIntradayResolution,
  type LoadedSeries,
  PriceSeriesLoader,
} from './price-series-loader';

const input = {
  symbol: symbolInput,
  market: marketInput,
  indicators: z
    .array(z.string().min(1))
    .min(1)
    .max(40)
    .describe(
      'Indicators with optional parameters separated by ":", e.g. ["rsi", "ema:50", "macd:12:26:9", "bollinger:20:2.5"]. ' +
        'Omitted parameters take TradingView-style defaults. list_technical_indicators lists every indicator and parameter.',
    ),
  resolution: z
    .enum(CANDLE_RESOLUTIONS)
    .default('1d')
    .describe('Bar size (Egypt candles; elsewhere Thndr picks the spacing of closing prices)'),
  bars: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(1)
    .describe('How many of the latest values to return per indicator (default 1: just the latest)'),
};

export interface TechnicalIndicatorsResult {
  market: Market;
  ticker: string;
  resolution: CandleResolution;
  /** `candles` (open, high, low, close, volume) or `closes` (closing prices only). */
  dataKind: LoadedSeries['kind'];
  /** Spacing of the bars the indicators ran on. */
  granularity: LoadedSeries['granularity'];
  barsAnalyzed: number;
  from: string | null;
  to: string | null;
  lastClose: number | null;
  indicators: IndicatorResult[];
  unavailable: UnavailableIndicator[];
  notes: string[];
}

export class GetTechnicalIndicators extends Query<typeof input, TechnicalIndicatorsResult> {
  readonly name = 'get_technical_indicators';
  readonly title = 'Technical indicators';
  readonly description =
    'All markets: technical indicators computed from Thndr price history — moving averages (SMA, EMA, WMA, DEMA, ' +
    'TEMA, Hull, KAMA, ALMA, VWAP…), trend (SuperTrend, Parabolic SAR, Ichimoku, ADX/DMI, Aroon…), momentum (RSI, ' +
    'MACD, Stochastic, Stoch RSI, CCI, Williams %R, MFI…), volatility (Bollinger, ATR, Keltner, Donchian…), volume ' +
    '(OBV, CMF, A/D…) and pivot levels. Egypt has full candles; US and UAE have closing prices only, so indicators ' +
    'that need high/low/volume are listed under `unavailable` there. Fetches the extra history each indicator needs ' +
    'to warm up. Use list_technical_indicators for every indicator and its parameters.';
  readonly context = 'market-data';
  readonly input = input;
  private readonly loader: PriceSeriesLoader;

  constructor(deps: MarketDataDependencies) {
    super();
    this.loader = new PriceSeriesLoader(deps);
  }

  async execute(params: InputOf<typeof input>): Promise<TechnicalIndicatorsResult> {
    const requests = parseIndicatorList(params.indicators);
    const resolution = params.resolution ?? '1d';
    const bars = params.bars ?? 1;
    const warmup = maxWarmup(requests, expectedBarsPerYear(resolution), isIntradayResolution(resolution));
    const wanted = bars + warmup;
    const loaded = await this.loader.load(
      params.symbol,
      parseMarket(params.market),
      resolution,
      Math.min(wanted, MAX_FETCH_BARS),
    );
    const { series } = loaded;
    const report = buildIndicatorReport(series, requests, bars);
    if (report.results.length === 0) {
      throw new FeatureDisabledError(report.unavailable.map((u) => u.reason).join('; '));
    }
    const notes = seriesNotes(loaded);
    const short = report.results.filter((r) => !r.reliable);
    if (short.length > 0) {
      notes.push(
        `Only ${series.close.length} bars were available, fewer than ${short.map((r) => `${r.indicator} needs (${r.warmupBars})`).join(', ')}: ` +
          'those values may be missing or differ from a chart with longer history.',
      );
    }
    if (wanted > MAX_FETCH_BARS) {
      notes.push(
        `History is capped at ${MAX_FETCH_BARS} bars (and Thndr keeps at most the last 5 years); ask for fewer bars or a coarser resolution.`,
      );
    }
    const last = series.close.length - 1;
    return {
      market: loaded.instrument.market,
      ticker: loaded.instrument.ticker.value,
      resolution,
      dataKind: loaded.kind,
      granularity: loaded.granularity,
      barsAnalyzed: series.close.length,
      from: series.time[0]?.toISOString() ?? null,
      to: series.time[last]?.toISOString() ?? null,
      lastClose: series.close[last] ?? null,
      indicators: report.results,
      unavailable: report.unavailable,
      notes,
    };
  }
}
