import { afterEach, beforeEach, expect, test } from "bun:test";
import { catalog, describe, load } from "../src/financial";

// Every response here is synthetic. No test reaches the network.
type Call = { url: URL; init: RequestInit; body: any };
const originalFetch = globalThis.fetch;
const originalKey = process.env.FINANCIAL_DATASETS_API_KEY;
const origin = "https://api.financialdatasets.ai";
let calls: Call[] = [];

function serve(...replies: (unknown | Response)[]) {
  globalThis.fetch = (async (input: URL, init: RequestInit) => {
    const reply = replies[calls.length];
    calls.push({
      url: new URL(input),
      init,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (reply === undefined) throw new Error("unexpected request");
    return reply instanceof Response ? reply : Response.json(reply);
  }) as unknown as typeof fetch;
}
const get = (
  resource: string,
  params: Record<string, string> = {},
  extra: Partial<Parameters<typeof load>[0]> = {},
) => load({ resource, params, limit: 100, run: true, ...extra });
const header = (i = 0) =>
  (calls[i].init.headers as Record<string, string>)["X-API-KEY"];
const next = (path: string, cursor = "abc") =>
  `${origin}${path}?cursor=${cursor}`;

beforeEach(() => {
  calls = [];
  process.env.FINANCIAL_DATASETS_API_KEY = "test-key";
  serve();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) delete process.env.FINANCIAL_DATASETS_API_KEY;
  else process.env.FINANCIAL_DATASETS_API_KEY = originalKey;
});

test("catalogs only read endpoints on fixed paths", () => {
  expect(catalog.length).toBe(135);
  expect(new Set(catalog.map((e) => e.id)).size).toBe(catalog.length);
  const charts =
    /^(line|bar|area|candle|scatter|histogram|heatmap|rank|table|stack)$/;
  for (const entry of catalog) {
    const e = describe(entry.id);
    expect(e.path).toMatch(/^\/[a-z0-9/-]+$/);
    expect(e.path).not.toMatch(/agent|checkout|feedback|webhook|x402|billing/);
    expect(entry.example).toStartWith(`tape fd ${entry.id}`);
    expect(entry.example).toEndWith(" --run");
    expect(entry.chart).toMatch(charts);
    expect(entry.title && entry.group && entry.description).toBeTruthy();
    expect(Object.keys(e.params)).not.toContain("cursor");
  }
  expect(
    catalog.filter((e) => describe(e.id).method === "POST").map((e) => e.id),
  ).toEqual([
    "search",
    "financials/search/line-items",
    "financials/search/screener",
  ]);
});

test("resolves aliases and unique short names", () => {
  expect(describe("income").id).toBe("financials/income-statements");
  expect(describe("/Derivatives/").id).toBe("financials/derivatives");
  expect(describe("prices").id).toBe("prices");
  expect(() => describe("tickers")).toThrow("Try");
  for (const bad of ["agent/signup", "https://example.com", "../x", ""])
    expect(() => describe(bad)).toThrow("Unknown");
});

test("requires --run, a key and an affordable ceiling before any request", async () => {
  await expect(
    get("kpi/metrics", { symbol: "DAL" }, { run: false, maxPages: 2 }),
  ).rejects.toThrow("up to 16 metered requests");
  await expect(
    get("kpi/metrics", { symbol: "DAL" }, { maxCost: 0.1 }),
  ).rejects.toThrow("$0.16");
  delete process.env.FINANCIAL_DATASETS_API_KEY;
  await expect(get("prices/snapshot", { symbol: "NVDA" })).rejects.toThrow(
    "FINANCIAL_DATASETS_API_KEY",
  );
  expect(calls).toHaveLength(0);
});

test("rejects bad input before any request", async () => {
  const cases: [string, Record<string, string>, string][] = [
    ["income", { symbol: "NVDA", period: "weekly" }, "period must be"],
    ["income", {}, "one of ticker, cik, isin"],
    ["income", { symbol: "NVDA", ticker: "AMD" }, "Conflicting"],
    ["income", { symbol: "NVDA", url: "https://x.test" }, "no parameter"],
    ["income", { symbol: "NVDA", start: "2025-02-30" }, "YYYY-MM-DD"],
    ["income", { symbol: "NVDA", start: "2025", end: "2024" }, "start date"],
    ["income", { symbol: "NVDA", fields: "revnue" }, 'no field "revnue"'],
    ["income", { symbol: "NVDA/../x" }, "valid ticker"],
    ["etf", { symbol: "SPY", holding: "AAPL" }, "exactly one"],
    ["prices", { symbol: "NVDA" }, "requires start_date"],
    ["macro/gdp", {}, "macro/gdp/series"],
    ["macro/gdp", { series: "real_gdp", symbol: "A" }, "does not take a sym"],
    ["company/facts", { symbol: "A", start: "2024" }, "date range"],
    ["screener", { filters: "revenue>lots" }, "needs a number"],
    ["screener", { filters: "nonsense" }, "Cannot read filter"],
    ["filings/items/requests", { request_id: "../../agent" }, "UUID"],
  ];
  for (const [resource, params, message] of cases)
    await expect(get(resource, params)).rejects.toThrow(message);
  await expect(get("news", {}, { limit: 0 })).rejects.toThrow("--limit");
  await expect(get("news", {}, { maxPages: 0 })).rejects.toThrow("--max-pages");
  expect(calls).toHaveLength(0);
});

test("maps symbol, period and dates, then orders rows by date", async () => {
  serve({
    income_statements: [
      {
        ticker: "NVDA",
        report_period: "2025-04-27",
        currency: "USD",
        revenue: 3,
        net_income: 2,
      },
      {
        ticker: "NVDA",
        report_period: "2025-01-26",
        currency: "USD",
        revenue: 1,
        net_income: null,
      },
    ],
  });
  const table = await get("income", {
    symbol: "nvda",
    period: "quarterly",
    start: "2025",
    end: "2025-06",
  });
  expect(calls[0].url.origin + calls[0].url.pathname).toBe(
    origin + "/financials/income-statements",
  );
  expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({
    ticker: "NVDA",
    period: "quarterly",
    report_period_gte: "2025-01-01",
    report_period_lte: "2025-06-30",
    limit: "100",
  });
  expect(header()).toBe("test-key");
  expect(calls[0].url.href).not.toContain("test-key");
  expect(table).toMatchObject({
    x: "report_period",
    y: ["revenue", "net_income"],
    chart: "bar",
    units: { revenue: "USD", net_income: "USD" },
    meta: { pages: 1, records: 2, partial: false },
  });
  expect(table.rows.map((r) => r.report_period)).toEqual([
    "2025-01-26",
    "2025-04-27",
  ]);
  expect(Object.keys(table.rows[0]).slice(0, 4)).toEqual([
    "ticker",
    "report_period",
    "revenue",
    "net_income",
  ]);
});

test("stops at one page by default and flags the partial result", async () => {
  const path = "/macro/interest-rates";
  serve({
    interest_rates: [{ bank: "FED", date: "2026-01-02", rate: 3.6 }],
    next_page_url: next(path),
  });
  const table = await get("rates", { bank: "FED" });
  expect(calls).toHaveLength(1);
  expect(table.meta).toMatchObject({ partial: true, next_cursor: "abc" });
  expect(table.notes![0]).toStartWith("PARTIAL: stopped after 1");
  expect(calls[0].url.searchParams.has("limit")).toBeFalse();
});

test("follows cursors up to --max-pages and resumes from one", async () => {
  const path = "/macro/interest-rates";
  const page = (date: string, cursor?: string) => ({
    interest_rates: [{ bank: "FED", date, rate: 3.6 }],
    ...(cursor ? { next_page_url: next(path, cursor) } : {}),
  });
  serve(page("2026-01-03", "a"), page("2026-01-02", "b"), page("2026-01-01"));
  const table = await get("rates", { bank: "FED" }, { maxPages: 5 });
  expect(calls.map((c) => c.url.search)).toEqual([
    "?bank=FED",
    "?cursor=a",
    "?cursor=b",
  ]);
  expect(table.meta).toMatchObject({ pages: 3, records: 3, partial: false });
  calls = [];
  serve(page("2026-01-01"));
  await get("rates", { cursor: "b" });
  expect(calls[0].url.search).toBe("?cursor=b");
});

test("never sends the key to an untrusted pagination link", async () => {
  for (const link of [
    "https://evil.test/news?cursor=a",
    "http://api.financialdatasets.ai/news?cursor=a",
    origin + "/agent/checkout-link?cursor=a",
    origin + "/news",
  ]) {
    calls = [];
    serve({ news: [], next_page_url: link }, { news: [] });
    await expect(get("news", {}, { maxPages: 3 })).rejects.toThrow(
      "pagination link",
    );
    expect(calls).toHaveLength(1);
  }
  calls = [];
  const loop = { news: [{ title: "a" }], next_page_url: next("/news") };
  serve(loop, loop, loop);
  await expect(get("news", {}, { maxPages: 9 })).rejects.toThrow("repeated");
  expect(calls).toHaveLength(2);
});

test("follows only a trailing-slash redirect", async () => {
  const redirect = (location: string) =>
    new Response(null, { status: 307, headers: { location } });
  serve(redirect(origin + "/news/?ticker=NVDA&limit=10"), { news: [] });
  await get("news", { symbol: "NVDA" });
  expect(calls[1].url.href).toBe(origin + "/news/?ticker=NVDA&limit=10");
  for (const bad of ["https://evil.test/news/", "/agent/signup"]) {
    calls = [];
    serve(redirect(bad), { news: [] });
    await expect(get("news")).rejects.toThrow("redirect");
    expect(calls).toHaveLength(1);
  }
});

test("calls free lists without a key", async () => {
  serve({ resource: "prices", tickers: ["AAPL", "MSFT", "NVDA"] });
  const table = await get("prices/tickers", {}, { limit: 2, maxCost: 0 });
  expect(header()).toBeUndefined();
  expect(table.rows).toEqual([{ value: "AAPL" }, { value: "MSFT" }]);
  expect(table.notes![0]).toStartWith("PARTIAL: kept 2 of 3");
  expect(table.chart).toBe("table");
});

test("caps provider limits by scope", async () => {
  serve({ earnings: [] }, { earnings: [] }, { news: [] });
  const table = await get("earnings", { symbol: "NVDA" });
  await get("earnings");
  await get("news");
  expect(calls.map((c) => c.url.searchParams.get("limit"))).toEqual([
    "40",
    "100",
    "10",
  ]);
  expect(table.rows).toEqual([]);
  expect(table.notes).toContain("No data matched this query.");
});

test("sorts a whole-market snapshot before trimming it", async () => {
  serve({
    snapshots: [
      { ticker: "A", price: 1, day_change_percent: -2 },
      { ticker: "B", price: 1, day_change_percent: 9 },
      { ticker: "C", price: 1, day_change_percent: 4 },
    ],
  });
  const table = await get(
    "market",
    { sort: "-day_change_percent" },
    { limit: 2 },
  );
  expect(table.rows.map((r) => r.ticker)).toEqual(["B", "C"]);
  expect(table).toMatchObject({ x: "ticker", chart: "rank" });
});

test("flattens nested values and keeps list counts", async () => {
  serve({
    earnings: [
      {
        ticker: "NVDA",
        filing_date: "2025-05-28",
        currency: "USD",
        signals: [{ type: "beat" }, { type: "raise" }],
        quarterly: { revenue: 44, net_income: 18 },
        annual: null,
      },
    ],
  });
  const table = await get("earnings", { symbol: "NVDA" });
  expect(table.rows[0]).toMatchObject({
    "quarterly.revenue": 44,
    signals: "2 items",
  });
  expect(table.rows[0]).not.toHaveProperty("annual");
  expect(table.y).toEqual(["quarterly.revenue", "quarterly.net_income"]);
  expect(table.notes!.join()).toContain("path=signals");
});

test("selects a nested list by path without losing its parents", async () => {
  const reply = {
    institutional_holdings: [
      {
        ticker: "AAPL",
        filer_name: "Fund",
        shares: 10,
        subsidiaries: [{ row_num: 1, shares: 4, other_managers: ["1", "2"] }],
      },
    ],
  };
  serve(reply, reply);
  const table = await get("13f", { symbol: "AAPL", path: "subsidiaries" });
  expect(table.rows[0]).toMatchObject({
    filer_name: "Fund",
    shares: 10,
    "subsidiaries.shares": 4,
    other_managers: "1; 2",
  });
  await expect(get("13f", { symbol: "AAPL", path: "nope" })).rejects.toThrow(
    "Try subsidiaries",
  );
});

const segments = (rows: [string, [string, number][]][]) => ({
  segmented_financials: rows.map(([report_period, items]) => ({
    ticker: "AAPL",
    report_period,
    currency: "USD",
    revenue: {
      product: items.map(([label, value]) => ({ label, value })),
      segment: [],
    },
  })),
});

test("pivots segments into chart series and keeps conflicts unpivoted", async () => {
  const rows: [string, [string, number][]][] = [
    [
      "2025-09-27",
      [
        ["iPhone", 5],
        ["Mac", 2],
      ],
    ],
    ["2024-09-28", [["iPhone", 4]]],
  ];
  serve(
    segments(rows),
    segments(rows),
    segments([
      [
        "2025-09-27",
        [
          ["A", 1],
          ["A", 2],
        ],
      ],
    ]),
  );
  const long = await get("segments", { symbol: "AAPL" });
  expect(long.chart).toBe("table");
  expect(long.rows[0]).toMatchObject({
    metric: "revenue",
    dimension: "product",
  });
  const params = { symbol: "AAPL", path: "revenue.product", pivot: "label" };
  const wide = await get("segments", params);
  expect(wide).toMatchObject({
    x: "report_period",
    y: ["iPhone", "Mac"],
    chart: "stack",
    units: { iPhone: "USD", Mac: "USD" },
    rows: [
      { report_period: "2024-09-28", iPhone: 4, Mac: null },
      { report_period: "2025-09-27", iPhone: 5, Mac: 2 },
    ],
  });
  const conflict = await get("segments", params);
  expect(conflict.rows).toHaveLength(2);
  expect(conflict.chart).toBe("table");
  expect(conflict.notes!.join()).toContain("NOT PIVOTED");
});

test("unrolls disclosure tables and filters them", async () => {
  const line = (label: string, value: number, unit = "USD") => ({
    label,
    standard_label: label,
    value,
    unit,
  });
  const reply = {
    derivatives: [
      {
        ticker: "KO",
        report_period: "2025-12-31",
        tables: [
          {
            name: "Hedges",
            line_items: [line("Expected gain", 5)],
            rows: [
              { name: "Currency", line_items: [line("Notional", 9760)] },
              { name: "Oil", line_items: [line("Notional", 27, "bbl")] },
            ],
          },
        ],
      },
    ],
  };
  serve(reply, reply, reply);
  const all = await get("derivatives", { symbol: "KO" });
  expect(all.rows.map((r) => [r.table, r.row, r.value])).toEqual([
    ["Hedges", null, 5],
    ["Hedges", "Currency", 9760],
    ["Hedges", "Oil", 27],
  ]);
  const some = await get("derivatives", {
    symbol: "KO",
    where: "standard_label:notional;value>=100",
    fields: "row,value",
  });
  expect(some.rows).toEqual([{ row: "Currency", value: 9760 }]);
  expect(some.units).toEqual({ value: "USD" });
  await expect(
    get("derivatives", { symbol: "KO", where: "unit:EUR" }),
  ).rejects.toThrow("USD | bbl");
});

test("walks as-reported trees and joins full statements", async () => {
  serve(
    {
      income_statements: [
        {
          report_period: "2025-09-27",
          line_items: [
            {
              label: "Sales",
              value: 9,
              children: [{ label: "Products", value: 7, children: [] }],
            },
          ],
        },
      ],
    },
    {
      financials: {
        income_statements: [
          {
            ticker: "A",
            report_period: "2025-12-31",
            period: "annual",
            revenue: 9,
            net_income: 3,
          },
        ],
        balance_sheets: [
          {
            ticker: "A",
            report_period: "2025-12-31",
            period: "annual",
            total_assets: 20,
          },
        ],
        cash_flow_statements: [
          {
            ticker: "A",
            report_period: "2025-12-31",
            period: "annual",
            net_income: 4,
          },
        ],
      },
    },
  );
  const tree = await get("financials/income-statements/as-reported", {
    symbol: "AAPL",
  });
  expect(tree.rows.map((r) => [r.depth, r.parent, r.label])).toEqual([
    [0, null, "Sales"],
    [1, "Sales", "Products"],
  ]);
  const joined = await get("statements", { symbol: "A" });
  expect(joined.rows).toHaveLength(1);
  expect(joined.rows[0]).toMatchObject({
    revenue: 9,
    net_income: 3,
    total_assets: 20,
    "cash_flow_statements.net_income": 4,
  });
});

test("charts yields by date and as a curve", async () => {
  const day = {
    date: "2026-12-29",
    "1_5_month": 3.9,
    "2_year": 4,
    "10_year": 4.2,
    "30_year": null,
  };
  serve({ yield_curve: [day] }, { yield_curve: day });
  const history = await get("yields");
  expect(history.y).toEqual(["2_year", "10_year"]);
  const curve = await get("macro/yield-curve/snapshot");
  expect(curve).toMatchObject({ x: "tenor", y: ["yield"], chart: "line" });
  expect(curve.rows[0]).toMatchObject({
    tenor: "1.5 month",
    years: 0.125,
    yield: 3.9,
  });
});

test("orders fiscal periods and keeps mixed KPIs in a table", async () => {
  const kpi = (period: string, value: number, metric_name = "load_factor") => ({
    ticker: "DAL",
    metric_name,
    period,
    value,
    unit: "%",
  });
  serve(
    { kpi_metrics: [kpi("Q1 2026", 3), kpi("Q4 2025", 2), kpi("Q3 2025", 1)] },
    { kpi_metrics: [kpi("Q1 2026", 3), kpi("Q1 2026", 9, "yield")] },
  );
  const one = await get("kpi", { symbol: "DAL", metric_name: "load_factor" });
  expect(one.rows.map((r) => r.value)).toEqual([1, 2, 3]);
  expect(one).toMatchObject({ chart: "line", units: { value: "%" } });
  expect(calls[0].url.searchParams.get("limit")).toBe("50");
  const many = await get("kpi", { symbol: "DAL" });
  expect(many.chart).toBe("table");
  expect(many.notes!.join()).toContain("pivot=");
});

test("builds the POST bodies", async () => {
  serve(
    { results: [{ ticker: "NVDA", market_cap: 4e12 }] },
    { search_results: [] },
    { results: [] },
  );
  const screen = await get(
    "screener",
    {
      filters:
        "market_cap>=1e12;sector=Technology;industry in Software|Semiconductors",
      order_by: "market_cap:desc",
      as_of: "2024-06-28",
    },
    { limit: 5 },
  );
  expect(calls[0].init.method).toBe("POST");
  expect(calls[0].url.search).toBe("");
  expect(calls[0].body).toEqual({
    filters: [
      { field: "market_cap", operator: "gte", value: 1e12 },
      { field: "sector", operator: "eq", value: "Technology" },
      {
        field: "industry",
        operator: "in",
        value: ["Software", "Semiconductors"],
      },
    ],
    limit: 5,
    order_by: { field: "market_cap", direction: "desc" },
    as_of: "2024-06-28",
  });
  expect(screen).toMatchObject({
    x: "ticker",
    y: ["market_cap"],
    chart: "rank",
  });
  await get(
    "line-items",
    { symbol: "aapl,MSFT", line_items: "revenue, net_income" },
    { limit: 3 },
  );
  expect(calls[1].body).toEqual({
    tickers: ["AAPL", "MSFT"],
    line_items: ["revenue", "net_income"],
    period: "annual",
    limit: 3,
  });
  await get("search", {
    query: "clawback policy",
    symbol: "AAPL",
    start: "2025",
  });
  expect(calls[2].body).toEqual({
    query: "clawback policy",
    limit: 100,
    filters: {
      identifiers: { ticker: ["AAPL"] },
      date: { after: "2025-01-01" },
    },
  });
});

test("repeats list parameters and reports a filing still in preparation", async () => {
  const id = "1c2f0a4e-0000-4000-8000-000000000000";
  serve(
    Response.json({ status: "processing", request_id: id }, { status: 202 }),
    {
      ticker: "AAPL",
      items: [{ number: "Item-1A", text: "Line one\nLine\u001b[31m two" }],
    },
  );
  const wait = await get("filings/items", {
    symbol: "AAPL",
    filing_type: "10-k",
    year: "2025",
    item: "Item-1A,Item-7",
  });
  expect(calls[0].url.searchParams.getAll("item")).toEqual([
    "Item-1A",
    "Item-7",
  ]);
  expect(calls[0].url.searchParams.get("filing_type")).toBe("10-K");
  expect(wait.meta).toMatchObject({ status: "processing", partial: true });
  expect(wait.notes!.join()).toContain(id);
  const ready = await get("filings/items/requests", { request_id: id });
  expect(calls[1].url.pathname).toBe("/filings/items/requests/" + id);
  expect(ready.rows[0].text).toBe("Line one\nLine [31m two");
});

test("reports provider errors without the key and drops partial pages", async () => {
  serve(
    Response.json(
      { error: "Bad", message: "Key test-key failed" },
      { status: 400 },
    ),
  );
  await expect(get("news")).rejects.toThrow("HTTP 400. Key [key] failed");
  calls = [];
  serve(Response.json({ accepts: ["x402"] }, { status: 402 }));
  await expect(get("news")).rejects.toThrow("never makes payments");
  calls = [];
  serve(
    { news: [{ title: "a" }], next_page_url: next("/news") },
    new Response("", { status: 500 }),
  );
  await expect(get("news", {}, { maxPages: 2 })).rejects.toThrow(
    "1 earlier page was discarded",
  );
  calls = [];
  serve({ other: [] });
  await expect(get("news")).rejects.toThrow("news is missing");
  calls = [];
  serve(new Response("<html>"));
  await expect(get("news")).rejects.toThrow("not JSON");
  const stop = new AbortController();
  stop.abort(new Error("stopped"));
  calls = [];
  await expect(get("news", {}, { signal: stop.signal })).rejects.toThrow(
    "stopped",
  );
  expect(calls).toHaveLength(0);
});
