import {
  ema,
  isNum,
  type Line,
  minus,
  type Num,
  roc,
  rsi,
  sma,
  stochastic,
  sum,
  window,
  wma,
} from './calculations';

/** Momentum oscillators (see design.md). Same conventions as `calculations.ts`: oldest first, `null` while undefined. */

const combine = (lines: ReadonlyArray<readonly Num[]>, f: (values: number[]) => Num): Line =>
  (lines[0] ?? []).map((_, i) => {
    const values = lines.map((line) => line[i]);
    return values.every(isNum) ? f(values as number[]) : null;
  });

const rollingSum = (line: readonly Num[], period: number): Line =>
  line.map((_, i) => {
    const w = window(line, i, period);
    return w ? sum(w) : null;
  });

/** Stochastic RSI: the stochastic oscillator applied to RSI values, %K and %D. */
export function stochRsi(
  close: readonly Num[],
  rsiPeriod: number,
  stochPeriod: number,
  smoothK: number,
  d: number,
): { k: Line; d: Line } {
  const r = rsi(close, rsiPeriod);
  return stochastic(r, r, r, stochPeriod, smoothK, d);
}

/** Percentage price oscillator: MACD as a percent of the slow EMA, with signal and histogram. */
export function ppo(
  close: readonly Num[],
  fast: number,
  slow: number,
  signalPeriod: number,
): { ppo: Line; signal: Line; histogram: Line } {
  const line = combine([ema(close, fast), ema(close, slow)], ([f, s]) =>
    (s as number) === 0 ? null : (100 * ((f as number) - (s as number))) / (s as number),
  );
  const signal = ema(line, signalPeriod);
  return { ppo: line, signal, histogram: minus(line, signal) };
}

/** Typical price (high + low + close) / 3. */
export function typicalPrice(high: readonly Num[], low: readonly Num[], close: readonly Num[]): Line {
  return combine([high, low, close], ([h, l, c]) => ((h as number) + (l as number) + (c as number)) / 3);
}

/** Median price (high + low) / 2. */
export function medianPrice(high: readonly Num[], low: readonly Num[]): Line {
  return combine([high, low], ([h, l]) => ((h as number) + (l as number)) / 2);
}

/** Commodity Channel Index on the typical price: (TP − SMA) / (0.015 × mean deviation). */
export function cci(high: readonly Num[], low: readonly Num[], close: readonly Num[], period: number): Line {
  const tp = typicalPrice(high, low, close);
  const avg = sma(tp, period);
  return tp.map((t, i) => {
    const w = window(tp, i, period);
    const a = avg[i];
    if (!isNum(t) || !w || !isNum(a)) return null;
    const meanDev = sum(w.map((x) => Math.abs(x - a))) / period;
    return meanDev === 0 ? 0 : (t - a) / (0.015 * meanDev);
  });
}

/** Momentum: close minus the close `period` bars ago. */
export function momentum(close: readonly Num[], period: number): Line {
  return close.map((c, i) => {
    const prev = close[i - period];
    return isNum(c) && isNum(prev) ? c - prev : null;
  });
}

/** Awesome oscillator: SMA(median price, fast) − SMA(median price, slow). */
export function awesome(high: readonly Num[], low: readonly Num[], fast: number, slow: number): Line {
  const mid = medianPrice(high, low);
  return minus(sma(mid, fast), sma(mid, slow));
}

/** Ultimate oscillator (Williams): weighted buying pressure over three windows, 0–100. */
export function ultimate(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  short: number,
  medium: number,
  long: number,
): Line {
  const bp: Line = [];
  const tr: Line = [];
  for (let i = 0; i < close.length; i++) {
    const h = high[i];
    const l = low[i];
    const c = close[i];
    const prev = close[i - 1];
    if (!isNum(h) || !isNum(l) || !isNum(c) || !isNum(prev)) {
      bp.push(null);
      tr.push(null);
      continue;
    }
    bp.push(c - Math.min(l, prev));
    tr.push(Math.max(h, prev) - Math.min(l, prev));
  }
  const avg = (n: number) =>
    combine([rollingSum(bp, n), rollingSum(tr, n)], ([b, t]) =>
      (t as number) === 0 ? null : (b as number) / (t as number),
    );
  return combine(
    [avg(short), avg(medium), avg(long)],
    ([a, b, c]) => (100 * (4 * (a as number) + 2 * (b as number) + (c as number))) / 7,
  );
}

/** True strength index: double-smoothed momentum over double-smoothed absolute momentum, with an EMA signal. */
export function tsi(
  close: readonly Num[],
  long: number,
  short: number,
  signalPeriod: number,
): { value: Line; signal: Line } {
  const pc = close.map((c, i) => {
    const prev = close[i - 1];
    return isNum(c) && isNum(prev) ? c - prev : null;
  });
  const smooth = (line: Line) => ema(ema(line, long), short);
  const value = combine([smooth(pc), smooth(pc.map((x) => (x === null ? null : Math.abs(x))))], ([a, b]) =>
    (b as number) === 0 ? 0 : (100 * (a as number)) / (b as number),
  );
  return { value, signal: ema(value, signalPeriod) };
}

