import { ValidationError } from '../../../src/domain/shared-kernel/errors';
import {
  atr,
  bollinger,
  ema,
  type Line,
  macd,
  obv,
  range52w,
  rma,
  roc,
  rsi,
  sma,
  stdev,
  stochastic,
  vwap,
  williamsR,
  wma,
} from './calculations';
import { pivotLevels } from './levels';
import {
  awesome,
  balanceOfPower,
  cci,
  cmo,
  connorsRsi,
  coppock,
  elderRay,
  fisher,
  kst,
  momentum,
  ppo,
  rvi,
  stochRsi,
  tsi,
  ultimate,
} from './oscillators';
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
  keltner,
  linearRegression,
  mcginley,
  parabolicSar,
  supertrend,
  tema,
  trix,
  vortex,
  vwma,
} from './trend';
import {
  accumulationDistribution,
  chaikinOscillator,
  chaikinVolatility,
  choppiness,
  cmf,
  easeOfMovement,
  forceIndex,
  historicalVolatility,
  klinger,
  massIndex,
  mfi,
  natr,
  priceVolumeTrend,
  ulcerIndex,
  volumeIndex,
  volumeOscillator,
  volumeRoc,
} from './volatility-volume';

/**
 * The price data an indicator runs on, oldest bar first. `open`, `high`, `low` and `volume` are null for markets where
 * Thndr serves closing prices only. `sessions` holds each bar's market day (VWAP resets on it).
 */
export interface IndicatorSeries {
  readonly time: readonly Date[];
  readonly close: readonly number[];
  readonly open: readonly number[] | null;
  readonly high: readonly number[] | null;
  readonly low: readonly number[] | null;
  readonly volume: readonly number[] | null;
  readonly sessions: readonly string[];
  /** Whether the bars are intraday (VWAP is defined per session, the 52-week range on daily or weekly bars). */
  readonly intraday: boolean;
  /** Bars per year at this spacing (annualises historical volatility, sizes the 52-week warm-up). */
  readonly barsPerYear: number;
}

/** What an indicator reads: the close only, full candles, the close and volume, or full candles with volume. */
export type Requirement = 'close' | 'ohlc' | 'volume' | 'ohlcv';

export type IndicatorGroup = 'trend' | 'momentum' | 'volatility' | 'volume' | 'levels';

export interface ParamSpec {
  readonly name: string;
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}

export interface IndicatorDefinition {
  readonly id: string;
  readonly group: IndicatorGroup;
  readonly description: string;
  readonly params: readonly ParamSpec[];
  readonly requires: Requirement;
  /** `intraday`: only on intraday bars; `daily`: only on daily or weekly bars. */
  readonly spacing?: 'intraday' | 'daily';
  /** Bars needed before the latest value is reliable. */
  warmup(params: readonly number[], series: Pick<IndicatorSeries, 'barsPerYear'>): number;
  /** A rule between parameters that the parameters' ranges cannot express, as an error message. */
  check?(named: Readonly<Record<string, number>>): string | null;
  compute(series: IndicatorSeries, params: readonly number[]): Record<string, Line>;
}

const spec = (name: string, def: number, min = 1, max = 500, integer = true): ParamSpec => ({
  name,
  default: def,
  min,
  max,
  integer,
});
const period = (def: number, min = 1) => spec('period', def, min);

/** EMAs depend on all past data; after about this many periods the seed no longer matters (weight ≈ 0.25%). */
const CONVERGE = 4;
/** Wilder averages (alpha 1/n) forget more slowly: ten periods bring the seed's weight under 1%. */
const WILDER = 10;

/** `p[i]`, which the parser always fills (defaults included). */
const at = (p: readonly number[], i: number) => p[i] as number;
const ascending =
  (...names: string[]) =>
  (named: Readonly<Record<string, number>>): string | null => {
    for (let i = 1; i < names.length; i++) {
      const a = names[i - 1] as string;
      const b = names[i] as string;
      if ((named[a] as number) >= (named[b] as number)) return `${a} must be shorter than ${b}`;
    }
    return null;
  };

