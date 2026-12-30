# Financial Datasets

Tape catalogs 135 read-only resources. Its [local catalog](../data/financial-catalog.json) maps fields from the provider's [schema and documentation](sources.md#data-and-trademarks) as of December 30, 2026. Use `tape describe fd income` for an offline preview.

Set `FINANCIAL_DATASETS_API_KEY` in the environment. Nothing is requested without `--run`.

```sh
tape fd income --symbol NVDA --period quarterly --limit 20 --max-pages 2 --run
tape fd prices --symbol NVDA --start 2025-01-01 --end 2025-06-30 --max-pages 2 --run
tape fd macro/yield-curve/snapshot --run
tape fd market --param sort=-day_change_percent --limit 20 --run
tape fd screener --param "filters=market_cap>1e12;pe_ratio<40" --param order_by=market_cap:desc --run
tape fd line-items --param tickers=AAPL,MSFT --param line_items=revenue --param pivot=ticker --run
```

A resource is an API path without its leading slash. Unique last parts also work, such as
`derivatives` or `leases`, as do the following short names.

`income`, `balance`, `cashflow`, `statements`,
`metrics`, `segments`, `screener`, `line-items`, `kpi`, `facts`, `quote`, `market`, `insiders`,
`politicians`, `13f`, `etf`, `rates`, `yields`, `auctions`, `gpu`.

## Parameters

- `--symbol` sets the ticker. The line-items resource takes a comma-separated list.
- `--start` and `--end` set the resource's own date filter, such as `start_date`, `report_period`,
  `transaction_date` (politician trades) or `filing_date`. A year or a month is accepted.
- `--param name=value` sets any other documented parameter. Unknown names, bad dates and values outside a
  documented list fail before a request is sent.
- `period` defaults to `annual` where the API requires it, and `interval` to `day`. A note says so.
- UK, French, Japanese and Korean companies need `--param market=UK`, `FR`, `JP` or `KR`.

## Nested data

Nested objects become dotted columns, such as `quarterly.revenue`. Lists inside a record show a count and a
note that names the path to open them. Disclosure tables, segments and as-reported statements unroll into
one row per value. The options below run locally after the response arrives.

| Option                         | Effect                                                                  |
| ------------------------------ | ----------------------------------------------------------------------- |
| `path=revenue.product`         | One row per item of a nested list, with the fields of its parents       |
| `where=label:Mac;value>=100`   | Keep matching rows. Operators: `:` `=` `~` (contains) `>` `>=` `<` `<=` |
| `sort=-value`                  | Sort, descending with `-`, before `--limit` trims a snapshot            |
| `pivot=label`                  | One column per label, one row per date, ready for a line or stack chart |
| `value=shares`                 | The number that `pivot` spreads out                                     |
| `fields=report_period,revenue` | Return only these columns                                               |

```sh
tape fd segments --symbol AAPL --param path=revenue.product --param pivot=label --limit 5 --run
tape fd derivatives --symbol KO --param "where=standard_label:Derivative, Notional Amount" --limit 5 --run
tape fd 13f --symbol AAPL --param path=subsidiaries --run
```

If a pivot finds two different values for one cell, the rows come back unpivoted with a `NOT PIVOTED` note.
When several rows share a date, the chart falls back to a table.

## Pages, limits and cost

- The default is one page. `--max-pages` allows up to 1,000. Pages hold about 10 records, or 100 for daily
  prices and Treasury yields.
- `--limit` counts provider records. For KPIs, guidance and earnings that means reporting periods.
- An incomplete result has `meta.partial: true` and a note that starts with `PARTIAL`. Continue it with
  `--param cursor=VALUE` from `meta.next_cursor`.
