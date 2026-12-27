import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../../../src/domain/shared-kernel/errors';
import {
  INDICATOR_IDS,
  type IndicatorSeries,
  indicatorDefinitions,
  parseIndicatorRequest,
  unavailableReason,
} from '../catalog';

const DAY = 86_400_000;

/** A deterministic random-walk candle series. */
function randomSeries(length: number, seed = 7): IndicatorSeries {
  let state = seed;
  const rnd = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  const time: Date[] = [];
  const open: number[] = [];
  const high: number[] = [];
  const low: number[] = [];
  const close: number[] = [];
  const volume: number[] = [];
  let price = 100;
  for (let i = 0; i < length; i++) {
    const o = price;
    price *= 1 + (rnd() - 0.5) * 0.04;
    time.push(new Date(Date.UTC(2024, 0, 1) + i * DAY));
    open.push(o);
    close.push(price);
    high.push(Math.max(o, price) * (1 + rnd() * 0.01));
    low.push(Math.min(o, price) * (1 - rnd() * 0.01));
    volume.push(1000 + Math.floor(rnd() * 5000));
  }
  return {
    time,
    open,
    high,
    low,
    close,
    volume,
    sessions: time.map((t) => t.toISOString().slice(0, 10)),
    intraday: false,
    barsPerYear: 252,
  };
}

/** The same series with every third value of each array missing (gaps must never throw). */
function withGaps(series: IndicatorSeries): IndicatorSeries {
  const gap = <T>(values: readonly T[] | null) =>
    values ? (values.map((v, i) => (i % 3 === 1 ? null : v)) as unknown as T[]) : null;
  return {
    ...series,
    open: gap(series.open),
    high: gap(series.high),
    low: gap(series.low),
    close: gap(series.close) as number[],
    volume: gap(series.volume),
  };
}

/** Every price the same and no volume: ranges, changes and volume sums are all zero. */
function flatSeries(length: number): IndicatorSeries {
  const base = randomSeries(length);
  const same = base.close.map(() => 50);
  return { ...base, open: same, high: same, low: same, close: same, volume: same.map(() => 0) };
}

const runAll = (series: IndicatorSeries) =>
  indicatorDefinitions().map((definition) => {
    const request = parseIndicatorRequest(definition.id);
    const lines = definition.compute(
      { ...series, intraday: definition.spacing === 'intraday' },
      request.params,
    );
    return { id: definition.id, lines, warmup: definition.warmup(request.params, series) };
  });

