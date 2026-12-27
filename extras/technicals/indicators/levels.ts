import { isNum, type Line, type Num } from './calculations';

/**
 * Pivot levels for each bar from the previous period's high, low and close (see design.md). On daily bars the latest values
 * are today's levels from yesterday's session; on weekly bars, this week's from last week; on intraday bars, the
 * session's levels from the previous session, as TradingView's "Pivot Points Standard" does on its auto timeframe.
 */

export type PivotStyle = 'classic' | 'fibonacci' | 'camarilla' | 'woodie';

type Levels = {
  pivot: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
  r4?: number;
  s4?: number;
};

function levels(style: PivotStyle, h: number, l: number, c: number, open: number): Levels {
  const range = h - l;
  switch (style) {
    case 'classic': {
      const p = (h + l + c) / 3;
      return {
        pivot: p,
        r1: 2 * p - l,
        s1: 2 * p - h,
        r2: p + range,
        s2: p - range,
        r3: h + 2 * (p - l),
        s3: l - 2 * (h - p),
      };
    }
    case 'fibonacci': {
      const p = (h + l + c) / 3;
      return {
        pivot: p,
        r1: p + 0.382 * range,
        s1: p - 0.382 * range,
        r2: p + 0.618 * range,
        s2: p - 0.618 * range,
        r3: p + range,
        s3: p - range,
      };
    }
    case 'camarilla':
      return {
        pivot: (h + l + c) / 3,
        r1: c + (range * 1.1) / 12,
        s1: c - (range * 1.1) / 12,
        r2: c + (range * 1.1) / 6,
        s2: c - (range * 1.1) / 6,
        r3: c + (range * 1.1) / 4,
        s3: c - (range * 1.1) / 4,
        r4: c + (range * 1.1) / 2,
        s4: c - (range * 1.1) / 2,
      };
    case 'woodie': {
      // TradingView: the current period's open, weighted twice.
      const p = (h + l + 2 * open) / 4;
      return {
        pivot: p,
        r1: 2 * p - l,
        s1: 2 * p - h,
        r2: p + range,
        s2: p - range,
        r3: h + 2 * (p - l),
        s3: l - 2 * (h - p),
      };
    }
  }
}

type Period = { open: Num; high: number | null; low: number | null; close: Num };

/** Splits the bars into consecutive periods (one per bar, or one per session) with their open, high, low and close. */
function periodsOf(
  open: readonly Num[],
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  sessions: readonly string[] | null,
): { index: number[]; periods: Period[] } {
  const index: number[] = [];
  const periods: Period[] = [];
  for (let i = 0; i < close.length; i++) {
    const startsPeriod = sessions === null || i === 0 || sessions[i] !== sessions[i - 1];
    if (startsPeriod) periods.push({ open: open[i] ?? null, high: null, low: null, close: null });
    const period = periods[periods.length - 1] as Period;
    const h = high[i];
    const l = low[i];
    const c = close[i];
    if (isNum(h)) period.high = period.high === null ? h : Math.max(period.high, h);
    if (isNum(l)) period.low = period.low === null ? l : Math.min(period.low, l);
    if (isNum(c)) period.close = c;
    index.push(periods.length - 1);
  }
  return { index, periods };
}

/**
 * Pivot levels of the given style for each bar, from the previous period: the previous bar, or with `sessions` (one
 * market day per bar) the previous session. Camarilla adds R4/S4.
 */
export function pivotLevels(
  style: PivotStyle,
  open: readonly Num[],
  high: readonly Num[],
  low: readonly Num[],
  close: readonly Num[],
  sessions: readonly string[] | null = null,
): Record<string, Line> {
  const names = ['pivot', 'r1', 'r2', 'r3', 's1', 's2', 's3', ...(style === 'camarilla' ? ['r4', 's4'] : [])];
  const out: Record<string, Line> = Object.fromEntries(names.map((n) => [n, [] as Line]));
  const { index, periods } = periodsOf(open, high, low, close, sessions);
  for (let i = 0; i < close.length; i++) {
    const k = index[i] as number;
    const prev = periods[k - 1];
    const o = (periods[k] as Period).open;
    const found =
      prev && isNum(prev.high) && isNum(prev.low) && isNum(prev.close) && isNum(o)
        ? (levels(style, prev.high, prev.low, prev.close, o) as Record<string, number>)
        : null;
    for (const name of names) (out[name] as Line).push(found ? (found[name] as number) : null);
  }
  return out;
}