/** Full candle arrays: `requires` guarantees they exist before `compute` runs. */
const ohlcv = (s: IndicatorSeries) => ({
  open: s.open as number[],
  high: s.high as number[],
  low: s.low as number[],
  close: s.close,
  volume: s.volume as number[],
});
const value = (line: Line) => ({ value: line });

type Definition = Omit<IndicatorDefinition, 'params' | 'group'> & { params?: readonly ParamSpec[] };

const TREND: readonly Definition[] = [
  {
    id: 'sma',
    description: 'Simple moving average of the close',
    params: [period(20)],
    requires: 'close',
    warmup: (p) => at(p, 0),
    compute: (s, p) => value(sma(s.close, at(p, 0))),
  },
  {
    id: 'ema',
    description: 'Exponential moving average of the close',
    params: [period(20)],
    requires: 'close',
    warmup: (p) => CONVERGE * at(p, 0),
    compute: (s, p) => value(ema(s.close, at(p, 0))),
  },
  {
    id: 'wma',
    description: 'Linearly weighted moving average of the close',
    params: [period(20)],
    requires: 'close',
    warmup: (p) => at(p, 0),
    compute: (s, p) => value(wma(s.close, at(p, 0))),
  },
  {
    id: 'smma',
    description: "Smoothed moving average (Wilder's RMA) of the close",
    params: [period(7)],
    requires: 'close',
    warmup: (p) => WILDER * at(p, 0),
    compute: (s, p) => value(rma(s.close, at(p, 0))),
  },
  {
    id: 'dema',
    description: 'Double exponential moving average',
    params: [period(9)],
    requires: 'close',
    warmup: (p) => 2 * CONVERGE * at(p, 0),
    compute: (s, p) => value(dema(s.close, at(p, 0))),
  },
  {
    id: 'tema',
    description: 'Triple exponential moving average',
    params: [period(9)],
    requires: 'close',
    warmup: (p) => 3 * CONVERGE * at(p, 0),
    compute: (s, p) => value(tema(s.close, at(p, 0))),
  },
  {
    id: 'hma',
    description: 'Hull moving average',
    params: [period(9)],
    requires: 'close',
    warmup: (p) => at(p, 0) + Math.floor(Math.sqrt(at(p, 0))),
    compute: (s, p) => value(hma(s.close, at(p, 0))),
  },
  {
    id: 'vwma',
    description: 'Volume-weighted moving average of the close',
    params: [period(20)],
    requires: 'volume',
    warmup: (p) => at(p, 0),
    compute: (s, p) => value(vwma(s.close, s.volume as number[], at(p, 0))),
  },
  {
    id: 'kama',
    description: "Kaufman's adaptive moving average",
    params: [period(10), spec('fast', 2), spec('slow', 30)],
    requires: 'close',
    check: ascending('fast', 'slow'),
    warmup: (p) => at(p, 0) + CONVERGE * at(p, 2),
    compute: (s, p) => value(kama(s.close, at(p, 0), at(p, 1), at(p, 2))),
  },
  {
    id: 'alma',
    description: 'Arnaud Legoux moving average (Gaussian-weighted)',
    params: [period(9), spec('offset', 0.85, 0, 1, false), spec('sigma', 6, 0.1, 100, false)],
    requires: 'close',
    warmup: (p) => at(p, 0),
    compute: (s, p) => value(alma(s.close, at(p, 0), at(p, 1), at(p, 2))),
  },
  {
    id: 'lsma',
    description: 'Least-squares moving average (linear regression end value) and its slope per bar',
    params: [period(25, 2)],
    requires: 'close',
    warmup: (p) => at(p, 0),
    compute: (s, p) => linearRegression(s.close, at(p, 0)),
  },
  {
    id: 'mcginley',
    description: 'McGinley dynamic',
    params: [period(14)],
    requires: 'close',
    warmup: (p) => CONVERGE * at(p, 0),
    compute: (s, p) => value(mcginley(s.close, at(p, 0))),
  },
  {
    id: 'vwap',
    description: 'Volume-weighted average price, reset every session (intraday bars only)',
    requires: 'ohlcv',
    spacing: 'intraday',
    warmup: () => 1,
    compute: (s) => {
      const c = ohlcv(s);
      return value(vwap(c.high, c.low, c.close, c.volume, s.sessions));
    },
  },
  {
    id: 'supertrend',
    description: 'SuperTrend: ATR trailing band and trend direction (1 up, −1 down)',
    params: [spec('atrPeriod', 10), spec('multiplier', 3, 0.1, 20, false)],
    requires: 'ohlc',
    warmup: (p) => WILDER * at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return supertrend(c.high, c.low, c.close, at(p, 0), at(p, 1));
    },
  },
  {
    id: 'psar',
    description: 'Parabolic SAR and trend direction (1 up, −1 down)',
    params: [
      spec('start', 0.02, 0.001, 1, false),
      spec('step', 0.02, 0.001, 1, false),
      spec('max', 0.2, 0.01, 1, false),
    ],
    requires: 'ohlc',
    check: (p) => ((p.start as number) > (p.max as number) ? 'start must not exceed max' : null),
    warmup: () => 30,
    compute: (s, p) => {
      const c = ohlcv(s);
      return parabolicSar(c.high, c.low, c.close, at(p, 0), at(p, 1), at(p, 2));
    },
  },
  {
    id: 'ichimoku',
    description:
      'Ichimoku cloud: conversion and base lines, the cloud under the latest bar (spanA, spanB) and the projected cloud',
    params: [spec('conversion', 9), spec('base', 26), spec('spanB', 52), spec('displacement', 26)],
    requires: 'ohlc',
    warmup: (p) => at(p, 2) + at(p, 3),
    compute: (s, p) => {
      const c = ohlcv(s);
      return ichimoku(c.high, c.low, at(p, 0), at(p, 1), at(p, 2), at(p, 3));
    },
  },
  {
    id: 'donchian',
    description: 'Donchian channel: highest high, lowest low and midpoint',
    params: [period(20)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0),
    compute: (s, p) => {
      const c = ohlcv(s);
      return donchian(c.high, c.low, at(p, 0));
    },
  },
  {
    id: 'keltner',
    description: 'Keltner channel: EMA ± multiplier × ATR',
    params: [period(20), spec('multiplier', 2, 0.1, 20, false), spec('atrPeriod', 10)],
    requires: 'ohlc',
    warmup: (p) => CONVERGE * Math.max(at(p, 0), at(p, 2)),
    compute: (s, p) => {
      const c = ohlcv(s);
      return keltner(c.high, c.low, c.close, at(p, 0), at(p, 1), at(p, 2));
    },
  },
  {
    id: 'envelope',
    description: 'Moving-average envelope: SMA ± percent',
    params: [period(20), spec('percent', 10, 0.01, 100, false)],
    requires: 'close',
    warmup: (p) => at(p, 0),
    compute: (s, p) => envelope(s.close, at(p, 0), at(p, 1)),
  },
  {
    id: 'adx',
    description: 'Average directional index with +DI and −DI (trend strength)',
    params: [spec('diPeriod', 14), spec('adxPeriod', 14)],
    requires: 'ohlc',
    warmup: (p) => WILDER * (at(p, 0) + at(p, 1)),
    compute: (s, p) => {
      const c = ohlcv(s);
      return adx(c.high, c.low, c.close, at(p, 0), at(p, 1));
    },
  },
  {
    id: 'aroon',
    description: 'Aroon up, down (0–100) and oscillator',
    params: [period(14)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return aroon(c.high, c.low, at(p, 0));
    },
  },
  {
    id: 'vortex',
    description: 'Vortex indicator VI+ and VI−',
    params: [period(14)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return vortex(c.high, c.low, c.close, at(p, 0));
    },
  },
  {
    id: 'trix',
    description: 'TRIX: rate of change of a triple EMA, in percent, with a signal line',
    params: [period(18), spec('signal', 9)],
    requires: 'close',
    warmup: (p) => 3 * CONVERGE * at(p, 0) + at(p, 1),
    compute: (s, p) => trix(s.close, at(p, 0), at(p, 1)),
  },
  {
    id: 'dpo',
    description: 'Detrended price oscillator',
    params: [period(21, 2)],
    requires: 'close',
    warmup: (p) => at(p, 0) + Math.floor(at(p, 0) / 2) + 1,
    compute: (s, p) => value(dpo(s.close, at(p, 0))),
  },
];

