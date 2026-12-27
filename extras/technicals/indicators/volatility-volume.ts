import {
  atr,
  change,
  ema,
  extremes,
  isNum,
  type Line,
  minus,
  type Num,
  sma,
  stdev,
  sum,
  trueRange,
  window,
} from './calculations';
import { medianPrice, typicalPrice } from './oscillators';

/** Volatility and volume indicators (see design.md). Same conventions as `calculations.ts`. */

const rollingSum = (line: readonly Num[], period: number): Line =>
  line.map((_, i) => {
    const w = window(line, i, period);
    return w ? sum(w) : null;
  });

const ratio = (a: readonly Num[], b: readonly Num[], scale = 1): Line =>
  a.map((x, i) => {
    const y = b[i];
    return isNum(x) && isNum(y) && y !== 0 ? (scale * x) / y : null;
  });

/** ATR as a percent of the close. */
export function natr(high: readonly Num[], low: readonly Num[], close: readonly Num[], period: number): Line {
  return ratio(atr(high, low, close, period), close, 100);
}

/** Historical volatility: annualised standard deviation of log returns, in percent. */
export function historicalVolatility(close: readonly Num[], period: number, periodsPerYear: number): Line {
  const logReturns = close.map((c, i) => {
    const prev = close[i - 1];
    return isNum(c) && isNum(prev) && c > 0 && prev > 0 ? Math.log(c / prev) : null;
  });
  return stdev(logReturns, period).map((s) => (isNum(s) ? 100 * s * Math.sqrt(periodsPerYear) : null));
}

/** Chaikin volatility: rate of change, over `rocPeriod` bars, of the EMA of the high–low range. */
export function chaikinVolatility(
  high: readonly Num[],
  low: readonly Num[],
  emaPeriod: number,
  rocPeriod: number,
): Line {
  const smoothed = ema(minus(high, low), emaPeriod);
  return smoothed.map((x, i) => {
    const prev = smoothed[i - rocPeriod];
    return isNum(x) && isNum(prev) && prev !== 0 ? (100 * (x - prev)) / prev : null;
  });
}

/** Ulcer index: root-mean-square drawdown (in percent) from the highest close of the last `period` bars. */
export function ulcerIndex(close: readonly Num[], period: number): Line {
  const drawdown = close.map((c, i) => {
    const w = window(close, i, period);
    if (!isNum(c) || !w) return null;
    const peak = Math.max(...w);
    return peak === 0 ? 0 : (100 * (c - peak)) / peak;
  });
  return drawdown.map((_, i) => {
    const w = window(drawdown, i, period);
    return w ? Math.sqrt(sum(w.map((d) => d * d)) / period) : null;
  });
}

/** Choppiness index: 100 × log10(Σ true range / range) / log10(period); high = sideways, low = trending. */
export function choppiness(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
): Line {
  const trSum = rollingSum(trueRange(high, low, close), period);
  const { hh, ll } = extremes(high, low, period);
  return trSum.map((t, i) => {
    const h = hh[i];
    const l = ll[i];
    return isNum(t) && isNum(h) && isNum(l) && h > l && t > 0
      ? (100 * Math.log10(t / (h - l))) / Math.log10(period)
      : null;
  });
}

/** Mass index: sum over `sumPeriod` of EMA(range) / EMA(EMA(range)). */
export function massIndex(
  high: readonly Num[],
  low: readonly Num[],
  emaPeriod: number,
  sumPeriod: number,
): Line {
  const single = ema(minus(high, low), emaPeriod);
  return rollingSum(ratio(single, ema(single, emaPeriod)), sumPeriod);
}

/** Money flow index: a volume-weighted RSI of the typical price, 0–100. */
export function mfi(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  volume: readonly Num[],
  period: number,
): Line {
  const tp = typicalPrice(high, low, close);
  const flow = (sign: 1 | -1) =>
    tp.map((t, i) => {
      const prev = tp[i - 1];
      const v = volume[i];
      if (!isNum(t) || !isNum(prev) || !isNum(v)) return null;
      return sign * (t - prev) > 0 ? t * v : 0;
    });
  const up = rollingSum(flow(1), period);
  const down = rollingSum(flow(-1), period);
  return up.map((u, i) => {
    const d = down[i];
    if (!isNum(u) || !isNum(d)) return null;
    if (d === 0) return u === 0 ? 50 : 100;
    return 100 - 100 / (1 + u / d);
  });
}

/** Money flow multiplier × volume for each bar (0 for a bar with no range). */
function moneyFlowVolume(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  volume: readonly Num[],
): Line {
  return close.map((c, i) => {
    const h = high[i];
    const l = low[i];
    const v = volume[i];
    if (!isNum(c) || !isNum(h) || !isNum(l) || !isNum(v)) return null;
    return h === l ? 0 : ((c - l - (h - c)) / (h - l)) * v;
  });
}

