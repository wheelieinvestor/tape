import { afterEach, beforeEach, expect, test } from "bun:test";
import { catalog, load } from "../src/public";
import type { ProviderRequest } from "../src/provider";

const SECRET = "test-secret-value";
const ACCOUNT = "ACCT12345";
const TOKEN = "test-access-token";
type Call = {
  method: string;
  path: string;
  query: URLSearchParams;
  body: any;
  headers: Headers;
  redirect?: string;
};
const realFetch = globalThis.fetch;
const saved = { ...process.env };
let calls: Call[] = [];

// Everything the adapter may ever send. No order placement or preflight.
const ALLOWED = [
  /^POST \/userapiauthservice\/personal\/access-tokens$/,
  /^GET \/userapigateway\/trading\/account$/,
  /^GET \/userapigateway\/trading\/ACCT12345\/(portfolio\/v2|history|taxlots\/unrealized(\/[^/]+)?)$/,
  /^POST \/userapigateway\/trading\/ACCT12345\/order\/search$/,
  /^GET \/userapigateway\/trading\/instruments(\/bonds|\/[^/]+\/[A-Z_]+)?$/,
  /^POST \/userapigateway\/marketdata\/ACCT12345\/(quotes|option-expirations|option-chain)$/,
  /^GET \/userapigateway\/marketdata\/ACCT12345\/bond-details\/[^/]+$/,
  /^GET \/userapigateway\/option-details\/ACCT12345\/greeks$/,
  /^POST \/userapigateway\/option-details\/ACCT12345\/strategy-details\/quote$/,
  /^GET \/userapigateway\/historicdata\//,
  /^POST \/userapigateway\/eventcontract\/summary$/,
  /^GET \/userapigateway\/eventcontract\/(summary\/categories|details\/[^/]+)$/,
];

function mock(reply: (call: Call, n: number) => unknown) {
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://api.public.com");
    const call: Call = {
      method: init.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      headers: new Headers(init.headers),
      redirect: init.redirect,
    };
    const line = `${call.method} ${call.path}`;
    expect(ALLOWED.some((r) => r.test(line)) ? "allowed" : line).toBe(
      "allowed",
    );
    if (call.path.endsWith("/access-tokens")) {
      calls.push(call);
      return Response.json({ accessToken: TOKEN });
    }
    const n = calls.filter((c) => !c.path.endsWith("/access-tokens")).length;
    calls.push(call);
    const out = reply(call, n);
    return out instanceof Response ? out : Response.json(out);
  }) as typeof fetch;
}
const run = (
  resource: string,
  params: Record<string, string> = {},
  more: Partial<ProviderRequest> = {},
) => load({ resource, params, limit: 100, run: true, ...more });
const data = () => calls.filter((c) => !c.path.endsWith("/access-tokens"));

beforeEach(() => {
  calls = [];
  delete process.env.PUBLIC_PERSONAL_SECRET;
  process.env.PUBLIC_API_SECRET = SECRET;
  process.env.PUBLIC_ACCOUNT_ID = ACCOUNT;
  mock(() => {
    throw new Error("unexpected request");
  });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of [
    "PUBLIC_API_SECRET",
    "PUBLIC_PERSONAL_SECRET",
    "PUBLIC_ACCOUNT_ID",
  ])
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
});

const quote = (symbol: string, type: string, more = {}) => ({
  instrument: { symbol, type },
  outcome: "SUCCESS",
  last: "101.50",
  bid: "101.40",
  ask: "101.60",
  bidSize: 3,
  askSize: 4,
  volume: 1000,
  previousClose: "100.00",
  oneDayChange: { change: "1.50", percentChange: "1.50" },
  ...more,
});
const contract = (
  side: "C" | "P",
  strike: number,
  delta: string,
  iv: string | null,
  oi = 100,
) =>
  quote(`XYZ271217${side}${String(strike * 1000).padStart(8, "0")}`, "OPTION", {
    openInterest: oi,
    volume: 50,
    optionDetails: {
      strikePrice: String(strike),
      midPrice: "2.50",
      greeks: { delta, impliedVolatility: iv, gamma: "0.01" },
    },
  });
