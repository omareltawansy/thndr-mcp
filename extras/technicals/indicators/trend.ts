import {
  atr,
  change,
  ema,
  extremes,
  isNum,
  type Line,
  type Num,
  rma,
  sma,
  sum,
  trueRange,
  window,
  wma,
} from './calculations';

/** Trend indicators (see design.md). Same conventions as `calculations.ts`: oldest first, `null` while undefined. */

const map2 = (a: readonly Num[], b: readonly Num[], f: (x: number, y: number) => Num): Line =>
  a.map((x, i) => {
    const y = b[i];
    return isNum(x) && isNum(y) ? f(x, y) : null;
  });

/** Double EMA: 2·EMA − EMA(EMA). */
export function dema(close: readonly Num[], period: number): Line {
  const e1 = ema(close, period);
  return map2(e1, ema(e1, period), (a, b) => 2 * a - b);
}

/** Triple EMA: 3·EMA − 3·EMA² + EMA³. */
export function tema(close: readonly Num[], period: number): Line {
  const e1 = ema(close, period);
  const e2 = ema(e1, period);
  const e3 = ema(e2, period);
  return e1.map((a, i) => {
    const b = e2[i];
    const c = e3[i];
    return isNum(a) && isNum(b) && isNum(c) ? 3 * a - 3 * b + c : null;
  });
}

/** Hull moving average: WMA(2·WMA(n/2) − WMA(n), √n). */
export function hma(close: readonly Num[], period: number): Line {
  const half = Math.max(1, Math.floor(period / 2));
  const diff = map2(wma(close, half), wma(close, period), (a, b) => 2 * a - b);
  return wma(diff, Math.max(1, Math.floor(Math.sqrt(period))));
}

/** Volume-weighted moving average. */
export function vwma(close: readonly Num[], volume: readonly Num[], period: number): Line {
  return close.map((_, i) => {
    const c = window(close, i, period);
    const v = window(volume, i, period);
    if (!c || !v) return null;
    const total = sum(v);
    return total > 0 ? sum(c.map((x, k) => x * (v[k] as number))) / total : null;
  });
}

/** Kaufman adaptive moving average: efficiency ratio over `period`, between `fast` and `slow` EMA speeds. */
export function kama(close: readonly Num[], period: number, fast: number, slow: number): Line {
  const fastSc = 2 / (fast + 1);
  const slowSc = 2 / (slow + 1);
  const out: Line = [];
  let prev: number | null = null;
  for (let i = 0; i < close.length; i++) {
    const c = close[i];
    const w = window(close, i, period + 1);
    if (!isNum(c) || !w) {
      prev = null;
      out.push(null);
      continue;
    }
    if (prev === null) {
      prev = c;
    } else {
      const direction = Math.abs(c - (w[0] as number));
      const volatility = sum(w.slice(1).map((x, k) => Math.abs(x - (w[k] as number))));
      const er = volatility === 0 ? 0 : direction / volatility;
      const sc = (er * (fastSc - slowSc) + slowSc) ** 2;
      prev += sc * (c - prev);
    }
    out.push(prev);
  }
  return out;
}

/** Arnaud Legoux moving average: Gaussian weights centred at `offset` of the window, width `period / sigma`. */
export function alma(close: readonly Num[], period: number, offset: number, sigma: number): Line {
  const m = offset * (period - 1);
  const s = period / sigma;
  const weights = Array.from({ length: period }, (_, k) => Math.exp(-((k - m) ** 2) / (2 * s * s)));
  const norm = sum(weights);
  return close.map((_, i) => {
    const w = window(close, i, period);
    return w ? sum(w.map((x, k) => x * (weights[k] as number))) / norm : null;
  });
}

