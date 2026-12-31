# Tape

**Financial charts for the terminal and chat.** Start with a file or a market data request. Change the chart, inspect the numbers and save an interactive player that works offline.

[Quick start](#quick-start) · [Chat setup](docs/chat.md) · [Chart guide](docs/workbench.md) · [Data sources](#data-sources) · [Offline demo](https://github.com/wheelieinvestor/tape/releases/download/v2.1.0/Tape-Demo.html)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/tape.png">
  <img src="docs/assets/tape.gif" alt="Tape plots synthetic Orbit candles, volume and two moving averages, then shows the largest closing drawdown of 13.32% on February 10." width="100%">
</picture>

## Quick start

Install [Bun](https://bun.sh/) 1.3.11 or later. In a macOS or Linux terminal, run the following commands. The first chart uses [81 fictional trading days](examples/orbit.csv) and needs no API key.

```sh
git clone https://github.com/wheelieinvestor/tape.git
cd tape
bun install --frozen-lockfile
export PATH="$PWD/bin:$PATH"
tape data examples/orbit.csv --chart candle --ma 5,15 --unit USD
```

The `PATH` change lasts for this shell. You can also use `./bin/tape` from the project directory. Add `--static` to skip playback or `-i` to stay in the chart.

To explore all ten charts without installing anything, [download the offline player](https://github.com/wheelieinvestor/tape/releases/download/v2.1.0/Tape-Demo.html) and open the file locally. The [sample CSVs](https://github.com/wheelieinvestor/tape/releases/download/v2.1.0/Tape-Examples.zip) include a recipe for each view.

### How far did it fall?

The first close is $100 and the last is $154. That hides a drop from $116.54 on January 21 to $101.02 on February 10. Measure each close against its highest close so far.

```sh
tape data examples/orbit.csv --y close --transform drawdown --chart area
```

The low point is **−13.32%**. Add `--rows` to inspect the values, or save the chart and its table in a single file.

```sh
tape data examples/orbit.csv --y close --transform drawdown --chart area --html orbit.html
```

Open `orbit.html` in a browser. Scrub the timeline, then choose **Data** to sort the rows. Tape refuses to overwrite an existing file. For a silent MP4, use `--video orbit.mp4` instead. Video needs the optional canvas package installed by default and FFmpeg with libx264.

## Work in chat

Connect Tape to a [local MCP client](docs/chat.md). Try this without a data provider.

> Use Tape to plot these three closes in order. Jan 2, 2025 was $100, Jan 3 was $120 and Jan 6 was $90.

> Use the same closes to show drawdown. Which high did you measure from?

The last close is 25% below $120. The model can inspect the original rows and revise the view without fetching again. Clients with MCP Apps can display the interactive player inline.

## Work in the terminal

Run `tape` to open the library. Press **Tab** to change sources or type to filter. On a chart, press **v** to change the view, **t** for the table, **s** to save HTML or **?** for help.

```sh
# Find fields and inspect a request before going online
tape search "open interest"
tape describe fd income

# Read local CSV, TSV, JSON or newline-delimited JSON
tape data examples/orbit.csv --fields
tape data examples/orbit.csv --x volume --y close --chart scatter
tape data examples/orbit.csv --y close --transform return --chart histogram

# Play an offline reconstruction, or save all five
tape guidance
tape --gallery --html replays.html
```

The [chart guide](docs/workbench.md) covers all ten views, stdin, joins, filters and calculations. The [history guide](docs/history.md) explains how Tape handles fiscal dates, amended filings and missing values.

## Data sources

Local files, catalog search and the [five replays](docs/sources.md) work offline. Network access and provider charges depend on the command. Run `tape doctor` to check local configuration without contacting a provider.

| Source                                  | Try                                          | Access                                                                                                                  |
| --------------------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [SEC EDGAR](docs/history.md)            | `tape NVDA AMD quarterly revenue since 2020` | Set `SEC_USER_AGENT` with contact details.                                                                              |
| [Yahoo Finance](docs/history.md)        | `tape price SPY QQQ --since 2021`            | Unofficial monthly closes, no key.                                                                                      |
| [Public.com](docs/public.md)            | `tape bars NVDA --ma 10,20`                  | Requires a secret. Shortcuts fetch immediately.                                                                         |
| [Databento](docs/databento.md)          | `tape db schemas --dataset OPRA.PILLAR`      | Historical downloads need a quote and a cost cap. Reference licenses are separate.                                      |
| [Financial Datasets](docs/financial.md) | `tape describe fd income`                    | Preview locally. Adding `--run` can spend credits. [Live replay queries](docs/providers.md) use a separate page budget. |

Tape has no order placement tools. **Review exports before sharing.** HTML can contain rows beyond the visible page. Chat saves ordinary charts locally and sends results to your client. See [privacy and costs](docs/chat.md#privacy-and-cost) before connecting an account.

### Connect Public.com

New to Public? [Open an account with this referral link](https://public.com/atg).

[Set up the Public API](docs/public.md#set-up) to chart prices, volume and options in the terminal. To ask for the same charts in chat, [connect Tape’s MCP server](docs/chat.md#connect-a-client).

## Project

[Contributing](CONTRIBUTING.md) · [Report a security issue](SECURITY.md) · [Sources and credits](docs/sources.md) · [MIT license](LICENSE)

Tape is an independent project. The MIT license covers the software and original documentation. Data providers retain their own terms for access and redistribution. Names and trademarks belong to their respective owners.

**[Wheelie Investor](https://github.com/wheelieinvestor)**