const MOMENTUM: readonly Definition[] = [
  {
    id: 'rsi',
    description: 'Relative Strength Index (Wilder), 0–100',
    params: [period(14, 2)],
    requires: 'close',
    warmup: (p) => WILDER * at(p, 0) + 1,
    compute: (s, p) => value(rsi(s.close, at(p, 0))),
  },
  {
    id: 'macd',
    description: 'MACD line (fast EMA − slow EMA), signal line and histogram',
    params: [spec('fast', 12), spec('slow', 26), spec('signal', 9)],
    requires: 'close',
    check: ascending('fast', 'slow'),
    warmup: (p) => CONVERGE * at(p, 1) + at(p, 2),
    compute: (s, p) => macd(s.close, at(p, 0), at(p, 1), at(p, 2)),
  },
  {
    id: 'ppo',
    description: 'Percentage price oscillator (MACD in percent of the slow EMA), signal and histogram',
    params: [spec('fast', 12), spec('slow', 26), spec('signal', 9)],
    requires: 'close',
    check: ascending('fast', 'slow'),
    warmup: (p) => CONVERGE * at(p, 1) + at(p, 2),
    compute: (s, p) => ppo(s.close, at(p, 0), at(p, 1), at(p, 2)),
  },
  {
    id: 'stochastic',
    description: 'Stochastic oscillator %K and %D, 0–100',
    params: [period(14), spec('smoothK', 1), spec('d', 3)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0) + at(p, 1) + at(p, 2),
    compute: (s, p) => {
      const c = ohlcv(s);
      return stochastic(c.high, c.low, c.close, at(p, 0), at(p, 1), at(p, 2));
    },
  },
  {
    id: 'stoch_rsi',
    description: 'Stochastic RSI %K and %D, 0–100',
    params: [spec('rsiPeriod', 14, 2), spec('stochPeriod', 14), spec('smoothK', 3), spec('d', 3)],
    requires: 'close',
    warmup: (p) => WILDER * at(p, 0) + at(p, 1) + at(p, 2) + at(p, 3),
    compute: (s, p) => stochRsi(s.close, at(p, 0), at(p, 1), at(p, 2), at(p, 3)),
  },
  {
    id: 'williams_r',
    description: 'Williams %R, −100 (at the low of the range) to 0 (at the high)',
    params: [period(14)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0),
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(williamsR(c.high, c.low, c.close, at(p, 0)));
    },
  },
  {
    id: 'cci',
    description: 'Commodity Channel Index on the typical price',
    params: [period(20, 2)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0),
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(cci(c.high, c.low, c.close, at(p, 0)));
    },
  },
  {
    id: 'roc',
    description: 'Rate of change of the close, in percent',
    params: [period(9)],
    requires: 'close',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => value(roc(s.close, at(p, 0))),
  },
  {
    id: 'momentum',
    description: 'Momentum: close minus the close N bars ago',
    params: [period(10)],
    requires: 'close',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => value(momentum(s.close, at(p, 0))),
  },
  {
    id: 'awesome',
    description: 'Awesome oscillator (Bill Williams)',
    params: [spec('fast', 5), spec('slow', 34)],
    requires: 'ohlc',
    check: ascending('fast', 'slow'),
    warmup: (p) => at(p, 1),
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(awesome(c.high, c.low, at(p, 0), at(p, 1)));
    },
  },
  {
    id: 'ultimate',
    description: 'Ultimate oscillator (Larry Williams), 0–100',
    params: [spec('short', 7), spec('medium', 14), spec('long', 28)],
    requires: 'ohlc',
    check: ascending('short', 'medium', 'long'),
    warmup: (p) => at(p, 2) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(ultimate(c.high, c.low, c.close, at(p, 0), at(p, 1), at(p, 2)));
    },
  },
  {
    id: 'tsi',
    description: 'True strength index with a signal line',
    params: [spec('long', 25), spec('short', 13), spec('signal', 13)],
    requires: 'close',
    warmup: (p) => CONVERGE * (at(p, 0) + at(p, 1)) + at(p, 2),
    compute: (s, p) => tsi(s.close, at(p, 0), at(p, 1), at(p, 2)),
  },
  {
    id: 'cmo',
    description: 'Chande momentum oscillator, −100 to 100',
    params: [period(9)],
    requires: 'close',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => value(cmo(s.close, at(p, 0))),
  },
  {
    id: 'coppock',
    description: 'Coppock curve',
    params: [spec('wmaPeriod', 10), spec('longRoc', 14), spec('shortRoc', 11)],
    requires: 'close',
    warmup: (p) => Math.max(at(p, 1), at(p, 2)) + at(p, 0) + 1,
    compute: (s, p) => value(coppock(s.close, at(p, 0), at(p, 1), at(p, 2))),
  },
  {
    id: 'fisher',
    description: 'Fisher transform with its trigger (previous value)',
    params: [period(9, 2)],
    requires: 'ohlc',
    warmup: (p) => CONVERGE * at(p, 0),
    compute: (s, p) => {
      const c = ohlcv(s);
      return fisher(c.high, c.low, at(p, 0));
    },
  },
  {
    id: 'bop',
    description: 'Balance of power, −1 to 1',
    requires: 'ohlc',
    warmup: () => 1,
    compute: (s) => {
      const c = ohlcv(s);
      return value(balanceOfPower(c.open, c.high, c.low, c.close));
    },
  },
  {
    id: 'elder_ray',
    description: 'Elder ray: bull power (high − EMA) and bear power (low − EMA)',
    params: [period(13)],
    requires: 'ohlc',
    warmup: (p) => CONVERGE * at(p, 0),
    compute: (s, p) => {
      const c = ohlcv(s);
      return elderRay(c.high, c.low, c.close, at(p, 0));
    },
  },
  {
    id: 'kst',
    description: 'Know Sure Thing (Pring, standard settings) with its signal line',
    requires: 'close',
    warmup: () => 30 + 15 + 9,
    compute: (s) => kst(s.close),
  },
  {
    id: 'connors_rsi',
    description: 'Connors RSI, 0–100',
    params: [spec('rsiPeriod', 3, 2), spec('streakPeriod', 2, 2), spec('rankPeriod', 100)],
    requires: 'close',
    warmup: (p) => Math.max(WILDER * at(p, 0), WILDER * at(p, 1), at(p, 2)) + 2,
    compute: (s, p) => value(connorsRsi(s.close, at(p, 0), at(p, 1), at(p, 2))),
  },
  {
    id: 'rvi',
    description: 'Relative vigor index with its signal line',
    params: [period(10)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0) + 7,
    compute: (s, p) => {
      const c = ohlcv(s);
      return rvi(c.open, c.high, c.low, c.close, at(p, 0));
    },
  },
];

