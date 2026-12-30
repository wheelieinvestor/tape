import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { dataset, ipos } from "../src/datasets";

const originalKey = process.env.FINANCIAL_DATASETS_API_KEY;
const sampleKey = "fake-key-for-adapter-tests";
const origin = "https://api.financialdatasets.ai";
const requests: URL[] = [];
const queue: (object | Response)[] = [];
function stubFetch() {
  const network: {
    fetch: (...args: Parameters<typeof fetch>) => Promise<Response>;
  } = globalThis;
  return spyOn(network, "fetch").mockImplementation(async (input, init) => {
    requests.push(
      new URL(input instanceof Request ? input.url : String(input)),
    );
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("X-API-KEY")).toBe(sampleKey);
    const item = queue.shift();
    if (!item) throw new Error("Unexpected request");
    return item instanceof Response ? item : Response.json(item);
  });
}
let fetchMock: ReturnType<typeof stubFetch>;
beforeEach(() => {
  requests.length = queue.length = 0;
  process.env.FINANCIAL_DATASETS_API_KEY = sampleKey;
  fetchMock = stubFetch();
});
afterEach(() => {
  fetchMock.mockRestore();
  if (originalKey === undefined) delete process.env.FINANCIAL_DATASETS_API_KEY;
  else process.env.FINANCIAL_DATASETS_API_KEY = originalKey;
});

const range = { since: 2025, until: 2025, ticker: "NVDA" };
const next = `${origin}/ipos/valuations?cursor=opaque%2Btoken`;
const ipoRow = {
  ticker: "TEST",
  company_name: "Sample Co",
  filing_date: "2025-02-04",
  valuation: 100,
  offering_price: 4,
  shares_outstanding: 200,
  ordinary_shares_per_ads: 8,
};

test("IPO pagination preserves opaque cursors and normalized ADS valuations", async () => {
  queue.push(
    {
      valuations: [
        { ...ipoRow, step_up: 1.5, last_private_round: { date: "2024-09" } },
      ],
      next_page_url: next,
    },
    {
      valuations: [
        {
          ...ipoRow,
          ticker: null,
          filing_date: "2025-01-15",
          last_private_round: null,
          step_up: null,
        },
      ],
    },
  );
  const result = await ipos({ since: 2025, until: 2025, maxPages: 2 });
  expect(requests.map((r) => r.origin)).toEqual([origin, origin]);
  expect(requests[0].searchParams.get("filing_date_gte")).toBe("2025-01-01");
  expect(requests[0].searchParams.has("ticker")).toBe(false);
  expect(requests[1].href).toBe(next);
  expect(result).toEqual([
    {
      date: "2025-01-15",
      name: "Sample Co",
      ticker: "",
      value: 100,
      price: 4,
      stepUp: null,
      roundDate: null,
    },
    {
      date: "2025-02-04",
      name: "Sample Co",
      ticker: "TEST",
      value: 100,
      price: 4,
      stepUp: 1.5,
      roundDate: "2024-09",
    },
  ]);
});

test("never send the key off-origin, between endpoints, or into a pagination loop", async () => {
  for (const link of [
    "https://example.org/ipos/valuations?cursor=a",
    origin + "/news?cursor=a",
    "http://api.financialdatasets.ai/ipos/valuations?cursor=a",
    origin + "/ipos/valuations?api-key=bad",
  ]) {
    queue.push({ valuations: [ipoRow], next_page_url: link });
    await expect(ipos(range)).rejects.toThrow("pagination link");
  }
  queue.push(...Array(2).fill({ valuations: [ipoRow], next_page_url: next }));
  await expect(ipos(range)).rejects.toThrow("Repeated");
  expect(requests).toHaveLength(6);
  expect(
    requests.every(
      (r) => r.origin === origin && r.pathname === "/ipos/valuations",
    ),
  ).toBe(true);
});

test("refuse excessive budgets, unbounded market requests and cancellation before I/O", async () => {
  await expect(ipos({ since: 2010, until: 2026 })).rejects.toThrow(
    "--max-pages",
  );
  await expect(
    ipos({ since: 2010, until: 2026, maxPages: 200 }),
  ).rejects.toThrow("287");
  await expect(ipos({ ...range, maxPages: NaN })).rejects.toThrow(
    "--max-pages",
  );
  await expect(
    dataset({ ...range, kind: "banks", since: 2010 }),
  ).rejects.toThrow("21");
  await expect(
    ipos({ ...range, signal: AbortSignal.abort() }),
  ).rejects.toThrow();
  delete process.env.FINANCIAL_DATASETS_API_KEY;
  await expect(ipos(range)).rejects.toThrow("FINANCIAL_DATASETS_API_KEY");
  expect(requests).toHaveLength(0);
});

