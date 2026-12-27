import { z } from 'zod';
import { ApplicationError } from '../../src/application/errors';
import { marketInput } from '../../src/application/inputs';
import type { MarketDataDependencies } from '../../src/application/market-data/dependencies';
import { type InputOf, Query } from '../../src/application/use-case';
import { CANDLE_RESOLUTIONS, type CandleResolution } from '../../src/domain/market-data/candle';
import { DomainError } from '../../src/domain/shared-kernel/errors';
import { roundTo } from '../../src/domain/shared-kernel/guards';
import { type Market, parseMarket } from '../../src/domain/shared-kernel/market';
import {
  buildIndicatorReport,
  type IndicatorPoint,
  type IndicatorResult,
  MAX_FETCH_BARS,
  maxWarmup,
  parseIndicatorList,
  seriesNotes,
} from './indicator-report';
import {
  expectedBarsPerYear,
  isIntradayResolution,
  type LoadedSeries,
  PriceSeriesLoader,
} from './price-series-loader';

/** The standard set, as most charting platforms default them. Ones a market lacks data for are skipped. */
export const SUMMARY_INDICATORS = [
  'rsi:14',
  'macd:12:26:9',
  'sma:20',
  'sma:50',
  'sma:200',
  'ema:20',
  'bollinger:20:2',
  'stochastic:14:1:3',
  'adx:14:14',
  'atr:14',
  'range_52w',
] as const;

/** Bars inspected for recent crossovers. */
const CROSS_LOOKBACK = 5;

const input = {
  symbols: z.array(z.string().min(1)).min(1).max(30).describe('Ticker symbols or Thndr asset ids'),
  market: marketInput,
  resolution: z.enum(CANDLE_RESOLUTIONS).default('1d').describe('Bar size (default daily)'),
};

export interface SymbolTechnicalSummary {
  symbol: string;
  ticker: string;
  market: Market;
  dataKind: LoadedSeries['kind'];
  granularity: LoadedSeries['granularity'];
  time: string | null;
  close: number | null;
  /** Latest value of each indicator (keyed by canonical request, e.g. `sma:50`). */
  values: Record<string, Record<string, number | null>>;
  /** Plain statements about where price and the indicators stand (not advice). */
  facts: string[];
  notes: string[];
}

export interface SymbolTechnicalError {
  symbol: string;
  error: { code: string; message: string };
}

export interface TechnicalSummaryResult {
  resolution: CandleResolution;
  indicators: readonly string[];
  results: Array<SymbolTechnicalSummary | SymbolTechnicalError>;
  disclaimer: string;
}

const fmt = (value: number) => String(roundTo(value, 4));

type Latest = Record<string, number | null>;

/** The latest values of a result, without the time. */
function latestValues(result: IndicatorResult): Latest {
  const { time: _time, ...rest } = (result.latest ?? { time: '' }) as IndicatorPoint;
  return rest as Latest;
}

/** Whether `a` crossed `b` upward (1), downward (−1) or not at all (0) within the points given, and how long ago. */
function crossing(
  points: readonly IndicatorPoint[] | undefined,
  a: (p: IndicatorPoint) => unknown,
  b: (p: IndicatorPoint) => unknown,
) {
  const list = points ?? [];
  for (let i = list.length - 1; i > 0; i--) {
    const now = list[i] as IndicatorPoint;
    const before = list[i - 1] as IndicatorPoint;
    const [an, bn, ab, bb] = [a(now), b(now), a(before), b(before)];
    if (typeof an !== 'number' || typeof bn !== 'number' || typeof ab !== 'number' || typeof bb !== 'number')
      continue;
    if (ab <= bb && an > bn) return { direction: 1, barsAgo: list.length - 1 - i };
    if (ab >= bb && an < bn) return { direction: -1, barsAgo: list.length - 1 - i };
  }
  return { direction: 0, barsAgo: -1 };
}

const ago = (bars: number) => (bars === 0 ? 'on the latest bar' : `${bars} bar${bars === 1 ? '' : 's'} ago`);