const VOLATILITY: readonly Definition[] = [
  {
    id: 'bollinger',
    description: 'Bollinger Bands (SMA ± k standard deviations), %B and bandwidth',
    params: [period(20, 2), spec('stddev', 2, 0.1, 10, false)],
    requires: 'close',
    warmup: (p) => at(p, 0),
    compute: (s, p) => bollinger(s.close, at(p, 0), at(p, 1)),
  },
  {
    id: 'atr',
    description: 'Average True Range (Wilder), in price units',
    params: [period(14)],
    requires: 'ohlc',
    warmup: (p) => WILDER * at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(atr(c.high, c.low, c.close, at(p, 0)));
    },
  },
  {
    id: 'natr',
    description: 'Normalised ATR: ATR as a percent of the close',
    params: [period(14)],
    requires: 'ohlc',
    warmup: (p) => WILDER * at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(natr(c.high, c.low, c.close, at(p, 0)));
    },
  },
  {
    id: 'stddev',
    description: 'Standard deviation of the close (population)',
    params: [period(20, 2)],
    requires: 'close',
    warmup: (p) => at(p, 0),
    compute: (s, p) => value(stdev(s.close, at(p, 0))),
  },
  {
    id: 'hv',
    description:
      'Historical volatility: standard deviation of log returns in percent, annualised as TradingView does ' +
      '(√365 on daily and intraday bars, √(365/7) on coarser ones)',
    params: [period(10, 2)],
    requires: 'close',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => value(historicalVolatility(s.close, at(p, 0), s.barsPerYear >= 252 ? 365 : 365 / 7)),
  },
  {
    id: 'chaikin_volatility',
    description: 'Chaikin volatility: rate of change of the smoothed high–low range, in percent',
    params: [spec('emaPeriod', 10), spec('rocPeriod', 10)],
    requires: 'ohlc',
    warmup: (p) => CONVERGE * at(p, 0) + at(p, 1),
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(chaikinVolatility(c.high, c.low, at(p, 0), at(p, 1)));
    },
  },
  {
    id: 'ulcer',
    description: 'Ulcer index: depth and duration of drawdowns, in percent',
    params: [period(14)],
    requires: 'close',
    warmup: (p) => 2 * at(p, 0),
    compute: (s, p) => value(ulcerIndex(s.close, at(p, 0))),
  },
  {
    id: 'choppiness',
    description: 'Choppiness index, 0–100 (high = sideways, low = trending)',
    params: [period(14, 2)],
    requires: 'ohlc',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(choppiness(c.high, c.low, c.close, at(p, 0)));
    },
  },
  {
    id: 'mass_index',
    description: 'Mass index (range expansion, reversal bulge)',
    params: [spec('emaPeriod', 9), spec('sumPeriod', 10)],
    requires: 'ohlc',
    warmup: (p) => 2 * CONVERGE * at(p, 0) + at(p, 1),
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(massIndex(c.high, c.low, at(p, 0), at(p, 1)));
    },
  },
];