test("truncation and malformed responses fail instead of producing a chart", async () => {
  queue.push(
    { valuations: [ipoRow], next_page_url: next },
    { valuations: [{ ...ipoRow, valuation: null }] },
    { valuations: [{ ...ipoRow, filing_date: "2025-02-31" }] },
    { bad: [] },
  );
  await expect(ipos({ ...range, maxPages: 1 })).rejects.toThrow("Stopped");
  for (let i = 0; i < 3; i++)
    await expect(ipos(range)).rejects.toThrow("Unexpected");
  expect(requests).toHaveLength(4);
});

test("payment errors never echo server payload or retry", async () => {
  queue.push(new Response(sampleKey, { status: 402 }));
  await expect(ipos(range)).rejects.toThrow(
    /^Financial Datasets HTTP 402\. This dataset requires a paid plan\.$/,
  );
  expect(requests).toHaveLength(1);
});

test("guidance uses latest pre-close company guidance, fiscal dates and the upcoming open quarter", async () => {
  const guide = {
    metric_name: "revenue",
    period_type: "quarterly",
    period: "Q4 2025",
    unit: "dollars",
    basis: "gaap",
    filing_date: "2024-11-10",
    low: 90,
    high: 110,
  };
  const statement = { period: "quarterly", currency: "USD" };
  queue.push(
    {
      kpi_guidance: [
        guide,
        { ...guide, filing_date: "2025-01-15", low: 95, high: 105 },
        { ...guide, filing_date: "2025-01-25", low: 108, high: 108 },
        { ...guide, filing_date: "2025-01-23", basis: "adjusted" },
        { ...guide, filing_date: "2025-01-23", segment: "Gaming" },
        {
          ...guide,
          period: "Q1 2026",
          filing_date: "2025-03-01",
          low: 100,
          high: 120,
        },
        {
          ...guide,
          period: "Q2 2026",
          filing_date: "2025-05-01",
          low: 110,
          high: 120,
        },
        {
          ...guide,
          period: "Q3 2026",
          filing_date: "2025-08-01",
          point_estimate: 100,
          low: null,
          high: null,
          raw_text: "$100, plus or minus 3%",
        },
        {
          ...guide,
          period: "Q4 2026",
          filing_date: "2025-11-01",
          low: 120,
          high: 130,
        },
      ],
    },
    {
      income_statements: [
        {
          ...statement,
          fiscal_period: "2025-Q4",
          report_period: "2025-01-25",
          revenue: 108,
        },
        {
          ...statement,
          fiscal_period: "2026-Q1",
          report_period: "2025-04-25",
          revenue: 100,
        },
        {
          ...statement,
          fiscal_period: "2026-Q2",
          report_period: "2025-07-25",
          revenue: 99,
        },
        {
          ...statement,
          fiscal_period: "2026-Q3",
          report_period: "2025-10-25",
          revenue: 103,
        },
      ],
    },
  );
  const result = await dataset({ ...range, kind: "guidance", until: 2026 });
  expect(requests[0].searchParams.get("revisions")).toBe("true");
  expect(result.dates).toEqual([
    "2025-01",
    "2025-04",
    "2025-07",
    "2025-10",
    "2026-01",
  ]);
  expect(result.series[0]).toEqual([100, 110, 115, 100, 125]);
  expect(result.series[1][4]).toBeNull();
  expect(result.series[2][0]).toBe(8);
  expect(result.series[3]).toEqual([1, 0, -1, 0, null]);
});

test("align banks by quarter, separate equities from FICC and do not impute missing revenues", async () => {
  const kpi = {
    metric_name: "trading_revenue",
    period_type: "quarterly",
    period: "Q2 2025",
    basis: "reported",
    unit: "dollars",
    segment: "Equities",
    value: 25,
  };
  queue.push(
    { kpi_metrics: [kpi, { ...kpi, segment: "FICC", value: 75 }] },
    { kpi_metrics: [{ ...kpi, period: "Q3 2025", value: 30 }] },
    { kpi_metrics: [{ ...kpi, segment: "Equity Markets", value: 20 }] },
  );
  const result = await dataset({ ...range, kind: "banks" });
  expect(requests.map((r) => r.searchParams.get("ticker"))).toEqual([
    "GS",
    "MS",
    "JPM",
  ]);
  expect(result).toEqual({
    dates: ["2025-06", "2025-09"],
    series: [
      [25, null],
      [null, 30],
      [20, null],
    ],
  });
});

function line(
  name: string,
  value: number,
  standard_label = "Derivative, Notional Amount",
  unit = "USD",
) {
  return { name, line_items: [{ standard_label, unit, value }] };
}

