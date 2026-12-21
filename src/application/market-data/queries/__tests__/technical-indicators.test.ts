import { describe, expect, it } from 'vitest';
import {
  aCandle,
  anInstrument,
  aUsInstrument,
  closes,
  FakeMarketDataRepository,
  setupMarketData,
  withInstruments,
} from '../../../../__tests__/support/fake-market-data';
import type { Candle } from '../../../../domain/market-data/candle';
import { INDICATOR_IDS } from '../../../../domain/market-data/indicators/catalog';
import { UpstreamError } from '../../../errors';
import { buildIndicatorReport, parseIndicatorList } from '../../services/indicator-report';
import { expectedBarsPerYear, PriceSeriesLoader } from '../../services/price-series-loader';
import { GetTechnicalIndicators } from '../get-technical-indicators';
import { describeTechnicals, GetTechnicalSummary, SUMMARY_INDICATORS } from '../get-technical-summary';
import { ListTechnicalIndicators } from '../list-technical-indicators';

const NOW = new Date('2026-01-15T12:00:00Z');
const DAY = 86_400_000;

/** `count` candles `spacing` days apart ending yesterday, following `price(i)`. */
function dailyCandles(count: number, price: (i: number) => number, spacing = 1): Candle[] {
  return Array.from({ length: count }, (_, i) => {
    const close = price(i);
    return aCandle({
      time: new Date(NOW.getTime() - (count - i) * DAY * spacing),
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1000 + i,
    });
  });
}

function egypt(candles: Candle[]) {
  const repository = withInstruments('COMI');
  repository.candles = candles;
  return setupMarketData(repository, NOW);
}

function us(points: ReturnType<typeof closes>) {
  const repository = new FakeMarketDataRepository({ instruments: [aUsInstrument()] });
  repository.closeSeries = { '1y': points, '2y': points, '1M': points, '6M': points, all: points };
  return setupMarketData(repository, NOW);
}

const usDailyCloses = (count: number) =>
  closes(
    ...Array.from(
      { length: count },
      (_, i) => [new Date(NOW.getTime() - (count - i) * DAY).toISOString(), 50 + i] as [string, number],
    ),
  );