const VOLUME: readonly Definition[] = [
  {
    id: 'obv',
    description: 'On-Balance Volume (its level depends on where the series starts; read its direction)',
    requires: 'volume',
    warmup: () => 2,
    compute: (s) => value(obv(s.close, s.volume as number[])),
  },
  {
    id: 'volume_sma',
    description: 'Simple moving average of volume',
    params: [period(20)],
    requires: 'volume',
    warmup: (p) => at(p, 0),
    compute: (s, p) => value(sma(s.volume as number[], at(p, 0))),
  },
  {
    id: 'mfi',
    description: 'Money flow index (volume-weighted RSI), 0–100',
    params: [period(14)],
    requires: 'ohlcv',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(mfi(c.high, c.low, c.close, c.volume, at(p, 0)));
    },
  },
  {
    id: 'cmf',
    description: 'Chaikin money flow, −1 to 1',
    params: [period(20)],
    requires: 'ohlcv',
    warmup: (p) => at(p, 0),
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(cmf(c.high, c.low, c.close, c.volume, at(p, 0)));
    },
  },
  {
    id: 'ad',
    description:
      'Accumulation/distribution line (its level depends on where the series starts; read its direction)',
    requires: 'ohlcv',
    warmup: () => 2,
    compute: (s) => {
      const c = ohlcv(s);
      return value(accumulationDistribution(c.high, c.low, c.close, c.volume));
    },
  },
  {
    id: 'chaikin_oscillator',
    description: 'Chaikin oscillator: fast EMA − slow EMA of the accumulation/distribution line',
    params: [spec('fast', 3), spec('slow', 10)],
    requires: 'ohlcv',
    check: ascending('fast', 'slow'),
    warmup: (p) => CONVERGE * at(p, 1),
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(chaikinOscillator(c.high, c.low, c.close, c.volume, at(p, 0), at(p, 1)));
    },
  },
  {
    id: 'force_index',
    description: "Elder's force index (EMA of price change × volume)",
    params: [period(13)],
    requires: 'volume',
    warmup: (p) => CONVERGE * at(p, 0) + 1,
    compute: (s, p) => value(forceIndex(s.close, s.volume as number[], at(p, 0))),
  },
  {
    id: 'eom',
    description: 'Ease of movement',
    params: [period(14), spec('divisor', 10_000, 1, 1e12)],
    requires: 'ohlcv',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => {
      const c = ohlcv(s);
      return value(easeOfMovement(c.high, c.low, c.volume, at(p, 0), at(p, 1)));
    },
  },
  {
    id: 'pvt',
    description: 'Price–volume trend (its level depends on where the series starts; read its direction)',
    requires: 'volume',
    warmup: () => 2,
    compute: (s) => value(priceVolumeTrend(s.close, s.volume as number[])),
  },
  {
    id: 'nvi',
    description: 'Negative volume index, from 1000 at the start of the series',
    requires: 'volume',
    warmup: () => 2,
    compute: (s) => value(volumeIndex(s.close, s.volume as number[], -1)),
  },
  {
    id: 'pvi',
    description: 'Positive volume index, from 1000 at the start of the series',
    requires: 'volume',
    warmup: () => 2,
    compute: (s) => value(volumeIndex(s.close, s.volume as number[], 1)),
  },
  {
    id: 'klinger',
    description: 'Klinger volume oscillator with its signal line',
    params: [spec('fast', 34), spec('slow', 55), spec('signal', 13)],
    requires: 'ohlcv',
    check: ascending('fast', 'slow'),
    warmup: (p) => CONVERGE * at(p, 1) + at(p, 2),
    compute: (s, p) => {
      const c = ohlcv(s);
      return klinger(c.high, c.low, c.close, c.volume, at(p, 0), at(p, 1), at(p, 2));
    },
  },
  {
    id: 'volume_roc',
    description: 'Rate of change of volume, in percent',
    params: [period(14)],
    requires: 'volume',
    warmup: (p) => at(p, 0) + 1,
    compute: (s, p) => value(volumeRoc(s.volume as number[], at(p, 0))),
  },
  {
    id: 'volume_oscillator',
    description: 'Volume oscillator: percent difference between a fast and a slow EMA of volume',
    params: [spec('fast', 5), spec('slow', 10)],
    requires: 'volume',
    check: ascending('fast', 'slow'),
    warmup: (p) => CONVERGE * at(p, 1),
    compute: (s, p) => value(volumeOscillator(s.volume as number[], at(p, 0), at(p, 1))),
  },
];

