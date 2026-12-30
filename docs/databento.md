# Databento

`tape db` reads Databento's [Historical](https://databento.com/docs/api-historical) and [Reference](https://databento.com/docs/api-reference-data) HTTP APIs. It covers futures, options, US equities and indices, from daily bars to individual orders. The connector reads historical and reference data only. It opens no live feed or batch job.

Set `DATABENTO_API_KEY` in your environment. Keep it out of command arguments and source control. `tape db coverage` and `tape db schemas` work without a key.

## Quote first, then run

```sh
# Free quote
tape db ohlcv-1d --symbol ES.v.0 --dataset GLBX.MDP3 --start 2026-01-01 --end 2026-12-01 --limit 400

# Download, if the quote is at most $0.50
tape db ohlcv-1d --symbol ES.v.0 --dataset GLBX.MDP3 --start 2026-01-01 --end 2026-12-01 --limit 400 --max-cost 0.50 --run
```

Tape checks a historical download in three steps.

1. Ask Databento for the record count, billable size and cost. These calls are free.
2. Stop if any estimate fails or is not a usable number, or if the cost is above `--max-cost`.
3. Download once, with the row limit used for the quote.

Nothing is retried, because Databento [bills repeated streaming requests again](https://databento.com/docs/api-historical/basics/metered-pricing). A download that breaks partway is an error and may still be billed for the bytes already sent.

`--start` is inclusive and `--end` is exclusive. Both are required for downloads and default to UTC. `--limit` accepts 1 to 25,000 rows. When it cuts a result, the notes and `meta.truncated` say so. A quote prices the rows within `--limit`. `tape db cost` prices the whole window.

## Choose data

Tape treats the following as unmetered lookups.

`coverage`, `datasets`, `schemas`, `fields`, `publishers`, `prices`, `availability`, `condition`, `resolve`, `cost`, `corporate-action-events`, `corporate-action-enums`.

| Question                         | Resource                                                                  | Chart               |
| -------------------------------- | ------------------------------------------------------------------------- | ------------------- |
| How has a price moved?           | `ohlcv-1d`, `ohlcv-1h`, `ohlcv-1m`, `ohlcv-1s`                            | Candles             |
| How do symbols compare?          | Any bar or interval quote with `--param pivot=close` or `pivot=mid`       | Line                |
| What traded?                     | `trades`, or `tbbo` and `tcbbo` to include the quote before each trade    | Line                |
| How wide is the spread?          | `bbo-1s`, `bbo-1m`, `mbp-1`. Consolidated: `cbbo-1s`, `cbbo-1m`, `cmbp-1` | Line                |
| How deep is the book?            | `book` for one snapshot, `mbp-10` over time, `mbo` for each order         | Bar, heatmap, table |
| What is the futures curve?       | `futures-curve --symbol CL --start 2026-12-15`                            | Line                |
| When did a contract roll?        | `resolve --symbol ES.v.0`                                                 | Table               |
| Which options are listed?        | `option-chain --symbol SPY`                                               | Table               |
| Where is open interest?          | `open-interest --symbol SPY --param expiry=2026-12-18`                    | Bar                 |
| What did the exchange settle at? | `statistics --param stat=settlement_price`                                | Line                |
| Was trading halted?              | `status`                                                                  | Table               |
| How is the auction shaping up?   | `imbalance`                                                               | Line                |
| What are the contract terms?     | `definition`                                                              | Table               |

The [schema guide](https://databento.com/docs/schemas/whats-a-schema) defines each record type. Support varies by dataset, so check `tape db schemas --dataset ID`. You can also use these aliases.

`bars`, `quotes`, `option-quotes`, `option-trades`, `depth`, `orders`, `auction`, `halts`, `definitions`.

Quotes add `mid`, `spread` and `spread_bps`. Trades add `aggressor`, the side that started the trade.

## Symbols

| Form       | Example                                 | Meaning                                                  |
| ---------- | --------------------------------------- | -------------------------------------------------------- |
| Exact      | `AAPL`, `ESH7`, `SPY   261218C00680000` | The venue's own symbol. Tape pads option symbols for you |
| Continuous | `ES.c.0`, `ES.v.0`, `ES.n.0`            | Futures ranked by expiry, volume or open interest        |
| Parent     | `ES.FUT`, `SPY.OPT`                     | Every future or option on a product, including spreads   |
| Everything | `ALL_SYMBOLS`                           | The whole dataset. It must be typed explicitly           |

[Continuous symbols](https://databento.com/docs/conventions/symbology#continuous) return real contract prices without back-adjustment. Tape adds the contract name to each row and reports rolls. They work on GLBX, ICE (IFUS, IFEU, IFLL, NDEX), Eurex, EEX and CFE.

NYSE, MEMX and Blue Ocean datasets write share classes as `BRK B`. Most other US equity datasets use `BRK.B`.

## Costs

Databento prices downloads by [uncompressed data volume](https://databento.com/docs/faqs/usage-pricing-and-data-credits). The schema affects both the unit price and the number of records. Compare estimates for the same symbol and time window before downloading.

```sh
tape db cost --symbol ES.v.0 --dataset GLBX.MDP3 --start 2026-12-15T14:30 --end 2026-12-15T15:00 --param schema=ohlcv-1m,trades,mbp-10
```

Estimates can run high unless times fall on 10-minute boundaries, or on UTC midnight for `definition` and `status`.

## Reference data

`corporate-actions`, `adjustment-factors`, `security-master` and `security-master-history` need a [dataset license](https://databento.com/docs/quickstart/choose-service). Databento has no quote endpoint for them, so `--max-cost` cannot be checked. Tape refuses to run them unless you add `--param license=confirmed` along with `--max-cost` and `--run`.

Tape always sends `allocate_isins=false`, so a request cannot use up an ISIN-limited plan. Securities outside your current allowance are left out of the results. These endpoints have no row limit, so Tape stops reading at `--limit` and marks the result as partial.

## Reading the data

- Daily bars follow UTC dates, not exchange sessions, except EQUS.SUMMARY, whose bars come from Nasdaq's end-of-day summary. Use `statistics` for official settlements.
- Intervals without a trade have no bar.
- OPRA repeats [open interest](https://databento.com/docs/datasets/opra-pillar) for each venue. `open-interest` counts each contract once.
- OPRA does not publish trade side. Before 2023-03-28 it has no `cmbp-1`, `cbbo-1s` or `tcbbo`, and its statistics hold only open interest.
- Some datasets publish separate bars per venue. Tape shows a table instead of mixing them. Use `pivot` to chart them.
- `option-chain`, `open-interest` and `stat` filter after download. The bill covers the rows before filtering. A large chain can exceed 25,000 records, so narrow the window or name exact contracts.
- `instrument_id` can change or be reused. Prefer symbols over long periods.
- `definition` and `mbo` include daily snapshots only when the window starts at UTC midnight.

## Tests

The tests use Databento's documented responses and the formats in its [open-source encoder](https://github.com/databento/dbn). They mock HTTP and make no real calls. These checks cover parsing and request construction. Access depends on your account.
