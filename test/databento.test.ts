import { afterEach, beforeEach, expect, test } from "bun:test";
import { catalog, load } from "../src/databento";

// Fixtures follow Databento's documented examples and the JSON encoder tests in
// github.com/databento/dbn. No test reaches the network.
const key = "db-" + "x".repeat(29);
const realFetch = globalThis.fetch;
const realKey = process.env.DATABENTO_API_KEY;

type Sent = {
  method: string;
  endpoint: string;
  params: Record<string, string>;
  init: RequestInit;
};
let sent: Sent[] = [];
type Reply = unknown | Response | ((s: Sent) => unknown);
function mock(replies: Record<string, Reply>) {
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const query =
      init.method === "POST"
        ? (init.body as URLSearchParams)
        : url.searchParams;
    const s: Sent = {
      method: init.method!,
      endpoint: url.origin + url.pathname,
      params: Object.fromEntries(query),
      init,
    };
    sent.push(s);
    const name = url.pathname.replace("/v0/", "");
    if (!(name in replies)) throw new Error("Unexpected request " + name);
    const reply = replies[name];
    const value = typeof reply === "function" ? await reply(s) : reply;
    return value instanceof Response ? value : Response.json(value);
  }) as unknown as typeof fetch;
}
const names = () => sent.map((s) => s.endpoint.split("/v0/")[1]);
const fetched = () =>
  sent.find((s) => s.endpoint.endsWith("timeseries.get_range"));
const lines = (...rows: unknown[]) =>
  new Response(rows.map((r) => JSON.stringify(r) + "\n").join(""));
const quote = (records: number, cost = 0.01, bytes = 100) => ({
  "metadata.get_record_count": records,
  "metadata.get_billable_size": bytes,
  "metadata.get_cost": cost,
});
const ask = (
  resource: string,
  params: Record<string, string> = {},
  rest: Partial<Parameters<typeof load>[0]> = {},
) => load({ resource, params, limit: 100, run: false, ...rest });
const run = { run: true, maxCost: 1 };
const window = { start: "2022-06-06", end: "2022-06-10" };
const esm2 = { symbol: "ESM2", dataset: "GLBX.MDP3", ...window };

const trade = {
  ts_recv: "2022-06-06T00:00:00.070314216Z",
  hd: {
    ts_event: "2022-06-06T00:00:00.070033767Z",
    rtype: 0,
    publisher_id: 1,
    instrument_id: 3403,
  },
  action: "T",
  side: "A",
  depth: 0,
  price: "4108.500000000",
  size: 1,
  flags: 0,
  ts_in_delta: 18681,
  sequence: 157862,
  symbol: "ESM2",
};
const ohlcv = (
  date: string,
  symbol: string,
  close: number,
  instrument_id = 1,
  publisher_id = 1,
) => ({
  hd: {
    ts_event: date + "T00:00:00.000000000Z",
    rtype: 35,
    publisher_id,
    instrument_id,
  },
  open: "242.810000000",
  high: "243.290000000",
  low: "239.245000000",
  close: close.toFixed(9),
  volume: "34724346",
  symbol,
});

beforeEach(() => {
  sent = [];
  process.env.DATABENTO_API_KEY = key;
  mock({});
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.DATABENTO_API_KEY;
  else process.env.DATABENTO_API_KEY = realKey;
});

test("quotes without downloading, and shows how to run", async () => {
  mock(quote(1990595, 4.923090054095, 4800));
  const t = await ask("trades", esm2);
  expect(names().sort()).toEqual([
    "metadata.get_billable_size",
    "metadata.get_cost",
    "metadata.get_record_count",
  ]);
  expect(t.rows[0]).toMatchObject({
    cost_usd: 4.923090054095,
    records_to_bill: 100,
    records_available: 1990595,
  });
  expect(t.meta).toMatchObject({ quote: true, truncated: true });
  expect(t.notes!.join(" ")).toContain("--max-cost 4.93 --run");
  // The price covers the limited request. The count covers the whole window.
  const by = (n: string) => sent.find((s) => s.endpoint.endsWith(n))!.params;
  expect(by("get_cost").limit).toBe("100");
  expect(by("get_record_count").limit).toBeUndefined();
});

