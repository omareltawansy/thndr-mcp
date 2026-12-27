/**
 * Technical-indicator arithmetic (see design.md): pure functions over price series, oldest value first. Every function
 * returns one value per input bar, `null` where the indicator is not defined yet (warm-up) or an input is missing.
 * Formulas follow TradingView's built-ins, which ThndrX charts with: Wilder smoothing for RSI and ATR, population
 * standard deviation for Bollinger Bands, EMAs seeded with the SMA of their first window.
 */

export type Num = number | null;
export type Line = Num[];

export function isNum(value: Num | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** The `period` values ending at `end`, or null if the window starts before the series or holds a gap. */
export function window(values: readonly Num[], end: number, period: number): number[] | null {
  if (end - period + 1 < 0) return null;
  const out: number[] = [];
  for (let i = end - period + 1; i <= end; i++) {
    const value = values[i];
    if (!isNum(value)) return null;
    out.push(value);
  }
  return out;
}

export const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

/** Simple moving average. */
export function sma(values: readonly Num[], period: number): Line {
  return values.map((_, i) => {
    const w = window(values, i, period);
    return w ? sum(w) / period : null;
  });
}

/** Linearly weighted moving average (the newest value weighs `period`, the oldest 1). */
export function wma(values: readonly Num[], period: number): Line {
  const weights = (period * (period + 1)) / 2;
  return values.map((_, i) => {
    const w = window(values, i, period);
    return w ? w.reduce((acc, v, k) => acc + v * (k + 1), 0) / weights : null;
  });
}

/**
 * Recursive average seeded with the SMA of the first complete window, then `prev + alpha * (x - prev)`. A gap resets
 * it, so it restarts on the next complete window.
 */
export function recursive(values: readonly Num[], period: number, alpha: number): Line {
  const out: Line = [];
  let prev: number | null = null;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (!isNum(value)) {
      prev = null;
      out.push(null);
      continue;
    }
    if (prev === null) {
      const w = window(values, i, period);
      prev = w ? sum(w) / period : null;
    } else {
      prev += alpha * (value - prev);
    }
    out.push(prev);
  }
  return out;
}

/** Exponential moving average (`alpha = 2 / (period + 1)`). */
export function ema(values: readonly Num[], period: number): Line {
  return recursive(values, period, 2 / (period + 1));
}

/** Wilder's smoothing (RMA, `alpha = 1 / period`), used by RSI and ATR. */
export function rma(values: readonly Num[], period: number): Line {
  return recursive(values, period, 1 / period);
}

/** Population standard deviation over `period` values. */
export function stdev(values: readonly Num[], period: number): Line {
  return values.map((_, i) => {
    const w = window(values, i, period);
    if (!w) return null;
    const mean = sum(w) / period;
    return Math.sqrt(sum(w.map((v) => (v - mean) ** 2)) / period);
  });
}

/** Value-to-value change; the first bar has none. */
export function change(values: readonly Num[]): Line {
  return values.map((value, i) => {
    const prev = values[i - 1];
    return i > 0 && isNum(value) && isNum(prev) ? value - prev : null;
  });
}

/** Relative Strength Index (Wilder): 100 when there were no losses, 50 when nothing moved. */
export function rsi(close: readonly Num[], period: number): Line {
  const delta = change(close);
  const gains = rma(
    delta.map((d) => (d === null ? null : Math.max(d, 0))),
    period,
  );
  const losses = rma(
    delta.map((d) => (d === null ? null : Math.max(-d, 0))),
    period,
  );
  return gains.map((gain, i) => {
    const loss = losses[i];
    if (!isNum(gain) || !isNum(loss)) return null;
    if (loss === 0) return gain === 0 ? 50 : 100;
    return 100 - 100 / (1 + gain / loss);
  });
}

export const minus = (a: readonly Num[], b: readonly Num[]): Line =>
  a.map((x, i) => {
    const y = b[i];
    return isNum(x) && isNum(y) ? x - y : null;
  });

/** MACD line (fast EMA − slow EMA), its signal line (EMA of the line) and the histogram (line − signal). */
export function macd(
  close: readonly Num[],
  fast: number,
  slow: number,
  signalPeriod: number,
): { macd: Line; signal: Line; histogram: Line } {
  const line = minus(ema(close, fast), ema(close, slow));
  const signal = ema(line, signalPeriod);
  return { macd: line, signal, histogram: minus(line, signal) };
}

/** Highest high and lowest low of the `period` bars ending at each bar. */
export function extremes(high: readonly Num[], low: readonly Num[], period: number): { hh: Line; ll: Line } {
  const hh: Line = [];
  const ll: Line = [];
  for (let i = 0; i < high.length; i++) {
    const h = window(high, i, period);
    const l = window(low, i, period);
    hh.push(h && l ? Math.max(...h) : null);
    ll.push(h && l ? Math.min(...l) : null);
  }
  return { hh, ll };
}

/** Stochastic oscillator: %K = SMA(raw %K, smoothK), %D = SMA(%K, d). A flat range has no value. */
export function stochastic(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
  smoothK: number,
  d: number,
): { k: Line; d: Line } {
  const { hh, ll } = extremes(high, low, period);
  const raw = close.map((c, i) => {
    const h = hh[i];
    const l = ll[i];
    return isNum(c) && isNum(h) && isNum(l) && h !== l ? (100 * (c - l)) / (h - l) : null;
  });
  const k = sma(raw, smoothK);
  return { k, d: sma(k, d) };
}