/** Chande momentum oscillator: (sum of gains − sum of losses) / (their total) over `period`, −100 to 100. */
export function cmo(close: readonly Num[], period: number): Line {
  const delta = momentum(close, 1);
  const gains = rollingSum(
    delta.map((d) => (d === null ? null : Math.max(d, 0))),
    period,
  );
  const losses = rollingSum(
    delta.map((d) => (d === null ? null : Math.max(-d, 0))),
    period,
  );
  return combine([gains, losses], ([g, l]) => {
    const total = (g as number) + (l as number);
    return total === 0 ? 0 : (100 * ((g as number) - (l as number))) / total;
  });
}

/** Coppock curve: WMA of the sum of a long and a short rate of change. */
export function coppock(close: readonly Num[], wmaPeriod: number, longRoc: number, shortRoc: number): Line {
  return wma(
    combine([roc(close, longRoc), roc(close, shortRoc)], ([a, b]) => (a as number) + (b as number)),
    wmaPeriod,
  );
}

/** Fisher transform of the median price's position in its `period` range, with the previous value as trigger. */
export function fisher(
  high: readonly Num[],
  low: readonly Num[],
  period: number,
): { value: Line; trigger: Line } {
  const mid = medianPrice(high, low);
  const value: Line = [];
  let v = 0;
  let fish = 0;
  let started = false;
  for (let i = 0; i < mid.length; i++) {
    const w = window(mid, i, period);
    const m = mid[i];
    if (!w || !isNum(m)) {
      value.push(null);
      started = false;
      continue;
    }
    const hi = Math.max(...w);
    const lo = Math.min(...w);
    if (!started) {
      v = 0;
      fish = 0;
      started = true;
    }
    const position = hi === lo ? 0 : (m - lo) / (hi - lo) - 0.5;
    v = Math.min(Math.max(0.66 * position + 0.67 * v, -0.999), 0.999);
    fish = 0.5 * Math.log((1 + v) / (1 - v)) + 0.5 * fish;
    value.push(fish);
  }
  return { value, trigger: value.map((_, i) => value[i - 1] ?? null) };
}

/** Balance of power: (close − open) / (high − low), −1 to 1. */
export function balanceOfPower(
  open: readonly Num[],
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
): Line {
  return combine([open, high, low, close], ([o, h, l, c]) =>
    (h as number) === (l as number) ? 0 : ((c as number) - (o as number)) / ((h as number) - (l as number)),
  );
}

/** Elder ray: bull power (high − EMA) and bear power (low − EMA). */
export function elderRay(
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
): { bullPower: Line; bearPower: Line } {
  const average = ema(close, period);
  return { bullPower: minus(high, average), bearPower: minus(low, average) };
}

/** Know Sure Thing (Pring) with its standard settings: weighted smoothed rates of change and an SMA signal. */
export function kst(close: readonly Num[]): { value: Line; signal: Line } {
  const parts = [
    [10, 10, 1],
    [15, 10, 2],
    [20, 10, 3],
    [30, 15, 4],
  ].map(([r, s, w]) => ({ line: sma(roc(close, r as number), s as number), weight: w as number }));
  const value = combine(
    parts.map((p) => p.line),
    (values) => sum(values.map((v, k) => v * (parts[k]?.weight as number))),
  );
  return { value, signal: sma(value, 9) };
}

/** Percent of the previous `period` values that are less than or equal to the current one (TradingView percentrank). */
export function percentRank(values: readonly Num[], period: number): Line {
  return values.map((v, i) => {
    const w = window(values, i - 1, period);
    if (!isNum(v) || !w) return null;
    return (100 * w.filter((x) => x <= v).length) / period;
  });
}

/** Signed count of consecutive up (positive) or down (negative) closes. */
export function streak(close: readonly Num[]): Line {
  const out: Line = [];
  let run = 0;
  for (let i = 0; i < close.length; i++) {
    const c = close[i];
    const prev = close[i - 1];
    if (!isNum(c)) {
      run = 0;
      out.push(null);
      continue;
    }
    if (!isNum(prev) || c === prev) run = 0;
    else if (c > prev) run = run > 0 ? run + 1 : 1;
    else run = run < 0 ? run - 1 : -1;
    out.push(run);
  }
  return out;
}

/** Connors RSI: the average of RSI(close), RSI(streak) and the percent rank of the one-bar return. */
export function connorsRsi(
  close: readonly Num[],
  rsiPeriod: number,
  streakPeriod: number,
  rankPeriod: number,
): Line {
  return combine(
    [rsi(close, rsiPeriod), rsi(streak(close), streakPeriod), percentRank(roc(close, 1), rankPeriod)],
    (values) => sum(values) / 3,
  );
}

/** Symmetric weighted average over 4 bars (weights 1, 2, 2, 1). */
function swma(values: readonly Num[]): Line {
  return values.map((_, i) => {
    const w = window(values, i, 4);
    return w ? ((w[0] as number) + 2 * (w[1] as number) + 2 * (w[2] as number) + (w[3] as number)) / 6 : null;
  });
}

/** Relative vigor index: smoothed (close − open) over smoothed (high − low), with a symmetric-weighted signal. */
export function rvi(
  open: readonly Num[],
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  period: number,
): { value: Line; signal: Line } {
  const num = rollingSum(swma(minus(close, open)), period);
  const den = rollingSum(swma(minus(high, low)), period);
  const value = combine([num, den], ([n, d]) => ((d as number) === 0 ? 0 : (n as number) / (d as number)));
  return { value, signal: swma(value) };
}