test("sends the key only as basic auth to the API host and refuses redirects", async () => {
  mock(quote(1));
  await ask("trades", esm2);
  for (const s of sent) {
    expect(s.endpoint).toStartWith("https://hist.databento.com/v0/");
    expect(s.init.redirect).toBe("error");
    expect(JSON.stringify(s.params)).not.toContain(key);
    expect(new Headers(s.init.headers).get("authorization")).toBe(
      "Basic " + btoa(key + ":"),
    );
  }
});

test("a run needs a valid cap before any request", async () => {
  await expect(ask("trades", esm2, { run: true })).rejects.toThrow(
    "--max-cost",
  );
  for (const maxCost of [-1, NaN, Infinity])
    await expect(ask("trades", esm2, { run: true, maxCost })).rejects.toThrow(
      "zero or a positive",
    );
  expect(sent).toHaveLength(0);
});

test("never downloads above the cap", async () => {
  mock(quote(100, 1.01));
  await expect(ask("trades", esm2, run)).rejects.toThrow(
    "above your --max-cost of $1.00. Nothing was downloaded",
  );
  expect(fetched()).toBeUndefined();
});

test("never downloads when any estimate fails or is not a usable number", async () => {
  const bad = [
    null,
    "0.01",
    -1,
    {},
    [],
    new Response("", { status: 500 }),
    new Response("oops"),
  ];
  for (const name of Object.keys(quote(1)))
    for (const value of bad) {
      sent = [];
      mock({
        ...quote(10),
        [name]: value instanceof Response ? () => value.clone() : value,
        "timeseries.get_range": lines(trade),
      });
      await expect(ask("trades", esm2, run)).rejects.toThrow("Databento");
      expect(fetched()).toBeUndefined();
    }
});

test("downloads once within the cap and normalizes documented records", async () => {
  mock({ ...quote(1), "timeseries.get_range": lines(trade) });
  const t = await ask("trades", esm2, run);
  expect(names().filter((n) => n === "timeseries.get_range")).toHaveLength(1);
  expect(fetched()!.params).toEqual({
    dataset: "GLBX.MDP3",
    schema: "trades",
    symbols: "ESM2",
    stype_in: "raw_symbol",
    ...window,
    limit: "1",
    encoding: "json",
    compression: "none",
    pretty_px: "true",
    pretty_ts: "true",
    map_symbols: "true",
  });
  expect(t.rows).toEqual([
    {
      ts_recv: "2022-06-06T00:00:00.070314216Z",
      ts_event: "2022-06-06T00:00:00.070033767Z",
      symbol: "ESM2",
      publisher_id: 1,
      instrument_id: 3403,
      action: "T",
      side: "A",
      depth: 0,
      price: 4108.5,
      size: 1,
      flags: 0,
      ts_in_delta: 18681,
      sequence: 157862,
      aggressor: "sell",
    },
  ]);
  expect(t.meta).toMatchObject({
    records: 1,
    truncated: false,
    quoted_cost_usd: 0.01,
  });
});

test("says when a limit cuts the result", async () => {
  mock({ ...quote(50), "timeseries.get_range": lines(trade, trade) });
  const t = await ask("trades", esm2, { ...run, limit: 2 });
  expect(t.meta!.truncated).toBe(true);
  expect(t.notes!.join(" ")).toContain("first 2 of up to 50 records");
});

test("an overstated count is explained and is not called partial", async () => {
  mock({ ...quote(5), "timeseries.get_range": lines(trade) });
  const t = await ask("trades", esm2, run);
  expect(t.meta!.truncated).toBe(false);
  expect(t.notes!.join(" ")).toContain("1 records against an estimate of 5");
});

test("an empty window makes no billable request", async () => {
  mock(quote(0, 0));
  const t = await ask("trades", esm2, { run: true, maxCost: 0 });
  expect(t.rows).toEqual([]);
  expect(fetched()).toBeUndefined();
  expect(t.notes!.join(" ")).toContain("No records match");
});

test("a broken download is an error, not a short table", async () => {
  const whole = JSON.stringify(trade) + "\n";
  mock({
    ...quote(2),
    "timeseries.get_range": new Response(whole + whole.slice(0, 90)),
  });
  await expect(ask("trades", esm2, run)).rejects.toThrow(
    "inside record 2. The download is incomplete and may still be billed",
  );
  const cut = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(whole));
      queueMicrotask(() => c.error(new Error("socket closed")));
    },
  });
  mock({ ...quote(2), "timeseries.get_range": new Response(cut) });
  await expect(ask("trades", esm2, run)).rejects.toThrow("did not complete");
});

