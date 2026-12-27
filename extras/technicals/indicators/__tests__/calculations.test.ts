import { describe, expect, it } from 'vitest';
import {
  atr,
  bollinger,
  ema,
  macd,
  obv,
  range52w,
  rma,
  roc,
  rsi,
  sma,
  stdev,
  stochastic,
  trueRange,
  vwap,
  williamsR,
  wma,
} from '../calculations';

/** StockCharts' RSI worked example (closes and published RSI(14) values). */
const STOCKCHARTS_CLOSES = [
  44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28,
  46.0, 46.03, 46.41, 46.22, 45.64, 46.21, 46.25, 45.71, 46.45, 45.78, 45.35, 44.03, 44.18, 44.22, 44.57,
  43.42, 42.66, 43.13,
];
const STOCKCHARTS_RSI = [70.46, 66.25, 66.48, 69.35, 66.29, 57.92];

const rounded = (values: ReadonlyArray<number | null>, decimals = 4) =>
  values.map((v) => (v === null ? null : Number(v.toFixed(decimals))));

describe('moving averages', () => {
  it('SMA and WMA over a window, null while warming up or across a gap', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(rounded(wma([1, 2, 3, 4], 3))).toEqual([null, null, 2.3333, 3.3333]);
    expect(sma([1, null, 3, 4, 5], 2)).toEqual([null, null, null, 3.5, 4.5]);
  });

  it('EMA is seeded with the first SMA and restarts after a gap', () => {
    // alpha = 2/3: 2 → 2 + 2/3·(4 − 2) …
    expect(rounded(ema([1, 3, 5, 7], 2))).toEqual([null, 2, 4, 6]);
    expect(rounded(ema([1, 3, null, 5, 7, 9], 2))).toEqual([null, 2, null, null, 6, 8]);
    expect(rounded(rma([2, 4, 6], 2))).toEqual([null, 3, 4.5]);
  });

  it('population standard deviation', () => {
    expect(rounded(stdev([2, 4, 4, 4, 5, 5, 7, 9], 8))).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      2,
    ]);
  });
});

describe('momentum', () => {
  it("matches StockCharts' published RSI(14) values", () => {
    const values = rsi(STOCKCHARTS_CLOSES, 14);
    expect(values.slice(0, 14).every((v) => v === null)).toBe(true);
    expect(rounded(values.slice(14, 20), 2)).toEqual(STOCKCHARTS_RSI);
  });

  it('RSI is 100 without losses and 50 when nothing moved', () => {
    expect(rsi([1, 2, 3, 4], 2).at(-1)).toBe(100);
    expect(rsi([5, 5, 5, 5], 2).at(-1)).toBe(50);
  });

  it('MACD line, signal and histogram', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + i);
    const out = macd(closes, 12, 26, 9);
    // On a straight line both EMAs lag by (period − 1) / 2 bars: 12.5 − 5.5 = 7.
    expect(out.macd.at(-1)).toBeCloseTo(7, 6);
    expect(out.signal.at(-1)).toBeCloseTo(7, 6);
    expect(out.histogram.at(-1)).toBeCloseTo(0, 6);
    expect(out.signal[32]).toBeNull();
  });

  it('stochastic and Williams %R from the range; a flat range has no value', () => {
    const high = [10, 12, 14];
    const low = [8, 9, 10];
    const close = [9, 11, 13];
    const out = stochastic(high, low, close, 3, 1, 1);
    expect(rounded(out.k)).toEqual([null, null, 83.3333]);
    expect(out.d).toEqual(out.k);
    expect(rounded(williamsR(high, low, close, 3))).toEqual([null, null, -16.6667]);
    expect(stochastic([5, 5], [5, 5], [5, 5], 2, 1, 1).k).toEqual([null, null]);
    expect(williamsR([5, 5], [5, 5], [5, 5], 2)).toEqual([null, null]);
  });

  it('rate of change in percent', () => {
    expect(roc([100, 110, 121], 1)).toEqual([null, 10, 10]);
    expect(roc([0, 5], 1)).toEqual([null, null]);
  });
});

describe('volatility', () => {
  it('Bollinger bands, %B and bandwidth', () => {
    const out = bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
    expect(out.middle.at(-1)).toBe(5);
    expect(out.upper.at(-1)).toBe(9);
    expect(out.lower.at(-1)).toBe(1);
    expect(out.percentB.at(-1)).toBe(1);
    expect(out.bandwidth.at(-1)).toBe(160);
    expect(bollinger([5, 5], 2, 2).percentB.at(-1)).toBeNull();
    expect(bollinger([0, 0], 2, 2).bandwidth.at(-1)).toBeNull();
  });

  it('true range widens to the previous close; ATR smooths it', () => {
    expect(trueRange([10, 12, 9], [8, 11, 7], [9, 11.5, 8])).toEqual([2, 3, 4.5]);
    expect(trueRange([null], [1], [1])).toEqual([null]);
    expect(atr([10, 12, 9], [8, 11, 7], [9, 11.5, 8], 2)).toEqual([null, 2.5, 3.5]);
  });
});

describe('volume and levels', () => {
  it('OBV adds volume on up closes and subtracts it on down closes', () => {
    expect(obv([10, 11, 11, 9], [100, 200, 300, 400])).toEqual([0, 200, 200, -200]);
    expect(obv([10, null], [100, 200])).toEqual([0, null]);
  });

  it('VWAP resets every session', () => {
    const high = [11, 13, 21];
    const low = [9, 11, 19];
    const close = [10, 12, 20];
    const volume = [100, 300, 50];
    expect(vwap(high, low, close, volume, ['d1', 'd1', 'd2'])).toEqual([10, 11.5, 20]);
    expect(vwap([1], [1], [1], [0], ['d1'])).toEqual([null]);
  });

  it('52-week range only once the series reaches back a year', () => {
    const day = 86_400_000;
    const time = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * day));
    const close = time.map((_, i) => 100 + (i % 50));
    const out = range52w(time, close, close, close);
    expect(out.high[100]).toBeNull();
    expect(out.high.at(-1)).toBe(149);
    expect(out.low.at(-1)).toBe(100);
    expect(out.fromHighPercent.at(-1)).toBeCloseTo((100 * ((close.at(-1) as number) - 149)) / 149, 9);
    expect(range52w([], [], [], []).high).toEqual([]);
    const zero = range52w(
      time,
      close.map(() => 0),
      close.map(() => 0),
      close.map(() => 0),
    );
    expect(zero.fromHighPercent.at(-1)).toBeNull();
  });
});
