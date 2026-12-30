# Price and filing history

After [setup](../README.md#quick-start), use one of these network queries. For SEC requests, set `SEC_USER_AGENT` to identify your application and include your own contact email. The examples fetch data immediately.

```sh
tape "Compare NVDA and AMD quarterly revenue since 2020"
tape "How has Apple's free cash flow changed since 2016?"
tape "Compare Microsoft and Amazon operating income from 2018 to 2025"
tape price SPY QQQ --since 2021
tape TSLA capex --quarterly -i
tape NVDA revenue --json
```

Inside the standalone terminal, questions use a local parser for the supported measures, symbols, periods and comparisons. Use explicit provider commands for the full catalog. It does not call an LLM. Use one measure per question and one to three uppercase symbols. Quote questions with punctuation. Use `--ticker` for a single ambiguous symbol. Run `tape --help` for an overview and `tape charts` for chart flags. A question can also be typed directly inside Tape without `tape` or shell flags.

- **SEC EDGAR** supplies [company facts](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) for US GAAP issuers. Annual is the default. Supported measures include revenue, net income, operating income, gross profit, diluted EPS, R&D, assets, cash and equivalents, long-term debt, capital expenditures, operating cash flow and free cash flow. Unknown ticker mappings from the [public CIK index](https://github.com/jadchaar/sec-cik-mapper) are verified against SEC submissions.
- **Yahoo Finance** supplies USD closes through its unofficial chart endpoint. Tape selects the last completed daily close in each month, including the current partial month. Quotes reflect splits and exclude dividends. Access can be rate-limited. Percentage changes compare the first and last displayed closes.

## Reading the numbers

SEC periods use the most recently filed version and may include restatements. Quarterly cash flow and some fourth quarters are derived by subtracting matching year-to-date totals. Free cash flow subtracts cash capital expenditures from operating cash flow. When gross profit is missing, Tape uses revenue less reported cost. EPS is taken as filed, with no derived fourth quarter or further split adjustment.

Annual comparisons group by end year. Quarterly comparisons allow seven days of calendar rollover for 52/53-week years. For example, April 1 can sit beside March 31. The exact period end stays visible in the legend and each series' JSON dates. Fiscal calendars can differ. Missing observations stay blank. Very dense series show the last observation per terminal column. Very narrow IPO charts combine adjacent quarters. Use `--json` for all underlying observations.