test("records split across chunks and multi-byte text survive", async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ ...trade, symbol: "É" }) +
      "\n" +
      JSON.stringify(trade) +
      "\n",
  );
  const body = new ReadableStream({
    start(c) {
      for (const b of bytes) c.enqueue(new Uint8Array([b]));
      c.close();
    },
  });
  mock({ ...quote(2), "timeseries.get_range": new Response(body) });
  const t = await ask("trades", esm2, run);
  expect(t.rows.map((r) => r.symbol)).toEqual(["É", "ESM2"]);
});

test("reports API details without leaking the key or control characters", async () => {
  mock({
    ...quote(1),
    "metadata.get_cost": Response.json(
      {
        detail: {
          case: "x",
          message: `bad ${key}\u001b[31m ${btoa(key + ":")}`,
        },
      },
      { status: 422 },
    ),
  });
  const e = await ask("trades", esm2).catch((e) => e);
  expect(e.message).toContain("metadata.get_cost failed (422). bad [redacted]");
  expect(e.message).not.toContain(key);
  expect(e.message).not.toContain(btoa(key + ":"));
  expect(e.message).not.toContain("\u001b");

  mock({
    "metadata.list_datasets": new Response('{"detail":"Slow down"}', {
      status: 429,
      headers: { "Retry-After": "2" },
    }),
  });
  await expect(ask("datasets")).rejects.toThrow(
    "(429). Slow down Rate limit reached. Retry after 2 seconds.",
  );
  expect(names().filter((n) => n === "metadata.list_datasets")).toHaveLength(1);
});

test("missing or foreign credentials are never sent or printed", async () => {
  delete process.env.DATABENTO_API_KEY;
  await expect(ask("trades", esm2)).rejects.toThrow("Set DATABENTO_API_KEY");
  process.env.DATABENTO_API_KEY = "sk-some-other-secret";
  const e = await ask("trades", esm2).catch((e) => e);
  expect(e.message).toContain("not a Databento key");
  expect(e.message).not.toContain("sk-some");
  expect(sent).toHaveLength(0);
});

test("surfaces warnings and partly resolved symbols", async () => {
  mock({
    ...quote(1),
    "timeseries.get_range": new Response(JSON.stringify(trade) + "\n", {
      status: 206,
      headers: { "X-Warning": '["Warning: 1 day is degraded."]' },
    }),
  });
  const notes = (await ask("trades", esm2, run)).notes!.join(" ");
  expect(notes).toContain("Databento: 1 day is degraded.");
  expect(notes).toContain("did not resolve");
});

test("cancellation stops the request", async () => {
  const abort = new AbortController();
  abort.abort();
  mock({
    "metadata.list_datasets": (s: Sent) => {
      (s.init.signal as AbortSignal).throwIfAborted();
      return [];
    },
  });
  await expect(ask("datasets", {}, { signal: abort.signal })).rejects.toThrow(
    "cancelled",
  );
});

test("rejects unbounded, invalid or misspelled requests before any call", async () => {
  const cases: [string, Record<string, string>, string][] = [
    ["trades", { ...esm2, end: "" }, "both --start and --end"],
    ["trades", { ...esm2, end: "2022-06-06" }, "after --start"],
    ["trades", { ...esm2, start: "2022-02-30" }, "Invalid start"],
    ["trades", { ...esm2, start: "06/06/2022" }, "Invalid start"],
    ["trades", { ...esm2, symbol: "" }, "Choose a --symbol"],
    ["trades", { ...esm2, symbol: "ALL_SYMBOLS,ESM2" }, "cannot be combined"],
    ["trades", { ...esm2, dataset: "" }, "Choose a --dataset"],
    ["trades", { ...esm2, dataset: "../x" }, "Invalid dataset"],
    ["trades", { ...esm2, strat: "1" }, "Unknown parameter strat"],
    ["trades", { ...esm2, symbol: "ESM2,ES.c.0" }, "separately"],
    [
      "trades",
      { ...esm2, symbol: "ES.c.0", dataset: "XNAS.ITCH" },
      "no continuous",
    ],
    ["trades", { ...esm2, symbol: "SPY.OPT", dataset: "XNAS.ITCH" }, "parent"],
    ["trades", { ...esm2, stype_in: "ticker" }, "Invalid stype_in"],
    ["statistics", { ...esm2, stat: "oi" }, "Unknown stat"],
    ["ohlcv-1d", { ...esm2, pivot: "vwap" }, "Invalid pivot"],
    ["constructor", {}, "Unknown Databento resource"],
  ];
  for (const [resource, params, message] of cases)
    await expect(ask(resource, params, run)).rejects.toThrow(message);
  for (const limit of [0, 1.5, 25_001])
    await expect(ask("trades", esm2, { limit })).rejects.toThrow("--limit");
  expect(sent).toHaveLength(0);
});

