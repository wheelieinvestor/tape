# Public.com data

Tape reads market data and your own account from the [Public.com API](https://public.com/api/docs). It cannot trade. The adapter has a fixed list of lookups, and order placement, replacement, cancellation and preflight are not on it.

## Set up

1. Create a secret key on Public.com's API settings page, as described in the [quickstart](https://public.com/api/docs/quickstart). If the page offers scopes, `marketdata` and `trading.read` are the two the documentation names for reads.
2. Find the account ID with [Get accounts](https://public.com/api/docs/resources/list-accounts/get-accounts) or the [official CLI](https://github.com/PublicDotCom/publicdotcom-cli).
3. Provide both as environment variables. Keep them out of command arguments and source files.

| Variable            | Needed for                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `PUBLIC_API_SECRET` | Everything. `PUBLIC_PERSONAL_SECRET`, the official CLI's name, also works.                  |
| `PUBLIC_ACCOUNT_ID` | Account data, and also quotes, options and bond details, whose addresses include an account |

Bars, instrument lists, bond search and prediction markets need only the secret. Tape never picks an account for you.

For `tape public RESOURCE`, add `--run` to fetch. The shortcuts `bars`, `quotes`, `compare`, `correlate`, `expirations`, `chain`, `oi`, `surface` and `smile` fetch directly. Each run exchanges the secret for a five-minute token held in memory. The API host is fixed, redirects are refused, and errors leave out credentials, the account ID and account responses.

## Market data

The `gain` and `gain_percent` columns of price bars measure the move from the close before the requested period. Use the return transform on closing prices for adjacent changes.

`tape compare` shows performance relative to the first common close. Use `--param basis=close` for prices. `tape correlate` uses those prices, converts them to adjacent percentage returns on common bar dates and calculates pairwise Pearson correlations. When a comparison requests a transform, Tape uses closing prices unless you specify a basis. Comparisons with over six symbols open as a heatmap.

```sh
tape public quotes --symbol AAPL,SPY,CRYPTO:BTC,INDEX:SPX --run
tape public bars --symbol AAPL --start 2026-01-01 --param aggregation=1D --limit 260 --run
tape public bars --symbol BTC --type CRYPTO --param period=1W --param aggregation=1H --limit 200 --run
tape public compare --symbol AAPL,MSFT,SPY --param period=1Y --param aggregation=1D --run
```

| Resource  | Chart  | Shows                                                        | Source                                                                                     |
| --------- | ------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `quotes`  | rank   | Price, bid, ask, volume, daily change                        | [Get quotes](https://public.com/api/docs/resources/market-data/get-quotes)                 |
| `bars`    | candle | Open, high, low, close and volume                            | [Get bars](https://public.com/api/docs/resources/market-data/get-bars-v2-with-aggregation) |
| `compare` | line   | Percent change for 2 to 10 symbols, calculated from the bars | [Get bars](https://public.com/api/docs/resources/market-data/get-bars-v2)                  |

- Types are `EQUITY`, `CRYPTO`, `OPTION`, `INDEX` and, for bars, `EVENTCONTRACT`. `STOCK`, `ETF` and `FUND` mean `EQUITY`. Prefix a symbol to mix types, as in `CRYPTO:BTC`. Option symbols are recognized. The documentation does not list mutual fund quotes.
- `period` is `1D`, `1W`, `1M`, `3M`, `6M`, `1Y`, `5Y`, `10Y`, `YTD` or `ALL`. The default is one year. The API has no date-range request, so `--start` picks a long enough period and Tape trims it by the date in each timestamp.
- `aggregation` is `1MIN`, `5MIN`, `10MIN`, `15MIN`, `30MIN`, `1H`, `1D`, `1W`, `1MO`, `3MO`, `6MO` or `1Y`. Public.com picks a size if you leave it out. In `period`, `1M` is a month.
- `session` is `REGULAR`, `EXTENDED` or `ALL`. It affects one-day and one-week stock charts.
- `--limit` keeps the latest bars. The default of 100 is shorter than a year of daily bars.
- Official examples write crypto as both `BTC` and `BTC-USD`. Tape sends what you type, so try the other form if one is not found.

## Options

```sh
tape public expirations --symbol AAPL --run
tape public chain --symbol AAPL --expiry 2027-12-17 --param side=call --param min_open_interest=100 --run
tape public volatility-smile --symbol AAPL --expiry 2027-12-17 --run
tape public volatility-term --symbol SPY --run
tape public volatility-surface --symbol SPY --param min_strike=500 --param max_strike=800 --run
tape public open-interest --symbol AAPL --expiry 2027-12-17 --run
tape public greeks --symbol AAPL271217C00250000,AAPL271217P00250000 --run
tape public strategy-quote --param legs=BUY:AAPL271217C00240000:1,SELL:AAPL271217C00250000:1 --run
```

| Resource             | Chart   | Shows                                                       | Source                                                                                             |
| -------------------- | ------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `expirations`        | table   | Available dates                                             | [Get option expirations](https://public.com/api/docs/resources/market-data/get-option-expirations) |
| `chain`              | table   | Prices, open interest and Greeks per contract               | [Get option chain](https://public.com/api/docs/resources/market-data/get-option-chain)             |
| `volatility-smile`   | line    | Call and put implied volatility by strike                   | Calculated from the chain                                                                          |
| `volatility-term`    | line    | At-the-money volatility, straddle price and put/call ratios | Calculated from several chains                                                                     |
| `volatility-surface` | heatmap | Volatility by strike, with a column per expiration          | Calculated from several chains                                                                     |
| `open-interest`      | bar     | Call and put open interest and volume by strike             | Calculated from the chain                                                                          |
| `greeks`             | bar     | Greeks for up to 250 contracts                              | [Get option Greeks](https://public.com/api/docs/resources/option-details/get-option-greeks)        |
| `strategy-quote`     | table   | Combined price of up to 6 legs                              | [Get strategy quote](https://public.com/api/docs/resources/option-details/get-strategy-quote)      |

- Use a date returned by `expirations`. The dates above are examples.
- Public.com [calculates the Greeks itself](https://public.com/api/docs/additional-info/greeks). Implied volatility is a ratio, so 0.25 means 25%.
- A chain has no underlying price. Tape treats the strike with delta nearest 0.5 as at the money, and keeps the strikes around it when `--limit` cuts a chain.
- `volatility-term` and `volatility-surface` make one request per expiration, six by default. Use the page limit to change that, up to 24, and `--start` or `--end` to choose dates.
- `strategy-quote` legs are `SIDE:SYMBOL:RATIO`, with an optional `:CLOSE`. One leg can be shares, as in `BUY:AAPL:100`. It only looks up a price.

## Bonds and reference data

```sh
tape public bonds --type TREASURY --param treasury_subtype=NOTE --limit 100 --run
tape public bonds --type CORPORATE --param rating_category=INVESTMENT_GRADE --param min_yield=5 --run
tape public bond --symbol 912828YK0 --run
tape public instruments --type EQUITY --param shorting=HARD_TO_BORROW --limit 25 --run
tape public instrument --symbol BTC --type CRYPTO --run
```

| Resource      | Chart         | Shows                                                   | Source                                                                                              |
| ------------- | ------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `bonds`       | scatter       | Yield against days to maturity                          | [Search bonds](https://public.com/api/docs/resources/instrument-details/search-bonds)               |
| `bond`        | table         | Price, coupon, rating and call terms                    | [Get bond details](https://public.com/api/docs/resources/market-data/get-bond-details)              |
| `instruments` | table or rank | What can be traded, and which stocks are hard to borrow | [Get all instruments](https://public.com/api/docs/resources/instrument-details/get-all-instruments) |
| `instrument`  | table         | Trading rules and price steps                           | [Get instrument](https://public.com/api/docs/resources/instrument-details/get-instrument)           |

- Bond filters are `issuer`, `status`, `treasury_subtype`, `rating`, `rating_category`, `outlook`, `creditwatch`, `coupon_frequency`, `callable`, `perpetual`, `partial_par`, and `min_` or `max_` with `coupon`, `yield`, `par` or `liquidity`. `--symbol` filters by issuer symbol. `--start` and `--end` filter by maturity.
- The yield is **current yield**, not yield to maturity. Do not read the scatter chart as a yield curve.
- `sort` passes a field name to Public.com, such as `currentYield`. The documentation does not list the accepted names.

## Prediction markets

```sh
tape public event-categories --run
tape public events --param category=Economics --param sort=VOLUME --limit 20 --run
tape public event --symbol KALSHI.KXBALANCESHEET-EO26 --run
tape public event-bars --symbol KALSHI.KXBALANCESHEET-EO26 --param period=ALL --run
```

| Resource           | Chart | Shows                                      | Source                                                                                             |
| ------------------ | ----- | ------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `event-categories` | table | Categories and frequencies                 | [Get event categories](https://public.com/api/docs/resources/event-contracts/get-event-categories) |
| `events`           | rank  | Events by volume                           | [Get event summary](https://public.com/api/docs/resources/event-contracts/get-event-summary)       |
| `event`            | rank  | Implied probability and prices per outcome | [Get event details](https://public.com/api/docs/resources/event-contracts/get-event-details)       |
| `event-bars`       | line  | Odds over time for up to 8 contracts       | [OpenAPI specification](https://github.com/PublicDotCom/public-openapi/blob/main/spec.yaml)        |

`event-bars` charts the YES side of the leading outcomes unless you list `contracts`. Its endpoint is in the official specification and Python SDK, but not in the documentation menu.

## Your account

```sh
tape public holdings --run
tape public allocation --run
tape public cash-flow --start 2026-01-01 --run
tape public history --start 2026-01-01 --param kind=TRADE --limit 200 --run
tape public tax-lots --symbol AAPL --param price=300 --run
tape public orders --param status=FILLED --limit 50 --run
```

| Resource      | Chart        | Shows                                               | Source                                                                                                   |
| ------------- | ------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `holdings`    | rank         | Value, weight, cost and gain per position           | [Get portfolio](https://public.com/api/docs/resources/account-details/get-account-portfolio-v2)          |
| `allocation`  | bar          | Equity by asset type                                | Same                                                                                                     |
| `balances`    | bar          | Cash, buying power and withdrawable funds           | Same                                                                                                     |
| `strategies`  | bar          | Gain per multi-leg option position                  | Same                                                                                                     |
| `open-orders` | table        | Orders still working                                | Same                                                                                                     |
| `history`     | bar          | Trades, dividends, fees and transfers               | [Get history](https://public.com/api/docs/resources/account-details/get-history)                         |
| `cash-flow`   | bar or table | History totals by month                             | Calculated from history                                                                                  |
| `tax-lots`    | rank or bar  | Unrealized gains by holding, or by lot for a symbol | [Get unrealized tax lots](https://public.com/api/docs/resources/tax-lot-selling/get-unrealized-tax-lots) |
| `orders`      | table        | Orders from the last 30 days, up to 500             | [Search orders](https://public.com/api/docs/resources/order-placement/search-orders)                     |
| `fills`       | scatter      | Individual executions and venues                    | Same                                                                                                     |
| `account`     | table        | Margin, options level and restrictions              | [Get accounts](https://public.com/api/docs/resources/list-accounts/get-accounts)                         |

- Output is built from named fields. Account IDs and numbers, account nicknames, order, trade, transaction and strategy IDs, lot selection IDs and transaction descriptions are left out.
- Results still show your positions, amounts and trades. Check a chart before you share it.
- **There is no equity curve.** The API documents current equity but no history of it. Adding up cash flows would not recover past account values.
- Account dates use UTC. Each history page holds up to 100 entries, and `cash-flow` says when it has read only part of the range.

## Limits

- The documented limit is [10 requests per second per account](https://public.com/api/docs/faq). Tape sends requests one at a time and retries a busy response twice.
- The documentation lists no per-request charge, so a cost limit has no effect here.
- The page limit covers history, event and bond pages, plus expirations. The token request and lookups made before paging are extra.
- Public.com describes the API as for personal, non-commercial use.
- Tape omits the tax lot CSV, single-order lookup by ID and [order and trade streams](https://public.com/api/docs/streaming).

The adapter follows the official [OpenAPI specification](https://github.com/PublicDotCom/public-openapi) and [Python SDK](https://github.com/PublicDotCom/publicdotcom-py), checked December 30, 2026. Tests use mocked responses.