/** Williams %R: −100 × (highest high − close) / range, from −100 (at the low) to 0 (at the high). */
export function williamsR(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
): Line {
  const { hh, ll } = extremes(high, low, period);
  return close.map((c, i) => {
    const h = hh[i];
    const l = ll[i];
    return isNum(c) && isNum(h) && isNum(l) && h !== l ? (-100 * (h - c)) / (h - l) : null;
  });
}

/** Rate of change in percent over `period` bars. */
export function roc(close: readonly Num[], period: number): Line {
  return close.map((c, i) => {
    const prev = close[i - period];
    return i >= period && isNum(c) && isNum(prev) && prev !== 0 ? (100 * (c - prev)) / prev : null;
  });
}

/** Bollinger Bands: SMA ± mult × population stdev, with %B (0 = lower band, 1 = upper) and bandwidth (% of middle). */
export function bollinger(
  close: readonly Num[],
  period: number,
  mult: number,
): { middle: Line; upper: Line; lower: Line; percentB: Line; bandwidth: Line } {
  const middle = sma(close, period);
  const dev = stdev(close, period);
  const upper: Line = [];
  const lower: Line = [];
  const percentB: Line = [];
  const bandwidth: Line = [];
  for (let i = 0; i < close.length; i++) {
    const m = middle[i];
    const s = dev[i];
    const c = close[i];
    if (!isNum(m) || !isNum(s)) {
      upper.push(null);
      lower.push(null);
      percentB.push(null);
      bandwidth.push(null);
      continue;
    }
    const u = m + mult * s;
    const l = m - mult * s;
    upper.push(u);
    lower.push(l);
    percentB.push(isNum(c) && u !== l ? (c - l) / (u - l) : null);
    bandwidth.push(m !== 0 ? (100 * (u - l)) / m : null);
  }
  return { middle, upper, lower, percentB, bandwidth };
}

/** True range: the bar's range widened to the previous close; the first bar uses its own range. */
export function trueRange(high: readonly Num[], low: readonly Num[], close: readonly Num[]): Line {
  return high.map((h, i) => {
    const l = low[i];
    if (!isNum(h) || !isNum(l)) return null;
    const prev = close[i - 1];
    return isNum(prev) ? Math.max(h - l, Math.abs(h - prev), Math.abs(l - prev)) : h - l;
  });
}

/** Average True Range (Wilder). */
export function atr(high: readonly Num[], low: readonly Num[], close: readonly Num[], period: number): Line {
  return rma(trueRange(high, low, close), period);
}

/** On-Balance Volume from the first bar (its level is arbitrary; its direction matters). */
export function obv(close: readonly Num[], volume: readonly Num[]): Line {
  const out: Line = [];
  let total = 0;
  for (let i = 0; i < close.length; i++) {
    const c = close[i];
    const prev = close[i - 1];
    const v = volume[i];
    if (!isNum(c) || !isNum(v)) {
      out.push(null);
      continue;
    }
    if (isNum(prev)) total += c > prev ? v : c < prev ? -v : 0;
    out.push(total);
  }
  return out;
}

/** Volume-weighted average price, reset at every new session key (the bar's market day). */
export function vwap(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  volume: readonly Num[],
  sessions: readonly string[],
): Line {
  const out: Line = [];
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < close.length; i++) {
    if (sessions[i] !== sessions[i - 1]) {
      pv = 0;
      vol = 0;
    }
    const h = high[i];
    const l = low[i];
    const c = close[i];
    const v = volume[i];
    if (isNum(h) && isNum(l) && isNum(c) && isNum(v)) {
      pv += ((h + l + c) / 3) * v;
      vol += v;
    }
    out.push(vol > 0 ? pv / vol : null);
  }
  return out;
}

const YEAR_MS = 365 * 86_400_000;
/** A series counts as covering a year if it starts within this much of a year back. */
const YEAR_TOLERANCE_MS = 7 * 86_400_000;

/**
 * 52-week range at each bar: the highest high and lowest low of the bars within the trailing year, and the close's
 * distance from each in percent. Null until the series reaches back a full year.
 */
export function range52w(
  time: readonly Date[],
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
): { high: Line; low: Line; fromHighPercent: Line; fromLowPercent: Line } {
  const out = { high: [] as Line, low: [] as Line, fromHighPercent: [] as Line, fromLowPercent: [] as Line };
  const first = time[0]?.getTime() ?? 0;
  for (let i = 0; i < close.length; i++) {
    const at = (time[i] as Date).getTime();
    const c = close[i];
    let hi: number | null = null;
    let lo: number | null = null;
    if (at - first >= YEAR_MS - YEAR_TOLERANCE_MS) {
      for (let j = i; j >= 0 && at - (time[j] as Date).getTime() < YEAR_MS; j--) {
        const h = high[j];
        const l = low[j];
        if (isNum(h)) hi = hi === null ? h : Math.max(hi, h);
        if (isNum(l)) lo = lo === null ? l : Math.min(lo, l);
      }
    }
    out.high.push(hi);
    out.low.push(lo);
    out.fromHighPercent.push(isNum(c) && isNum(hi) && hi !== 0 ? (100 * (c - hi)) / hi : null);
    out.fromLowPercent.push(isNum(c) && isNum(lo) && lo !== 0 ? (100 * (c - lo)) / lo : null);
  }
  return out;
}