test("accepts documented time formats, zones and nanoseconds", async () => {
  mock(quote(1));
  for (const [start, end] of [
    ["2022-06-06T00:00", "2022-06-06T00:10"],
    ["2022-06-06T00:00:00.000000001", "2022-06-06T00:00:00.000000002"],
    // 01:00 in New York is after 02:00 UTC.
    ["2022-06-06T02:00Z", "2022-06-06T01:00-04:00"],
    ["1654473600000000000", "2022-06-07"],
    ["2022-03", "2022-04"],
  ])
    await ask("trades", { ...esm2, start, end });
  await expect(
    ask("trades", {
      ...esm2,
      start: "2022-06-06T01:00-04:00",
      end: "2022-06-06T02:00Z",
    }),
  ).rejects.toThrow("after --start");
});

test("whole-dataset requests are explicit and skip symbol mapping", async () => {
  mock({
    ...quote(1),
    "timeseries.get_range": lines({ ...trade, symbol: undefined }),
  });
  await ask("trades", { ...esm2, symbol: "ALL_SYMBOLS" }, run);
  expect(fetched()!.params.map_symbols).toBeUndefined();
});

test("continuous futures show contracts and rolls", async () => {
  mock({
    ...quote(3),
    "symbology.resolve": (s: Sent) =>
      s.params.stype_in === "continuous"
        ? {
            result: {
              "ES.c.0": [
                { d0: "2023-03-16", d1: "2023-03-19", s: "206299" },
                { d0: "2023-03-19", d1: "2023-03-22", s: "95414" },
              ],
            },
            partial: [],
            not_found: [],
          }
        : {
            result: {
              "206299": [{ d0: "2023-03-16", d1: "2023-03-22", s: "ESH3" }],
              // A reused ID: only the interval covering the date may match.
              "95414": [
                { d0: "2023-03-16", d1: "2023-03-18", s: "OLD" },
                { d0: "2023-03-18", d1: "2023-03-22", s: "ESM3" },
              ],
            },
          },
    "timeseries.get_range": lines(
      ohlcv("2023-03-16", "ES.c.0", 240, 206299),
      ohlcv("2023-03-20", "ES.c.0", 241, 95414),
      ohlcv("2023-03-21", "ES.c.0", 242, 95414),
    ),
  });
  const t = await ask(
    "bars",
    {
      symbol: "ES.c.0",
      dataset: "glbx.mdp3",
      start: "2023-03-16",
      end: "2023-03-22",
    },
    run,
  );
  expect(fetched()!.params.stype_in).toBe("continuous");
  expect(t.chart).toBe("candle");
  expect(t.rows.map((r) => [r.ts_event, r.contract, r.volume])).toEqual([
    ["2023-03-16", "ESH3", 34724346],
    ["2023-03-20", "ESM3", 34724346],
    ["2023-03-21", "ESM3", 34724346],
  ]);
  expect(t.notes!.join(" ")).toContain(
    "Rolled 1 time, first into ESM3 on 2023-03-20",
  );
});

test("missing contract names do not block the data", async () => {
  mock({
    ...quote(1),
    "symbology.resolve": new Response("", { status: 500 }),
    "timeseries.get_range": lines(ohlcv("2023-03-16", "ES.c.0", 240)),
  });
  const t = await ask("bars", { ...esm2, symbol: "ES.c.0" }, run);
  expect(t.rows).toHaveLength(1);
  expect(t.notes!.join(" ")).toContain("Contract names are unavailable");
});

test("compares symbols by pivot and never draws mixed candles", async () => {
  const body = () =>
    lines(
      ohlcv("2025-09-30", "AAPL", 254.63, 38, 90),
      ohlcv("2025-09-30", "NVDA", 186.58, 11667, 90),
      ohlcv("2025-10-01", "NVDA", 187.24, 11667, 90),
    );
  const params = { ...window, symbol: "AAPL,NVDA", dataset: "EQUS.SUMMARY" };
  mock({ ...quote(3), "timeseries.get_range": body });
  const plain = await ask("bars", params, run);
  expect(plain.chart).toBe("table");
  expect(plain.notes!.join(" ")).toContain("Set pivot=close");
  const t = await ask("bars", { ...params, pivot: "close" }, run);
  expect(t).toMatchObject({
    chart: "line",
    y: ["AAPL", "NVDA"],
    units: { AAPL: "USD", NVDA: "USD" },
    rows: [
      { ts_event: "2025-09-30", AAPL: 254.63, NVDA: 186.58 },
      { ts_event: "2025-10-01", AAPL: null, NVDA: 187.24 },
    ],
  });
});

