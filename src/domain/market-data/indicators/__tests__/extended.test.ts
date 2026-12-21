import { describe, expect, it } from 'vitest';
import { ema } from '../calculations';
import { pivotLevels } from '../levels';
import {
  balanceOfPower,
  cmo,
  fisher,
  momentum,
  percentRank,
  ppo,
  streak,
  typicalPrice,
} from '../oscillators';
import {
  adx,
  alma,
  aroon,
  dema,
  donchian,
  dpo,
  envelope,
  hma,
  ichimoku,
  kama,
  linearRegression,
  mcginley,
  parabolicSar,
  supertrend,
  tema,
  vwma,
} from '../trend';
import {
  accumulationDistribution,
  cmf,
  historicalVolatility,
  mfi,
  natr,
  priceVolumeTrend,
  ulcerIndex,
  volumeIndex,
  volumeOscillator,
  volumeRoc,
} from '../volatility-volume';

const line = (from: number, step: number, length: number) =>
  Array.from({ length }, (_, i) => from + i * step);
const near = (value: number | null | undefined, expected: number, digits = 6) => {
  expect(value).not.toBeNull();
  expect(value as number).toBeCloseTo(expected, digits);
};

describe('trend indicators', () => {
  it('DEMA and TEMA are built from nested EMAs', () => {
    const closes = line(10, 1, 40).map((x, i) => x + (i % 3));
    const e1 = ema(closes, 5);
    const e2 = ema(e1, 5);
    const e3 = ema(e2, 5);
    near(dema(closes, 5).at(-1), 2 * (e1.at(-1) as number) - (e2.at(-1) as number));
    near(
      tema(closes, 5).at(-1),
      3 * (e1.at(-1) as number) - 3 * (e2.at(-1) as number) + (e3.at(-1) as number),
    );
  });

  it('Hull, ALMA, KAMA, McGinley and LSMA track a straight line', () => {
    const closes = line(100, 2, 80);
    near(hma(closes, 9).at(-1), 258, 6); // Hull has no lag on a straight line
    near(linearRegression(closes, 10).value.at(-1), 258);
    near(linearRegression(closes, 10).slope.at(-1), 2);
    expect(linearRegression([5, 6], 1).slope.at(-1)).toBe(0);
    expect(alma(closes, 9, 0.85, 6).at(-1) as number).toBeGreaterThan(250);
    expect(kama(closes, 10, 2, 30).at(-1) as number).toBeGreaterThan(250); // efficiency ratio 1: fast speed
    expect(kama([5, 5, 5, 5], 2, 2, 30).at(-1)).toBe(5); // no movement: stays put
    expect(mcginley(closes, 5).at(-1) as number).toBeLessThan(258);
    expect(mcginley(closes, 5).at(-1) as number).toBeGreaterThan(240);
  });

  it('VWMA weights by volume', () => {
    expect(vwma([10, 20], [1, 3], 2)).toEqual([null, 17.5]);
    expect(vwma([10, 20], [0, 0], 2)).toEqual([null, null]);
  });

  it('SuperTrend and Parabolic SAR flip with the trend', () => {
    const up = line(100, 1, 40);
    const down = line(139, -1, 40);
    const closes = [...up, ...down];
    const highs = closes.map((c) => c + 1);
    const lows = closes.map((c) => c - 1);
    const st = supertrend(highs, lows, closes, 5, 2);
    expect(st.direction[38]).toBe(1);
    expect(st.direction.at(-1)).toBe(-1);
    expect(st.value.at(-1) as number).toBeGreaterThan(closes.at(-1) as number);
    const sar = parabolicSar(highs, lows, closes, 0.02, 0.02, 0.2);
    expect(sar.direction[38]).toBe(1);
    expect(sar.value[38] as number).toBeLessThan(lows[38] as number);
    expect(sar.direction.at(-1)).toBe(-1);
    expect(sar.value.at(-1) as number).toBeGreaterThan(highs.at(-1) as number);
    // Hand-worked with TradingView's ta.sar: down from the first falling close, reversal bar 2 starts the stop at
    // the old extreme (8), then the stop is held under the prior two lows.
    const reversal = parabolicSar([10, 9, 12, 13], [9, 8, 11, 12], [9.5, 8.5, 11.5, 12.5], 0.02, 0.02, 0.2);
    expect(reversal.direction).toEqual([null, -1, 1, 1]);
    expect(reversal.value).toEqual([null, 10, 8, 8]);
  });

  it('Ichimoku, Donchian, envelope and DPO', () => {
    const highs = line(11, 1, 60);
    const lows = line(9, 1, 60);
    const ichi = ichimoku(highs, lows, 9, 26, 52, 26);
    near(ichi.conversion.at(-1), (70 + 60) / 2); // highest high and lowest low of the last 9 bars
    expect(ichi.spanA.at(-1)).toBe(ichi.futureSpanA[59 - 25]);
    expect(ichi.spanB.at(-1)).toBe(ichi.futureSpanB[59 - 25] ?? null);
    expect(donchian(highs, lows, 3).upper.at(-1)).toBe(70);
    expect(donchian(highs, lows, 3).middle.at(-1)).toBe(68);
    expect(envelope([10, 10], 2, 10).upper.at(-1)).toBeCloseTo(11, 9);
    expect(dpo(line(1, 1, 10), 4).at(-1)).toBe(10 - 5.5); // SMA(4) three bars back: mean of 4..7
  });

  it('ADX, Aroon on a steady rise', () => {
    const highs = line(11, 1, 80);
    const lows = line(9, 1, 80);
    const closes = line(10, 1, 80);
    const dmi = adx(highs, lows, closes, 14, 14);
    near(dmi.minusDi.at(-1), 0);
    expect(dmi.plusDi.at(-1) as number).toBeGreaterThan(0);
    near(dmi.adx.at(-1), 100);
    const flat = adx([5, 5, 5, 5], [5, 5, 5, 5], [5, 5, 5, 5], 2, 2);
    expect(flat.adx.at(-1)).toBe(0);
    const ar = aroon(highs, lows, 14);
    expect(ar.up.at(-1)).toBe(100);
    expect(ar.down.at(-1)).toBe(0);
    expect(ar.oscillator.at(-1)).toBe(100);
  });
});