describe('indicator catalog', () => {
  it('offers a broad, unique set of indicators in every group', () => {
    expect(INDICATOR_IDS.length).toBeGreaterThanOrEqual(60);
    expect(new Set(INDICATOR_IDS).size).toBe(INDICATOR_IDS.length);
    const groups = new Set(indicatorDefinitions().map((d) => d.group));
    expect([...groups].sort()).toEqual(['levels', 'momentum', 'trend', 'volatility', 'volume']);
  });

  it('gives every indicator a finite latest value once warmed up, on a long random series', () => {
    const series = randomSeries(700);
    for (const { id, lines, warmup } of runAll(series)) {
      expect(warmup, id).toBeGreaterThan(0);
      expect(warmup, id).toBeLessThan(700);
      for (const [name, line] of Object.entries(lines)) {
        expect(line, `${id}.${name}`).toHaveLength(700);
        expect(Number.isFinite(line.at(-1)), `${id}.${name}`).toBe(true);
      }
    }
  });

  it('keeps the Parabolic SAR on the far side of price and bounded oscillators inside their ranges', () => {
    const bounds: Record<string, [number, number]> = {
      'rsi.value': [0, 100],
      'stochastic.k': [0, 100],
      'stochastic.d': [0, 100],
      'stoch_rsi.k': [0, 100],
      'williams_r.value': [-100, 0],
      'mfi.value': [0, 100],
      'ultimate.value': [0, 100],
      'connors_rsi.value': [0, 100],
      'cmf.value': [-1, 1],
      'bop.value': [-1, 1],
      'cmo.value': [-100, 100],
      'aroon.up': [0, 100],
      'aroon.down': [0, 100],
      'choppiness.value': [0, 100],
      'adx.adx': [0, 100],
      'tsi.value': [-100, 100],
    };
    for (let seed = 1; seed <= 20; seed++) {
      const series = randomSeries(300, seed);
      const results = runAll(series);
      const sar = results.find((r) => r.id === 'psar')?.lines;
      sar?.value?.forEach((v, i) => {
        if (v === null) return;
        if (sar.direction?.[i] === 1)
          expect(v, `psar ${seed}/${i}`).toBeLessThanOrEqual(series.low?.[i] as number);
        else expect(v, `psar ${seed}/${i}`).toBeGreaterThanOrEqual(series.high?.[i] as number);
      });
      for (const { id, lines } of results) {
        for (const [name, line] of Object.entries(lines)) {
          const range = bounds[`${id}.${name}`];
          if (!range) continue;
          for (const v of line) {
            if (v === null) continue;
            expect(v, `${id}.${name}`).toBeGreaterThanOrEqual(range[0] - 1e-9);
            expect(v, `${id}.${name}`).toBeLessThanOrEqual(range[1] + 1e-9);
          }
        }
      }
    }
  });

  it('never throws on gaps, flat prices, zero volume or too-short series', () => {
    const cases = [withGaps(randomSeries(120)), flatSeries(120), randomSeries(3), randomSeries(0)];
    for (const series of cases) {
      for (const { id, lines } of runAll(series)) {
        for (const line of Object.values(lines)) {
          expect(line, id).toHaveLength(series.close.length);
          for (const value of line) expect(value === null || Number.isFinite(value), id).toBe(true);
        }
      }
    }
  });

  it('parses ids, parameters and defaults, case- and dash-insensitively', () => {
    expect(parseIndicatorRequest('RSI')).toMatchObject({ key: 'rsi:14', named: { period: 14 } });
    expect(parseIndicatorRequest(' ema:50 ')).toMatchObject({ key: 'ema:50', params: [50] });
    expect(parseIndicatorRequest('macd:8::5')).toMatchObject({
      key: 'macd:8:26:5',
      named: { fast: 8, slow: 26, signal: 5 },
    });
    expect(parseIndicatorRequest('bollinger:20:2.5').named).toEqual({ period: 20, stddev: 2.5 });
    expect(parseIndicatorRequest('williams-r').key).toBe('williams_r:14');
    expect(parseIndicatorRequest('obv').key).toBe('obv');
  });

  it('rejects unknown ids, extra or invalid parameters and broken parameter rules', () => {
    const bad = [
      ['nope', /Unknown indicator/],
      ['obv:3', /too many parameters \(obv takes no parameters\)/],
      ['rsi:14:2', /too many parameters \(rsi takes period\)/],
      ['ema:0', /period must be a whole number from 1 to 500/],
      ['ema:2.5', /whole number/],
      ['ema:x', /whole number/],
      ['bollinger:20:50', /stddev must be a number from 0.1 to 10/],
      ['macd:26:12', /fast must be shorter than slow/],
      ['kama:10:30:2', /fast must be shorter than slow/],
      ['ultimate:7:28:14', /medium must be shorter than long/],
      ['psar:0.5:0.02:0.2', /start must not exceed max/],
    ] as const;
    for (const [raw, message] of bad) {
      expect(() => parseIndicatorRequest(raw), raw).toThrow(ValidationError);
      expect(() => parseIndicatorRequest(raw), raw).toThrow(message);
    }
    expect(parseIndicatorRequest('kama:10:2:30').key).toBe('kama:10:2:30');
  });

  it('explains why an indicator cannot run on a series', () => {
    const candles = randomSeries(10);
    const closes: IndicatorSeries = { ...candles, open: null, high: null, low: null, volume: null };
    const reason = (raw: string, series: IndicatorSeries) =>
      unavailableReason(parseIndicatorRequest(raw), series);
    expect(reason('rsi', closes)).toBeNull();
    expect(reason('atr', closes)).toMatch(/needs open\/high\/low data/);
    expect(reason('obv', closes)).toMatch(/needs volume/);
    expect(reason('obv', { ...candles, volume: null })).toMatch(/needs volume/);
    expect(reason('vwap', candles)).toMatch(/needs intraday bars/);
    expect(reason('vwap', { ...candles, intraday: true })).toBeNull();
    expect(reason('range_52w', { ...candles, intraday: true })).toMatch(/daily or weekly bars/);
    expect(reason('range_52w', closes)).toBeNull();
  });
});
