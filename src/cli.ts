import { accessSync, constants, existsSync } from "node:fs";
import { dirname } from "node:path";
import { draw } from "./plot";
import { interact, playOnce } from "./terminal";
import { replay } from "./stories";
import { video } from "./video";
import { savePage } from "./export";
import { demos, oneLine, type Demo } from "./model";
import {
  parse,
  doctor,
  execute,
  inspect,
  guide,
  search,
  sourceNames,
  providerName,
  type Source,
} from "./commands";
import { replot, views } from "./tables";
import { shorten } from "./grid";
import { version } from "../package.json";

const charts = `Chart controls
  --chart ${views.join(" | ")}
  --x FIELD --y A,B      Set axes. Use --by NAME to pivot long data.
  --correlation          Pairwise Pearson matrix on the selected fields
  --fields               Show types, coverage and units
  --table --select A,B   Inspect columns in source units
  --where 'volume>100'   Filter on = != ~ > >= < <= or null. Repeat to combine.
  --calc 'net=sales-tax' Derive a field with + - / or *
  --group FIELD          Group rows, optionally --bucket minute to year
  --aggregate METHOD     sum, mean, count, min, max, first, last, median, ohlc
  --transform METHOD     index, return, change, drawdown, cumulative,
                         sma:N, ema:N, std:N, zscore:N
  --ma 10,20 --bins 16   Moving averages or histogram bin count
  --sort=-volume --top 5 Sort descending, then take the first five
  --join FILE --on date  Exact left join with unique matches
  --unit USD --title T   Override axis units or the title`;
const help = `Tape   /   market data and animated charts

  tape                                    Open the searchable library
  tape mcp                                Start a local MCP connection over stdio
  tape doctor                             Check local connections
  tape catalog public                     Browse a provider
  tape search "open interest"             Search sources and fields
  tape describe fd income                 Show fields and an example
  tape bars NVDA --ma 10,20 -i            Explore price and volume
  tape compare AAPL,MSFT,NVDA             Compare one year of daily moves
  tape correlate XLE,XLF,XLK              Correlate daily returns on shared dates
  tape quotes XLF,XLK,XLE                 Rank today's changes
  tape expirations SPY                    Look up available expiry dates
  tape db schemas --dataset OPRA.PILLAR   Discover options data
  tape fd macro/inflation/series --run    List inflation measures for free
  tape data prices.csv --y close          CSV, TSV, JSON, JSONL or - for stdin
  tape NVDA AMD quarterly revenue since 2020
  tape price AAPL MSFT --since 2022
  tape ipo                                Replay ipo, guidance, banks, hedges or fair

Sources
  public  Read-only. Quick chart commands fetch immediately. Named resources
          show a guide until --run. Pass --symbol, --period and --aggregation.
  db      Historical queries estimate cost first. Add --run and --max-cost USD
          to download. Reference data has separate licensing requirements.
  fd      Financial Datasets. Add --run to fetch. Metered calls default to one
          page. Use --max-pages N, --limit N and repeated --param name=value.
  SEC     Free filings and Yahoo monthly prices accept --since, --until,
          --quarterly or --ticker. Replays use reconstructed values.
  --live  Original metered replay queries. Set --max-pages explicitly for all IPOs.

${charts}

Output
  -i, --interactive       Stay in Tape after a query
  --static --speed N      Skip motion or adjust speed from 0.1 to 10
  --width N --height N    Set terminal bounds
  --json | --rows         Include provenance or return just the rows
  --html FILE             Save a self-contained interactive chart
  --video FILE.mp4        Export a silent 60 fps recording using ffmpeg
  --gallery --html FILE   Export all five replays
  -h, --help              Show this guide`;