test("deduplicate hedge categories and avoid re-adding subtotals or non-dollar amounts", async () => {
  queue.push({
    derivatives: [
      {
        report_period: "2025-06-30",
        tables: [
          {
            rows: [
              line("Foreign currency contracts | Cash Flow Hedges", 30),
              line("Cash Flow Hedges | Foreign currency contracts", 30),
              line(
                "Not Designated as Hedging Instrument | Foreign currency contracts",
                50,
              ),
              line("Interest Rate Contract", 60),
              line("Interest Rate Swap | Fair Value Hedges", 45),
              line(
                "Commodity contracts",
                900,
                "Derivative, Notional Amount",
                "bbl",
              ),
              line(
                "Commodity contracts",
                22,
                "Derivative, Gain (Loss) on Derivative, Net",
              ),
            ],
          },
        ],
      },
    ],
  });
  const result = await dataset({ ...range, ticker: "KO", kind: "hedges" });
  expect(result.series).toEqual([[80], [60], [null]]);
});

test("financial report windows respect the API limit and exclude fair-value subrows and liabilities", async () => {
  const asset = "Assets, Fair Value Disclosure";
  queue.push(
    { fair_value: [] },
    {
      fair_value: [
        {
          report_period: "2025-09-30",
          tables: [
            {
              rows: [
                line("Level 1", 88, asset),
                line("Level 2", 70, asset),
                line("Level 3", 100, "Liabilities, Fair Value Disclosure"),
              ],
            },
            {
              rows: [
                line("Level 3", 9, asset),
                line("Level 3 | Investments", 5, asset),
              ],
            },
          ],
        },
      ],
    },
  );
  const result = await dataset({
    ...range,
    ticker: "GS",
    kind: "fair",
    since: 2020,
  });
  expect(requests.map((r) => r.searchParams.get("report_period_gte"))).toEqual([
    "2020-01-01",
    "2025-01-01",
  ]);
  expect(result.series).toEqual([[88], [70], [9]]);
});

test("an unexpected ticker stops the remaining bank requests", async () => {
  queue.push({ kpi_metrics: [{ ticker: "MS" }] });
  await expect(dataset({ ...range, kind: "banks" })).rejects.toThrow(
    "Unexpected ticker",
  );
  expect(requests).toHaveLength(1);
});

test("a budget is shared across guidance and income pages", async () => {
  queue.push(
    { kpi_guidance: [], next_page_url: origin + "/kpi/guidance?cursor=a" },
    { kpi_guidance: [] },
  );
  await expect(
    dataset({ ...range, kind: "guidance", maxPages: 2 }),
  ).rejects.toThrow("Stopped at 2");
  expect(requests).toHaveLength(2);
});

test("conflicting financial reports cannot silently change a guidance result", async () => {
  const income = {
    fiscal_period: "2025-Q2",
    report_period: "2025-06-30",
    currency: "USD",
    period: "quarterly",
    revenue: 500,
  };
  queue.push(
    { kpi_guidance: [] },
    { income_statements: [income, { ...income, revenue: 501 }] },
  );
  await expect(dataset({ ...range, kind: "guidance" })).rejects.toThrow(
    "Conflicting income",
  );
});

test("story estimates share the live page cap and enforce the dollar ceiling before a request", async () => {
  const { loadChart, chart } = await import("../src/chat");
  const quote = await loadChart({
    source: "story",
    resource: "ipo",
    params: { since: 2025, until: 2025 },
    symbols: ["TEST"],
  });
  expect(quote.base.rows[0]).toMatchObject({
    max_pages: 1,
    build_ceiling_usd: 0.16,
  });
  expect(quote.quote?.max_pages).toBe(1);
  const budget = { quote_id: crypto.randomUUID(), max_cost_usd: 0.15 };
  await expect(loadChart(quote.quote!, undefined, budget)).rejects.toThrow(
    /exceeds/,
  );
  await expect(
    loadChart({
      source: "story",
      resource: "banks",
      params: { since: 2010, until: 2026 },
      max_pages: 20,
    }),
  ).rejects.toThrow("21 pages");
  await expect(
    loadChart({ source: "story", resource: "fair" }),
  ).rejects.toThrow("single company");
  for (const resource of ["guidance", "hedges", "fair"]) {
    const load = await loadChart({
      source: "story",
      resource,
      params: { since: 2025, until: 2025 },
      symbols: ["TEST"],
    });
    expect(load.quote?.max_pages).toBe(resource === "guidance" ? 2 : 1);
  }
  expect(requests).toHaveLength(0);
  queue.push({ valuations: [ipoRow] });
  const result = chart(
    await loadChart(quote.quote!, undefined, { ...budget, max_cost_usd: 0.16 }),
  );
  expect(requests).toHaveLength(1);
  expect(result.report.kind).toBe("ipo");
  expect(result.report.replay).toBeFalsy();
  expect(result.report.rows[0].values).toEqual([100]);
  expect(result.report.question).toContain("TEST");
});