/** Chaikin money flow over `period`, −1 to 1. */
export function cmf(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  volume: readonly Num[],
  period: number,
): Line {
  return ratio(rollingSum(moneyFlowVolume(high, low, close, volume), period), rollingSum(volume, period));
}

/** Running total of a per-bar line, from the first bar (a gap restarts it). */
function cumulative(line: readonly Num[]): Line {
  let total = 0;
  return line.map((x, i) => {
    if (!isNum(x)) {
      total = 0;
      return null;
    }
    total = i === 0 || !isNum(line[i - 1]) ? x : total + x;
    return total;
  });
}

/** Accumulation/distribution line (its level depends on where the series starts; read its direction). */
export function accumulationDistribution(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  volume: readonly Num[],
): Line {
  return cumulative(moneyFlowVolume(high, low, close, volume));
}

/** Chaikin oscillator: EMA(A/D, fast) − EMA(A/D, slow). */
export function chaikinOscillator(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  volume: readonly Num[],
  fast: number,
  slow: number,
): Line {
  const ad = accumulationDistribution(high, low, close, volume);
  return minus(ema(ad, fast), ema(ad, slow));
}

/** Elder's force index: EMA of (close change × volume). */
export function forceIndex(close: readonly Num[], volume: readonly Num[], period: number): Line {
  const raw = change(close).map((d, i) => {
    const v = volume[i];
    return isNum(d) && isNum(v) ? d * v : null;
  });
  return ema(raw, period);
}

/** Ease of movement: SMA of divisor × Δ(median price) × (high − low) / volume. */
export function easeOfMovement(
  high: readonly Num[],
  low: readonly Num[],
  volume: readonly Num[],
  period: number,
  divisor: number,
): Line {
  const mid = change(medianPrice(high, low));
  const raw = mid.map((m, i) => {
    const h = high[i];
    const l = low[i];
    const v = volume[i];
    return isNum(m) && isNum(h) && isNum(l) && isNum(v) && v !== 0 ? (divisor * m * (h - l)) / v : null;
  });
  return sma(raw, period);
}

/** Price–volume trend: running total of (percent change × volume). */
export function priceVolumeTrend(close: readonly Num[], volume: readonly Num[]): Line {
  const raw = close.map((c, i) => {
    const prev = close[i - 1];
    const v = volume[i];
    if (!isNum(c) || !isNum(v)) return null;
    return isNum(prev) && prev !== 0 ? ((c - prev) / prev) * v : 0;
  });
  return cumulative(raw);
}

/**
 * Negative (`side` = −1) or positive (`side` = 1) volume index, from 1000: it moves with the close only on bars whose
 * volume fell (negative) or rose (positive) from the previous bar.
 */
export function volumeIndex(close: readonly Num[], volume: readonly Num[], side: 1 | -1): Line {
  const out: Line = [];
  let level = 1000;
  for (let i = 0; i < close.length; i++) {
    const c = close[i];
    const v = volume[i];
    if (!isNum(c) || !isNum(v)) {
      level = 1000;
      out.push(null);
      continue;
    }
    const prev = close[i - 1];
    const prevV = volume[i - 1];
    if (isNum(prev) && isNum(prevV) && prev !== 0 && side * (v - prevV) > 0) level *= c / prev;
    out.push(level);
  }
  return out;
}

/** Klinger volume oscillator (TradingView form): EMA(signed volume, fast) − EMA(signed volume, slow), EMA signal. */
export function klinger(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  volume: readonly Num[],
  fast: number,
  slow: number,
  signalPeriod: number,
): { value: Line; signal: Line } {
  const tp = typicalPrice(high, low, close);
  const signed = change(tp).map((d, i) => {
    const v = volume[i];
    return isNum(d) && isNum(v) ? (d >= 0 ? v : -v) : null;
  });
  const value = minus(ema(signed, fast), ema(signed, slow));
  return { value, signal: ema(value, signalPeriod) };
}

/** Volume rate of change in percent over `period` bars. */
export function volumeRoc(volume: readonly Num[], period: number): Line {
  return volume.map((v, i) => {
    const prev = volume[i - period];
    return isNum(v) && isNum(prev) && prev !== 0 ? (100 * (v - prev)) / prev : null;
  });
}

/** Volume oscillator: percent difference between a fast and a slow EMA of volume. */
export function volumeOscillator(volume: readonly Num[], fast: number, slow: number): Line {
  const slowLine = ema(volume, slow);
  return ratio(minus(ema(volume, fast), slowLine), slowLine, 100);
}