- If a later page fails, the earlier pages are discarded and the error says how many. They were still billed.
- For metered endpoints, Tape estimates one request per page or eight for premium data such as KPIs and IPOs. Check your [plan](https://www.financialdatasets.ai/pricing) before running a request.
- `--max-cost` is in US dollars. Tape uses a Build rate of $0.02 per request and stops before fetching if its estimate exceeds the cap. Actual pricing can vary.
- Tape calls 45 key-free resources without authentication.
  `kpi/metrics/names` and `politician-trades/names` are free but use the key.

## Safety

The catalog fixes every path and method, and only three POST searches exist. Requests go to
`https://api.financialdatasets.ai` alone. Pagination links must stay on the same host and path, and a redirect
may only add or remove a trailing slash. Agent signup, checkout, feedback, webhooks and x402 are not
reachable, and an HTTP 402 is reported, never paid.

## Known gaps

- Response parsers use the published schema and examples. The tests use mocked requests.
- The 22 helper lists that are missing from the OpenAPI file have no full published schema, so Tape reads the first
  list in the response.
- The OpenAPI file shows `financial-metrics` as one object while the docs show a `financial_metrics` list. Tape
  accepts both.
- The older [docs copy of the schema](https://docs.financialdatasets.ai/api-reference/openapi.json) still lists
  crypto prices, analyst estimates, press releases and `/institutional-ownership`. The current schema and index
  do not, so they are left out.

## Resources

### As reported

| Resource                                                                                 | Required                    | Chart |
| ---------------------------------------------------------------------------------------- | --------------------------- | ----- |
| [`financials/as-reported`](https://docs.financialdatasets.ai/api/financials/as-reported) | `ticker` or `cik` or `isin` | bar   |
| `financials/balance-sheets/as-reported`                                                  | `ticker` or `cik` or `isin` | bar   |
| `financials/cash-flow-statements/as-reported`                                            | `ticker` or `cik` or `isin` | bar   |
| `financials/income-statements/as-reported`                                               | `ticker` or `cik` or `isin` | bar   |

### Capital raising

| Resource                                                                             | Required | Chart   |
| ------------------------------------------------------------------------------------ | -------- | ------- |
| [`ipos`](https://docs.financialdatasets.ai/api/ipos) (premium)                       | None     | table   |
| [`ipos/valuations`](https://docs.financialdatasets.ai/api/ipos/valuations) (premium) | None     | scatter |
| [`private-placements`](https://docs.financialdatasets.ai/api/private-placements)     | None     | scatter |

### Company

| Resource                                                                       | Required          | Chart |
| ------------------------------------------------------------------------------ | ----------------- | ----- |
| [`company/employees`](https://docs.financialdatasets.ai/api/company/employees) | `ticker` or `cik` | bar   |
| [`company/facts`](https://docs.financialdatasets.ai/api/company/facts/ticker)  | `ticker` or `cik` | table |

### Disclosures

| Resource                                                                                                           | Required                    | Chart |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------- | ----- |
| [`financials/commitments`](https://docs.financialdatasets.ai/api/financials/commitments)                           | `ticker` or `cik`           | bar   |
| [`financials/customer-concentrations`](https://docs.financialdatasets.ai/api/financials/customer-concentrations)   | `ticker` or `cik`           | bar   |
| [`financials/debt-schedules`](https://docs.financialdatasets.ai/api/financials/debt-schedules)                     | `ticker` or `cik`           | bar   |
| [`financials/deferred-revenue`](https://docs.financialdatasets.ai/api/financials/deferred-revenue)                 | `ticker` or `cik`           | bar   |
| [`financials/derivatives`](https://docs.financialdatasets.ai/api/financials/derivatives)                           | `ticker` or `cik`           | bar   |
| [`financials/earnings-per-share`](https://docs.financialdatasets.ai/api/financials/earnings-per-share)             | `ticker` or `cik`           | bar   |
| [`financials/equity-investments`](https://docs.financialdatasets.ai/api/financials/equity-investments)             | `ticker` or `cik`           | bar   |
| [`financials/fair-value`](https://docs.financialdatasets.ai/api/financials/fair-value)                             | `ticker` or `cik`           | bar   |
| [`financials/goodwill-and-intangibles`](https://docs.financialdatasets.ai/api/financials/goodwill-and-intangibles) | `ticker` or `cik`           | bar   |
| [`financials/income-taxes`](https://docs.financialdatasets.ai/api/financials/income-taxes)                         | `ticker` or `cik`           | bar   |
| [`financials/insurance-reserves`](https://docs.financialdatasets.ai/api/financials/insurance-reserves)             | `ticker` or `cik`           | bar   |
| [`financials/inventory`](https://docs.financialdatasets.ai/api/financials/inventory)                               | `ticker` or `cik`           | bar   |
| [`financials/investment-securities`](https://docs.financialdatasets.ai/api/financials/investment-securities)       | `ticker` or `cik`           | bar   |
| [`financials/leases`](https://docs.financialdatasets.ai/api/financials/leases)                                     | `ticker` or `cik`           | bar   |
| [`financials/litigation`](https://docs.financialdatasets.ai/api/financials/litigation)                             | `ticker` or `cik`           | bar   |
| [`financials/loans`](https://docs.financialdatasets.ai/api/financials/loans)                                       | `ticker` or `cik`           | bar   |
| [`financials/mergers-and-acquisitions`](https://docs.financialdatasets.ai/api/financials/mergers-and-acquisitions) | `ticker` or `cik`           | bar   |
| [`financials/oil-and-gas-reserves`](https://docs.financialdatasets.ai/api/financials/oil-and-gas-reserves)         | `ticker` or `cik`           | bar   |
| [`financials/pensions`](https://docs.financialdatasets.ai/api/financials/pensions)                                 | `ticker` or `cik`           | bar   |
| [`financials/portfolio-holdings`](https://docs.financialdatasets.ai/api/financials/portfolio-holdings)             | `ticker` or `cik` or `name` | bar   |
| [`financials/property-and-equipment`](https://docs.financialdatasets.ai/api/financials/property-and-equipment)     | `ticker` or `cik`           | bar   |
| [`financials/restructuring`](https://docs.financialdatasets.ai/api/financials/restructuring)                       | `ticker` or `cik`           | bar   |
| [`financials/segment-costs`](https://docs.financialdatasets.ai/api/financials/segment-costs)                       | `ticker` or `cik`           | bar   |
| [`financials/share-repurchases`](https://docs.financialdatasets.ai/api/financials/share-repurchases)               | `ticker` or `cik`           | bar   |
| [`financials/stock-based-compensation`](https://docs.financialdatasets.ai/api/financials/stock-based-compensation) | `ticker` or `cik`           | bar   |

### Discovery

| Resource                                                                                                                         | Required                    | Chart |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ----- |
| [`activist-ownership/filers`](https://docs.financialdatasets.ai/api/activist-ownership) (free)                                   | None                        | table |
| [`activist-ownership/tickers`](https://docs.financialdatasets.ai/api/activist-ownership) (free)                                  | None                        | table |
| [`beneficial-ownership/filers`](https://docs.financialdatasets.ai/api/beneficial-ownership) (free)                               | None                        | table |
| [`beneficial-ownership/tickers`](https://docs.financialdatasets.ai/api/beneficial-ownership) (free)                              | None                        | table |
| `company/facts/ciks` (free)                                                                                                      | None                        | table |
| `company/facts/tickers` (free)                                                                                                   | None                        | table |
| `earnings/tickers` (free)                                                                                                        | None                        | table |
| `filings/ciks` (free)                                                                                                            | None                        | table |
| `filings/items/types` (free)                                                                                                     | None                        | table |
| `filings/tickers` (free)                                                                                                         | None                        | table |
| `filings/types` (free)                                                                                                           | None                        | table |
| `financial-metrics/snapshot/tickers` (free)                                                                                      | None                        | table |
| [`financial-metrics/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)                        | None                        | table |
| [`financials/balance-sheets/segments/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)       | None                        | table |
| [`financials/balance-sheets/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)                | None                        | table |
| [`financials/cash-flow-statements/segments/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free) | None                        | table |
| [`financials/cash-flow-statements/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)          | None                        | table |
| [`financials/income-statements/segments/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)    | None                        | table |
| [`financials/income-statements/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)             | None                        | table |
| `financials/portfolio-holdings/names`                                                                                            | `ticker` or `cik` or `name` | table |
| `financials/portfolio-holdings/tickers` (free)                                                                                   | None                        | table |
| `financials/search/screener/filters` (free)                                                                                      | None                        | table |
| [`financials/segments/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)                      | None                        | table |
| [`financials/tickers`](https://docs.financialdatasets.ai/guides/get-uk-fundamentals-python) (free)                               | None                        | table |
| `index-funds/tickers` (free)                                                                                                     | None                        | table |
| [`insider-ownership/names`](https://docs.financialdatasets.ai/api/insider-ownership) (free)                                      | `ticker`                    | table |
| [`insider-ownership/tickers`](https://docs.financialdatasets.ai/api/insider-ownership) (free)                                    | None                        | table |
| [`insider-trades/names`](https://docs.financialdatasets.ai/api/insider-trades) (free)                                            | `ticker`                    | table |
| [`insider-trades/tickers`](https://docs.financialdatasets.ai/api/insider-trades) (free)                                          | None                        | table |
| [`insider-trades/transaction-types`](https://docs.financialdatasets.ai/api/insider-trades) (free)                                | None                        | table |
| `institutional-holdings/investors` (free)                                                                                        | None                        | table |
| `institutional-holdings/tickers` (free)                                                                                          | None                        | table |
| [`kpi/guidance/tickers`](https://docs.financialdatasets.ai/api/kpi/guidance) (free)                                              | None                        | table |
| `kpi/metrics/names` (free)                                                                                                       | `ticker`                    | table |
| `kpi/metrics/sectors` (free)                                                                                                     | None                        | table |
| `kpi/metrics/tickers` (free)                                                                                                     | None                        | table |
| [`kpi/non-gaap/tickers`](https://docs.financialdatasets.ai/api/kpi/non-gaap) (free)                                              | None                        | table |
| [`politician-trades/names`](https://docs.financialdatasets.ai/api/politician-trades) (free)                                      | None                        | table |
| `prices/snapshot/tickers` (free)                                                                                                 | None                        | table |
| `prices/tickers` (free)                                                                                                          | None                        | table |
| [`tokenized-stocks`](https://docs.financialdatasets.ai/api/tokenized-stocks/prices/snapshot) (free)                              | None                        | table |

### Earnings and KPIs

| Resource                                                                       | Required | Chart |
| ------------------------------------------------------------------------------ | -------- | ----- |
| [`earnings`](https://docs.financialdatasets.ai/api/earnings)                   | None     | bar   |
| [`kpi/guidance`](https://docs.financialdatasets.ai/api/kpi/guidance) (premium) | `ticker` | line  |
| [`kpi/metrics`](https://docs.financialdatasets.ai/api/kpi/metrics) (premium)   | `ticker` | line  |
| [`kpi/non-gaap`](https://docs.financialdatasets.ai/api/kpi/non-gaap) (premium) | `ticker` | bar   |

### Filings and news

| Resource                                                                        | Required                                              | Chart |
| ------------------------------------------------------------------------------- | ----------------------------------------------------- | ----- |
| [`filings`](https://docs.financialdatasets.ai/api/filings/ticker)               | `ticker` or `cik`                                     | table |
| [`filings/items`](https://docs.financialdatasets.ai/api/filings/items)          | `ticker`, `filing_type`, `year` or `accession_number` | table |
| [`filings/items/requests`](https://docs.financialdatasets.ai/api/filings/items) | `request_id`                                          | table |
| `news`                                                                          | None                                                  | table |
| [`search`](https://docs.financialdatasets.ai/search/introduction)               | `query`                                               | table |

### Funds

| Resource                                                                   | Required              | Chart |
| -------------------------------------------------------------------------- | --------------------- | ----- |
| [`index-funds`](https://docs.financialdatasets.ai/api/index-funds/holding) | `ticker` or `holding` | rank  |

### Insiders and politicians

| Resource                                                                                      | Required | Chart   |
| --------------------------------------------------------------------------------------------- | -------- | ------- |
| [`insider-trades`](https://docs.financialdatasets.ai/api/insider-trades)                      | `ticker` | scatter |
| [`insider-trades/sale-notices`](https://docs.financialdatasets.ai/api/insider-sale-notices)   | None     | scatter |
| [`insider-trades/trading-plans`](https://docs.financialdatasets.ai/api/insider-trading-plans) | None     | scatter |
| [`politician-trades`](https://docs.financialdatasets.ai/api/politician-trades)                | None     | scatter |

### Macro

| Resource                                                                                                   | Required | Chart   |
| ---------------------------------------------------------------------------------------------------------- | -------- | ------- |
| [`macro/federal-finances`](https://docs.financialdatasets.ai/api/macro/federal-finances/historical)        | `series` | area    |
| `macro/federal-finances/series` (free)                                                                     | None     | table   |
| [`macro/federal-finances/snapshot`](https://docs.financialdatasets.ai/api/macro/federal-finances/snapshot) | None     | rank    |
| [`macro/foreign-holders`](https://docs.financialdatasets.ai/api/macro/foreign-holders/historical)          | `series` | area    |
| `macro/foreign-holders/series` (free)                                                                      | None     | table   |
| [`macro/foreign-holders/snapshot`](https://docs.financialdatasets.ai/api/macro/foreign-holders/snapshot)   | None     | rank    |
| [`macro/gdp`](https://docs.financialdatasets.ai/api/macro/gdp/historical)                                  | `series` | bar     |
| `macro/gdp/series` (free)                                                                                  | None     | table   |
| [`macro/gdp/snapshot`](https://docs.financialdatasets.ai/api/macro/gdp/snapshot)                           | None     | table   |
| [`macro/gpu-prices`](https://docs.financialdatasets.ai/api/macro/gpu-prices/historical)                    | `series` | line    |
| `macro/gpu-prices/series` (free)                                                                           | None     | table   |
| [`macro/gpu-prices/snapshot`](https://docs.financialdatasets.ai/api/macro/gpu-prices/snapshot)             | None     | rank    |
| [`macro/inflation`](https://docs.financialdatasets.ai/api/macro/inflation/historical)                      | `series` | line    |
| `macro/inflation/series` (free)                                                                            | None     | table   |
| [`macro/inflation/snapshot`](https://docs.financialdatasets.ai/api/macro/inflation/snapshot)               | None     | rank    |
| [`macro/interest-rates`](https://docs.financialdatasets.ai/api/macro/interest-rates/historical)            | `bank`   | line    |
| `macro/interest-rates/banks` (free)                                                                        | None     | table   |
| [`macro/interest-rates/snapshot`](https://docs.financialdatasets.ai/api/macro/interest-rates/snapshot)     | None     | rank    |
| [`macro/labor`](https://docs.financialdatasets.ai/api/macro/labor/historical)                              | `series` | line    |
| `macro/labor/series` (free)                                                                                | None     | table   |
| [`macro/labor/snapshot`](https://docs.financialdatasets.ai/api/macro/labor/snapshot)                       | None     | table   |
| [`macro/treasury-auctions`](https://docs.financialdatasets.ai/api/macro/treasury-auctions)                 | None     | scatter |
| [`macro/yield-curve`](https://docs.financialdatasets.ai/api/macro/yield-curve/historical)                  | None     | line    |
| [`macro/yield-curve/snapshot`](https://docs.financialdatasets.ai/api/macro/yield-curve/snapshot)           | None     | line    |

### Market data

| Resource                                                                                 | Required                           | Chart  |
| ---------------------------------------------------------------------------------------- | ---------------------------------- | ------ |
| [`prices`](https://docs.financialdatasets.ai/api/prices/historical)                      | `ticker`, `start_date`, `end_date` | candle |
| [`prices/beta`](https://docs.financialdatasets.ai/api/prices/beta)                       | `ticker`                           | table  |
| [`prices/snapshot`](https://docs.financialdatasets.ai/api/prices/snapshot)               | `ticker`                           | table  |
| [`prices/snapshot/market`](https://docs.financialdatasets.ai/api/prices/market-snapshot) | None                               | rank   |

### Metrics

| Resource                                                                                         | Required                    | Chart |
| ------------------------------------------------------------------------------------------------ | --------------------------- | ----- |
| [`financial-metrics`](https://docs.financialdatasets.ai/api/financial-metrics/historical)        | `ticker` or `cik` or `isin` | line  |
| [`financial-metrics/snapshot`](https://docs.financialdatasets.ai/api/financial-metrics/snapshot) | `ticker` or `cik` or `isin` | table |

### Ownership

| Resource                                                                                          | Required                | Chart |
| ------------------------------------------------------------------------------------------------- | ----------------------- | ----- |
| [`activist-ownership`](https://docs.financialdatasets.ai/api/activist-ownership)                  | `ticker` or `filer_cik` | rank  |
| [`beneficial-ownership`](https://docs.financialdatasets.ai/api/beneficial-ownership)              | `ticker` or `filer_cik` | rank  |
| [`insider-ownership`](https://docs.financialdatasets.ai/api/insider-ownership)                    | `ticker`                | rank  |
| [`institutional-holdings`](https://docs.financialdatasets.ai/api/institutional-holdings/investor) | `ticker` or `filer_cik` | rank  |

### Screening

| Resource                                                                                             | Required                | Chart |
| ---------------------------------------------------------------------------------------------------- | ----------------------- | ----- |
| [`financials/search/line-items`](https://docs.financialdatasets.ai/api/financials/search-line-items) | `tickers`, `line_items` | rank  |
| [`financials/search/screener`](https://docs.financialdatasets.ai/api/financials/search-screener)     | `filters`               | rank  |

### Segments

| Resource                                                                                                                    | Required          | Chart |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------- | ----- |
| [`financials/balance-sheets/segments`](https://docs.financialdatasets.ai/api/financials/balance-sheet-segments)             | `ticker` or `cik` | stack |
| [`financials/cash-flow-statements/segments`](https://docs.financialdatasets.ai/api/financials/cash-flow-statement-segments) | `ticker` or `cik` | stack |
| [`financials/income-statements/segments`](https://docs.financialdatasets.ai/api/financials/income-statement-segments)       | `ticker` or `cik` | stack |
| [`financials/segments`](https://docs.financialdatasets.ai/api/financials/all-segments)                                      | `ticker` or `cik` | stack |

### Statements

| Resource                                                                                                   | Required                    | Chart |
| ---------------------------------------------------------------------------------------------------------- | --------------------------- | ----- |
| [`financials`](https://docs.financialdatasets.ai/api/financials/all-financial-statements)                  | `ticker` or `cik` or `isin` | bar   |
| [`financials/balance-sheets`](https://docs.financialdatasets.ai/api/financials/balance-sheets)             | `ticker` or `cik` or `isin` | bar   |
| [`financials/cash-flow-statements`](https://docs.financialdatasets.ai/api/financials/cash-flow-statements) | `ticker` or `cik` or `isin` | bar   |
| [`financials/income-statements`](https://docs.financialdatasets.ai/api/financials/income-statements)       | `ticker` or `cik` or `isin` | bar   |

### Tokenized stocks

| Resource                                                                                                                             | Required | Chart |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------- | ----- |
| [`tokenized-stocks/prices/snapshot`](https://docs.financialdatasets.ai/api/tokenized-stocks/prices/snapshot)                         | `ticker` | table |
| [`tokenized-stocks/prices/snapshot/market`](https://docs.financialdatasets.ai/api/tokenized-stocks/prices/market-snapshot) (premium) | None     | rank  |

## Sources

- [OpenAPI file](https://www.financialdatasets.ai/openapi.json), which the docs call the source of truth
- [llms.txt](https://www.financialdatasets.ai/llms.txt) and the [docs index](https://docs.financialdatasets.ai/llms.txt)
- [Pagination](https://docs.financialdatasets.ai/guides/pagination)
- [Pricing](https://www.financialdatasets.ai/pricing)