const chain = {
  baseSymbol: "XYZ",
  calls: [
    contract("C", 90, "0.80", "0.30"),
    contract("C", 100, "0.52", "0.25", 200),
    contract("C", 110, "0.20", "0.28"),
  ],
  puts: [
    contract("P", 90, "-0.20", "0.32"),
    contract("P", 100, "-0.48", "0.27", 400),
    contract("P", 110, "-0.80", null),
  ],
};
const portfolio = {
  accountId: ACCOUNT,
  accountType: "BROKERAGE",
  totalAccountValue: "3500.00",
  cash: "500.00",
  buyingPower: {
    buyingPower: "900",
    cashOnlyBuyingPower: "500",
    optionsBuyingPower: "450",
    dayTradeBuyingPower: "900",
  },
  equity: [
    { type: "CASH", value: "500", percentageOfPortfolio: "14.29" },
    { type: "STOCK", value: "3000", percentageOfPortfolio: "85.71" },
  ],
  positions: [
    {
      instrument: { symbol: "AAA", name: "Aaa Inc", type: "EQUITY" },
      quantity: "2.5",
      currentValue: "1000",
      costBasis: { totalCost: "800", gainValue: "200", gainPercentage: "25" },
      strategyIds: [],
    },
    {
      instrument: {
        symbol: "XYZ271217C00100000",
        name: "XYZ Call",
        type: "OPTION",
      },
      quantity: "1",
      currentValue: "2000",
      lastPrice: { lastPrice: "20", timestamp: "2026-12-30T20:00:00Z" },
      positionDailyGain: { gainValue: "-50", gainPercentage: "-2.44" },
      strategyIds: ["strategy-secret-id"],
    },
  ],
  orders: [
    {
      orderId: "11111111-2222-3333-4444-555555555555",
      instrument: { symbol: "AAA", type: "EQUITY" },
      type: "LIMIT",
      side: "BUY",
      status: "NEW",
      limitPrice: "390.00",
      createdAt: "2026-12-30T15:00:00Z",
      expiration: { timeInForce: "DAY" },
      rejectReason: null,
    },
  ],
  strategies: null,
};
const bar = (timestamp: string, close: string) => ({
  timestamp,
  open: "10",
  high: "12",
  low: "9",
  close,
  value: close,
  volume: 5,
});
const barBody = (bars: unknown[], more = {}) => ({
  symbol: "XYZ",
  period: "YEAR",
  totalExpectedBars: 3,
  preMarket: { expectedBars: 0, bars: [] },
  regularMarket: { expectedBars: 3, bars },
  afterMarket: { expectedBars: 0, bars: [] },
  ...more,
});

test("catalog entries are complete, unique and runnable from their examples", () => {
  expect(new Set(catalog.map((c) => c.id)).size).toBe(catalog.length);
  const charts =
    "line bar area candle scatter histogram heatmap rank table stack".split(
      " ",
    );
  for (const c of catalog) {
    expect(c.example).toStartWith(`tape public ${c.id}`);
    expect(c.example).toEndWith("--run");
    expect(charts).toContain(c.chart!);
    expect(c.fields!.length).toBeGreaterThan(0);
  }
});

test("sends nothing without --run, and does not read credentials", async () => {
  delete process.env.PUBLIC_API_SECRET;
  for (const { id } of catalog)
    await expect(run(id, {}, { run: false })).rejects.toThrow("--run");
  expect(calls).toEqual([]);
});

test("bad input fails before any request", async () => {
  const bad: [string, Record<string, string>][] = [
    ["nope", {}],
    ["quotes", {}],
    ["quotes", { symbol: ".." }],
    ["quotes", { symbol: "AAPL/../../order" }],
    ["quotes", { symbol: "BOND:X" }],
    ["bars", { symbol: "XYZ", start: "2026-02-31" }],
    ["bars", { symbol: "XYZ", start: "2026-02-02", end: "2026-01-01" }],
    ["bars", { symbol: "XYZ", period: "SINCE_PURCHASE" }],
    ["bars", { symbol: "XYZ", aggregation: "constructor" }],
    ["chain", { symbol: "XYZ" }],
    ["chain", { symbol: "XYZ", expiry: "2027-12-17", min_strik: "4" }],
    ["compare", { symbol: "XYZ" }],
    ["greeks", { symbol: "AAPL" }],
    ["strategy-quote", { legs: "BUY:AAPL:1" }],
    ["strategy-quote", { legs: "HOLD:AAPL271217C00250000:1" }],
    ["bonds", { min_yield: "high" }],
    ["tax-lots", { price: "5" }],
    ["event-bars", { symbol: "K.E", contracts: "A,B,C,D,E,F,G,H,I" }],
  ];
  for (const [resource, params] of bad)
    await expect(run(resource, params)).rejects.toThrow();
  await expect(run("holdings", {}, { limit: 0 })).rejects.toThrow("limit");
  expect(calls).toEqual([]);
});