describe('PriceSeriesLoader', () => {
  it('loads the latest candles with enough calendar lookback, oldest first', async () => {
    const deps = egypt(dailyCandles(30, (i) => 100 + i).reverse());
    const loaded = await new PriceSeriesLoader(deps).load('COMI', 'egypt', '1d', 10);
    expect(loaded.kind).toBe('candles');
    expect(loaded.series.close).toEqual([120, 121, 122, 123, 124, 125, 126, 127, 128, 129]);
    expect(loaded.series.open).toHaveLength(10);
    expect(loaded.series.sessions[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(loaded.series.intraday).toBe(false);
    const call = deps.repository.calls.getCandles[0];
    expect(call?.to).toEqual(NOW);
    expect(NOW.getTime() - (call?.from.getTime() as number)).toBe(10 * DAY * 1.6 + 4 * DAY);
  });

  it('sizes intraday and weekly lookbacks from trading sessions and weeks', async () => {
    const deps = egypt([]);
    const loader = new PriceSeriesLoader(deps);
    await loader.load('COMI', 'egypt', '5min', 108); // 108 × 5 min = 2 sessions of 4.5 h
    await loader.load('COMI', 'egypt', '1w', 10);
    const [intraday, weekly] = deps.repository.calls.getCandles;
    expect(NOW.getTime() - (intraday?.from.getTime() as number)).toBe((2 * 1.6 + 4) * DAY);
    expect(NOW.getTime() - (weekly?.from.getTime() as number)).toBeCloseTo(10 * 7 * DAY * 1.1 + 4 * DAY, 0);
    expect(expectedBarsPerYear('1w')).toBe(52);
  });

  it('loads closing prices where Thndr serves no candles, with their spacing', async () => {
    const deps = us(usDailyCloses(40));
    const loaded = await new PriceSeriesLoader(deps).load('NVDA', 'us', '1d', 15);
    expect(loaded).toMatchObject({ kind: 'closes', granularity: 'daily', span: '1M' });
    expect(loaded.series).toMatchObject({ open: null, high: null, low: null, volume: null, intraday: false });
    expect(loaded.series.close).toHaveLength(15);
    expect(loaded.series.close.at(-1)).toBe(89);
  });
});

describe('GetTechnicalIndicators', () => {
  it('declares its contract', async () => {
    const uc = new GetTechnicalIndicators(egypt([]));
    expect(uc).toMatchObject({ name: 'get_technical_indicators', kind: 'query', context: 'market-data' });
    const invalid = [
      { symbol: 'COMI' },
      { symbol: 'COMI', indicators: [] },
      { symbol: 'COMI', indicators: ['rsi'], bars: 0 },
      { symbol: 'COMI', indicators: ['rsi'], bars: 501 },
      { symbol: 'COMI', indicators: ['rsi'], resolution: '2h' },
    ];
    for (const input of invalid) {
      await expect(uc.run(input), JSON.stringify(input)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    await expect(uc.run({ symbol: 'COMI', indicators: ['nope'] })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('computes the latest values, fetching enough history to warm up', async () => {
    const deps = egypt(dailyCandles(300, (i) => 100 + Math.sin(i / 5) * 10 + i * 0.1));
    const out = await new GetTechnicalIndicators(deps).run({
      symbol: 'COMI',
      indicators: ['rsi', 'sma:50,ema:20', 'macd', 'rsi:14'],
    });
    expect(out.ticker).toBe('COMI');
    expect(out.dataKind).toBe('candles');
    expect(out.indicators.map((i) => i.indicator)).toEqual(['rsi:14', 'sma:50', 'ema:20', 'macd:12:26:9']);
    const rsi = out.indicators[0];
    expect(rsi?.reliable).toBe(true);
    expect(rsi?.latest?.value).toEqual(expect.any(Number));
    expect(rsi?.latest?.time).toBe(out.to);
    expect(rsi?.series).toBeUndefined();
    expect(out.indicators[3]?.latest).toMatchObject({ macd: expect.any(Number), signal: expect.any(Number) });
    expect(out.unavailable).toEqual([]);
    expect(out.lastClose).toBe(deps.repository.candles.at(-1)?.close);
    // 1 bar + the largest warm-up (RSI, a Wilder average: 10 × 14 + 1).
    const call = deps.repository.calls.getCandles[0];
    expect(NOW.getTime() - (call?.from.getTime() as number)).toBe(142 * DAY * 1.6 + 4 * DAY);
  });

  it('returns a series of the last N values and flags indicators without enough history', async () => {
    const deps = egypt(dailyCandles(30, (i) => 100 + i));
    const out = await new GetTechnicalIndicators(deps).run({
      symbol: 'COMI',
      indicators: ['sma:5', 'sma:200'],
      bars: 3,
    });
    const [sma5, sma200] = out.indicators;
    expect(sma5?.series?.map((p) => p.value)).toEqual([125, 126, 127]);
    expect(sma200?.reliable).toBe(false);
    expect(sma200?.latest?.value).toBeNull();
    expect(out.notes.join(' ')).toMatch(/Only 30 bars were available, fewer than sma:200 needs \(200\)/);
  });

  it('lists indicators a close-only market cannot compute, and fails when none can run', async () => {
    const deps = us(usDailyCloses(60));
    const uc = new GetTechnicalIndicators(deps);
    const out = await uc.run({ symbol: 'NVDA', market: 'us', indicators: ['rsi', 'atr', 'obv'] });
    expect(out.dataKind).toBe('closes');
    expect(out.indicators.map((i) => i.indicator)).toEqual(['rsi:14']);
    expect(out.unavailable.map((u) => u.indicator)).toEqual(['atr:14', 'obv']);
    expect(out.notes.join(' ')).toMatch(/Closing prices only/);
    await expect(uc.run({ symbol: 'NVDA', market: 'us', indicators: ['atr'] })).rejects.toMatchObject({
      code: 'FEATURE_DISABLED',
      message: expect.stringMatching(/atr needs open\/high\/low data/),
    });
  });

  it('caps the history and says so', async () => {
    const deps = egypt([]);
    const out = await new GetTechnicalIndicators(deps).run({
      symbol: 'COMI',
      indicators: ['tema:200', 'stochastic'],
      bars: 500,
      resolution: '1min',
    });
    expect(out).toMatchObject({ barsAnalyzed: 0, from: null, to: null, lastClose: null });
    expect(out.indicators[0]?.latest).toBeNull();
    expect(out.indicators[0]?.series).toEqual([]);
    expect(out.notes.join(' ')).toMatch(/History is capped at 2000 bars/);
  });
});

describe('GetTechnicalSummary', () => {
  it('summarises each symbol with factual statements, and reports failing symbols alone', async () => {
    const repository = withInstruments('COMI', 'HRHO');
    repository.candles = dailyCandles(300, (i) => 100 + i * 0.5, 1.45); // trading days: no weekends
    const deps = setupMarketData(repository, NOW);
    const out = await new GetTechnicalSummary(deps).run({ symbols: ['COMI', 'COMI ', 'NOPE'] });
    expect(out.indicators).toBe(SUMMARY_INDICATORS);
    expect(out.results).toHaveLength(2);
    const [comi, nope] = out.results;
    expect(nope).toMatchObject({ symbol: 'NOPE', error: { code: expect.any(String) } });
    expect(comi).toMatchObject({ symbol: 'COMI', ticker: 'COMI', dataKind: 'candles', close: 249.5 });
    const facts = (comi as { facts: string[] }).facts.join('\n');
    expect(facts).toMatch(/Close 249.5 is above SMA 20 .*, above SMA 50 .*, above SMA 200/);
    expect(facts).toMatch(/RSI\(14\) is 100, at or above 70/);
    expect(facts).toMatch(/ADX .* a trending market/);
    expect(facts).toMatch(/ATR\(14\) is .*% of the close/);
    expect(facts).toMatch(/52-week range/);
    expect(facts).toMatch(/Stochastic %K/);
    expect(facts).toMatch(/Bollinger\(20, 2\)/);
    expect((comi as { values: Record<string, unknown> }).values['sma:50']).toEqual({
      value: expect.any(Number),
    });
    expect(out.disclaimer).toMatch(/not recommendations/);
  });

  it('skips what a close-only market lacks', async () => {
    const out = await new GetTechnicalSummary(us(usDailyCloses(40))).run({ symbols: ['NVDA'], market: 'us' });
    const [nvda] = out.results;
    expect(nvda).toMatchObject({ dataKind: 'closes' });
    expect((nvda as { notes: string[] }).notes.join(' ')).toMatch(
      /Skipped for lack of data: stochastic:14:1:3, adx:14:14, atr:14/,
    );
    expect((nvda as { notes: string[] }).notes.join(' ')).toMatch(/Not enough history for a reliable/);
  });

  it('rethrows unexpected errors', async () => {
    const deps = egypt([]);
    deps.repository.failures.getCandles = new TypeError('boom');
    await expect(new GetTechnicalSummary(deps).run({ symbols: ['COMI'] })).rejects.toThrow('boom');
    deps.repository.failures.getCandles = new UpstreamError('down', 503);
    const out = await new GetTechnicalSummary(deps).run({ symbols: ['COMI'] });
    expect(out.results[0]).toEqual({ symbol: 'COMI', error: { code: 'UPSTREAM_ERROR', message: 'down' } });
  });

  it('describes positions, zones and recent crossovers', () => {
    const series = {
      time: Array.from({ length: 8 }, (_, i) => new Date(NOW.getTime() + i * DAY)),
      close: [1, 2, 3, 4, 5, 6, 7, 8],
      open: null,
      high: null,
      low: null,
      volume: null,
      sessions: [],
      intraday: false,
      barsPerYear: 252,
    };
    const report = buildIndicatorReport(series, parseIndicatorList(['rsi']), 6);
    const byKey = new Map(report.results.map((r) => [r.indicator, r]));
    const point = (time: number, values: Record<string, number | null>) => ({
      time: new Date(time).toISOString(),
      ...values,
    });
    const fake = (
      indicator: string,
      latest: Record<string, number | null>,
      points: Array<Record<string, number | null>> = [],
    ) =>
      byKey.set(indicator, {
        indicator,
        name: indicator,
        group: 'trend',
        description: '',
        params: {},
        latest: point(0, latest),
        series: points.map((p, i) => point(i, p)),
        warmupBars: 1,
        reliable: true,
      });
    fake('rsi:14', { value: 25 });
    fake('sma:50', { value: 9 }, [{ value: 9 }, { value: 9 }, { value: 9 }]);
    fake('sma:200', { value: 8 }, [{ value: 10 }, { value: 8 }, { value: 8 }]);
    fake('macd:12:26:9', { macd: -1, signal: 0, histogram: -1 }, [
      { macd: 1, signal: 0 },
      { macd: -1, signal: 0 },
    ]);
    fake('bollinger:20:2', { percentB: -0.2, upper: 12, lower: 9 });
    fake('stochastic:14:1:3', { k: 10, d: 15 });
    fake('adx:14:14', { adx: 12, plusDi: 10, minusDi: 20 });
    let facts = describeTechnicals(8.5, byKey).join('\n');
    expect(facts).toMatch(/Close 8.5 is below SMA 50 \(9\), above SMA 200 \(8\)/);
    expect(facts).toMatch(/SMA 50 crossed above SMA 200 1 bar ago/);
    expect(facts).toMatch(/RSI\(14\) is 25, at or below 30/);
    expect(facts).toMatch(/MACD \(-1\) is below its signal line .*; it crossed below on the latest bar/);
    expect(facts).toMatch(/below the lower band/);
    expect(facts).toMatch(/at or below 20/);
    expect(facts).toMatch(/below 25: no strong trend\); \+DI 10 is below −DI 20/);

    fake('rsi:14', { value: 50 });
    fake('sma:50', { value: 9 }, [{ value: 9 }, { value: 9 }, { value: 9 }, { value: 9 }]);
    fake('sma:200', { value: 10 }, [{ value: 8 }, { value: 10 }, { value: 10 }, { value: 10 }]);
    fake('macd:12:26:9', { macd: 1, signal: 0, histogram: 1 }, [
      { macd: 1, signal: 0 },
      { macd: null, signal: 0 },
      { macd: 1, signal: 0 },
    ]);
    fake('bollinger:20:2', { percentB: 1.2, upper: 12, lower: 9 });
    fake('stochastic:14:1:3', { k: 50, d: 50 });
    facts = describeTechnicals(null, byKey).join('\n');
    expect(facts).toMatch(/SMA 50 crossed below SMA 200 2 bars ago/);
    expect(facts).toMatch(/between 30 and 70/);
    expect(facts).toMatch(/MACD \(1\) is above its signal line \(0\), histogram 1\./);
    expect(facts).toMatch(/above the upper band/);
    expect(facts).toMatch(/between 20 and 80/);
    expect(facts).not.toMatch(/Close \d/); // no SMA comparison without a close
    expect(describeTechnicals(1, new Map())).toEqual([]);
  });
});

describe('ListTechnicalIndicators', () => {
  it('lists every indicator with parameters and examples, optionally by group', async () => {
    const uc = new ListTechnicalIndicators();
    expect(uc).toMatchObject({ name: 'list_technical_indicators', local: true });
    const all = await uc.run({});
    expect(all.count).toBe(INDICATOR_IDS.length);
    expect(all.indicators.find((i) => i.id === 'macd')).toMatchObject({
      group: 'momentum',
      requires: 'close',
      spacing: 'any',
      example: 'macd:12:26:9',
      params: [expect.objectContaining({ name: 'fast', default: 12 }), expect.anything(), expect.anything()],
    });
    expect(all.indicators.find((i) => i.id === 'vwap')).toMatchObject({
      spacing: 'intraday',
      example: 'vwap',
    });
    const levels = await uc.run({ group: 'levels' });
    expect(levels.indicators.every((i) => i.group === 'levels')).toBe(true);
    await expect(uc.run({ group: 'astrology' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
});

describe('anInstrument for indicators', () => {
  it('resolves Egyptian tickers', () => {
    expect(anInstrument({ ticker: 'COMI' }).market).toBe('egypt');
  });
});

describe('warm-up sizing', () => {
  it('ignores indicators the bar size rules out', async () => {
    const deps = egypt([]);
    await new GetTechnicalIndicators(deps).run({
      symbol: 'COMI',
      indicators: ['range_52w', 'sma:5'],
      resolution: '1h',
    });
    const call = deps.repository.calls.getCandles[0];
    // Only SMA 5 counts: 6 hourly bars, not a year of them.
    expect(NOW.getTime() - (call?.from.getTime() as number)).toBeLessThan(10 * DAY);
  });
});
