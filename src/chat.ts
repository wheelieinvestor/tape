import { z } from "zod";
import {
  providers,
  search,
  details,
  parse,
  tokenize,
  doctor,
  type Listing,
} from "./commands";
import { withAuth, connected } from "./auth";
import { type Report, oneLine, demos, type Demo } from "./model";
import { parseTable } from "./input";
import { replay } from "./stories";
import { storyPlan } from "./datasets";
import { answer, parseQuestion } from "./query";
import {
  plotted,
  replot,
  views,
  type ChartOptions,
  columns,
  numeric,
} from "./tables";
import type { Row, DataTable, ProviderRequest } from "./provider";

const text = z.string().trim().min(1).max(180);
const line = z.string().trim().min(1).max(500);
const field = text.refine(
  (s) => !s.includes(","),
  "Use one column name per item.",
);
const fields = z.array(field).min(1).max(64);
const source = z.enum([
  "public",
  "db",
  "fd",
  "history",
  "story",
  "replay",
  "inline",
]);
const simple = z.union([
  z.string().max(4096),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const params = z.record(
  z.string().regex(/^[a-zA-Z][\w.-]{0,63}$/),
  z.union([z.string().max(2048), z.number().finite(), z.boolean()]),
);
export const chartId = z
  .string()
  .uuid()
  .describe("chart_id returned by Tape in this conversation");
export const viewSchema = z.strictObject({
  chart: z.enum(["auto", ...views]).optional(),
  title: text.optional(),
  x: field.optional(),
  y: fields.optional(),
  by: field
    .optional()
    .describe("Pivot this category into series. Select one y field."),
  transform: text
    .optional()
    .describe(
      "return, change, index, drawdown, cumulative, sma:N, ema:N, std:N, zscore:N; none clears a prior transform.",
    ),
  moving_averages: z.array(z.number().int().min(2).max(5000)).max(3).optional(),
  correlation: z
    .boolean()
    .optional()
    .describe(
      "Pearson matrix. Add transform=return to correlate changes in prices.",
    ),
  where: z
    .array(line)
    .max(8)
    .optional()
    .describe("AND filters, e.g. volume>=1000 or symbol=AAPL"),
  calc: z
    .array(line)
    .max(8)
    .optional()
    .describe("New fields, e.g. margin=profit/revenue"),
  group: field.optional(),
  bucket: z
    .enum(["minute", "hour", "day", "week", "month", "quarter", "year"])
    .optional(),
  aggregate: z
    .enum([
      "sum",
      "mean",
      "median",
      "count",
      "min",
      "max",
      "first",
      "last",
      "ohlc",
    ])
    .optional(),
  sort: text.optional().describe("Prefix a field with - to sort high to low."),
  top: z.number().int().min(1).max(25000).optional(),
  bins: z.number().int().min(1).max(200).optional(),
  select: fields.optional(),
  label: field.optional().describe("Point label in a scatter plot"),
  unit: text
    .optional()
    .describe("Display label only. Does not convert currencies."),
});
export const chartSchema = z.strictObject({
  source: source.describe(
    "public for markets, db for Databento, fd for Financial Datasets, history for SEC filings or Yahoo monthly, story for fresh data in a reference layout (estimate first), replay for recorded examples, inline for supplied rows.",
  ),
  resource: text
    .optional()
    .describe(
      "A catalog resource such as bars, compare, correlate, quotes, volatility-surface, or an explicit replay id.",
    ),
  question: line
    .optional()
    .describe(
      "For history only. Use plain ticker, measure and years, e.g. Compare NVDA and AMD quarterly revenue since 2020.",
    ),
  symbols: z.array(text).min(1).max(100).optional(),
  params: params
    .optional()
    .describe(
      "Provider parameters, e.g. period 6M and aggregation 1D, expiry, dataset, start, end. Never send a key.",
    ),
  limit: z.number().int().min(1).max(25000).optional(),
  max_pages: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe(
      "Maximum HTTP pages. Up to 24 for general datasets or 1000 for a metered story.",
    ),
  view: viewSchema.optional(),
  rows: z
    .array(z.record(text, simple))
    .min(1)
    .max(5000)
    .optional()
    .describe(
      "Only for inline. Use supplied observations, never invented market data.",
    ),
  personal: z
    .boolean()
    .optional()
    .describe(
      "True for private inline observations or an explicit request for the user's own Public portfolio or activity. Keeps results in memory only.",
    ),
});
export const catalogSchema = z.strictObject({
  query: text.optional(),
  source: source.optional(),
  resource: text.optional(),
  offset: z.number().int().min(0).max(500).optional(),
});
export const editSchema = z.strictObject({
  chart_id: chartId,
  view: viewSchema.optional(),
  reset: z
    .boolean()
    .optional()
    .describe(
      "Start with original measurements, clearing prior chart choices.",
    ),
  video: z
    .boolean()
    .optional()
    .describe("Save a silent MP4 only if requested."),
});
export const dataSchema = z.strictObject({
  chart_id: chartId,
  fields: fields.optional(),
  original: z.boolean().optional(),
  offset: z.number().int().min(0).max(50000).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export const downloadSchema = z.strictObject({
  quote_id: chartId,
  max_cost_usd: z
    .number()
    .finite()
    .min(0)
    .max(1000000)
    .describe("The user's explicit maximum USD spend for this exact request."),
  license_confirmed: z
    .boolean()
    .optional()
    .describe(
      "Only for a confirmed Databento reference license. Reference usage cannot be priced.",
    ),
});
export type ChartRequest = z.infer<typeof chartSchema>;
export type ViewSpec = z.infer<typeof viewSchema>;
export type Base = Report | DataTable;
export type Loaded = {
  base: Base;
  defaults?: ViewSpec;
  personal?: boolean;
  quote?: ChartRequest;
};
export type Saved = Loaded & { view: ViewSpec; report: Report };
type Budget = z.infer<typeof downloadSchema>;
const PUBLIC_ACCOUNT = new Set([
  "holdings",
  "allocation",
  "balances",
  "strategies",
  "history",
  "cash-flow",
  "tax-lots",
  "orders",
  "open-orders",
  "fills",
  "account",
]);
const stories = {
  ipo: ["ipos/valuations"],
  banks: ["kpi/metrics"],
  guidance: ["kpi/guidance", "financials/income-statements"],
  hedges: ["financials/derivatives"],
  fair: ["financials/fair-value"],
};
const sections = {
  story:
    "Fresh Financial Datasets observations in one of the five reference layouts. Estimate first. Set resource, optional params.since and params.until years, and one symbol for guidance, hedges or fair. banks uses GS, MS and JPM. IPOs accept one symbol or the entire market.",
  history:
    "Ask about SEC revenue, net or operating income, gross profit, EPS, R&D, debt, assets, cash, capex, operating or free cash flow, or Yahoo monthly price. Use one measure, 1–3 US tickers, optional quarterly and years.",
  inline:
    "Pass flat rows from the user, a file they supplied, or a known data tool. Pick x, y, units and a title.",
  replay:
    "Explicit reconstructions of the five public clips. Approximate, unsuitable as live evidence.",
};
function preview(item: Listing) {
  const q = parse(tokenize(item.example));
  const endpoint =
    item.provider === "fd" ? providers.fd.describe(item.id) : undefined;
  const p = { ...q.params };
  delete p.license;
  return {
    source: item.provider,
    resource: item.id,
    title: item.title,
    description:
      item.provider === "public" && item.id === "compare"
        ? "Shared closes indexed to 100 at the first observation. Original units are preserved by symbol."
        : item.description,
    fields: item.fields,
    chart: item.chart,
    params: Object.keys(p).length ? p : undefined,
    accepted_params: endpoint ? Object.keys(endpoint.params) : undefined,
    access:
      item.provider === "db"
        ? item.group === "Discover (free)"
          ? "metadata"
          : item.group === "Reference (licensed)"
            ? "separate unpriced license"
            : "cost estimate first"
        : endpoint
          ? endpoint.auth === "none"
            ? "free without key"
            : endpoint.cost
              ? "metered with key"
              : "key required"
          : item.provider === "public"
            ? PUBLIC_ACCOUNT.has(item.id)
              ? "private account · explicit user request"
              : "market data"
            : "reconstruction",
  };
}
export function discover(args: z.infer<typeof catalogSchema>) {
  const { source: s, resource, query, offset = 0 } = args;
  if (s === "story") {
    if (resource && !Object.hasOwn(stories, resource))
      throw Error("Choose ipo, guidance, banks, fair or hedges.");
    return {
      source: s,
      help: sections.story,
      configured: connected("fd"),
      results: Object.entries(stories)
        .filter(([key]) => !resource || key === resource)
        .map(([resource, endpoints]) => ({ resource, endpoints })),
    };
  }
  if (s === "history" || s === "inline")
    return { source: s, help: sections[s] };
  if (resource) {
    if (s === "public" && resource === "correlate")
      return {
        ...preview(details("public", "compare")),
        resource,
        title: "Return correlations",
        description:
          "Pairwise Pearson correlation using returns on shared bar dates.",
        chart: "heatmap",
      };
    if (s === "db" || s === "public" || s === "fd")
      return preview(details(s, resource));
    if (s === "replay" && Object.hasOwn(demos, resource))
      return {
        resource,
        description: demos[resource as Demo],
        access: sections.replay,
      };
    throw Error(
      "Specify a provider and its exact resource, or search by query.",
    );
  }
  const result = search(query ?? "", s).filter((x) => x.provider !== "ready");
  if ((!s || s === "public") && query && /correlat/i.test(query))
    result.unshift({
      ...details("public", "compare"),
      id: "correlate",
      title: "Return correlations",
      chart: "heatmap",
    });
  return {
    connections: doctor(),
    other: sections,
    count: result.length,
    offset,
    results: result.slice(offset, offset + 18).map((e) => ({
      source: e.provider,
      resource: e.id,
      title: e.title,
      chart: e.chart,
    })),
    next: offset + 18 < result.length ? offset + 18 : undefined,
  };
}
function options(v: ViewSpec): ChartOptions {
  const { y, select, moving_averages, transform, ...style } = v;
  return {
    ...style,
    y: y?.join(","),
    select: select?.join(","),
    moving: moving_averages?.join(",") || undefined,
    transform: transform === "none" ? undefined : transform,
  };
}
function isReport(base: Base): base is Report {
  return "kind" in base;
}
export function chart(loaded: Loaded, view: ViewSpec = {}): Saved {
  const { base } = loaded;
  const v =
    loaded.quote || (!isReport(base) && base.meta?.quote === true)
      ? { chart: "table" as const }
      : { ...loaded.defaults, ...view };
  const style = options(v);
  if (v.transform === "index" && !v.correlation) style.unit = "index";
  if (v.transform === "drawdown" && !v.title && !isReport(base))
    style.title = base.title + " · Drawdown from the running high";
  if (v.transform === "index" && !v.correlation && !v.title && !isReport(base))
    style.title = base.title + " · Indexed to 100";
  if (v.correlation && v.transform === "return" && !v.title && !isReport(base))
    style.title = "Return correlations · " + (base.y ?? []).join(" · ");
  const report = isReport(base)
    ? !Object.keys(v).length
      ? base
      : replot(base, style)
    : plotted(base, style);
  if (isReport(base) && base.replay) report.replay = true;
  if (report.figure && !v.correlation) {
    const note =
      v.transform === "index"
        ? "Indexed to 100 at the first non-missing observation of each series."
        : v.transform === "drawdown"
          ? "Percent below the highest observed value so far in this window."
          : undefined;
    if (note) {
      const notes = [note, ...report.notes.filter((n) => n !== v.transform)];
      report.figure.table.notes = notes;
      report.notes = notes;
    }
  }
  return { ...loaded, view: v, report };
}
export function change(saved: Saved, edit: z.infer<typeof editSchema>): Saved {
  if (saved.quote || saved.report.figure?.table.meta?.quote === true)
    throw Error("This is a quote. No market records were downloaded.");
  if (!edit.view && !edit.reset) return saved;
  const next = { ...(edit.reset ? {} : saved.view), ...edit.view };
  const measureChanged =
    edit.view?.transform !== undefined ||
    edit.view?.correlation !== undefined ||
    edit.view?.y !== undefined ||
    edit.view?.calc !== undefined ||
    edit.view?.aggregate !== undefined;
  if (measureChanged && !edit.view?.title) delete next.title;
  if (measureChanged && edit.view?.unit === undefined) delete next.unit;
  if (
    edit.view?.correlation &&
    edit.view.transform === undefined &&
    next.transform === "index"
  )
    next.transform = "return";
  if (
    next.correlation &&
    edit.view?.transform &&
    edit.view.correlation === undefined &&
    edit.view.transform !== "return"
  ) {
    delete next.correlation;
    if (!edit.view.chart) delete next.chart;
  }
  if (edit.view?.chart !== "scatter" && edit.view?.chart) delete next.label;
  if (
    next.chart &&
    !["area", "line", "candle", "auto"].includes(next.chart) &&
    !edit.view?.moving_averages
  )
    delete next.moving_averages;
  if (
    edit.view?.chart &&
    edit.view.chart !== "heatmap" &&
    edit.view.chart !== "table" &&
    edit.view.correlation === undefined
  )
    delete next.correlation;
  if (
    edit.view?.transform &&
    edit.view.transform !== "none" &&
    next.chart === "candle" &&
    !edit.view.chart
  )
    next.chart = "line";
  const { base, personal } = saved;
  return chart({ base, personal }, next);
}
export function asTable(base: Base): DataTable {
  if (!isReport(base)) return base;
  return base.figure?.table ?? replot(base, { chart: "table" }).figure!.table;
}
export function inspectRows(saved: Saved, args: z.infer<typeof dataSchema>) {
  const data = asTable(args.original ? saved.base : saved.report);
  const all = columns(data.rows);
  const wanted = args.fields ?? all.slice(0, 14);
  if (wanted.some((k) => !all.includes(k)))
    throw Error("Unknown field. Choose from " + all.slice(0, 40).join(", "));
  const offset = args.offset ?? 0,
    limit = args.limit ?? 12,
    rows: Row[] = [];
  let bytes = 0;
  for (const r of data.rows.slice(offset, offset + limit)) {
    const row = Object.fromEntries(
      wanted.map((k) => [
        k,
        typeof r[k] === "string" && r[k].length > 500
          ? r[k].slice(0, 500) + "…"
          : (r[k] ?? null),
      ]),
    );
    bytes += JSON.stringify(row).length;
    if (bytes > 24000 && rows.length) break;
    rows.push(row);
  }
  const next = offset + rows.length;
  return {
    source: data.source,
    title: data.title,
    units: data.units,
    fields: all.slice(0, 120),
    field_count: all.length,
    observation_count: data.rows.length,
    offset,
    rows,
    next: next < data.rows.length ? next : undefined,
    notes: data.notes?.slice(0, 6),
    reconstructed: !!saved.report.replay,
  };
}
export function summary(report: Report) {
  const data = asTable(report),
    { rows } = data;
  const chosen = data.chart === "table" ? [] : (data.y?.slice(0, 10) ?? []);
  const measures = chosen.map((field) => {
    let min = Infinity,
      max = -Infinity,
      last: number | null = null,
      at: unknown = null,
      n = 0;
    for (const row of rows) {
      const v = numeric(row[field]);
      if (v === null) continue;
      n++;
      min = Math.min(min, v);
      max = Math.max(max, v);
      last = v;
      at = data.x ? row[data.x] : null;
    }
    return {
      field,
      unit: data.units?.[field],
      observations: n,
      min: n ? min : null,
      max: n ? max : null,
      last,
      last_at: at,
    };
  });
  return {
    title: report.question,
    source: report.source,
    reconstructed: !!report.replay,
    chart: report.figure?.view ?? report.kind,
    rows: rows.length,
    x: data.x,
    fields: columns(rows).slice(0, 50),
    measures,
    notes: report.notes.slice(0, 8).map((n) => oneLine(n).slice(0, 300)),
    retrieved_at: data.meta?.retrieved_at,
    partial: !!(data.meta?.partial || data.meta?.truncated),
  };
}
function inputParams(req: ChartRequest) {
  const p: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(req.params ?? {})) {
    if (
      /key|secret|token|auth|password|account_id|license|^__|constructor|prototype/i.test(
        key,
      )
    )
      throw Error(
        "Do not pass credentials, account identifiers, or license settings.",
      );
    p[key] = String(value);
  }
  if (req.symbols) {
    if (p.symbol || p.symbols || p.ticker || p.tickers)
      throw Error("Pass symbols once.");
    p.symbol = req.symbols.join(",");
  }
  return p;
}
export async function loadChart(
  req: ChartRequest,
  signal?: AbortSignal,
  budget?: Budget,
): Promise<Loaded> {
  signal?.throwIfAborted();
  const { source: s, resource, question, rows } = req;
  if (s !== "inline" && rows) throw Error("Only inline accepts rows.");
  if (s !== "history" && question)
    throw Error(
      "Use a title in view for this source. The question field is for history.",
    );
  if (s === "story") return loadStory(req, signal, budget);
  if ((req.max_pages ?? 0) > 24)
    throw Error("Choose up to 24 pages per request for general datasets.");
  if (s === "history" || s === "replay" || s === "inline") {
    if (
      req.symbols ||
      req.params ||
      req.limit ||
      req.max_pages ||
      (req.personal && s !== "inline")
    )
      throw Error("Use provider parameters only for public, db or fd.");
    if (s === "replay") {
      if (!resource || !Object.hasOwn(demos, resource))
        throw Error(
          "Choose the explicit example ipo, guidance, banks, fair or hedges.",
        );
      return { base: replay(resource as Demo) };
    }
    if (resource) throw Error("Omit resource for inline or history.");
    if (s === "inline") {
      if (!rows) throw Error("Provide observations in rows.");
      if (
        rows.some((row) =>
          Object.keys(row).some((k) =>
            /^(?:__proto__|prototype|constructor)$/.test(k),
          ),
        )
      )
        throw Error("Reserved field name.");
      const clean = parseTable(JSON.stringify(rows), "json");
      if (clean.length && columns(clean).length > 128)
        throw Error("Select at most 128 columns.");
      return {
        personal: req.personal,
        base: {
          source: "Supplied observations",
          title: "Supplied data",
          rows: clean,
          x:
            columns(clean).length === 2 && Object.hasOwn(clean[0], "row")
              ? "row"
              : undefined,
        },
      };
    }
    if (!question)
      throw Error(
        "Give a specific financial measure, tickers and time period.",
      );
    const detected = parseQuestion(question);
    if (detected.demo)
      throw Error(
        "For current data select a provider. Only use replay when the user wants a reconstructed example.",
      );
    if (
      detected.metric === "price" &&
      !/\b(prices?|close|performance|stock chart)\b/i.test(question)
    )
      throw Error(
        "Name the measure. Choose a market data resource for prices or a supported filing metric.",
      );
    return { base: await answer(question, {}, signal) };
  }
  if (!resource)
    throw Error("Specify a resource. Search tape_catalog for the right one.");
  const correlate = s === "public" && resource === "correlate";
  const item = details(s, correlate ? "compare" : resource);
  const personal = s === "public" && PUBLIC_ACCOUNT.has(item.id);
  if (req.personal && !personal)
    throw Error(
      "Use personal only for private inline data or personal account resources.",
    );
  if (personal && !req.personal)
    throw Error(
      "Personal account data requires the user's explicit request and personal=true.",
    );
  const p = inputParams(req);
  const comparison = s === "public" && item.id === "compare";
  let defaults: ViewSpec | undefined;
  if (comparison) {
    if (p.basis && p.basis !== "close" && p.basis !== "index")
      throw Error(
        "Use close for original prices or index for a comparison starting at 100.",
      );
    p.basis = "close";
    defaults =
      correlate || req.view?.correlation
        ? { correlation: true, transform: "return" }
        : { transform: "index" };
    if (
      !correlate &&
      (req.view?.transform !== undefined ||
        req.view?.chart === "table" ||
        req.params?.basis === "close")
    )
      defaults = undefined;
  }
  if (s === "public" && (item.id === "bars" || comparison)) {
    if (!p.start && !p.period) p.period = comparison ? "1Y" : "3M";
    p.aggregation ??= "1D";
  }
  const endpoint = s === "fd" ? providers.fd.describe(item.id) : undefined;
  const maxPages = req.max_pages ?? (s === "public" ? 6 : 1);
  const isPaid = endpoint && endpoint.cost > 0;
  const needsKey = endpoint && endpoint.auth !== "none";
  if (needsKey && !connected("fd"))
    throw Error(
      "This resource requires Financial Datasets access. No key is configured. No credits used. SEC history and free catalog lists are available.",
    );
  if (isPaid && !budget) {
    // Use the adapter's own validation path without sending an HTTP request.
    try {
      await providers.fd.load({
        resource: item.id,
        params: p,
        run: false,
        limit: req.limit ?? 100,
        maxPages,
        signal,
      });
    } catch (err) {
      if (!String(err).includes("Add --run")) throw err;
    }
    const calls = endpoint.cost * (endpoint.paged ? maxPages : 1);
    return {
      quote: req,
      base: {
        title: "Estimate · " + item.title,
        source: "Financial Datasets",
        chart: "table",
        rows: [
          {
            resource: item.id,
            request_units: calls,
            build_ceiling_usd: calls * providers.fd.buildUsd,
          },
        ],
        notes: [
          "Build list-price ceiling. No data was requested. Account pricing may differ.",
        ],
        meta: { quote: true },
      },
    };
  }
  if (s === "db" && item.group === "Reference (licensed)" && budget) {
    if (!budget.license_confirmed)
      throw Error(
        "Databento reference data has no quote. Confirm the applicable license before requesting it.",
      );
    p.license = "confirmed";
  }
  const providerReq: ProviderRequest = {
    resource: item.id,
    params: p,
    run: s !== "db" || !!budget,
    limit:
      req.limit ??
      (s === "public" && (comparison || item.id === "bars") ? 400 : 100),
    maxPages,
    maxCost: budget?.max_cost_usd,
    signal,
  };
  const load = () => providers[s].load(providerReq);
  const table =
    s === "fd" && !needsKey ? await load() : await withAuth(s, load);
  if (!table.rows.length)
    throw Error("No matching rows. " + (table.notes?.join(" ") ?? ""));
  if (table.meta?.quote === true) return { base: table, quote: req };

  return { base: table, defaults, personal };
}

async function loadStory(
  req: ChartRequest,
  signal?: AbortSignal,
  budget?: Budget,
): Promise<Loaded> {
  if (!req.resource || !Object.hasOwn(stories, req.resource))
    throw Error("Choose ipo, guidance, banks, fair or hedges.");
  const kind = req.resource as Demo;
  const p = inputParams(req);
  if (
    req.limit ||
    req.personal ||
    Object.keys(req.params ?? {}).some((k) => !["since", "until"].includes(k))
  )
    throw Error(
      "Stories accept only symbols, since and until years, and a page cap.",
    );
  const ticker = req.symbols?.[0]?.toUpperCase();
  if (kind === "banks" && ticker)
    throw Error("The bank comparison uses GS, MS and JPM. Omit symbols.");
  if (!["ipo", "banks"].includes(kind) && !ticker)
    throw Error("Choose a single company for this story.");
  if (
    (req.symbols?.length ?? 0) > 1 ||
    (ticker && !/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker))
  )
    throw Error("Choose one valid ticker.");
  const plan = parseQuestion(kind, {
    live: true,
    ticker,
    since: p.since === undefined ? undefined : Number(p.since),
    until: p.until === undefined ? undefined : Number(p.until),
  });
  if (!plan.demo) throw Error("Unknown story.");
  const { since, until } = plan;
  const minimum = storyPlan(kind, since, until, ticker).pages;
  const maxPages = req.max_pages ?? minimum;
  if (maxPages < minimum)
    throw Error(
      `Allow at least ${minimum} pages or narrow the requested period.`,
    );
  const perPage = Math.max(
    ...stories[kind].map((id) => providers.fd.describe(id).cost),
  );
  const price = Number((maxPages * perPage * providers.fd.buildUsd).toFixed(2));
  const subject =
    kind === "banks" ? "GS, MS and JPM" : (ticker ?? "All US IPOs");
  const title = `${subject} · ${kind === "ipo" ? "IPO valuation" : kind === "fair" ? "fair value" : kind === "banks" ? "equities trading revenue" : kind === "guidance" ? "revenue guidance and results" : "derivative notionals"} · ${since === until ? since : since + "–" + until}`;
  if (!budget) {
    const configured = connected("fd");
    return {
      quote: configured
        ? { ...req, max_pages: maxPages, params: { since, until } }
        : undefined,
      base: {
        title: "Estimate · " + title,
        source: "Financial Datasets",
        chart: "table",
        rows: [
          {
            resource: kind,
            subject,
            since,
            until,
            max_pages: maxPages,
            build_ceiling_usd: price,
            configured,
          },
        ],
        meta: { quote: true },
        notes: [
          configured
            ? "Estimate only. No provider data requested."
            : "No Financial Datasets key configured. Estimate only. No provider data requested.",
          "Build list price at the highest per-page rate in this query. Your plan may differ.",
          "Incomplete pagination stops the chart. Pages already fetched may be billed.",
        ],
      },
    };
  }
  if (price > budget.max_cost_usd + 1e-9)
    throw Error(
      "The estimated maximum exceeds the approved spend. No request sent.",
    );
  const result = await withAuth("fd", () =>
    answer(kind, { live: true, since, until, ticker, maxPages }, signal),
  );
  return { base: { ...result, question: title } };
}