test("account and secret are required and never chosen automatically", async () => {
  delete process.env.PUBLIC_ACCOUNT_ID;
  for (const r of ["holdings", "account"])
    await expect(run(r)).rejects.toThrow("PUBLIC_ACCOUNT_ID");
  await expect(run("quotes", { symbol: "AAPL" })).rejects.toThrow(
    "PUBLIC_ACCOUNT_ID",
  );
  process.env.PUBLIC_ACCOUNT_ID = "../order";
  await expect(run("holdings")).rejects.toThrow("not a valid");
  expect(calls).toEqual([]);
  delete process.env.PUBLIC_API_SECRET;
  await expect(run("event-categories")).rejects.toThrow("PUBLIC_API_SECRET");
  expect(calls).toEqual([]);
});

test("exchanges the secret once, then sends only the short-lived token", async () => {
  delete process.env.PUBLIC_API_SECRET;
  process.env.PUBLIC_PERSONAL_SECRET = SECRET;
  mock((_, n) =>
    n ? chain : { baseSymbol: "XYZ", expirations: ["2027-12-17"] },
  );
  await run("volatility-term", { symbol: "XYZ" });
  expect(calls.length).toBe(3);
  expect(calls[0].body).toEqual({ validityInMinutes: 5, secret: SECRET });
  expect(calls[0].headers.get("Authorization")).toBeNull();
  for (const c of data()) {
    expect(c.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(JSON.stringify(c.body)).not.toContain(SECRET);
    expect(c.redirect).toBe("error");
  }
});

test("quotes mix types, detect options and keep missing values empty", async () => {
  mock(() => ({
    quotes: [
      quote("AAA", "EQUITY"),
      quote("BTC", "CRYPTO", { bid: null, oneDayChange: null, last: "" }),
      chain.calls[1],
    ],
  }));
  const t = await run("quotes", {
    symbol: "aaa, CRYPTO:BTC, XYZ271217C00100000, ZZZ",
  });
  expect(data()[0].body.instruments).toEqual([
    { symbol: "AAA", type: "EQUITY" },
    { symbol: "BTC", type: "CRYPTO" },
    { symbol: "XYZ271217C00100000", type: "OPTION" },
    { symbol: "ZZZ", type: "EQUITY" },
  ]);
  expect(t.rows[0]).toMatchObject({
    symbol: "AAA",
    last: 101.5,
    mid: 101.5,
    spread: 0.2,
    change_percent: 1.5,
  });
  expect(t.rows[1]).toMatchObject({
    last: null,
    bid: null,
    mid: null,
    change: null,
  });
  expect(t.rows[2]).toMatchObject({ strike: 100, implied_volatility: 0.25 });
  expect(t.notes).toContain("No quote returned for ZZZ.");
});

test("bars flatten sessions in time order and apply dates and limit", async () => {
  mock(() =>
    barBody(
      [
        bar("2026-12-28T14:30:00Z", "11"),
        bar("2026-12-29T14:30:00Z", "12"),
        bar("2026-12-30T14:30:00Z", "13"),
      ],
      {
        afterMarket: {
          expectedBars: 1,
          bars: [bar("2026-12-29T21:30:00Z", "12.5")],
        },
        previousClosePrice: "10.5",
      },
    ),
  );
  const t = await run(
    "bars",
    {
      symbol: "XYZ",
      start: "2026-12-29",
      end: "2026-12-30",
      period: "1m",
      aggregation: "1d",
      session: "extended",
    },
    { limit: 2 },
  );
  expect(data()[0].path).toBe(
    "/userapigateway/historicdata/EQUITY/XYZ/MONTH/ONE_DAY",
  );
  expect(data()[0].query.get("tradingSessionToggle")).toBe(
    "REGULAR_AND_EXTENDED_HOURS",
  );
  expect(t.rows.map((r) => [r.close, r.session])).toEqual([
    [12.5, "after-hours"],
    [13, "regular"],
  ]);
  expect(t).toMatchObject({
    chart: "candle",
    x: "timestamp",
    y: ["open", "high", "low", "close"],
    meta: { previous_close: 10.5 },
  });
  expect(t.notes!.join()).toContain("latest 2 of 3");
});

test("an old start date selects a long enough period", async () => {
  mock(() => barBody([]));
  await run("bars", { symbol: "INDEX:SPX", start: "1999-01-04" });
  expect(data()[0].path).toBe("/userapigateway/historicdata/INDEX/SPX/ALL");
});

test("compare uses shared times and a common starting point", async () => {
  mock((c) =>
    barBody(
      c.path.includes("/AAA/")
        ? [bar("1", "10"), bar("2", "20"), bar("3", "30")]
        : [bar("2", "100"), bar("3", "110")],
    ),
  );
  const t = await run("compare", { symbol: "AAA,BBB" });
  expect(t.rows).toEqual([
    { timestamp: "2", AAA: 0, BBB: 0 },
    { timestamp: "3", AAA: 50, BBB: 10 },
  ]);
  expect(t.y).toEqual(["AAA", "BBB"]);
});

test("option chain keeps strikes nearest the money when limited", async () => {
  mock(() => chain);
  const t = await run(
    "chain",
    { symbol: "XYZ", expiry: "2027-12-17" },
    { limit: 2 },
  );
  expect(data()[0].body).toEqual({
    instrument: { symbol: "XYZ", type: "EQUITY" },
    expirationDate: "2027-12-17",
  });
  expect(t.rows.map((r) => [r.side, r.strike])).toEqual([
    ["CALL", 100],
    ["PUT", 100],
  ]);
  expect(t.rows[0]).toMatchObject({
    expiry: "2027-12-17",
    delta: 0.52,
    volume_to_open_interest: 0.25,
  });
  const puts = await run("chain", {
    symbol: "XYZ",
    expiry: "2027-12-17",
    side: "put",
    "min-strike": "100",
  });
  expect(puts.rows.map((r) => r.strike)).toEqual([100, 110]);
});

test("smile, open interest, term structure and surface derive from the chain", async () => {
  mock((c) =>
    c.path.endsWith("option-expirations")
      ? { baseSymbol: "XYZ", expirations: ["2028-01-21", "2027-12-17"] }
      : chain,
  );
  const smile = await run("volatility-smile", {
    symbol: "XYZ",
    expiry: "2027-12-17",
  });
  expect(smile.rows[2]).toMatchObject({
    strike: 110,
    call_iv: 0.28,
    put_iv: null,
  });
  const oi = await run("open-interest", {
    symbol: "XYZ",
    expiry: "2027-12-17",
  });
  expect(oi.meta).toMatchObject({
    put_call_open_interest: 1.5,
    put_call_volume: 1,
  });
  const term = await run("volatility-term", { symbol: "XYZ" }, { maxPages: 1 });
  expect(term.rows).toHaveLength(1);
  expect(term.rows[0]).toMatchObject({
    expiry: "2027-12-17",
    atm_strike: 100,
    atm_iv: 0.26,
    atm_straddle: 5,
  });
  expect(term.notes!.join()).toContain("first 1 of 2");
  const surface = await run("volatility-surface", { symbol: "XYZ" });
  expect(surface.y).toEqual(["2027-12-17", "2028-01-21"]);
  expect(surface.rows[0]).toEqual({
    strike: 90,
    "2027-12-17": 0.32,
    "2028-01-21": 0.32,
  });
});

test("greeks repeat the symbol parameter", async () => {
  mock(() => ({
    greeks: [{ symbol: "XYZ271217P00090500", greeks: { delta: "-0.2" } }],
  }));
  const t = await run("greeks", {
    symbol: "XYZ271217P00090500,XYZ271217C00100000",
  });
  expect(data()[0].query.getAll("osiSymbols")).toHaveLength(2);
  expect(t.rows[0]).toMatchObject({
    underlying: "XYZ",
    expiry: "2027-12-17",
    side: "PUT",
    strike: 90.5,
    delta: -0.2,
    vega: null,
  });
});

test("strategy quote prices legs and drops the order signature", async () => {
  mock(() => ({
    strategyName: "Call Spread",
    debitCredit: "DEBIT",
    price: "3",
    bid: "2.9",
    ask: "3.1",
    mark: "3",
    strategyLegs: [
      {
        instrument: { symbol: "XYZ271217C00100000", strikePrice: "100" },
        side: "BUY",
        ratioQuantity: 1,
        quote: { bid: "5", ask: "5.2", signature: "signed-hash" },
      },
    ],
  }));
  const t = await run("strategy-quote", {
    legs: "buy:XYZ271217C00100000:1,SELL:XYZ271217C00110000:1:close",
  });
  expect(data()[0].body).toMatchObject({
    baseSymbol: "XYZ",
    optionLegs: [
      { side: "BUY", openCloseIndicator: "OPEN" },
      { side: "SELL", openCloseIndicator: "CLOSE" },
    ],
  });
  expect(t.meta).toMatchObject({ mark: 3, debit_credit: "DEBIT" });
  expect(t.rows[0].mid).toBe(5.1);
  expect(JSON.stringify(t)).not.toContain("signed-hash");
});

test("instrument list filters and single lookup reads nested details", async () => {
  const item = (symbol: string, rate: string | null) => ({
    instrument: { symbol, type: "EQUITY" },
    trading: "BUY_AND_SELL",
    shortingAvailability: rate ? "HARD_TO_BORROW" : "EASY_TO_BORROW",
    hardToBorrowPercentageRate: rate,
  });
  mock((c) =>
    c.path.endsWith("/CRYPTO")
      ? {
          instrument: { symbol: "BTC", type: "CRYPTO" },
          instrumentDetails: { cryptoQuantityPrecision: 8 },
        }
      : { instruments: [item("A", "5"), item("B", null), item("C", "40")] },
  );
  const t = await run("instruments", {
    type: "stock,crypto",
    shorting: "HARD_TO_BORROW",
  });
  expect(data()[0].query.getAll("typeFilter")).toEqual(["EQUITY", "CRYPTO"]);
  expect(t.rows.map((r) => r.symbol)).toEqual(["C", "A"]);
  expect(t.chart).toBe("rank");
  const one = await run("instrument", { symbol: "BTC", type: "crypto" });
  expect(one.rows[0].crypto_quantity_decimals).toBe(8);
});

test("bond search pages with filters and stops at the page limit", async () => {
  mock((c) => ({
    totalElements: 9,
    last: false,
    content: [
      {
        symbol: `B${c.query.get("pageNumber")}`,
        coupon: "3.375",
        currentYield: "4.21",
        daysUntilMaturity: 900,
        callable: false,
      },
    ],
  }));
  const t = await run(
    "bonds",
    { rating: "AA+,A", start: "2027-01-01", min_yield: "4" },
    { maxPages: 2 },
  );
  expect(data()).toHaveLength(2);
  expect(data()[0].query.getAll("rating")).toEqual(["AA+", "A"]);
  expect(data()[0].query.get("minCurrentYield")).toBe("4");
  expect(t.rows.map((r) => r.symbol)).toEqual(["B0", "B1"]);
  expect(t.rows[0]).toMatchObject({ current_yield: 4.21, callable: false });
  expect(t.notes!.join()).toContain("2 of 9");
});

const eventBody = {
  eventSymbol: "KALSHI.FED",
  title: "Fed \u001b[31mrate",
  outcomes: [
    {
      title: "Cut",
      state: "STATE_OPEN",
      contracts: [
        { predictedOutcome: "NO", symbol: "KALSHI.FED-C.N", bid: "0.60" },
        {
          predictedOutcome: "YES",
          symbol: "KALSHI.FED-C.Y",
          probability: "0.38",
        },
      ],
    },
    {
      title: "Hold",
      contracts: [
        {
          predictedOutcome: "YES",
          symbol: "KALSHI.FED-H.Y",
          probability: "0.62",
        },
      ],
    },
  ],
};
test("event odds rank outcomes and strip terminal control characters", async () => {
  mock(() => eventBody);
  const t = await run("event", { symbol: "KALSHI.FED-EVENT" });
  expect(data()[0].path).toEndWith("/details/KALSHI.FED");
  expect(t.title).not.toContain("\u001b");
  expect(t.rows.map((r) => [r.outcome, r.probability])).toEqual([
    ["Hold", 0.62],
    ["Cut", 0.38],
  ]);
  expect(t.rows[1]).toMatchObject({ no_bid: 0.6, state: "OPEN" });
});

test("event history aligns contracts by time and names them by outcome", async () => {
  mock((c) =>
    c.path.includes("/details/")
      ? eventBody
      : {
          charts: [
            {
              symbol: "KALSHI.FED-C.Y-EVENTCONTRACT",
              bars: [bar("t1", "0.4"), bar("t2", "0.38")],
            },
            {
              symbol: "KALSHI.FED-H.Y-EVENTCONTRACT",
              bars: [bar("t2", "0.62")],
            },
          ],
        },
  );
  const t = await run("event-bars", { symbol: "KALSHI.FED" });
  expect(data()[1].path).toBe(
    "/userapigateway/historicdata/event-contracts/KALSHI.FED-EVENT/bars/MONTH",
  );
  expect(t.y).toEqual(["Cut", "Hold"]);
  expect(t.rows).toEqual([
    { timestamp: "t1", Cut: 0.4, Hold: null },
    { timestamp: "t2", Cut: 0.38, Hold: 0.62 },
  ]);
});

test("event search sends both filter arrays and follows pages", async () => {
  mock((_, n) => ({
    content: [{ eventSymbol: `E${n}`, title: `T${n}`, volume: "10" }],
    ...(n ? {} : { nextToken: "next" }),
  }));
  const t = await run("events", {
    frequency: "one_day",
    category: "Economics",
  });
  expect(data()[0].body).toEqual({
    sortingMode: "VOLUME",
    displayResolvedEvents: false,
    category: "Economics",
    filters: { eventSymbols: [], frequencies: ["ONE_DAY"] },
  });
  expect(data()[1].body.nextToken).toBe("next");
  expect(t.rows).toHaveLength(2);
});

test("portfolio views share one snapshot format and hide identifiers", async () => {
  mock(() => portfolio);
  const h = await run("holdings");
  expect(h.rows.map((r) => r.symbol)).toEqual(["XYZ271217C00100000", "AAA"]);
  expect(h.rows[0]).toMatchObject({
    underlying: "XYZ",
    option_type: "CALL",
    strike: 100,
    day_gain: -50,
    total_gain: null,
  });
  expect(h.rows[1]).toMatchObject({ quantity: 2.5, total_gain_percent: 25 });
  expect((await run("holdings", { symbol: "XYZ" })).rows).toHaveLength(1);
  const a = await run("allocation");
  expect(a.rows[0]).toEqual({
    asset: "STOCK",
    value: 3000,
    percent_of_portfolio: 85.71,
  });
  const b = await run("balances");
  expect(b.rows[0]).toEqual({ balance: "Total account value", value: 3500 });
  const o = await run("open-orders");
  expect(o.rows[0]).toMatchObject({ limit_price: 390, status: "NEW" });
  const s = await run("strategies");
  expect(s.rows).toEqual([]);
  const all = JSON.stringify([h, a, b, o, s]);
  for (const secret of [ACCOUNT, SECRET, TOKEN, "11111111-", "strategy-secret"])
    expect(all).not.toContain(secret);
});

const entry = (more: object) => ({
  id: "txn-id-1",
  accountNumber: "5RE12345",
  description: "ACH from Jane Doe, First Bank 9876",
  type: "MONEY_MOVEMENT",
  direction: "INCOMING",
  ...more,
});
test("history follows pages, signs amounts and drops descriptions", async () => {
  mock((c) =>
    c.query.get("nextToken")
      ? {
          transactions: [
            entry({
              timestamp: "2026-11-03T00:00:00Z",
              subType: "DIVIDEND",
              netAmount: "4.10",
            }),
          ],
        }
      : {
          nextToken: "p2",
          transactions: [
            entry({
              timestamp: "2026-12-02T00:00:00Z",
              subType: "WITHDRAWAL",
              netAmount: "100",
              direction: "OUTGOING",
            }),
            entry({
              timestamp: "2026-12-01T00:00:00Z",
              subType: "DEPOSIT",
              netAmount: "250",
            }),
          ],
        },
  );
  const t = await run("history", { start: "2026-11-01", end: "2026-12-31" });
  expect(data()[0].query.get("start")).toBe("2026-11-01T00:00:00Z");
  expect(data()[0].query.get("end")).toBe("2026-12-31T23:59:59Z");
  expect(t.rows.map((r) => r.net_amount)).toEqual([4.1, 250, -100]);
  for (const s of ["Jane", "Bank", "5RE12345", "txn-id"])
    expect(JSON.stringify(t)).not.toContain(s);
  const flow = await run("cash-flow");
  expect(flow.rows).toMatchObject([
    { month: "2026-11", dividends: 4.1, deposits: 0 },
    { month: "2026-12", deposits: 250, withdrawals: -100 },
  ]);
  expect(flow.meta!.complete).toBe(true);
  const part = await run("cash-flow", {}, { maxPages: 1 });
  expect(part.meta!.complete).toBe(false);
  expect(part.notes!.join()).toContain("incomplete");
});

test("pagination stops when the server repeats a token", async () => {
  mock(() => ({ transactions: [], nextToken: "same" }));
  const t = await run("cash-flow", {}, { maxPages: 50 });
  expect(data()).toHaveLength(2);
  expect(t.meta!.complete).toBe(false);
});

test("orders and fills keep prices and venues but no order or trade IDs", async () => {
  mock(() => ({
    orders: [
      {
        ...portfolio.orders[0],
        status: "FILLED",
        filledQuantity: "2",
        averagePrice: "389.5",
        trades: [
          {
            tradeId: "trade-id-9",
            quantity: "2",
            price: "389.5",
            timestamp: "2026-12-30T15:01:00Z",
            marketIdentificationCode: "XNAS",
          },
        ],
      },
      { ...portfolio.orders[0], filledQuantity: "1", trades: null },
    ],
  }));
  const o = await run("orders", { status: "filled", symbol: "AAA" });
  expect(data()[0].body).toEqual({
    status: "FILLED",
    instruments: [{ symbol: "AAA", type: "EQUITY" }],
  });
  expect(o.rows).toHaveLength(2);
  const f = await run("fills");
  expect(f.rows).toEqual([
    {
      timestamp: "2026-12-30T15:01:00Z",
      symbol: "AAA",
      type: "EQUITY",
      side: "BUY",
      quantity: 2,
      price: 389.5,
      value: 779,
      venue: "XNAS",
    },
  ]);
  expect(f.notes!.join()).toContain("1 filled orders had no fill details");
  expect(JSON.stringify([o, f])).not.toMatch(/trade-id|11111111-/);
});

test("tax lots drop account numbers and lot selection IDs", async () => {
  const lot = {
    accountNumber: "5RE12345",
    lotSelectionId: "AAA;2024-01-15;150.00;10",
    symbol: "AAA",
    companyName: "Aaa Inc",
    openDate: "2024-01-15",
    term: "LONG",
    gainLoss: "20",
    costBasis: "80",
    outOfDateStatus: { type: "LOT_ASSIGNED", order: { id: "order-id-7" } },
  };
  mock((c) =>
    c.path.endsWith("/AAA")
      ? { asOf: "2026-12-29", symbol: "AAA", lots: [lot] }
      : { asOf: "2026-12-29", totalProfitLoss: "20", lots: [lot] },
  );
  const all = await run("tax-lots");
  expect(all.rows[0]).toMatchObject({ symbol: "AAA", gain: 20 });
  expect(all.meta).toMatchObject({ as_of: "2026-12-29", total_gain: 20 });
  const one = await run("tax-lots", { symbol: "AAA", price: "160" });
  expect(data()[1].query.get("price")).toBe("160");
  expect(one.rows[0]).toMatchObject({ opened: "2024-01-15", term: "LONG" });
  expect(JSON.stringify([all, one])).not.toMatch(/5RE12345|150\.00|order-id/);
});

test("account details use only the configured account", async () => {
  mock(() => ({
    accounts: [
      { accountId: "OTHER999", accountType: "JOINT", displayName: "Jane" },
      {
        accountId: ACCOUNT,
        accountType: "BROKERAGE",
        brokerageAccountType: "MARGIN",
        displayName: "College fund",
      },
    ],
  }));
  const t = await run("account");
  expect(t.rows).toHaveLength(1);
  expect(t.rows[0]).toMatchObject({ account_type: "BROKERAGE", margin: true });
  expect(JSON.stringify(t)).not.toMatch(/OTHER999|ACCT12345|Jane|College/);
  process.env.PUBLIC_ACCOUNT_ID = "MISSING1";
  await expect(run("account")).rejects.toThrow("not one of the accounts");
});

const failure = async (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error("expected a failure");
    },
    (e: Error) => e,
  );