test("keeps venues apart when one symbol trades on several", async () => {
  mock({
    ...quote(2),
    "timeseries.get_range": () =>
      lines(
        ohlcv("2025-09-30", "AAPL", 1, 38, 81),
        ohlcv("2025-09-30", "AAPL", 2, 38, 82),
      ),
  });
  const params = { ...window, symbol: "AAPL", dataset: "XNAS.BASIC" };
  expect((await ask("bars", params, run)).chart).toBe("table");
  const t = await ask("bars", { ...params, pivot: "close" }, run);
  expect(t.rows).toEqual([
    { ts_event: "2025-09-30", "AAPL @81": 1, "AAPL @82": 2 },
  ]);
});

const level = (bid: number | null, ask: number | null) => ({
  bid_px: bid === null ? null : bid.toFixed(9),
  ask_px: ask === null ? null : ask.toFixed(9),
  bid_sz: 10,
  ask_sz: 5,
  bid_ct: 5,
  ask_ct: 2,
});

test("flattens quote levels, adds the spread and keeps undefined prices empty", async () => {
  const base = { ...trade, price: null, side: "N" };
  mock({
    ...quote(2),
    "timeseries.get_range": lines(
      { ...base, levels: [level(100, 100.1)] },
      { ...base, levels: [level(100, null)] },
    ),
  });
  const t = await ask("quotes", esm2, run);
  expect(fetched()!.params.schema).toBe("bbo-1m");
  expect(t.rows[0]).toMatchObject({
    price: null,
    bid_px_00: 100,
    ask_px_00: 100.1,
    ask_ct_00: 2,
    mid: 100.05,
    spread: 0.1,
  });
  expect(t.rows[0].spread_bps).toBeCloseTo(9.995, 3);
  expect(t.rows[1]).toMatchObject({
    ask_px_00: null,
    mid: null,
    spread: null,
    spread_bps: null,
  });
});

test("book asks for one record and builds a ladder", async () => {
  const levels = Array.from({ length: 10 }, (_, i) =>
    i < 9 ? level(100 - i, 101 + i) : level(null, null),
  );
  mock({ ...quote(9000), "timeseries.get_range": lines({ ...trade, levels }) });
  const t = await ask("book", esm2, run);
  expect(fetched()!.params).toMatchObject({ schema: "mbp-10", limit: "1" });
  expect(t.rows).toHaveLength(18);
  expect(t.rows[8]).toEqual({
    price: 100,
    side: "bid",
    level: 0,
    bid_size: 10,
    ask_size: null,
    orders: 5,
    cumulative: 10,
  });
  expect(t.rows.at(-1)).toMatchObject({
    price: 109,
    side: "ask",
    cumulative: 45,
  });
  expect(t.meta).toMatchObject({ truncated: false, mid: 100.5 });
  await expect(ask("book", { ...esm2, symbol: "A,B" }, run)).rejects.toThrow(
    "one instrument",
  );
});

test("keeps 64-bit order IDs exact", async () => {
  mock({
    ...quote(1),
    "timeseries.get_range": lines({
      ...trade,
      action: "A",
      order_id: "6412345678901234567",
    }),
  });
  const t = await ask("orders", esm2, run);
  expect(t.rows[0].order_id).toBe("6412345678901234567");
});

test("reads single characters that the encoder escapes outside JSON", async () => {
  const raw = JSON.stringify({ ...trade, side: "Q" }).replace(
    '"Q"',
    String.raw`"\'"`,
  );
  mock({ ...quote(1), "timeseries.get_range": new Response(raw + "\n") });
  expect((await ask("trades", esm2, run)).rows[0].side).toBe("'");
});

const stat = (
  symbol: string,
  stat_type: number,
  value: { price?: string; quantity?: string },
  publisher_id = 1,
) => ({
  ...trade,
  hd: { ...trade.hd, publisher_id },
  side: undefined,
  size: undefined,
  ts_ref: "2022-06-05T00:00:00.000000000Z",
  price: null,
  quantity: "9223372036854775807",
  stat_type,
  ...value,
  symbol,
});