/** Factual statements from the latest values; thresholds are the conventional ones (RSI 70/30, ADX 25…). */
export function describeTechnicals(close: number | null, byKey: Map<string, IndicatorResult>): string[] {
  const facts: string[] = [];
  const v = (key: string) => {
    const result = byKey.get(key);
    return result ? latestValues(result) : null;
  };
  const num = (x: number | null | undefined): x is number => typeof x === 'number';
  if (num(close)) {
    const sides = ['sma:20', 'sma:50', 'sma:200']
      .map((key) => ({ key, value: v(key)?.value }))
      .filter((s): s is { key: string; value: number } => num(s.value))
      .map((s) => `${close >= s.value ? 'above' : 'below'} SMA ${s.key.split(':')[1]} (${fmt(s.value)})`);
    if (sides.length > 0) facts.push(`Close ${fmt(close)} is ${sides.join(', ')}.`);
  }
  const s50 = byKey.get('sma:50');
  const s200 = byKey.get('sma:200');
  if (s50?.series && s200?.series) {
    const merged = s50.series.map((p, i) => ({ ...p, slow: s200.series?.[i]?.value ?? null }));
    const cross = crossing(
      merged,
      (p) => p.value,
      (p) => p.slow,
    );
    if (cross.direction !== 0) {
      facts.push(`SMA 50 crossed ${cross.direction > 0 ? 'above' : 'below'} SMA 200 ${ago(cross.barsAgo)}.`);
    }
  }
  const rsi = v('rsi:14')?.value;
  if (num(rsi)) {
    const zone = rsi >= 70 ? 'at or above 70' : rsi <= 30 ? 'at or below 30' : 'between 30 and 70';
    facts.push(`RSI(14) is ${fmt(rsi)}, ${zone}.`);
  }
  const macd = v('macd:12:26:9');
  if (macd && num(macd.macd) && num(macd.signal) && num(macd.histogram)) {
    const cross = crossing(
      byKey.get('macd:12:26:9')?.series,
      (p) => p.macd,
      (p) => p.signal,
    );
    facts.push(
      `MACD (${fmt(macd.macd)}) is ${macd.macd >= macd.signal ? 'above' : 'below'} its signal line (${fmt(macd.signal)}), ` +
        `histogram ${fmt(macd.histogram)}${cross.direction !== 0 ? `; it crossed ${cross.direction > 0 ? 'above' : 'below'} ${ago(cross.barsAgo)}` : ''}.`,
    );
  }
  const bands = v('bollinger:20:2');
  if (bands && num(bands.percentB) && num(bands.upper) && num(bands.lower)) {
    const where =
      bands.percentB > 1
        ? 'above the upper band'
        : bands.percentB < 0
          ? 'below the lower band'
          : 'inside the bands';
    facts.push(
      `Close is ${where} of Bollinger(20, 2) (%B ${fmt(bands.percentB)}, bands ${fmt(bands.lower)}–${fmt(bands.upper)}).`,
    );
  }
  const stoch = v('stochastic:14:1:3');
  if (stoch && num(stoch.k) && num(stoch.d)) {
    const zone = stoch.k >= 80 ? 'at or above 80' : stoch.k <= 20 ? 'at or below 20' : 'between 20 and 80';
    facts.push(`Stochastic %K ${fmt(stoch.k)} (%D ${fmt(stoch.d)}), ${zone}.`);
  }
  const dmi = v('adx:14:14');
  if (dmi && num(dmi.adx) && num(dmi.plusDi) && num(dmi.minusDi)) {
    facts.push(
      `ADX ${fmt(dmi.adx)} (${dmi.adx >= 25 ? 'at or above 25: a trending market' : 'below 25: no strong trend'}); ` +
        `+DI ${fmt(dmi.plusDi)} is ${dmi.plusDi >= dmi.minusDi ? 'above' : 'below'} −DI ${fmt(dmi.minusDi)}.`,
    );
  }
  const atr = v('atr:14')?.value;
  if (num(atr) && num(close) && close !== 0) {
    facts.push(`ATR(14) is ${fmt(atr)}, ${fmt((100 * atr) / close)}% of the close.`);
  }
  const range = v('range_52w');
  if (range && num(range.high) && num(range.low) && num(range.fromHighPercent) && num(range.fromLowPercent)) {
    facts.push(
      `52-week range ${fmt(range.low)}–${fmt(range.high)}: ${fmt(Math.abs(range.fromHighPercent))}% below the high, ` +
        `${fmt(range.fromLowPercent)}% above the low.`,
    );
  }
  return facts;
}