const pivotDefinition = (
  id: string,
  style: 'classic' | 'fibonacci' | 'camarilla' | 'woodie',
  label: string,
): Definition => ({
  id,
  description: `${label} pivot points from the previous period's high, low and close (the previous bar on daily or weekly bars, the previous session on intraday bars)`,
  requires: 'ohlc',
  warmup: (_p, s) => (s.barsPerYear > 260 ? Math.ceil((2 * s.barsPerYear) / 252) : 2),
  compute: (s) => {
    const c = ohlcv(s);
    return pivotLevels(style, c.open, c.high, c.low, c.close, s.intraday ? s.sessions : null);
  },
});

const LEVELS: readonly Definition[] = [
  pivotDefinition('pivots', 'classic', 'Classic (floor)'),
  pivotDefinition('pivots_fibonacci', 'fibonacci', 'Fibonacci'),
  pivotDefinition('pivots_camarilla', 'camarilla', 'Camarilla (with R4/S4)'),
  pivotDefinition('pivots_woodie', 'woodie', "Woodie's"),
  {
    id: 'range_52w',
    description: '52-week high and low and the close’s distance from each, in percent (daily or weekly bars)',
    requires: 'close',
    spacing: 'daily',
    warmup: (_p, s) => Math.ceil(s.barsPerYear * 1.1) + 1, // a year of sessions, with room for holidays
    compute: (s) => range52w(s.time, s.high ?? s.close, s.low ?? s.close, s.close),
  },
];