test("names and filters statistics while reporting what was billed", async () => {
  mock({
    ...quote(2),
    "timeseries.get_range": lines(
      stat("ESM2", 3, { price: "4110.250000000" }),
      stat("ESM2", 9, { quantity: "2200000" }),
    ),
  });
  const t = await ask("statistics", { ...esm2, stat: "settlement_price" }, run);
  expect(t.rows).toHaveLength(1);
  expect(t.rows[0]).toMatchObject({
    stat_name: "settlement_price",
    price: 4110.25,
    quantity: null,
  });
  expect(t.y).toEqual(["price"]);
  expect(t.notes![0]).toBe("Kept 1 settlement_price rows of 2 billed.");
});

test("open interest counts each option once and pairs calls with puts", async () => {
  const c = "SPY   231117C00486000",
    p = "SPY   231117P00486000",
    later = "SPY   231215C00486000";
  mock({
    ...quote(5),
    "timeseries.get_range": lines(
      stat(c, 9, { quantity: "500" }, 20),
      stat(c, 9, { quantity: "500" }, 22),
      stat(p, 9, { quantity: "300" }, 20),
      stat(later, 9, { quantity: "70" }, 20),
      stat(c, 6, { quantity: "9" }, 20),
    ),
  });
  const t = await ask(
    "open-interest",
    { ...window, symbol: "SPY", expiry: "2023-11-17" },
    run,
  );
  expect(fetched()!.params).toMatchObject({
    dataset: "OPRA.PILLAR",
    symbols: "SPY.OPT",
    stype_in: "parent",
    schema: "statistics",
  });
  expect(t.rows).toEqual([{ strike: 486, calls: 500, puts: 300 }]);
  expect(t).toMatchObject({ x: "strike", y: ["calls", "puts"], chart: "bar" });
});

test("option chains drop spreads and repeats, and pad OCC symbols", async () => {
  const definition = (raw_symbol: string, instrument_class: string) => ({
    ...trade,
    symbol: raw_symbol,
    raw_symbol,
    instrument_class,
    security_update_action: "A",
    expiration: "2023-11-17T00:00:00.000000000Z",
    strike_price: "486.000000000",
    underlying: "SPY",
    currency: "USD",
    min_price_increment: "0.010000000",
    unit_of_measure_qty: "100.000000000",
  });
  const c = "SPY   231117C00486000";
  mock({
    ...quote(4),
    "timeseries.get_range": lines(
      definition("SPY   231117P00486000", "P"),
      definition(c, "C"),
      definition(c, "C"),
      definition("SPREAD", "T"),
    ),
  });
  const t = await ask(
    "option-chain",
    { ...window, symbol: "SPY231117C00486000", right: "c" },
    run,
  );
  expect(fetched()!.params.symbols).toBe(c);
  expect(t.rows).toEqual([
    {
      raw_symbol: c,
      underlying: "SPY",
      expiration: "2023-11-17",
      right: "C",
      strike: 486,
      instrument_id: 3403,
      min_price_increment: 0.01,
      unit_of_measure_qty: 100,
      currency: "USD",
    },
  ]);
});

test("definitions turn undefined sentinels into blanks but keep IDs", async () => {
  mock({
    ...quote(1),
    "timeseries.get_range": lines({
      ...trade,
      raw_symbol: "0700",
      underlying_id: 4294967295,
      contract_multiplier: 2147483647,
      maturity_year: 65535,
      market_depth: 255,
      strike_price: null,
    }),
  });
  const t = await ask("definition", { ...esm2, symbol: "ES.FUT" }, run);
  expect(t.rows[0]).toMatchObject({
    raw_symbol: "0700",
    underlying_id: 4294967295,
    contract_multiplier: null,
    maturity_year: null,
    market_depth: 255,
    strike_price: null,
  });
});

test("status codes become words", async () => {
  mock({
    ...quote(1),
    "timeseries.get_range": lines({
      ...trade,
      action: 8,
      reason: 50,
      trading_event: 0,
      is_trading: "N",
    }),
  });
  const t = await ask(
    "halts",
    { ...esm2, symbol: "GME", dataset: "XNAS.ITCH" },
    run,
  );
  expect(t.rows[0]).toMatchObject({
    action_name: "halt",
    reason_name: "LULD pause",
    is_trading: "N",
  });
});