export class GetTechnicalSummary extends Query<typeof input, TechnicalSummaryResult> {
  readonly name = 'get_technical_summary';
  readonly title = 'Technical summary';
  readonly description =
    'All markets: a quick technical read of up to 30 symbols in one call — RSI(14), MACD(12,26,9), SMA 20/50/200, ' +
    'EMA 20, Bollinger(20,2), Stochastic(14,1,3), ADX(14), ATR(14) and the 52-week range, with plain factual ' +
    'statements (e.g. "RSI(14) is 72.1, at or above 70", recent MACD or SMA 50/200 crossovers). Not advice. US and ' +
    'UAE have closing prices only, so the indicators that need high/low are skipped there. A symbol that fails is ' +
    'reported with its error; the others still answer.';
  readonly context = 'market-data';
  readonly input = input;
  private readonly loader: PriceSeriesLoader;

  constructor(deps: MarketDataDependencies) {
    super();
    this.loader = new PriceSeriesLoader(deps);
  }

  async execute(params: InputOf<typeof input>): Promise<TechnicalSummaryResult> {
    const resolution = params.resolution ?? '1d';
    const market = parseMarket(params.market);
    const requests = parseIndicatorList(SUMMARY_INDICATORS);
    const bars = Math.min(
      maxWarmup(requests, expectedBarsPerYear(resolution), isIntradayResolution(resolution)) + CROSS_LOOKBACK,
      MAX_FETCH_BARS,
    );
    const symbols = [...new Set(params.symbols.map((s) => s.trim()).filter((s) => s.length > 0))];
    const results = await Promise.all(
      symbols.map(async (symbol): Promise<SymbolTechnicalSummary | SymbolTechnicalError> => {
        try {
          const loaded = await this.loader.load(symbol, market, resolution, bars);
          const report = buildIndicatorReport(loaded.series, requests, CROSS_LOOKBACK + 1);
          const byKey = new Map(report.results.map((r) => [r.indicator, r]));
          const last = loaded.series.close.length - 1;
          const close = loaded.series.close[last] ?? null;
          const notes = seriesNotes(loaded);
          if (report.unavailable.length > 0) {
            notes.push(`Skipped for lack of data: ${report.unavailable.map((u) => u.indicator).join(', ')}.`);
          }
          const short = report.results.filter((r) => !r.reliable).map((r) => r.indicator);
          if (short.length > 0) notes.push(`Not enough history for a reliable ${short.join(', ')}.`);
          return {
            symbol,
            ticker: loaded.instrument.ticker.value,
            market: loaded.instrument.market,
            dataKind: loaded.kind,
            granularity: loaded.granularity,
            time: loaded.series.time[last]?.toISOString() ?? null,
            close,
            values: Object.fromEntries(report.results.map((r) => [r.indicator, latestValues(r)])),
            facts: describeTechnicals(close, byKey),
            notes,
          };
        } catch (error) {
          if (error instanceof ApplicationError || error instanceof DomainError) {
            return { symbol, error: { code: error.code, message: error.message } };
          }
          throw error;
        }
      }),
    );
    return {
      resolution,
      indicators: SUMMARY_INDICATORS,
      results,
      disclaimer: 'Statements describe the data; they are not recommendations to buy, sell or hold.',
    };
  }
}