test("errors explain the problem without credentials or account payloads", async () => {
  const message = `Bad symbol for ${ACCOUNT} ${SECRET}`;
  mock(() => Response.json({ errorCode: "7004", message }, { status: 400 }));
  const market = await failure(run("quotes", { symbol: "ZZZ" }));
  expect(market.message).toContain("code 7004");
  expect(market.message).toContain("Bad symbol for [hidden] [hidden]");
  const personal = await failure(run("history"));
  expect(personal.message).not.toContain("Bad symbol");
  for (const [status, words] of [
    [401, "credentials"],
    [403, "scopes"],
    [404, "nothing"],
    [500, "could not complete"],
  ] as const) {
    mock(() => new Response("<html>", { status }));
    expect((await failure(run("holdings"))).message).toContain(words);
  }
  mock(() => new Response("<html>"));
  expect((await failure(run("holdings"))).message).toContain("not JSON");
  mock(() => ({ surprise: ACCOUNT }));
  expect((await failure(run("holdings"))).message).toContain(
    "missing positions",
  );
  mock(() => {
    throw new Error(`failed ${ACCOUNT}`);
  });
  const network = await failure(run("holdings"));
  expect(network.message).toBe("Could not reach Public.com.");
  expect(network.cause).toBeUndefined();
});