test("futures curve orders expiries, not download order", async () => {
  mock({
    ...quote(2),
    "symbology.resolve": new Response("", { status: 503 }),
    "timeseries.get_range": lines(
      ohlcv("2022-06-06", "CL.c.2", 66, 3),
      ohlcv("2022-06-06", "CL.c.0", 70, 1),
    ),
  });
  const t = await ask(
    "futures-curve",
    { symbol: "CL", start: "2022-06-06", contracts: "3" },
    run,
  );
  expect(fetched()!.params).toMatchObject({
    symbols: "CL.c.0,CL.c.1,CL.c.2",
    schema: "ohlcv-1d",
    end: "2022-06-07",
  });
  expect(t.rows.map((r) => [r.rank, r.close, r.vs_front])).toEqual([
    [0, 70, 0],
    [2, 66, -4],
  ]);
  expect(t.notes!.join(" ")).toContain("No trades: CL.c.1.");
});

test("cost compares whole-window quotes and never downloads", async () => {
  mock({
    ...quote(10),
    "metadata.get_cost": (s: Sent) => (s.params.schema === "mbo" ? 9 : 0.5),
  });
  const t = await ask("cost", { ...esm2, schema: "trades,mbo" }, run);
  expect(t.rows.map((r) => [r.schema, r.cost_usd])).toEqual([
    ["mbo", 9],
    ["trades", 0.5],
  ]);
  expect(sent.every((s) => s.params.limit === undefined)).toBe(true);
  expect(fetched()).toBeUndefined();
  await expect(ask("cost", { ...esm2, schema: "nope" })).rejects.toThrow(
    "Choose --param schema",
  );
});

test("unit prices keep modes apart", async () => {
  mock({
    "metadata.list_unit_prices": [
      {
        mode: "historical-streaming",
        unit_prices: { "mbp-1": 0.04, trades: 280 },
      },
      { mode: "live", unit_prices: { "mbp-1": 0.05 } },
    ],
  });
  const t = await ask("prices", { dataset: "OPRA.PILLAR" });
  expect(t.rows).toEqual([
    { schema: "trades", "historical-streaming": 280, live: null },
    { schema: "mbp-1", "historical-streaming": 0.04, live: 0.05 },
  ]);
  expect(t.y).toEqual(["historical-streaming"]);
});

test("data quality converts the exclusive end and flags clipped lists", async () => {
  mock({
    "metadata.get_dataset_condition": [
      {
        date: "2022-06-06",
        condition: "available",
        last_modified_date: "2023-03-01",
      },
      {
        date: "2022-06-07",
        condition: "degraded",
        last_modified_date: "2023-03-01",
      },
    ],
  });
  const t = await ask(
    "condition",
    { dataset: "GLBX.MDP3", ...window },
    { limit: 1 },
  );
  expect(sent[0].params).toMatchObject({
    start_date: "2022-06-06",
    end_date: "2022-06-09",
  });
  expect(t.rows).toHaveLength(1);
  expect(t.notes).toEqual([
    "Showing 1 of 2 rows. Raise --limit to see more.",
    "1 available, 1 degraded",
  ]);
});

test("symbol maps keep unresolved symbols visible", async () => {
  mock({
    "symbology.resolve": {
      result: { ESM2: [{ d0: "2022-06-06", d1: "2022-06-10", s: "3403" }] },
      partial: [],
      not_found: ["NOPE"],
    },
  });
  const t = await ask("resolve", { ...esm2, symbol: "ESM2,NOPE" });
  expect(t.rows).toEqual([
    {
      symbol: "ESM2",
      start: "2022-06-06",
      end: "2022-06-10",
      resolved: "3403",
      status: "ok",
    },
    {
      symbol: "NOPE",
      start: null,
      end: null,
      resolved: null,
      status: "not found",
    },
  ]);
  expect(t.notes).toEqual(["Not found: NOPE."]);
});

test("availability and dataset lists", async () => {
  mock({
    "metadata.get_dataset_range": {
      start: "2018-05-01T00:00:00.000000000Z",
      end: "2025-01-30T00:00:00.000000000Z",
      schema: {
        mbo: {
          start: "2018-05-01T00:00:00.000000000Z",
          end: "2025-01-30T00:00:00.000000000Z",
        },
      },
    },
    "metadata.list_datasets": ["GLBX.MDP3", "NEW.FEED"],
  });
  expect((await ask("availability", { dataset: "XNAS.ITCH" })).rows).toEqual([
    {
      schema: "mbo",
      start: "2018-05-01T00:00:00Z",
      end: "2025-01-30T00:00:00Z",
    },
  ]);
  expect((await ask("datasets")).rows).toMatchObject([
    { dataset: "GLBX.MDP3", title: "CME Globex MDP 3.0" },
    { dataset: "NEW.FEED", title: null },
  ]);
});