/** Least-squares line through the last `period` closes: its end value (LSMA) and slope per bar. */
export function linearRegression(close: readonly Num[], period: number): { value: Line; slope: Line } {
  const value: Line = [];
  const slope: Line = [];
  const xMean = (period - 1) / 2;
  const xVar = sum(Array.from({ length: period }, (_, k) => (k - xMean) ** 2));
  for (let i = 0; i < close.length; i++) {
    const w = window(close, i, period);
    if (!w) {
      value.push(null);
      slope.push(null);
      continue;
    }
    const yMean = sum(w) / period;
    const b = period > 1 ? sum(w.map((y, k) => (k - xMean) * (y - yMean))) / xVar : 0;
    slope.push(b);
    value.push(yMean + b * (period - 1 - xMean));
  }
  return { value, slope };
}

/** McGinley dynamic: an average that speeds up when price runs away from it. Seeded with the first SMA. */
export function mcginley(close: readonly Num[], period: number): Line {
  const seed = sma(close, period);
  const out: Line = [];
  let prev: number | null = null;
  for (let i = 0; i < close.length; i++) {
    const c = close[i];
    if (!isNum(c)) {
      prev = null;
      out.push(null);
      continue;
    }
    if (prev === null || prev === 0) prev = seed[i] ?? null;
    else prev += (c - prev) / (period * (c / prev) ** 4);
    out.push(prev);
  }
  return out;
}

/**
 * TRIX as TradingView plots it: 10,000 × the one-bar change of a triple-smoothed EMA of the log close (≈ basis
 * points per bar), with an EMA signal line.
 */
export function trix(
  close: readonly Num[],
  period: number,
  signalPeriod: number,
): { value: Line; signal: Line } {
  const logs = close.map((c) => (isNum(c) && c > 0 ? Math.log(c) : null));
  const triple = ema(ema(ema(logs, period), period), period);
  const value = triple.map((x, i) => {
    const prev = triple[i - 1];
    return isNum(x) && isNum(prev) ? 10_000 * (x - prev) : null;
  });
  return { value, signal: ema(value, signalPeriod) };
}

/** Detrended price oscillator: close minus the SMA from `period / 2 + 1` bars ago (TradingView's non-centred form). */
export function dpo(close: readonly Num[], period: number): Line {
  const avg = sma(close, period);
  const back = Math.floor(period / 2) + 1;
  return close.map((c, i) => {
    const a = avg[i - back];
    return isNum(c) && isNum(a) ? c - a : null;
  });
}

/** SuperTrend: ATR bands around the median price that ratchet with the trend; `direction` 1 = up, −1 = down. */
export function supertrend(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
  multiplier: number,
): { value: Line; direction: Line } {
  const range = atr(high, low, close, period);
  const value: Line = [];
  const direction: Line = [];
  let upper: number | null = null;
  let lower: number | null = null;
  let dir = 1;
  for (let i = 0; i < close.length; i++) {
    const h = high[i];
    const l = low[i];
    const c = close[i];
    const a = range[i];
    if (!isNum(h) || !isNum(l) || !isNum(c) || !isNum(a)) {
      value.push(null);
      direction.push(null);
      upper = null;
      lower = null;
      continue;
    }
    const mid = (h + l) / 2;
    const basicUpper = mid + multiplier * a;
    const basicLower = mid - multiplier * a;
    const prevClose = close[i - 1];
    const prevUpper: number | null = upper;
    const prevLower: number | null = lower;
    const nextUpper: number =
      prevUpper === null || basicUpper < prevUpper || (isNum(prevClose) && prevClose > prevUpper)
        ? basicUpper
        : prevUpper;
    const nextLower: number =
      prevLower === null || basicLower > prevLower || (isNum(prevClose) && prevClose < prevLower)
        ? basicLower
        : prevLower;
    upper = nextUpper;
    lower = nextLower;
    if (prevUpper !== null && prevLower !== null) {
      if (dir === 1 && c < nextLower) dir = -1;
      else if (dir === -1 && c > nextUpper) dir = 1;
    } else {
      dir = c >= mid ? 1 : -1;
    }
    value.push(dir === 1 ? nextLower : nextUpper);
    direction.push(dir);
  }
  return { value, direction };
}

