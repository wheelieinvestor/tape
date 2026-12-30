import { parseArgs } from "node:util";
import { demos, oneLine, type Report, type Demo } from "./model";
import { answer } from "./query";
import { replay } from "./stories";
import { plotted, replot, type ChartOptions, views } from "./tables";
import { local, join } from "./input";
import { withAuth, connected, type AuthProvider } from "./auth";
import * as db from "./databento";
import * as pub from "./public";
import * as fd from "./financial";
import type { DataEntry, DataTable, ProviderRequest } from "./provider";
export const providers = { public: pub, db, fd };
export const sourceNames = {
  public: "Public.com",
  db: "Databento",
  fd: "Financial Datasets",
  ready: "Quick charts",
  replay: "Replays",
};
export type Source = keyof typeof sourceNames;
export type Listing = DataEntry & { provider: Source };
const aliases: Record<string, AuthProvider> = {
  public: "public",
  "public.com": "public",
  db: "db",
  databento: "db",
  fd: "fd",
  financialdatasets: "fd",
  "financial-datasets": "fd",
};
const presets = [
  [
    "candles",
    "Price & volume",
    "Candles with a 10-session average",
    "tape bars NVDA --period 3M --aggregation 1D --ma 10",
    "candle",
  ],
  [
    "leaders",
    "Market leaders",
    "Rank today's moves across seven technology stocks",
    "tape quotes AAPL,AMZN,GOOGL,META,MSFT,NVDA,TSLA",
    "rank",
  ],
  [
    "relative",
    "Relative performance",
    "Compare three stocks from the same starting date",
    "tape compare AAPL,NVDA,MSFT --period 1Y --aggregation 1D --limit 300",
    "line",
  ],
  [
    "correlation",
    "Sector correlations",
    "Pearson correlations of daily ETF returns over six months",
    "tape correlate XLK,XLE,XLF,XLY,XLU,XLV,XLI,XLP --period 6M",
    "heatmap",
  ],
  [
    "distribution",
    "Daily returns",
    "Distribution of daily SPY returns over the past year",
    "tape bars SPY --period 1Y --aggregation 1D --limit 300 --y close --transform return --chart histogram",
    "histogram",
  ],
  [
    "volume",
    "Volume vs price",
    "Daily volume and closing price",
    "tape bars TSLA --period 3M --aggregation 1D --chart scatter --x volume --y close",
    "scatter",
  ],
  [
    "drawdown",
    "Drawdown",
    "QQQ closes below the running peak",
    "tape bars QQQ --period 1Y --aggregation 1D --limit 300 --y close --transform drawdown --chart area",
    "area",
  ],
  [
    "breadth",
    "Sector returns",
    "Daily changes for sector ETFs",
    "tape quotes XLF,XLK,XLY,XLP,XLI,XLV,XLE,XLC,XLRE,XLU,XLB --chart heatmap --y change_percent",
    "heatmap",
  ],
  [
    "revenue",
    "Quarterly revenue",
    "SEC filings for two chipmakers",
    "tape NVDA AMD quarterly revenue since 2020 --chart line",
    "line",
  ],
  [
    "cash",
    "Free cash flow",
    "Annual operating cash less capital spending",
    "tape AAPL MSFT free cash flow since 2018 --chart bar",
    "bar",
  ],
  [
    "expirations",
    "Options calendar",
    "SPY expiries and days to expiration",
    "tape public expirations --symbol SPY --run",
    "table",
  ],
  [
    "schema",
    "Options data feeds",
    "Databento schemas for consolidated US options",
    "tape db schemas --dataset OPRA.PILLAR",
    "table",
  ],
  [
    "macro",
    "Inflation series",
    "Browse available inflation series without a key",
    "tape fd macro/inflation/series --run",
    "table",
  ],
  [
    "local",
    "Import a file",
    "CSV, TSV, JSON, NDJSON or piped input",
    "tape data ",
    "auto",
  ],
];
export function catalog(): Listing[] {
  return [
    ...presets.map(([id, title, description, example, chart]): Listing => ({
      id,
      title,
      group: "Quick start",
      description,
      example,
      chart,
      provider: "ready",
    })),
    ...Object.entries(providers).flatMap(([name, mod]) =>
      mod.catalog.map((entry) => ({
        ...entry,
        provider: name as AuthProvider,
      })),
    ),
    ...Object.entries(demos).map(([id, question]): Listing => ({
      id,
      title: question,
      description: "Reconstruction · offline · source values may be rounded.",
      group: "Replays",
      provider: "replay",
      example: "tape " + id,
    })),
  ];
}
export const listings = catalog();
export function search(terms: string, scope?: Source) {
  const tokens = terms.toLowerCase().split(/\s+/).filter(Boolean);
  return listings.filter((e) => {
    if (scope && e.provider !== scope) return false;
    const text = [
      e.provider,
      sourceNames[e.provider],
      e.group,
      e.id,
      e.title,
      e.description,
      e.keywords,
      e.chart,
      ...(e.fields ?? []),
    ]
      .join(" ")
      .toLowerCase();
    return tokens.every((t) => text.includes(t));
  });
}
export const providerName = (token: string) =>
  Object.hasOwn(aliases, token) ? aliases[token] : undefined;
