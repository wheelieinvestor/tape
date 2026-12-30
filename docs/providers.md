# Live Financial Datasets queries

The five [reconstructions](sources.md) run offline. To query the corresponding Financial Datasets endpoints, set `FINANCIAL_DATASETS_API_KEY` in your environment and request `--live`. Keep the key out of command arguments, logs and source control. Access depends on your [provider plan](https://www.financialdatasets.ai/pricing).

## Request limits

Each [page](https://docs.financialdatasets.ai/guides/pagination) consumes a metered request. Premium datasets can charge multiple credits per request. `--max-pages N` caps HTTP requests across **all** tickers and endpoints in a query. It accepts 1–1,000 and defaults to five, except that market-wide IPO requests require an explicit cap. Tape does not buy credits, retry, sign payments or follow redirects. The key goes only to the original API host. Incomplete pagination ends with an error. Pages already fetched may still be billed.

| Query                                  | Requested years | Estimated pages |
| -------------------------------------- | --------------- | --------------: |
| One company's IPO                      | 2010–2026       |               1 |
| All IPOs in the linked recording       | 2010–2026       |     287 or more |
| Revenue guidance and income statements | 2019–2027       |               8 |
| Three banks' trading revenue           | 2010–2026       |              21 |
| Derivatives                            | 2021–2026       |               3 |
| Assets at fair value                   | 2016–2026       |               5 |

For quarterly data, Tape estimates the budget before fetching, based on four quarters a year and ten periods per page. Thin histories can need fewer pages. Dense KPI releases can need more. The [reference clip](https://x.com/virattt/status/2138370849149501786) shows 2,865 IPOs, so Tape checks for a budget of at least 287 pages when requesting that whole market and date range. A smaller IPO interval can still have many offerings. Select a ticker to keep usage low.

## How to read the charts

- **[IPO valuations](https://docs.financialdatasets.ai/api/ipos/valuations)** use the provider's valuation at the offer price, including its depositary-share adjustments, grouped by final prospectus filing quarter. The price multiple uses the comparable last private round. Missing multiples stay blank. The provider can return the ticker used in the prospectus even when the query uses today's symbol.
- **[Revenue guidance](https://docs.financialdatasets.ai/api/kpi/guidance)** uses the latest company-wide, unadjusted dollar guidance filed strictly before quarter end. Tape matches fiscal quarter labels to [income statements](https://docs.financialdatasets.ai/api/financials/income-statements), measures deviation from the midpoint, and counts a beat only above the top of a two-sided range. For point guidance, an explicit plus-or-minus percentage can supply the range. A bare point supplies no classification. The next unreported quarter uses the corresponding prior-year reporting month as an estimate when available. Reported results reflect the provider's current figures and may include subsequent restatements.
- **[Bank KPIs](https://docs.financialdatasets.ai/api/kpi/metrics)** select reported quarterly `trading_revenue` rows labeled as equities for GS, MS and JPM. The three banks share a calendar-quarter axis.
- **[Derivatives](https://docs.financialdatasets.ai/api/financials/derivatives)** show USD contract notionals for currency, interest rate and commodity risk. Tape uses a reported category amount where available, otherwise it sums distinct recognized hedge designations for that category. This comparison covers recognized rows only.
- **[Fair value](https://docs.financialdatasets.ai/api/financials/fair-value)** uses total USD asset disclosures on standalone Level 1, 2 and 3 rows. Component rows and liabilities are excluded.

Labels vary across companies and years. Missing or unrecognized values stay unavailable. The adapter tests use mocked, documented response formats and make no paid calls.