/**
 * Parabolic SAR, ported from TradingView's `ta.sar` reference: the first trend follows the first close-to-close
 * move, penetration is tested before the stop is clamped to the prior two bars, and a reversal starts the new stop
 * at the far side of the reversal bar. `direction` 1 = up (stop below price), −1 = down.
 */
export function parabolicSar(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  start: number,
  step: number,
  max: number,
): { value: Line; direction: Line } {
  const value: Line = [];
  const direction: Line = [];
  let below = false;
  let sar: number | null = null;
  let ep = 0;
  let af = start;
  let barsInRun = 0;
  for (let i = 0; i < high.length; i++) {
    const h = high[i];
    const l = low[i];
    const c = close[i];
    const ph = high[i - 1];
    const pl = low[i - 1];
    const pc = close[i - 1];
    if (!isNum(h) || !isNum(l) || !isNum(c) || !isNum(ph) || !isNum(pl) || !isNum(pc)) {
      sar = null;
      barsInRun = 0;
      value.push(null);
      direction.push(null);
      continue;
    }
    let firstTrendBar = false;
    if (sar === null) {
      below = c > pc;
      ep = below ? h : l;
      sar = below ? pl : ph;
      af = start;
      firstTrendBar = true;
    }
    sar += af * (ep - sar);
    if (below && sar > l) {
      firstTrendBar = true;
      below = false;
      sar = Math.max(h, ep);
      ep = l;
      af = start;
    } else if (!below && sar < h) {
      firstTrendBar = true;
      below = true;
      sar = Math.min(l, ep);
      ep = h;
      af = start;
    }
    if (!firstTrendBar) {
      if (below && h > ep) {
        ep = h;
        af = Math.min(af + step, max);
      } else if (!below && l < ep) {
        ep = l;
        af = Math.min(af + step, max);
      }
    }
    const l2 = barsInRun > 0 ? low[i - 2] : null;
    const h2 = barsInRun > 0 ? high[i - 2] : null;
    if (below) sar = Math.min(sar, pl, isNum(l2) ? l2 : pl);
    else sar = Math.max(sar, ph, isNum(h2) ? h2 : ph);
    barsInRun++;
    value.push(sar);
    direction.push(below ? 1 : -1);
  }
  return { value, direction };
}

const midpoint = (high: readonly Num[], low: readonly Num[], period: number): Line => {
  const { hh, ll } = extremes(high, low, period);
  return map2(hh, ll, (a, b) => (a + b) / 2);
};

/**
 * Ichimoku cloud. `spanA`/`spanB` are the cloud under the current bar (computed `displacement` bars ago);
 * `futureSpanA`/`futureSpanB` are the values projected `displacement` bars ahead.
 */
export function ichimoku(
  high: readonly Num[],
  low: readonly Num[],
  conversionPeriod: number,
  basePeriod: number,
  spanBPeriod: number,
  displacement: number,
): { conversion: Line; base: Line; spanA: Line; spanB: Line; futureSpanA: Line; futureSpanB: Line } {
  const conversion = midpoint(high, low, conversionPeriod);
  const base = midpoint(high, low, basePeriod);
  const futureSpanA = map2(conversion, base, (a, b) => (a + b) / 2);
  const futureSpanB = midpoint(high, low, spanBPeriod);
  const shift = (line: Line): Line => line.map((_, i) => line[i - (displacement - 1)] ?? null);
  return { conversion, base, spanA: shift(futureSpanA), spanB: shift(futureSpanB), futureSpanA, futureSpanB };
}

/** Donchian channel: highest high, lowest low and their midpoint over `period`. */
export function donchian(
  high: readonly Num[],
  low: readonly Num[],
  period: number,
): { upper: Line; lower: Line; middle: Line } {
  const { hh, ll } = extremes(high, low, period);
  return { upper: hh, lower: ll, middle: map2(hh, ll, (a, b) => (a + b) / 2) };
}