export function details(provider: AuthProvider, resource: string) {
  if (provider === "fd") resource = fd.describe(resource).id;
  const entries = listings.filter((x) => x.provider === provider);
  const exact = entries.find((x) => x.id === resource);
  if (exact) return exact;
  const names = entries.filter((x) => x.id.endsWith("/" + resource));
  if (names.length === 1) return names[0];
  const near = search(resource, provider);
  throw new Error(
    "Unknown " +
      sourceNames[provider] +
      " dataset. " +
      (near.length
        ? "Try " +
          near
            .slice(0, 4)
            .map((x) => x.id)
            .join(", ")
        : "Run tape catalog " + provider + "."),
  );
}
export function guide(item: Listing) {
  return [
    sourceNames[item.provider] +
      "   /   " +
      item.group +
      "   /   " +
      item.title,
    item.description,
    item.provider === "fd"
      ? "Parameters   " +
        Object.entries(fd.describe(item.id).params)
          .map(([k, p]) => k + (p.required ? "*" : ""))
          .join(" · ")
      : "",
    item.fields?.length ? "Fields   " + item.fields.join(" · ") : "",
    "Chart    " + (item.chart || "auto"),
    "",
    item.example,
    item.provider === "fd"
      ? fd.describe(item.id).auth === "none"
        ? "Free list · add --run to fetch without a key."
        : fd.describe(item.id).cost === 0
          ? "Key required · add --run to fetch."
          : "Metered · add --run to request data. Default budget is one page."
      : item.provider === "db"
        ? "Historical timeseries default to a quote. Downloads require --max-cost and --run."
        : item.provider === "public"
          ? "Read-only requests use your configured Public account."
          : "",
  ]
    .filter(Boolean)
    .join("\n");
}
const string = { type: "string" } as const,
  bool = { type: "boolean" } as const,
  multiple = { type: "string", multiple: true } as const;