describe('oscillators', () => {
  it('momentum, CMO bounds, PPO and balance of power', () => {
    expect(momentum([1, 4, 9], 2)).toEqual([null, null, 8]);
    expect(cmo(line(1, 1, 20), 9).at(-1)).toBe(100);
    expect(cmo(line(20, -1, 20), 9).at(-1)).toBe(-100);
    expect(cmo([3, 3, 3], 2).at(-1)).toBe(0);
    expect(ppo([0, 0, 0], 1, 2, 1).ppo.at(-1)).toBeNull();
    expect(balanceOfPower([10, 10], [12, 10], [8, 10], [11, 10])).toEqual([0.25, 0]);
    expect(typicalPrice([3], [1], [2])).toEqual([2]);
  });

  it('streak, percent rank and Fisher transform', () => {
    expect(streak([1, 2, 3, 2, 2, 1, 0, null, 1])).toEqual([0, 1, 2, -1, 0, -1, -2, null, 0]);
    expect(percentRank([1, 2, 3, 0], 2)).toEqual([null, null, 100, 0]);
    const f = fisher(line(10, 1, 20), line(8, 1, 20), 5);
    expect(f.value.at(-1) as number).toBeGreaterThan(0);
    expect(f.trigger.at(-1)).toBe(f.value.at(-2));
  });
});