/** Keltner channel: EMA(close) ± multiplier × ATR. */
export function keltner(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
  multiplier: number,
  atrPeriod: number,
): { middle: Line; upper: Line; lower: Line } {
  const middle = ema(close, period);
  const range = atr(high, low, close, atrPeriod);
  return {
    middle,
    upper: map2(middle, range, (m, a) => m + multiplier * a),
    lower: map2(middle, range, (m, a) => m - multiplier * a),
  };
}

/** Moving-average envelope: SMA ± `percent` %. */
export function envelope(
  close: readonly Num[],
  period: number,
  percent: number,
): { middle: Line; upper: Line; lower: Line } {
  const middle = sma(close, period);
  return {
    middle,
    upper: middle.map((m) => (isNum(m) ? m * (1 + percent / 100) : null)),
    lower: middle.map((m) => (isNum(m) ? m * (1 - percent / 100) : null)),
  };
}

/** Directional movement (Wilder): +DI, −DI and ADX. */
export function adx(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  diPeriod: number,
  adxPeriod: number,
): { plusDi: Line; minusDi: Line; adx: Line } {
  const up = change(high);
  const down = change(low).map((d) => (d === null ? null : -d));
  const plusDm = up.map((u, i) => {
    const d = down[i];
    return isNum(u) && isNum(d) ? (u > d && u > 0 ? u : 0) : null;
  });
  const minusDm = down.map((d, i) => {
    const u = up[i];
    return isNum(u) && isNum(d) ? (d > u && d > 0 ? d : 0) : null;
  });
  const tr = rma(
    trueRange(high, low, close).map((t, i) => (i === 0 ? null : t)),
    diPeriod,
  );
  const plusDi = map2(rma(plusDm, diPeriod), tr, (p, t) => (t === 0 ? 0 : (100 * p) / t));
  const minusDi = map2(rma(minusDm, diPeriod), tr, (m, t) => (t === 0 ? 0 : (100 * m) / t));
  const dx = map2(plusDi, minusDi, (p, m) => (p + m === 0 ? 0 : (100 * Math.abs(p - m)) / (p + m)));
  return { plusDi, minusDi, adx: rma(dx, adxPeriod) };
}

/** Aroon up/down (0–100: how recently the `period` high/low was set) and the oscillator (up − down). */
export function aroon(
  high: readonly Num[],
  low: readonly Num[],
  period: number,
): { up: Line; down: Line; oscillator: Line } {
  const up: Line = [];
  const down: Line = [];
  for (let i = 0; i < high.length; i++) {
    const h = window(high, i, period + 1);
    const l = window(low, i, period + 1);
    if (!h || !l) {
      up.push(null);
      down.push(null);
      continue;
    }
    const sinceHigh = period - h.lastIndexOf(Math.max(...h));
    const sinceLow = period - l.lastIndexOf(Math.min(...l));
    up.push((100 * (period - sinceHigh)) / period);
    down.push((100 * (period - sinceLow)) / period);
  }
  return { up, down, oscillator: map2(up, down, (a, b) => a - b) };
}

/** Vortex indicator: VI+ and VI− over `period`. */
export function vortex(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
): { plus: Line; minus: Line } {
  const vmPlus = high.map((h, i) => {
    const pl = low[i - 1];
    return isNum(h) && isNum(pl) ? Math.abs(h - pl) : null;
  });
  const vmMinus = low.map((l, i) => {
    const ph = high[i - 1];
    return isNum(l) && isNum(ph) ? Math.abs(l - ph) : null;
  });
  const tr = trueRange(high, low, close).map((t, i) => (i === 0 ? null : t));
  const rolling = (line: Line) =>
    line.map((_, i) => {
      const w = window(line, i, period);
      return w ? sum(w) : null;
    });
  const trSum = rolling(tr);
  return {
    plus: map2(rolling(vmPlus), trSum, (v, t) => (t === 0 ? null : v / t)),
    minus: map2(rolling(vmMinus), trSum, (v, t) => (t === 0 ? null : v / t)),
  };
}