async function main() {
  if (process.argv.length === 3 && process.argv[2] === "mcp")
    return (await import("./mcp")).start();
  const cmd = parse(process.argv.slice(2));
  const { v, first, args, provider, controls } = cmd;
  const json = (data: unknown) => console.log(JSON.stringify(data, null, 2));
  if (v.version) return console.log("Tape " + version);
  if (v.help || first === "help") return console.log(help);
  if (first === "charts") return v.json ? json(views) : console.log(charts);
  if (first === "doctor") {
    const rows = doctor();
    if (v.json) return json(rows);
    console.log("Tape   /   connections     ·     local configuration only\n");
    for (const r of rows)
      console.log(
        "  " +
          r.provider.padEnd(21) +
          (r.configured
            ? "✓ configured"
            : r.id === "fd"
              ? "○ free lists only"
              : "○ missing"
          ).padEnd(21) +
          String(r.resources).padStart(3) +
          " resources   ·   " +
          r.access,
      );
    console.log(
      "\n  SEC EDGAR, Yahoo monthly prices, local files and replays need no key.",
    );
    return;
  }
  const terminal = process.stdin.isTTY && process.stdout.isTTY;
  if (v.interactive && !terminal)
    throw new Error("Interactive mode requires a terminal.");
  const launch =
    terminal &&
    !v.json &&
    !v.rows &&
    !v.html &&
    !v.video &&
    (v.interactive ||
      (process.env.NO_COLOR === undefined &&
        process.env.TERM !== "dumb" &&
        !v.static));
  const browse =
    ["catalog", "list", "search", "explore"].includes(first) ||
    (provider && args.length === 1);
  if (browse) {
    const scope: Source | undefined =
      provider ??
      (first === "search"
        ? undefined
        : (providerName(args[1]) ??
          (["ready", "replay"].includes(args[1])
            ? (args[1] as Source)
            : undefined)));
    const term = args.slice(scope && !provider ? 2 : 1).join(" ");
    if (launch && (first === "explore" || provider || v.interactive))
      return interact(controls, undefined, scope, term);
    const rows = search(term, scope);
    if (v.json || v.rows) return json(rows);
    const width = Math.max(42, controls.width ?? process.stdout.columns ?? 110);
    const col = Math.min(
      52,
      Math.floor(width * 0.51),
      Math.max(12, ...rows.map((e) => e.id.length + 1)),
    );
    console.log(
      "Tape   /   " +
        (scope ? sourceNames[scope] : "Library") +
        "   ·   " +
        rows.length +
        " results\n",
    );
    for (const e of rows)
      console.log(
        "  " +
          e.provider.padEnd(8) +
          shorten(e.id, col - 1).padEnd(col) +
          shorten(e.title, width - col - 11),
      );
    console.log("\n  tape describe public bars   ·   tape explore");
    return;
  }
  const item = inspect(cmd);
  if (item) return v.json ? json(item) : console.log(guide(item));
  if (
    launch &&
    (v.interactive ||
      (!args.length && !v.csv && !v.ticker && !v.since && !v.until))
  )
    return interact(controls, args.length || v.csv ? cmd : undefined);
  const target = v.html ?? v.video;
  if (target !== undefined) {
    if (!target || existsSync(target))
      throw new Error("Choose a new output filename.");
    accessSync(dirname(target), constants.W_OK);
    if (v.video && (!/\.mp4$/i.test(target) || !Bun.which("ffmpeg")))
      throw new Error("Choose a .mp4 file and install ffmpeg for video.");
  }
  if (v.gallery) {
    await savePage(
      v.html!,
      Object.keys(demos).map((k) => replay(k as Demo)),
    );
    return console.log("Saved " + oneLine(v.html!));
  }
  const report = await execute(cmd);
  if (v.json) return json(report.figure?.table ?? report);
  if (v.rows)
    return json(
      (report.figure ?? replot(report, { chart: "table" }).figure!).table.rows,
    );
  if (v.video) await video(v.video, report, controls.speed);
  else if (v.html) await savePage(v.html, [report]);
  else if (
    !process.stdout.isTTY ||
    process.env.NO_COLOR !== undefined ||
    process.env.TERM === "dumb"
  )
    return console.log(
      draw(report, controls.width ?? 96, controls.height ?? 33).text(),
    );
  else return playOnce(report, controls);
  console.log("Saved " + oneLine(target!));
}
main().catch((e) => {
  const msg =
    e?.code === "EEXIST"
      ? "That path already exists. Choose a new output filename."
      : oneLine(e instanceof Error ? e.message : String(e));
  console.error("Tape · " + msg);
  process.exitCode = 1;
});
