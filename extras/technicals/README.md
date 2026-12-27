# Technical indicators: reference

## Technical indicators — `get_technical_indicators` (`GetTechnicalIndicators`)

- **Use case:** `GetTechnicalIndicators` (`Query`) in `extras/technicals/get-technical-indicators.ts`
- **Invoke:** MCP `get_technical_indicators {"symbol": "COMI", "indicators": ["rsi", "ema:50", "macd:12:26:9"]}` ·
  CLI `thndr get-technical-indicators COMI rsi ema:50 macd --bars 5`
- **Goal:** any technical indicator, computed by thndr-mcp from Thndr's price data ([design](design.md)).
- **Markets:** all. Egypt: every indicator (full candles). US and UAE: indicators that need only the close; the others
  are listed under `unavailable` with the reason.
- **Input:** `symbol`, `market`, `indicators` (1–40 entries, `id[:param…]`, comma-separated entries accepted, ids from
  `list_technical_indicators`; omitted parameters take the defaults), `resolution` (default `1d`), `bars` (1–500,
  default 1: the latest value only).
- **Main flow:**
  1. Parse the requests (unknown id, bad parameter or broken rule such as `fast ≥ slow` → `VALIDATION_ERROR`) and drop
     duplicates.
  2. Fetch `bars` + the largest warm-up (capped at 2,000 bars) through `PriceSeriesLoader`: Egypt candles over a
     calendar window sized for weekends, holidays and 4.5-hour sessions; elsewhere the closes of the shortest span
     covering it.
  3. Run each indicator; keep its latest value (and the last `bars` values as `series` when `bars` > 1). Values are
     `null` while an indicator warms up.
- **Alternative/error flows:** none of the indicators can run on this market's data or bar size → `FEATURE_DISABLED`
  with the reasons; common errors.
- **Output:** `{market, ticker, resolution, dataKind: "candles"|"closes", granularity, barsAnalyzed, from, to,
  lastClose, indicators: [{indicator, name, group, description, params, latest: {time, …lines}, series?, warmupBars,
  reliable}], unavailable: [{indicator, reason}], notes}`.
- **Thndr endpoints:** as `get_price_history`.

## Technical summary — `get_technical_summary` (`GetTechnicalSummary`)

- **Use case:** `GetTechnicalSummary` (`Query`) in `extras/technicals/get-technical-summary.ts`
- **Invoke:** MCP `get_technical_summary {"symbols": ["COMI", "HRHO"]}` · CLI `thndr get-technical-summary COMI HRHO`
- **Goal:** a quick technical read of a list of symbols in one call.
- **Input:** `symbols` (1–30), `market`, `resolution` (default `1d`).
- **Main flow:** for each symbol (in parallel, within the shared rate limit), load enough bars for RSI(14),
  MACD(12,26,9), SMA 20/50/200, EMA 20, Bollinger(20,2), Stochastic(14,1,3), ADX(14), ATR(14) and the 52-week range,
  plus 5 bars to spot recent crossovers; return the latest values and factual statements (zones against the
  conventional thresholds, position against the averages and bands, MACD and SMA 50/200 crossovers).
- **Alternative/error flows:** a symbol that fails (unknown, upstream error) is reported as `{symbol, error: {code,
  message}}` and the others still answer; indicators a market lacks data for are skipped with a note.
- **Output:** `{resolution, indicators, results: [{symbol, ticker, market, dataKind, granularity, time, close, values,
  facts, notes} | {symbol, error}], disclaimer}`. Statements describe the data and are not advice.

## Technical indicator catalog — `list_technical_indicators` (`ListTechnicalIndicators`)

- **Use case:** `ListTechnicalIndicators` (`Query`, local) in `extras/technicals/list-technical-indicators.ts`
- **Invoke:** MCP `list_technical_indicators {"group": "momentum"}` · CLI `thndr list-technical-indicators --group momentum`
- **Output:** `{count, usage, indicators: [{id, group, description, params: [{name, default, min, max, integer}],
  requires: "close"|"ohlc"|"volume"|"ohlcv", spacing: "any"|"intraday"|"daily", example}]}`. No call to Thndr.
