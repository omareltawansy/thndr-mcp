import type { Line } from '../../../domain/market-data/indicators/calculations';
import {
  type IndicatorRequest,
  type IndicatorSeries,
  parseIndicatorRequest,
  unavailableReason,
} from '../../../domain/market-data/indicators/catalog';
import { roundTo } from '../../../domain/shared-kernel/guards';
import type { LoadedSeries } from './price-series-loader';

/** One bar of an indicator: its time and every output line's value (null while the indicator is warming up). */
export type IndicatorPoint = { time: string } & Record<string, number | null | string>;

export interface IndicatorResult {
  /** Canonical request, e.g. `macd:12:26:9`. */
  indicator: string;
  name: string;
  group: string;
  description: string;
  params: Readonly<Record<string, number>>;
  /** The latest bar's values, or null for an empty series. */
  latest: IndicatorPoint | null;
  /** The last `bars` values, oldest first (only when more than one bar was asked for). */
  series?: IndicatorPoint[];
  /** Bars needed before the values are reliable, and whether the series had them. */
  warmupBars: number;
  reliable: boolean;
}

export interface UnavailableIndicator {
  indicator: string;
  reason: string;
}

export interface IndicatorReport {
  results: IndicatorResult[];
  unavailable: UnavailableIndicator[];
}

/** Values are rounded to 6 significant decimals: enough for prices with 3 decimals and for ratios. */
const round = (value: number | null | undefined): number | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : roundTo(value, 6);

/** Runs each requested indicator over the series and keeps the last `bars` bars of every output line. */
export function buildIndicatorReport(
  series: IndicatorSeries,
  requests: readonly IndicatorRequest[],
  bars: number,
): IndicatorReport {
  const results: IndicatorResult[] = [];
  const unavailable: UnavailableIndicator[] = [];
  const length = series.close.length;
  const first = Math.max(0, length - bars);
  for (const request of requests) {
    const reason = unavailableReason(request, series);
    if (reason) {
      unavailable.push({ indicator: request.key, reason });
      continue;
    }
    const lines: Record<string, Line> = request.definition.compute(series, request.params);
    const point = (i: number): IndicatorPoint => {
      const out: IndicatorPoint = { time: (series.time[i] as Date).toISOString() };
      for (const [name, line] of Object.entries(lines)) out[name] = round(line[i]);
      return out;
    };
    const warmupBars = request.definition.warmup(request.params, series);
    const result: IndicatorResult = {
      indicator: request.key,
      name: request.definition.id,
      group: request.definition.group,
      description: request.definition.description,
      params: request.named,
      latest: length > 0 ? point(length - 1) : null,
      warmupBars,
      reliable: length >= warmupBars,
    };
    if (bars > 1) result.series = Array.from({ length: length - first }, (_, k) => point(first + k));
    results.push(result);
  }
  return { results, unavailable };
}

/** The most bars any of the requests needs to warm up, ignoring those the bar size rules out (VWAP, 52-week range). */
export function maxWarmup(
  requests: readonly IndicatorRequest[],
  barsPerYear: number,
  intraday: boolean,
): number {
  const runnable = requests.filter(({ definition: { spacing } }) =>
    spacing === 'intraday' ? intraday : spacing === 'daily' ? !intraday : true,
  );
  return Math.max(1, ...runnable.map((r) => r.definition.warmup(r.params, { barsPerYear })));
}

/** The most bars fetched for indicators (same cap as get_price_history; Thndr also serves at most the last 5 years). */
export const MAX_FETCH_BARS = 2000;

/** Splits comma-separated entries (`"rsi,ema:50"`), parses each and drops duplicates. */
export function parseIndicatorList(raw: readonly string[]): IndicatorRequest[] {
  const seen = new Map<string, IndicatorRequest>();
  for (const entry of raw.flatMap((r) => r.split(','))) {
    if (entry.trim() === '') continue;
    const request = parseIndicatorRequest(entry);
    if (!seen.has(request.key)) seen.set(request.key, request);
  }
  return [...seen.values()];
}

/** Notes that explain the data behind the values. */
export function seriesNotes(loaded: LoadedSeries): string[] {
  const notes = [
    'Computed by thndr-mcp from Thndr price data (Thndr serves no indicator values). The latest bar may be the ' +
      'session in progress, so its values move until the bar closes.',
  ];
  if (loaded.kind === 'closes') {
    notes.push(
      `Closing prices only (Thndr serves no candles or volume for this market), spaced ${loaded.granularity} by ` +
        `Thndr for the ${loaded.span} span whatever resolution was asked; the values describe that spacing.`,
    );
  }
  return notes;
}