function bounded(
  v: string | undefined,
  name: string,
  lo: number,
  hi: number,
  decimal = false,
) {
  if (v === undefined) return;
  const n = Number(v);
  if (
    !v.trim() ||
    !Number.isFinite(n) ||
    (!decimal && !Number.isInteger(n)) ||
    n < lo ||
    n > hi
  )
    throw new Error("Use --" + name + " from " + lo + " to " + hi + ".");
  return n;
}
export function tokenize(text: string) {
  const words: string[] = [];
  let buf = "",
    quote = "";
  for (const ch of text.trim()) {
    if (quote) {
      if (ch === quote) quote = "";
      else buf += ch;
    } else if ((ch === "'" || ch === '"') && !buf) quote = ch;
    else if (/\s/.test(ch)) {
      if (buf) words.push(buf);
      buf = "";
    } else buf += ch;
  }
  if (quote) throw new Error("Close the quotation mark.");
  if (buf) words.push(buf);
  if (words[0] === "tape") words.shift();
  return words;
}
export function parse(argv: string[]) {
  const { values: v, positionals: args } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { ...bool, short: "h" },
      interactive: { ...bool, short: "i" },
      version: { ...bool, short: "v" },
      live: bool,
      run: bool,
      "max-pages": string,
      "max-cost": string,
      since: string,
      until: string,
      ticker: string,
      quarterly: bool,
      json: bool,
      video: string,
      html: string,
      csv: string,
      gallery: bool,
      static: bool,
      speed: string,
      width: string,
      height: string,
      limit: string,
      param: multiple,
      symbol: string,
      dataset: string,
      schema: string,
      start: string,
      end: string,
      period: string,
      aggregation: string,
      interval: string,
      expiry: string,
      type: string,
      side: string,
      correlation: bool,
      fields: bool,
      select: string,
      x: string,
      y: string,
      by: string,
      chart: string,
      table: bool,
      where: multiple,
      calc: multiple,
      group: string,
      aggregate: string,
      bucket: string,
      sort: string,
      top: string,
      transform: string,
      bins: string,
      title: string,
      unit: string,
      ma: string,
      label: string,
      format: string,
      path: string,
      join: string,
      on: string,
      rows: bool,
    },
  });
  const first = (args[0] ?? "").toLowerCase();
  const provider = providerName(first);
  const style: ChartOptions = {
    correlation: v.correlation,
    chart: v.table ? "table" : v.chart,
    x: v.x,
    y: v.y,
    by: v.by,
    where: v.where,
    bucket: v.bucket,
    aggregate: v.aggregate,
    sort: v.sort,
    top: bounded(v.top, "top", 1, 50000),
    transform: v.transform,
    bins: bounded(v.bins, "bins", 1, 200),
    title: v.title ? oneLine(v.title) : undefined,
    unit: v.unit,
    calc: v.calc,
    select: v.select,
    fields: v.fields,
    label: v.label,
    group: v.group,
    moving: v.ma,
  };
  if (
    style.chart &&
    style.chart !== "auto" &&
    !views.includes(style.chart as any)
  )
    throw new Error("Charts · " + views.join(", "));
  const controls = {
    motion: !v.static && process.env.TAPE_REDUCE_MOTION !== "1",
    speed: bounded(v.speed, "speed", 0.1, 10, true) ?? 1,
    width: bounded(v.width, "width", 42, 300),
    height: bounded(v.height, "height", 16, 100),
  };
  const options = {
    live: v.live,
    maxPages: bounded(v["max-pages"], "max-pages", 1, 1000),
    since: bounded(v.since, "since", 1900, 2200),
    until: bounded(v.until, "until", 1900, 2200),
    ticker: v.ticker,
    quarterly: v.quarterly,
  };
  const params: Record<string, string> = Object.create(null);
  for (const key of [
    "ticker",
    "symbol",
    "dataset",
    "schema",
    "start",
    "end",
    "period",
    "aggregation",
    "interval",
    "expiry",
    "type",
    "side",
  ] as const)
    if (v[key]) params[key] = v[key]!;
  for (const kv of v.param ?? []) {
    const at = kv.indexOf("="),
      key = kv.slice(0, at);
    if (
      at < 1 ||
      !/^[a-zA-Z][\w.-]*$/.test(key) ||
      /key|token|secret|account_id|password|authorization/i.test(key)
    )
      throw new Error(
        "Use --param name=value. Keep credentials out of commands.",
      );
    params[key] = kv.slice(at + 1);
  }
  const limit = bounded(v.limit, "limit", 1, 50000) ?? 100,
    maxCost = bounded(v["max-cost"], "max-cost", 0, 1000000, true);
  if (v.on && !v.join) throw new Error("Use --join FILE with --on.");
  if (v.join === "-" && (v.csv === "-" || first === "-" || args[1] === "-"))
    throw new Error("Use stdin for just one side of a join.");
  if (v.join && !v.on)
    throw new Error("Use --on to specify the matching columns.");
  if (v.csv && (provider || v.live || v.run))
    throw new Error("Use one source at a time, then --join FILE --on FIELD.");
  if (
    [v.json, v.rows, v.html, v.video, v.interactive].filter(Boolean).length > 1
  )
    throw new Error("Choose one output type.");
  if (v.gallery && (!v.html || args.length || v.csv))
    throw new Error("Use tape --gallery --html gallery.html.");
  if (v.live && (provider || v.run || maxCost !== undefined))
    throw new Error(
      "--live is for legacy replay requests. Use --run on a named provider with --max-cost.",
    );
  if (v.live && !args.length) throw new Error("Name a dataset for --live.");
  return {
    args,
    v,
    first,
    style,
    controls,
    provider,
    params,
    limit,
    maxCost,
    options,
  };
}
export type Command = ReturnType<typeof parse>;
export function inspect(cmd: Command) {
  const { first, provider, args } = cmd;
  if (first === "describe" || first === "info") {
    const scope = providerName(args[1] ?? "");
    if (!scope || !args[2])
      throw new Error(
        "Use tape describe public bars, or tape catalog to browse.",
      );
    return details(scope, args[2]);
  }
  if (provider && args[1] && !cmd.v.run && provider !== "db")
    return details(provider, args[1]);
}
export async function execute(
  cmd: Command,
  signal?: AbortSignal,
): Promise<Report> {
  const { args, first, options, v, limit, maxCost } = cmd;
  const style = { ...cmd.style },
    params = { ...cmd.params };
  let source = cmd.provider;
  let data: DataTable;
  const quick = [
    "correlate",
    "bars",
    "quotes",
    "compare",
    "chain",
    "smile",
    "expirations",
    "oi",
    "surface",
  ];
  const shortcut =
    quick.includes(first) &&
    !!args[1] &&
    !v.csv &&
    (first !== "compare" || (args.length === 2 && args[1].includes(",")));
  if (shortcut) source = "public";
  if (shortcut && v.live)
    throw new Error(
      "These Public shortcuts already fetch market data. Omit --live.",
    );
  if (shortcut && params.symbol)
    throw new Error("Supply the symbol once after " + first + ".");
  const dimension = v.join ? await local(v.join) : undefined;
  if (v.csv || first === "data" || first === "chart" || first === "-") {
    if (!v.csv && args.length > (first === "-" ? 1 : 2))
      throw new Error(
        "Quote paths containing spaces and set the title with --title.",
      );
    data = await local(
      v.csv ?? (first === "-" ? "-" : args[1]),
      v.format,
      v.path,
    );
    if (v.csv && args.length) data.title = oneLine(args.join(" "));
  } else if (source) {
    let resource = args[1];
    if (shortcut) {
      resource =
        (
          {
            oi: "open-interest",
            smile: "volatility-smile",
            surface: "volatility-surface",
          } as Record<string, string>
        )[first] || first;
      params.symbol = args.slice(1).join(",");
      if (first === "correlate") {
        resource = "compare";
        style.correlation = true;
        style.transform = "return";
        params.basis = "close";
        style.title ??=
          "Return correlations · " + params.symbol.split(",").join(" · ");
      }
      if (first === "bars" || resource === "compare") {
        if (!params.start && !params.period)
          params.period = first === "bars" ? "3M" : "1Y";
        params.aggregation ??= "1D";
      }
    } else if (args[2]) {
      if (args.length > 3 || params.symbol)
        throw new Error(
          "Use --symbol followed by one symbol or comma-separated list.",
        );
      params.symbol = args[2];
    }
    if (
      source === "public" &&
      resource === "compare" &&
      (style.correlation || style.transform)
    )
      params.basis ??= "close";
    if (!resource)
      throw new Error("Choose a dataset from tape catalog " + source + ".");
    if (source === "public" && params.ticker) {
      params.symbol ??= params.ticker;
      delete params.ticker;
    }
    if (source === "fd") resource = details(source, resource).id;

    const req: ProviderRequest = {
      resource,
      params,
      run: v.run === true || shortcut,
      maxCost,
      limit:
        source === "public" &&
        ["compare", "bars"].includes(resource) &&
        !v.limit
          ? 400
          : limit,
      maxPages: options.maxPages,
      signal,
    };
    const client = providers[source];
    data =
      source === "fd" && fd.describe(resource).auth === "none"
        ? await client.load(req)
        : await withAuth(source, () => client.load(req));
  } else {
    if (first === "replay" && args[1] && Object.hasOwn(demos, args[1])) {
      const report = replay(args[1] as Demo);
      return Object.values(style).some((x) => x !== undefined)
        ? replot(report, style)
        : report;
    }
    if (v.run || maxCost !== undefined)
      throw new Error("Specify db, public or fd and a resource before --run.");
    const report = await (v.live
      ? withAuth("fd", () => answer(args.join(" "), options, signal))
      : answer(args.join(" "), options, signal));
    if (!Object.values(style).some((x) => x !== undefined) && !v.join)
      return report;
    if (!v.join) return replot(report, style);
    data = replot(report, { chart: "table" }).figure!.table;
  }
  signal?.throwIfAborted();
  if (dimension && !data.meta?.quote) data = join(data, dimension, v.on!);
  if (!data.rows.length)
    throw new Error("No matching rows. " + (data.notes ?? []).join(" "));
  if (data.meta?.quote === true) return plotted(data, { chart: "table" });
  try {
    return plotted(data, style);
  } catch (err) {
    // Keep the rows available when the provider's recommended visualization cannot draw this response.
    if (!source || Object.values(style).some((v) => v !== undefined)) throw err;
    return plotted(
      {
        ...data,
        x: undefined,
        y: undefined,
        notes: [
          "Table view · " + oneLine((err as Error).message),
          ...(data.notes ?? []),
        ],
      },
      { chart: "table" },
    );
  }
}
export function reshape(report: Report, cmd: Command) {
  if (
    cmd.first !== "view" ||
    cmd.args.length !== 1 ||
    cmd.v.run ||
    cmd.v.live ||
    cmd.v.join ||
    cmd.v.csv ||
    cmd.v.html ||
    cmd.v.video ||
    Object.keys(cmd.params).length
  )
    throw new Error(
      "Use view with chart options only. No API request was made.",
    );
  return replot(report, cmd.style);
}
export function doctor() {
  return (Object.keys(providers) as AuthProvider[]).map((name) => {
    let ready = false;
    try {
      ready = connected(name);
    } catch {}
    return {
      provider: sourceNames[name],
      id: name,
      resources: providers[name].catalog.length,
      configured: ready,
      access:
        name === "db"
          ? "Quote first"
          : name === "fd"
            ? "Metered · --run"
            : "Read only",
    };
  });
}
