# 0024. Technical indicators computed locally from Thndr price data

- Status: Accepted
- Date: 2026-12-21

## Context

Users want technical indicators (RSI, MACD, Bollinger Bands, Ichimoku, pivots…) for the instruments they trade. Thndr
publishes no indicator values:

- ThndrX (the Thndr Trader web platform) draws its indicators with the TradingView charting library, which computes
  them in the browser from the OHLCV candles of `GET krakend /feed/advanced-charts/v2/{id}/trades`.
- Its `/tvcharts/v1/*` endpoints (including `indicator-defaults`) only store chart layouts and indicator *settings*.
- The Android app references a legacy `GET /assets-service/analysis/technical/{assetId}` and a Daily/Weekly/Monthly
  "trend" report (docs/api/mobile-app.md §P7). They were never live-verified, may be unused, and would give a fixed
  summary at best, not configurable indicators.

Thndr does serve the raw data: full candles for Egypt, closing prices for the US and the UAE (ADR 0021).

## Decision

We will compute indicators ourselves, as pure functions in the domain (`src/domain/market-data/indicators/`), over the
price data thndr-mcp already fetches:

- A catalog of 72 indicators in five groups (trend, momentum, volatility, volume, levels), each declaring its
  parameters (TradingView-style defaults), the data it needs (`close`, `ohlc`, `volume`, `ohlcv`), any bar-size limit
  (VWAP intraday only, the 52-week range daily/weekly only) and its warm-up length.
- Formulas follow TradingView's built-ins so values match what users see in ThndrX: Wilder smoothing for RSI, ATR
  and ADX; population standard deviation for Bollinger Bands; EMAs seeded with the SMA of their first window; Parabolic
  SAR ported from TradingView's `ta.sar` reference; TRIX as 10,000 × the change of the triple EMA of the log close;
  Woodie pivots from the current period's open; historical volatility annualised with 365 days; Mass index summed
  over 10. Pivots use the previous bar on daily and weekly bars and the previous session on intraday bars. Golden
  tests pin published reference values (e.g. StockCharts' RSI worked example), and sweeps check invariants (SAR on
  the far side of price, bounded oscillators in range).
- Three tools: `get_technical_indicators` (any indicators with parameters, latest value or a series),
  `get_technical_summary` (a standard set for up to 30 symbols, with factual statements and no advice) and
  `list_technical_indicators` (the catalog).
- The tools fetch the extra history each indicator needs to warm up: four periods for EMAs, ten for Wilder averages
  (RSI, ATR, ADX…), whose seed fades more slowly; at most 2,000 bars, and Thndr keeps at most the last 5 years.
  Indicators the bar size rules out (VWAP on daily bars, the 52-week range on intraday bars) do not size the fetch. The tools report indicators a market
  lacks data for under `unavailable` instead of failing, and fail with `FEATURE_DISABLED` only when none can run.
- The legacy mobile `analysis/technical` endpoint is not used. Wrapping it needs a live check first.

## Consequences

- Indicators work in every market, within each market's data: everything in Egypt; close-based indicators in the US
  and the UAE, on the spacing Thndr chooses for closes (daily for about a month, weekly beyond), which the result
  reports.
- Values can differ slightly from a TradingView chart for recursive indicators (EMA, RSI…) because the chart starts
  from older history; the warm-up keeps the difference small and `reliable: false` flags short histories.
- The latest bar may be the session in progress, so its values move until the bar closes (the result says so).
- New indicators are one definition in the catalog plus a pure function and its tests.