test("rate limits are retried a bounded number of times", async () => {
  const busy = () =>
    new Response("{}", { status: 429, headers: { "Retry-After": "0" } });
  mock((_, n) => (n < 2 ? busy() : portfolio));
  expect((await run("holdings")).rows).toHaveLength(2);
  calls = [];
  mock(busy);
  expect((await failure(run("holdings"))).message).toContain("rate limit");
  expect(data()).toHaveLength(3);
});

test("cancelling stops before the next request", async () => {
  const stop = new AbortController();
  mock(() => {
    stop.abort(new Error("stopped"));
    return { transactions: [], nextToken: "more" };
  });
  await expect(run("history", {}, { signal: stop.signal })).rejects.toThrow(
    "stopped",
  );
  expect(data()).toHaveLength(1);
});

test("every catalog example runs with its own parameters", async () => {
  const everything = {
    ...portfolio,
    ...chain,
    ...barBody([bar("2026-12-29", "11")]),
    ...eventBody,
    accounts: [{ accountId: ACCOUNT }],
    instrument: { symbol: "BTC", type: "CRYPTO" },
    symbol: "912828YK0",
    expirations: ["2027-12-17"],
    ...Object.fromEntries(
      "quotes greeks strategyLegs instruments content categories charts transactions lots"
        .split(" ")
        .map((k) => [k, []]),
    ),
  };
  mock(() => everything);
  for (const { id, example, chart } of catalog) {
    const words = example.split(" ").slice(3, -1);
    const params: Record<string, string> = {};
    let limit = 100;
    for (let i = 0; i < words.length; i += 2) {
      const [name, value] = [words[i].slice(2), words[i + 1]];
      if (name === "limit") limit = Number(value);
      else if (name === "param") {
        const at = value.indexOf("=");
        params[value.slice(0, at)] = value.slice(at + 1);
      } else params[name] = value;
    }
    const t = await run(id, params, { limit });
    expect(t.source).toBe("Public.com");
    if (id !== "tax-lots" && id !== "instruments") expect(t.chart).toBe(chart);
    for (const row of t.rows)
      for (const v of Object.values(row))
        expect(v === null || typeof v !== "object").toBe(true);
  }
});

test("catalog fields match the rows returned", async () => {
  mock(() => portfolio);
  for (const id of ["holdings", "allocation", "balances", "open-orders"]) {
    const { rows } = await run(id);
    expect(Object.keys(rows[0]).sort()).toEqual(
      [...catalog.find((c) => c.id === id)!.fields!].sort(),
    );
  }
  mock(() => chain);
  const { rows } = await run("chain", { symbol: "XYZ", expiry: "2027-12-17" });
  expect(Object.keys(rows[0]).sort()).toEqual(
    [...catalog.find((c) => c.id === "chain")!.fields!].sort(),
  );
});