const master = {
  symbol: "AAPL",
  start: "2024-01-01",
  end: "2024-02-01",
  countries: "US",
};
const event = {
  event: "SHOCH",
  event_date: "2024-01-19",
  issuer_name: "Apple Inc",
  us_code: "037833100",
  rate_info: {},
  event_info: { new_shares_outstanding: "15441881000", new_isin: "0123" },
};

test("reference data cannot be quoted, so it needs explicit confirmation", async () => {
  const t = await ask("corporate-actions", master);
  expect(t.rows[0].cost_usd).toBeNull();
  await expect(ask("corporate-actions", master, run)).rejects.toThrow(
    "license=confirmed",
  );
  await expect(
    ask(
      "corporate-actions",
      { ...master, license: "confirmed" },
      { run: true },
    ),
  ).rejects.toThrow("--max-cost");
  expect(sent).toHaveLength(0);
});

test("reference data never allocates ISINs and flattens nested events", async () => {
  mock({ "corporate_actions.get_range": lines(event) });
  const t = await ask(
    "corporate-actions",
    { ...master, license: "confirmed", events: "SHOCH" },
    run,
  );
  expect(sent[0].params).toEqual({
    symbols: "AAPL",
    stype_in: "raw_symbol",
    start: "2024-01-01",
    end: "2024-02-01",
    allocate_isins: "false",
    compression: "none",
    events: "SHOCH",
    countries: "US",
  });
  expect(t.rows[0]).toMatchObject({
    us_code: "037833100",
    "event_info.new_shares_outstanding": 15441881000,
    "event_info.new_isin": "0123",
  });
  expect(t.meta!.truncated).toBe(false);
});

test("reference data has no server limit, so stop early and say so", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    pull(c) {
      c.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n"));
    },
    cancel() {
      cancelled = true;
    },
  });
  mock({ "corporate_actions.get_range": new Response(body) });
  const t = await ask(
    "corporate-actions",
    { ...master, license: "confirmed" },
    { ...run, limit: 3 },
  );
  expect(t.rows).toHaveLength(3);
  expect(t.meta!.truncated).toBe(true);
  expect(t.notes![0]).toContain("first 3 records. The total is unknown");
  expect(cancelled).toBe(true);
});

test("the guide works offline and every catalog entry is usable", async () => {
  delete process.env.DATABENTO_API_KEY;
  expect((await ask("coverage")).rows.length).toBeGreaterThan(30);
  expect((await ask("schemas")).rows).toHaveLength(19);
  expect(sent).toHaveLength(0);
  expect(new Set(catalog.map((e) => e.id)).size).toBe(catalog.length);

  process.env.DATABENTO_API_KEY = key;
  mock({
    ...quote(1),
    "metadata.list_datasets": [],
    "metadata.list_schemas": [],
    "metadata.list_fields": [],
    "metadata.list_publishers": [],
    "metadata.list_unit_prices": [],
    "metadata.get_dataset_range": {},
    "metadata.get_dataset_condition": [],
    "symbology.resolve": { result: {} },
    "corporate_actions.list_events": {},
    "corporate_actions.list_enums": { ACTION: [] },
  });
  for (const e of catalog) {
    // Run each documented example as a quote, exactly as the CLI forwards it.
    const args = e.example
      .match(/'[^']*'|\S+/g)!
      .map((a) => a.replaceAll("'", ""));
    expect(args.slice(0, 3)).toEqual(["tape", "db", e.id]);
    const params: Record<string, string> = {};
    let limit = 100;
    for (let i = 3; i < args.length; i++) {
      const flag = args[i];
      if (flag === "--run") continue;
      const value = args[++i];
      if (flag === "--limit") limit = Number(value);
      else if (flag === "--param")
        params[value.split("=")[0]] = value.split("=")[1];
      else if (flag !== "--max-cost") params[flag.slice(2)] = value;
    }
    await ask(e.id, params, { limit });
  }
  expect(fetched()).toBeUndefined();
});