const withGroup = (group: IndicatorGroup, list: readonly Definition[]): IndicatorDefinition[] =>
  list.map((d) => Object.freeze({ ...d, group, params: d.params ?? [] }));

const DEFINITIONS: readonly IndicatorDefinition[] = Object.freeze([
  ...withGroup('trend', TREND),
  ...withGroup('momentum', MOMENTUM),
  ...withGroup('volatility', VOLATILITY),
  ...withGroup('volume', VOLUME),
  ...withGroup('levels', LEVELS),
]);

export const INDICATOR_IDS: readonly string[] = DEFINITIONS.map((d) => d.id);

const BY_ID = new Map(DEFINITIONS.map((d) => [d.id, d]));

/** All definitions, for help texts and discovery. */
export function indicatorDefinitions(): readonly IndicatorDefinition[] {
  return DEFINITIONS;
}

/** One requested indicator with its parameters resolved (defaults filled in). */
export interface IndicatorRequest {
  readonly definition: IndicatorDefinition;
  readonly params: readonly number[];
  /** Canonical spelling, e.g. `macd:12:26:9`. */
  readonly key: string;
  /** Named parameters, e.g. `{ fast: 12, slow: 26, signal: 9 }`. */
  readonly named: Readonly<Record<string, number>>;
}

/** Parses `rsi`, `ema:50`, `macd:12:26:9` or `bollinger:20:2.5` (case-insensitive; omitted parameters take defaults). */
export function parseIndicatorRequest(raw: string): IndicatorRequest {
  const [name = '', ...rawParams] = raw.trim().toLowerCase().split(':');
  const definition = BY_ID.get(name.replaceAll('-', '_'));
  if (!definition) {
    throw new ValidationError(`Unknown indicator "${raw}". Available: ${INDICATOR_IDS.join(', ')}`);
  }
  if (rawParams.length > definition.params.length) {
    const expected = definition.params.map((p) => p.name).join(':') || 'no parameters';
    throw new ValidationError(`"${raw}" has too many parameters (${definition.id} takes ${expected})`);
  }
  const params = definition.params.map((p, i) => {
    const text = rawParams[i];
    if (text === undefined || text === '') return p.default;
    const n = Number(text);
    if (!Number.isFinite(n) || n < p.min || n > p.max || (p.integer && !Number.isInteger(n))) {
      throw new ValidationError(
        `"${raw}": ${p.name} must be ${p.integer ? 'a whole number' : 'a number'} from ${p.min} to ${p.max}`,
      );
    }
    return n;
  });
  const named = Object.freeze(Object.fromEntries(definition.params.map((p, i) => [p.name, at(params, i)])));
  const problem = definition.check?.(named);
  if (problem) throw new ValidationError(`"${raw}": ${problem}`);
  return Object.freeze({ definition, params, key: [definition.id, ...params].join(':'), named });
}

/** Why an indicator cannot run on this series, or null when it can. */
export function unavailableReason(request: IndicatorRequest, series: IndicatorSeries): string | null {
  const { definition } = request;
  const needsCandles = definition.requires === 'ohlc' || definition.requires === 'ohlcv';
  const needsVolume = definition.requires === 'volume' || definition.requires === 'ohlcv';
  if (needsCandles && (!series.open || !series.high || !series.low)) {
    return `${definition.id} needs open/high/low data, but Thndr serves closing prices only for this market`;
  }
  if (needsVolume && !series.volume) {
    return `${definition.id} needs volume, but Thndr serves closing prices only for this market`;
  }
  if (definition.spacing === 'intraday' && !series.intraday) {
    return `${definition.id} resets every session, so it needs intraday bars (1min, 5min, 10min or 1h)`;
  }
  if (definition.spacing === 'daily' && series.intraday) {
    return `${definition.id} needs daily or weekly bars`;
  }
  return null;
}