describe('volatility and volume', () => {
  it('NATR, historical volatility and Ulcer index', () => {
    expect(natr([11, 11], [9, 9], [10, 10], 1)).toEqual([20, 20]);
    expect(historicalVolatility([100, 100, 100], 2, 252).at(-1)).toBe(0);
    expect(historicalVolatility([100, -1, 100], 2, 252).at(-1)).toBeNull();
    expect(ulcerIndex(line(1, 1, 10), 3).at(-1)).toBe(0);
    expect(ulcerIndex([0, 0, 0, 0], 2).at(-1)).toBe(0);
  });

  it('MFI is 100 with only inflows, CMF and A/D from the close location', () => {
    expect(mfi(line(11, 1, 10), line(9, 1, 10), line(10, 1, 10), line(100, 0, 10), 5).at(-1)).toBe(100);
    expect(mfi([5, 5, 5], [5, 5, 5], [5, 5, 5], [1, 1, 1], 2).at(-1)).toBe(50);
    // Close at the high: multiplier 1.
    expect(cmf([12, 12], [10, 10], [12, 12], [100, 300], 2).at(-1)).toBe(1);
    expect(accumulationDistribution([12, 12, 10], [10, 10, 10], [12, 10, 10], [100, 50, 70])).toEqual([
      100, 50, 50,
    ]);
  });

  it('PVT, volume indices, volume ROC and oscillator', () => {
    expect(priceVolumeTrend([100, 110, 99], [10, 20, 30])).toEqual([0, 2, -1]);
    expect(volumeIndex([100, 110, 121], [50, 40, 60], -1)).toEqual([1000, 1100, 1100]);
    expect(volumeIndex([100, 110, 121], [50, 40, 60], 1)).toEqual([1000, 1000, 1100]);
    expect(volumeRoc([100, 150], 1)).toEqual([null, 50]);
    expect(volumeOscillator([10, 10, 10], 1, 2).at(-1)).toBe(0);
  });
});

describe('pivot levels', () => {
  it('classic, Fibonacci, Camarilla and Woodie from the previous bar', () => {
    const open = [95, 104];
    const high = [110, 0];
    const low = [90, 0];
    const close = [100, 0];
    expect(pivotLevels('classic', open, high, low, close)).toMatchObject({
      pivot: [null, 100],
      r1: [null, 110],
      s1: [null, 90],
      r2: [null, 120],
      s2: [null, 80],
      r3: [null, 130],
      s3: [null, 70],
    });
    const fib = pivotLevels('fibonacci', open, high, low, close);
    near(fib.r1?.[1], 107.64);
    near(fib.s3?.[1], 80);
    const cam = pivotLevels('camarilla', open, high, low, close);
    near(cam.r4?.[1], 111);
    near(cam.s1?.[1], 100 - 22 / 12);
    // Woodie (TradingView): the current period's open counts twice.
    expect(pivotLevels('woodie', open, high, low, close).pivot?.[1]).toBe((110 + 90 + 2 * 104) / 4);
    expect(pivotLevels('classic', open, high, low, close).r4).toBeUndefined();
  });

  it('use the previous session on intraday bars', () => {
    const sessions = ['d1', 'd1', 'd1', 'd2', 'd2'];
    const open = [10, 11, 12, 20, 21];
    const high = [12, 15, 13, 22, 23];
    const low = [9, 10, 8, 19, 20];
    const close = [11, 12, 12, 21, 22];
    const levels = pivotLevels('classic', open, high, low, close, sessions);
    // Session d1: high 15, low 8, close 12.
    expect(levels.pivot).toEqual([null, null, null, (15 + 8 + 12) / 3, (15 + 8 + 12) / 3]);
    const woodie = pivotLevels('woodie', open, high, low, close, sessions);
    expect(woodie.pivot?.at(-1)).toBe((15 + 8 + 2 * 20) / 4); // the session's first open
    const gappy = pivotLevels('classic', [1, 1], [null, 2], [null, 1], [null, 1], ['a', 'b']);
    expect(gappy.pivot).toEqual([null, null]);
  });
});
