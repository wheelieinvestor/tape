# Working with data in Tape

Follow the [quick start](../README.md#quick-start) to put `tape` on your shell path. For chat, see [Using Tape in chat](chat.md). For the standalone library, open `tape` in a terminal. The first screen offers quick charts. Type a word to search, or press Tab to browse one provider. In the library, Enter runs a quick chart or opens an editable provider example. The provider templates remove paid download flags. Add them yourself if you want to make a request.

## Keyboard shortcuts

| Where   | Keys                  | Action                                                             |
| ------- | --------------------- | ------------------------------------------------------------------ |
| Library | Type, ↑ ↓, Tab, Enter | Filter, choose an entry, switch source or open a chart or template |
| Library | 1 through 5           | Open an offline [replay](sources.md) with an empty filter          |
| Chart   | Space, ← →, Home, End | Pause, seek or jump to either end                                  |
| Chart   | v, c, t, f            | Edit the view, cycle charts, toggle the table or inspect fields    |
| Chart   | [ ], comma, period    | Page through rows or move across columns                           |
| Chart   | s, e, q               | Save HTML, return to the library or exit                           |
| Prompt  | ↑ ↓, Esc              | Recall a query or dismiss the prompt                               |
| General | /, ?, Ctrl-C          | Open a prompt, show help or exit                                   |

Set `TAPE_REDUCE_MOTION=1` to start at the final frame. A 98-column by 36-row terminal fits the replay layouts.

## Start with a question

The examples below make network requests. The market and options shortcuts use [Public.com](public.md). For filings and monthly prices, see [price and filing history](history.md).

| Goal                                         | Command                                                                                              |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Compare shared daily closes as performance   | `tape compare NVDA,MSFT,SPY --period 1Y`                                                             |
| Inspect correlations of shared daily returns | `tape correlate XLK,XLF,XLE,XLV --period 6M`                                                         |
| See a moving average over daily candles      | `tape bars NVDA --period 3M --ma 10,20 -i`                                                           |
| Plot intraday crypto candles                 | `tape bars BTC --type CRYPTO --period 1W --aggregation 1H`                                           |
| Rank a watchlist by daily change             | `tape quotes XLF,XLK,XLE --top 3`                                                                    |
| Compare current bond yields by maturity      | `tape public bonds --type TREASURY --param treasury_subtype=NOTE --limit 20 --run`                   |
| Find covered option dates                    | `tape expirations SPY`                                                                               |
| See event market categories                  | `tape public event-categories --run`                                                                 |
| See annual free cash flow from filings       | `tape AAPL MSFT free cash flow since 2018 --chart bar`                                               |
| Look up Financial Datasets GDP measures      | `tape fd macro/gdp/series --max-cost 0 --run`                                                        |
| See exchange coverage                        | `tape db datasets`                                                                                   |
| Find fields in a data feed                   | `tape db fields --schema mbp-10`                                                                     |
| Check a history quote                        | `tape db ohlcv-1m --symbol AAPL --dataset EQUS.MINI --start 2026-12-15T14:30 --end 2026-12-15T15:00` |

For options, pick a listed expiration first. Replace the date when it expires.

```sh
tape chain SPY --expiry 2027-01-15 --side call --table
tape smile SPY --expiry 2027-01-15 --limit 150
tape oi SPY --expiry 2027-01-15 --param min_strike=700 --param max_strike=730
tape surface SPY --max-pages 4 --limit 20
```

The `smile` command plots call and put implied volatility by strike. `oi` compares open interest. `surface` arranges implied volatilities by strike and expiry. It reads several chains. The expiration limit is `--max-pages`. The provider quotes implied volatility as a ratio. Charts display 0.25 as 25%, and the table preserves 0.25.

## Explore without repeating a request

Start with `tape bars NVDA -i`. Press **v**, which inserts `view `. Append one of these expressions and press Enter.

```text
--y close --chart area --transform drawdown
--y close --chart histogram --transform return --bins 12
--x volume --y close --chart scatter
--bucket week --chart candle
--table --select timestamp,close,volume --sort=-volume --top 10
```

Each `view` starts from the loaded result. It never calls a provider. **t** toggles the original table, **f** lists fields and coverage, **c** cycles compatible views, **[** and **]** change pages, and **,** and **.** move across columns. **s** saves the current view as offline HTML. To open a different dataset, press **e**. The terminal keeps history in memory. Repeating a provider command from history can send a new request.

## Bring a file or another API

Use `tape data FILE` for CSV, TSV, JSON, JSONL or NDJSON. Use `-` for piped input. One array of objects, an API wrapper such as `{"rows":[...]}` or a nested array selected with `--path` works. Nested object keys become dotted fields. Use `--format jsonl` for newline-delimited JSON on stdin. Local inputs are limited to 16 MiB and 50,000 observations. The default row limit for provider calls is 100, or 400 for Public bars and comparisons. Provider-specific limits still apply.

These examples use illustrative local data.

```sh
printf 'date,region,sales\n2026-01,East,8\n2026-01,West,5\n2026-02,East,9\n2026-02,West,4\n' |
  tape data - --x date --by region --y sales --aggregate sum --chart stack

printf '{"result":{"items":[{"symbol":"A","book":{"bid":7,"ask":8}},{"symbol":"B","book":{"bid":12,"ask":14}}]}}' |
  tape data - --path result.items --calc 'width=book.ask-book.bid' --chart rank

tape quotes NVDA,MSFT,AAPL --rows > watchlist.json
tape data watchlist.json --x volume --y last --label symbol --chart scatter
```

Inspect the available columns with `--fields`. Use `--join sectors.csv --on symbol=ticker` to add a dimension from a local file. The join keeps every left row, leaves unmatched fields empty, and rejects duplicate keys on the right. Keys must match exactly. Use the same time zone and date precision on each side. If a right-side column has a name already in use, its output name starts with `right.`.

## How values are calculated

1. Tape joins the optional file, evaluates simple two-operand `--calc` expressions in order, and applies each `--where` filter. Repeated filters must all match. Division by zero leaves a missing value. A blank cell stays missing.
2. It sorts date axes chronologically and optionally groups and pivots the rows. `--by` creates a column per category, taking the last matching value by default. Unmatched cells stay empty. Set `--aggregate` explicitly when you need a sum or mean. Time buckets use UTC. Weeks start on Monday. OHLC groups retain first open, highest high, lowest low, final close and summed volume.
3. It applies `--transform` to the selected measurements. `return` gives percentage change from the previous observation. `change` gives the difference. Both accept a lag such as `return:5`. `index` starts at 100, `drawdown` measures percentage decline from the running high, and `cumulative` adds values. `sma:N`, `std:N` and `zscore:N` need a complete trailing window and use population variance. `ema:N` starts over after a gap. `--ma` overlays simple averages of the first series or candle closes.
4. `--correlation` produces a Pearson heatmap using only paired numeric values for each cell. A constant series or fewer than two pairs gives an empty cell. On a file of prices use `--transform return --correlation`. The Public shortcut `correlate` applies the return step for you. It uses shared bar timestamps, so a missing session can lengthen the interval. These are price returns and exclude dividends.
5. `--sort=-FIELD` orders values from highest to lowest. `--top` trims after sorting. `--select` restricts output columns. `--unit` changes labels and does no currency conversion.

Choose `line`, `area`, `candle`, `bar`, `stack`, `rank`, `histogram`, `scatter`, `heatmap` or `table`. Line and bar views share a scale and accept up to six measurements. Stacks require nonnegative values. A scatter plot accepts numeric or ISO date x values. Most time-series charts give each observation equal horizontal space. Dense candle charts combine adjacent bars. Dense bar charts show the largest bar per interval and label the sampling. Histograms can use fewer bins in narrow terminals. Use `--rows` to see the values before display sampling.

Timestamps without an offset use UTC. A day-only filter such as `date<=2025-12-31` includes the entire final day. Give an offset when a local trading session crosses midnight UTC. Invalid dates and ambiguous date axes can prevent a time-series chart.

Tape checks that time-series calculations stay within one instrument. Filter to a single symbol or pivot symbols into separate columns before calculating returns. A mixed result may open as a table. Explicit requests for an invalid calculation return a reason. A change between two percentages uses percentage points (`pp`). Use prices for a return, index or drawdown. Percentage changes from a zero or negative base stay blank.

## Access and costs

`tape doctor` checks local configuration. `tape catalog` lists connector features. Neither guarantees access to every resource. Run `tape describe fd income` for a dataset guide, or `tape search volume` to search descriptions and column names.

- [Public.com](public.md) uses read-only operations in Tape. Quick market commands fetch immediately. For `tape public RESOURCE`, add `--run`. Personal account lookups require an explicit account configuration. No order placement, modification or cancellation is implemented.
- [Databento](databento.md) covers historical and reference data. Time-series requests return an estimate by default. Downloads require both `--max-cost` in USD and `--run`. Reference data has separate licensing and no cost quote. Tape requires explicit license confirmation for it. No live subscription is started.
- [Financial Datasets](financial.md) includes 45 cataloged key-free requests and additional authenticated resources. Free lists are requested without a key. The free lists can identify available measures even when fetching their time series needs a key. Named endpoints use `--run` and default to one page. The optional budget uses Build list pricing. The older `--live` commands use [separate page limits](providers.md).

Use environment variables from the provider guides or local file references in the ignored `.local/connections.json` file. Map each variable to an object containing a `file` path and, for an env file, a `variable` name. Paths are relative to the Tape installation unless absolute. Tape reads only the named values and executes no shell code. Environment overrides take priority. Supply the Public secret and account together when overriding the profile. Set `TAPE_NO_CONNECTIONS=1` to skip local file references.

`--json` preserves source information, notes and available provider metadata. `--rows` emits records only. Partial results may contain a continuation cursor in JSON. HTML includes the entire displayed dataset, even rows beyond the first page. Use `--select` to narrow the columns first, especially for personal data. Review files before sharing. HTML and video exports require an unused file name.
