// Read-only adapter for the Public.com Individual API.
// Spec: https://github.com/PublicDotCom/public-openapi  Docs: https://public.com/api/docs
import { oneLine } from "./model";
import type {
  DataEntry,
  DataTable,
  ProviderRequest,
  Row,
  Scalar,
} from "./provider";

const SOURCE = "Public.com";
// Fixed on purpose. An overridable host could be used to capture the secret.
const HOST = "https://api.public.com";

// Every request goes through this list. Nothing here can place, replace,
// cancel or preflight an order. The POST entries are lookups with a JSON body.
const GATEWAY = "/userapigateway";
const OPS = {
  account: ["GET", `${GATEWAY}/trading/account`],
  portfolio: ["GET", `${GATEWAY}/trading/{account}/portfolio/v2`],
  history: ["GET", `${GATEWAY}/trading/{account}/history`],
  orders: ["POST", `${GATEWAY}/trading/{account}/order/search`],
  lots: ["GET", `${GATEWAY}/trading/{account}/taxlots/unrealized`],
  symbolLots: ["GET", `${GATEWAY}/trading/{account}/taxlots/unrealized/{0}`],
  instruments: ["GET", `${GATEWAY}/trading/instruments`],
  instrument: ["GET", `${GATEWAY}/trading/instruments/{0}/{1}`],
  bonds: ["GET", `${GATEWAY}/trading/instruments/bonds`],
  bond: ["GET", `${GATEWAY}/marketdata/{account}/bond-details/{0}`],
  quotes: ["POST", `${GATEWAY}/marketdata/{account}/quotes`],
  expirations: ["POST", `${GATEWAY}/marketdata/{account}/option-expirations`],
  chain: ["POST", `${GATEWAY}/marketdata/{account}/option-chain`],
  greeks: ["GET", `${GATEWAY}/option-details/{account}/greeks`],
  strategy: [
    "POST",
    `${GATEWAY}/option-details/{account}/strategy-details/quote`,
  ],
  bars: ["GET", `${GATEWAY}/historicdata/{0}/{1}/{2}`],
  sizedBars: ["GET", `${GATEWAY}/historicdata/{0}/{1}/{2}/{3}`],
  eventBars: ["GET", `${GATEWAY}/historicdata/event-contracts/{0}/bars/{1}`],
  events: ["POST", `${GATEWAY}/eventcontract/summary`],
  eventCategories: ["GET", `${GATEWAY}/eventcontract/summary/categories`],
  event: ["GET", `${GATEWAY}/eventcontract/details/{0}`],
} as const;
type Op = keyof typeof OPS;
type Query = [string, string][];
type Obj = Record<string, unknown>;

// ---------------------------------------------------------------- values

const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
// Prices, sizes and money arrive as decimal strings.
function num(v: unknown): number | null {
  if (typeof v !== "number" && (typeof v !== "string" || !v.trim()))
    return null;
  if (
    typeof v === "string" &&
    !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(v.trim())
  )
    return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
const text = (v: unknown): string | null =>
  typeof v === "string" ? oneLine(v) || null : null;
const flag = (v: unknown): boolean | null =>
  typeof v === "boolean" ? v : null;
const items = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
function required(body: unknown, key: string): Obj[] {
  const value = obj(body)[key];
  if (!Array.isArray(value))
    throw new Error(`Unexpected Public.com response: missing ${key}.`);
  // Dropping a damaged record would leave a gap that looks like real data.
  if (value.some((v) => !isObj(v)))
    throw new Error(`Unexpected Public.com response: damaged ${key}.`);
  return items(value);
}
const texts = (v: unknown): string | null =>
  Array.isArray(v) ? v.map(text).filter(Boolean).join(", ") || null : null;
const round = (n: number) => Number(n.toFixed(6));
const mean = (...values: (number | null)[]) => {
  const known = values.filter((v) => v !== null);
  return known.length
    ? round(known.reduce((a, b) => a + b, 0) / known.length)
    : null;
};
// Keep every decimal the prices carry. Six are too few for small tokens.
const places = (n: number) => {
  const [digits, power = "0"] = String(n).split("e");
  return Math.max(0, (digits.split(".")[1] ?? "").length - Number(power));
};
const exact = (n: number, ...from: number[]) =>
  Number(n.toFixed(Math.min(100, Math.max(...from.map(places)) + 1)));
// An ask of zero means nobody is offering.
const mid = (bid: number | null, ask: number | null) =>
  bid === null || !ask ? null : exact((bid + ask) / 2, bid, ask);
const width = (bid: number | null, ask: number | null) =>
  bid === null || !ask ? null : exact(ask - bid, bid, ask);
const ratio = (a: number | null, b: number | null) =>
  a === null || !b ? null : round(a / b);
const total = (rows: Row[], key: string) => {
  const known = rows.map((r) => r[key]).filter((v) => typeof v === "number");
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};
const byText = (key: string) => (a: Row, b: Row) => {
  const x = String(a[key] ?? ""),
    y = String(b[key] ?? "");
  return x < y ? -1 : x > y ? 1 : 0;
};
const byNumber = (key: string) => (a: Row, b: Row) =>
  Number(b[key] ?? -Infinity) - Number(a[key] ?? -Infinity) || 0;

// Timestamps carry New York offsets that change with daylight saving time.
const byTime = (a: Row, b: Row) => {
  const at = (r: Row) =>
    /^\d{4}-\d\d-\d\d/.test(String(r.timestamp))
      ? Date.parse(String(r.timestamp))
      : NaN;
  return at(a) - at(b) || byText("timestamp")(a, b);
};

const OSI = /^([A-Z0-9.]{1,6}?)(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;
function option(symbol: string | null) {
  const m = symbol?.replace(/\s+/g, "").match(OSI);
  if (!m) return null;
  return {
    underlying: m[1],
    expiry: `20${m[2]}-${m[3]}-${m[4]}`,
    side: m[5] === "C" ? "CALL" : "PUT",
    strike: Number(m[6]) / 1000,
  };
}

// ------------------------------------------------------------ parameters

const TYPES: Record<string, string> = {
  STOCK: "EQUITY",
  ETF: "EQUITY",
  FUND: "EQUITY",
  EQUITY: "EQUITY",
  CRYPTO: "CRYPTO",
  OPTION: "OPTION",
  INDEX: "INDEX",
  BOND: "BOND",
  TREASURY: "TREASURY",
  ALT: "ALT",
  EVENT: "EVENTCONTRACT",
  EVENTCONTRACT: "EVENTCONTRACT",
  MULTI_LEG_INSTRUMENT: "MULTI_LEG_INSTRUMENT",
};
const PERIODS: Record<string, string> = {
  "1D": "DAY",
  "1W": "WEEK",
  "1M": "MONTH",
  "3M": "QUARTER",
  "6M": "HALF_YEAR",
  "1Y": "YEAR",
  "5Y": "FIVE_YEARS",
  "10Y": "TEN_YEARS",
};
for (const p of [...Object.values(PERIODS), "ALL", "YTD", "SINCE_PURCHASE"])
  PERIODS[p] = p;
const SIZES: Record<string, string> = {
  "1MIN": "ONE_MINUTE",
  "5MIN": "FIVE_MINUTES",
  "10MIN": "TEN_MINUTES",
  "15MIN": "FIFTEEN_MINUTES",
  "30MIN": "THIRTY_MINUTES",
  "1H": "ONE_HOUR",
  "1D": "ONE_DAY",
  "1W": "ONE_WEEK",
  "1MO": "ONE_MONTH",
  "3MO": "THREE_MONTHS",
  "6MO": "SIX_MONTHS",
  "1Y": "ONE_YEAR",
};
for (const s of Object.values(SIZES)) SIZES[s] = s;
const SESSIONS: Record<string, string> = {
  REGULAR: "REGULAR_HOURS",
  EXTENDED: "REGULAR_AND_EXTENDED_HOURS",
  ALL: "ALL_SESSIONS",
};
for (const s of Object.values(SESSIONS)) SESSIONS[s] = s;
const set = (names: string) =>
  Object.fromEntries(names.split(" ").map((n) => [n, n]));
const ACCESS = set("BUY_AND_SELL LIQUIDATION_ONLY DISABLED");
const STATUSES = set(
  "NEW PARTIALLY_FILLED CANCELLED QUEUED_CANCELLED FILLED REJECTED PENDING_REPLACE PENDING_CANCEL EXPIRED REPLACED",
);
const FREQUENCIES = set(
  "ALL ONCE FIFTEEN_MINUTES ONE_HOUR ONE_DAY ONE_WEEK ONE_MONTH ONE_YEAR",
);

function day(value: string, name: string) {
  const time = Date.parse(value + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  )
    throw new Error(`${name} must be a date like 2026-01-31.`);
  return value;
}
// Options expire on New York dates.
const newYork = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const today = () => newYork.format(new Date());
const newYorkTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/New_York",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
// Late-closing ETF and index options trade until 4:15 PM.
const ended = (expiry: string) =>
  expiry === today() && newYorkTime.format(new Date()) >= "16:15";
const daysFrom = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

class Params {
  private values = new Map<string, string>();
  constructor(
    params: Record<string, string>,
    private resource: string,
    allowed: string[],
  ) {
    for (const [key, value] of Object.entries(params)) {
      const name = key.toLowerCase().replaceAll("-", "_");
      if (typeof value !== "string" || !value.trim()) continue;
      // A misspelled filter would otherwise return unfiltered data.
      if (!allowed.includes(name))
        throw new Error(
          `${resource} does not take "${oneLine(key)}". Use: ${allowed.join(", ") || "no parameters"}.`,
        );
      this.values.set(name, value.trim());
    }
  }
  get(name: string) {
    return this.values.get(name);
  }
  need(name: string) {
    const value = this.get(name);
    if (!value) throw new Error(`${this.resource} needs ${name}.`);
    return value;
  }
  list(name: string) {
    return (this.get(name) ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  pick(value: string, choices: Record<string, string>, name: string) {
    const found = Object.hasOwn(choices, value.toUpperCase())
      ? choices[value.toUpperCase()]
      : undefined;
    if (!found)
      throw new Error(
        `Unknown ${name} "${oneLine(value)}". Use: ${Object.keys(choices).join(", ")}.`,
      );
    return found;
  }
  one(name: string, choices: Record<string, string>) {
    const value = this.get(name);
    return value === undefined ? undefined : this.pick(value, choices, name);
  }
  many(name: string, choices: Record<string, string>) {
    return this.list(name).map((v) => this.pick(v, choices, name));
  }
  number(name: string) {
    const value = this.get(name);
    if (value === undefined) return undefined;
    const n = num(value);
    if (n === null) throw new Error(`${name} must be a number.`);
    return n;
  }
  bool(name: string) {
    const value = this.get(name)?.toLowerCase();
    if (value === undefined) return undefined;
    if (value !== "true" && value !== "false")
      throw new Error(`${name} must be true or false.`);
    return value === "true";
  }
  date(name: string) {
    const value = this.get(name);
    return value === undefined ? undefined : day(value, name);
  }
  range() {
    const start = this.date("start"),
      end = this.date("end");
    if (start && end && start > end)
      throw new Error("start must not be after end.");
    return { start, end };
  }
}

function ticker(value: string) {
  const symbol = value.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z0-9^][A-Z0-9.^_-]{0,79}$/.test(symbol))
    throw new Error(`"${oneLine(value)}" is not a valid symbol.`);
  return symbol;
}
type Instrument = { symbol: string; type: string };
// "AAPL", an option symbol, or an explicit "CRYPTO:BTC".
function instrument(
  value: string,
  p: Params,
  allowed: string[],
  fallback = "EQUITY",
): Instrument {
  const [head, tail] = value.split(":", 2).map((s) => s.trim());
  const symbol = ticker(tail ?? head);
  const type = tail
    ? p.pick(head, TYPES, "type")
    : (p.one("type", TYPES) ?? (option(symbol) ? "OPTION" : fallback));
  if (!allowed.includes(type))
    throw new Error(
      `Type ${type} is not supported here. Use: ${allowed.join(", ")}.`,
    );
  return { symbol, type };
}
const suffixed = (symbol: string, suffix: string) =>
  symbol.endsWith(suffix) ? symbol : symbol + suffix;

// ------------------------------------------------------------- transport

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });

class Client {
  private token?: string;
  private secret = "";
  accountId = "";
  constructor(private signal?: AbortSignal) {}

  account() {
    const id = process.env.PUBLIC_ACCOUNT_ID?.trim();
    if (!id)
      throw new Error(
        "Set PUBLIC_ACCOUNT_ID to the account to read. Tape never picks one for you.",
      );
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))
      throw new Error("PUBLIC_ACCOUNT_ID is not a valid account ID.");
    return (this.accountId = id);
  }

  // Server messages can quote the request, so hide anything identifying.
  private redact(message: string) {
    let out = message;
    for (const s of [this.accountId, this.secret, this.token])
      if (s) out = out.replaceAll(s, "[hidden]");
    return out.replace(/[A-Za-z0-9_.-]{24,}/g, "[hidden]").slice(0, 160);
  }

  private async send(
    method: string,
    path: string,
    headers: Record<string, string>,
    body: unknown,
    showMessage: boolean,
  ): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      this.signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(30_000);
      let response: Response, raw: string;
      try {
        response = await fetch(HOST + path, {
          method,
          headers: {
            Accept: "application/json",
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
            ...headers,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: this.signal
            ? AbortSignal.any([this.signal, timeout])
            : timeout,
          redirect: "error",
        });
        raw = await response.text();
      } catch {
        this.signal?.throwIfAborted();
        // The original error can carry the URL, which contains the account ID.
        throw new Error(
          timeout.aborted
            ? "Public.com did not respond within 30 seconds."
            : "Could not reach Public.com.",
        );
      }
      const { status } = response;
      if (attempt < 2 && [429, 502, 503, 504].includes(status)) {
        const after = num(response.headers.get("Retry-After"));
        const wait = after === null ? 500 * 2 ** attempt : after * 1000;
        if (wait <= 10_000) {
          await sleep(Math.max(0, wait), this.signal);
          continue;
        }
      }
      let data: unknown;
      try {
        data = JSON.parse(raw);
      } catch {
        if (response.ok)
          throw new Error("Public.com returned a response that is not JSON.");
      }
      if (response.ok) return data;
      const error = obj(data);
      const code = error.errorCode ?? error.code;
      const label =
        `HTTP ${status}` +
        (/^[\w-]{1,24}$/.test(String(code ?? "")) ? `, code ${code}` : "");
      const reason: Record<number, string> = {
        401: "Public.com rejected the credentials. Check PUBLIC_API_SECRET.",
        403: "This API key cannot read that data. Check its scopes and that PUBLIC_ACCOUNT_ID is one of its accounts.",
        404: "Public.com found nothing for that request. Check the symbol and PUBLIC_ACCOUNT_ID.",
        429: "Public.com's rate limit was reached. Wait a moment and try again.",
      };
      const message =
        showMessage && status === 400 ? text(error.message) : null;
      throw new Error(
        `${reason[status] ?? (status === 400 ? "Public.com did not accept the request. Check the symbol, dates and PUBLIC_ACCOUNT_ID." : "Public.com could not complete the request.")} (${label})` +
          (message ? ` Public.com said: ${this.redact(message)}` : ""),
      );
    }
  }

  private async authorize() {
    if (this.token) return this.token;
    const secret = (
      process.env.PUBLIC_API_SECRET || process.env.PUBLIC_PERSONAL_SECRET
    )?.trim();
    if (!secret)
      throw new Error(
        "Set PUBLIC_API_SECRET to a secret key from your Public.com API settings.",
      );
    this.secret = secret;
    const body = await this.send(
      "POST",
      "/userapiauthservice/personal/access-tokens",
      {},
      { validityInMinutes: 5, secret },
      false,
    );
    const token = obj(body).accessToken;
    if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token))
      throw new Error("Public.com did not return an access token.");
    return (this.token = token);
  }

  async call(
    op: Op,
    options: { path?: string[]; query?: Query; body?: unknown } = {},
  ) {
    const [method, template] = OPS[op];
    const scoped = template.includes("{account}");
    let path: string = template;
    if (scoped)
      path = path.replace("{account}", encodeURIComponent(this.account()));
    path = path.replace(/\{(\d)\}/g, (_, i) =>
      encodeURIComponent(options.path![Number(i)]),
    );
    const query = new URLSearchParams(options.query).toString();
    const token = await this.authorize();
    return this.send(
      method,
      path + (query ? "?" + query : ""),
      { Authorization: `Bearer ${token}` },
      options.body,
      !template.includes("/trading/{account}"),
    );
  }
}

// ---------------------------------------------------------------- tables

type Context = { api: Client; p: Params; limit: number; pages: number };
type Result = Omit<DataTable, "source">;
type Handler = (c: Context) => Promise<Result>;

const USD = (...keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, "USD"]));
const PCT = (...keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, "percent"]));
const cut = (shown: number, found: number, which: string) =>
  shown < found
    ? [`Showing ${which} ${shown} of ${found}. Raise --limit for more.`]
    : [];
const PERSONAL = "Personal account data. Identifiers are removed.";

function quoteRow(q: Obj): Row {
  const change = obj(q.oneDayChange);
  const bid = num(q.bid),
    ask = num(q.ask);
  return {
    symbol: text(obj(q.instrument).symbol),
    type: text(obj(q.instrument).type),
    last: num(q.last),
    change: num(change.change),
    change_percent: num(change.percentChange),
    previous_close: num(q.previousClose),
    bid,
    ask,
    mid: mid(bid, ask),
    spread: width(bid, ask),
    bid_size: num(q.bidSize),
    ask_size: num(q.askSize),
    volume: num(q.volume),
    open_interest: num(q.openInterest),
    last_at: text(q.lastTimestamp),
    status: text(q.outcome),
  };
}
function greekRow(v: unknown): Row {
  const g = obj(v);
  return {
    implied_volatility: num(g.impliedVolatility),
    delta: num(g.delta),
    gamma: num(g.gamma),
    theta: num(g.theta),
    vega: num(g.vega),
    rho: num(g.rho),
  };
}

const quotes: Handler = async ({ api, p, limit }) => {
  const wanted = p
    .need("symbol")
    .split(",")
    .filter((s) => s.trim())
    .map((s) => instrument(s, p, ["EQUITY", "OPTION", "CRYPTO", "INDEX"]));
  const body = await api.call("quotes", { body: { instruments: wanted } });
  const rows = required(body, "quotes").map((q) => {
    const detail = obj(q.optionDetails);
    const row = quoteRow(q);
    return row.type === "OPTION"
      ? {
          ...row,
          strike: num(detail.strikePrice),
          ...greekRow(detail.greeks),
        }
      : row;
  });
  const seen = new Set(rows.map((r) => r.symbol));
  const missing = wanted.filter((w) => !seen.has(w.symbol));
  const indexes = rows.filter((r) => r.type === "INDEX").length;
  const priced = USD(
    "last",
    "change",
    "previous_close",
    "bid",
    "ask",
    "mid",
    "spread",
  );
  // One column holds one unit, so a mix of points and dollars has none.
  if (indexes)
    for (const k of Object.keys(priced))
      priced[k] = indexes === rows.length ? "points" : "";
  // Seen after hours: the change ends at the close and last trades on.
  const apart = rows.filter((r) => {
    const [last, before, change] = [r.last, r.previous_close, r.change].map(
      num,
    );
    return (
      last !== null &&
      before !== null &&
      change !== null &&
      Math.abs(last - before - change) > Math.max(0.011, before * 1e-4)
    );
  }).length;
  return {
    title: rows.length === 1 ? `${rows[0].symbol} quote` : "Quotes",
    rows: rows.slice(0, limit),
    x: "symbol",
    y: ["change_percent"],
    chart: "rank",
    units: {
      ...priced,
      ...PCT("change_percent"),
      implied_volatility: "ratio",
    },
    notes: [
      ...(apart
        ? [
            `For ${apart} of ${rows.length}, last minus previous close differs from the reported change. Last can include trades outside regular hours.`,
          ]
        : []),
      ...cut(Math.min(limit, rows.length), rows.length, "the first"),
      ...(missing.length
        ? [`No quote returned for ${missing.map((m) => m.symbol).join(", ")}.`]
        : []),
      ...(rows.some((r) => r.type === "INDEX")
        ? ["Index values are points, not dollars."]
        : []),
    ],
  };
};

// The API takes a period measured back from today, not a date range.
function periodFor(start: string) {
  const days = daysFrom(start, today());
  const steps: [number, string][] = [
    [6, "WEEK"],
    [27, "MONTH"],
    [88, "QUARTER"],
    [180, "HALF_YEAR"],
    [364, "YEAR"],
    [1824, "FIVE_YEARS"],
    [3650, "TEN_YEARS"],
  ];
  return steps.find(([max]) => days <= max)?.[1] ?? "ALL";
}
async function fetchBars(api: Client, p: Params, item: Instrument) {
  const { start, end } = p.range();
  const purchase = p.date("purchase_date");
  const period =
    p.one("period", PERIODS) ??
    (purchase ? "SINCE_PURCHASE" : start ? periodFor(start) : "YEAR");
  if ((period === "SINCE_PURCHASE") !== Boolean(purchase))
    throw new Error("period SINCE_PURCHASE and purchase_date go together.");
  const size = p.one("aggregation", SIZES);
  const session = p.one("session", SESSIONS);
  const ipo = p.date("ipo_date");
  const query: Query = [];
  if (purchase) query.push(["purchaseDate", purchase]);
  if (session) query.push(["tradingSessionToggle", session]);
  if (ipo) query.push(["ipoDate", ipo]);
  const symbol =
    item.type === "EVENTCONTRACT"
      ? suffixed(item.symbol, "-EVENTCONTRACT")
      : item.symbol;
  const path = [item.type, symbol, period];
  const body = obj(
    await api.call(size ? "sizedBars" : "bars", {
      path: size ? [...path, size] : path,
      query,
    }),
  );
  if (!isObj(body.regularMarket))
    throw new Error("Unexpected Public.com response: missing regularMarket.");
  const rows: Row[] = [];
  let earliest = "";
  for (const [key, name] of [
    ["preMarketOvernight", "overnight"],
    ["preMarket", "pre-market"],
    ["regularMarket", "regular"],
    ["afterMarket", "after-hours"],
    ["postMarketOvernight", "overnight"],
  ])
    for (const b of items(obj(body[key]).bars)) {
      const timestamp = text(b.timestamp);
      if (!timestamp)
        throw new Error("Unexpected Public.com response: a bar has no time.");
      const date = timestamp.slice(0, 10);
      if (!earliest || date < earliest) earliest = date;
      if ((start && date < start) || (end && date > end)) continue;
      rows.push({
        timestamp,
        open: num(b.open),
        high: num(b.high),
        low: num(b.low),
        close: num(b.close),
        volume: num(b.volume),
        gain: num(b.gainAmount),
        gain_percent: num(b.gainPercentage),
        session: name,
      });
    }
  // Allow a week for weekends and holidays before calling a start missing.
  const late =
    start && /^\d{4}-/.test(earliest) && daysFrom(start, earliest) > 7
      ? [`${item.symbol} bars begin ${earliest}, after the requested ${start}.`]
      : [];
  return { rows: rows.sort(byTime), body, period, size, late };
}
const BAR_TYPES = ["EQUITY", "CRYPTO", "OPTION", "INDEX", "EVENTCONTRACT"];

const bars: Handler = async ({ api, p, limit }) => {
  const item = instrument(p.need("symbol"), p, BAR_TYPES);
  const { rows, body, period, size, late } = await fetchBars(api, p, item);
  const shown = rows.slice(-limit);
  const before = num(body.previousClosePrice),
    final = num(shown.at(-1)?.close);
  const unit =
    item.type === "INDEX"
      ? "points"
      : item.type === "EVENTCONTRACT"
        ? "USD per $1 contract"
        : "USD";
  return {
    title: `${item.symbol} price history`,
    rows: shown,
    x: "timestamp",
    y: ["open", "high", "low", "close"],
    chart: "candle",
    units: {
      open: unit,
      high: unit,
      low: unit,
      close: unit,
      gain: unit,
      ...PCT("gain_percent"),
    },
    notes: [
      ...cut(shown.length, rows.length, "the latest"),
      ...late,
      ...(rows.length ? [] : ["No bars in that range."]),
      ...(shown.some((r) => r.gain !== null || r.gain_percent !== null)
        ? [
            `gain and gain_percent run from the close before the period${before === null ? "" : ` (${before})`}. They are not changes per bar. Use --y close --transform return for those.`,
          ]
        : []),
    ],
    meta: {
      type: item.type,
      period,
      aggregation: size ?? "default",
      previous_close: before,
      period_gain: num(body.totalGainLoss),
      period_gain_percent: num(body.totalGainLossPercentage),
      // The provider's period gain can come from the last open, not the close.
      close_change: final === null || !before ? null : round(final - before),
      close_change_percent:
        final === null || !before ? null : round((final / before - 1) * 100),
    },
  };
};

const compare: Handler = async ({ api, p, limit }) => {
  const basis = p.get("basis") ?? "performance";
  if (!["performance", "close"].includes(basis))
    throw new Error("Use --param basis=close or basis=performance.");
  const wanted = p
    .list("symbol")
    .map((s) => instrument(s, p, ["EQUITY", "CRYPTO", "OPTION", "INDEX"]));
  const names = [...new Set(wanted.map((w) => w.symbol))];
  if (names.length !== wanted.length || names.length < 2 || names.length > 10)
    throw new Error(
      "compare needs 2 to 10 different symbols, comma separated.",
    );
  const closes = new Map<string, Record<string, number>>();
  const late: string[] = [];
  for (const item of wanted) {
    const found = await fetchBars(api, p, item);
    late.push(...found.late);
    for (const row of found.rows) {
      if (typeof row.close !== "number" || row.close <= 0) continue;
      const at = String(row.timestamp);
      closes.set(at, { ...closes.get(at), [item.symbol]: row.close });
    }
  }
  // Only shared timestamps give every line the same starting point.
  const shared = [...closes]
    .filter(([, v]) => names.every((n) => v[n] !== undefined))
    .sort(([a], [b]) => byTime({ timestamp: a }, { timestamp: b }));
  if (!shared.length)
    throw new Error(
      "Those symbols share no bar times. Try aggregation=1D or session=REGULAR.",
    );
  const shown = shared.slice(-limit);
  const base = shown[0][1];
  const gaps = [
    ...late,
    ...(shared.length < closes.size
      ? [`Left out ${closes.size - shared.length} times not shared by all.`]
      : []),
  ];
  if (basis === "close")
    return {
      title: names.join(" · ") + " closes",
      rows: shown.map(([timestamp, values]) => ({ timestamp, ...values })),
      x: "timestamp",
      y: names,
      chart: names.length > 6 ? "heatmap" : "line",
      units: Object.fromEntries(
        wanted.map((w) => [w.symbol, w.type === "INDEX" ? "points" : "USD"]),
      ),
      notes: [
        ...gaps,
        ...cut(shown.length, shared.length, "the latest"),
        "Shared bar timestamps only. Dividends excluded.",
      ],
    };
  return {
    title: `${names.join(" vs ")} performance`,
    rows: shown.map(([timestamp, v]) => ({
      timestamp,
      ...Object.fromEntries(
        names.map((n) => [n, round((v[n] / base[n] - 1) * 100)]),
      ),
    })),
    x: "timestamp",
    y: names,
    chart: names.length > 6 ? "heatmap" : "line",
    units: PCT(...names),
    notes: [
      "Percent change in close since the first bar shown. Dividends are not added.",
      ...cut(shown.length, shared.length, "the latest"),
      ...gaps,
    ],
  };
};

// --------------------------------------------------------------- options

const underlying = (p: Params) =>
  instrument(p.need("symbol"), p, ["EQUITY", "INDEX"]);

async function fetchExpirations(api: Client, item: Instrument) {
  const body = await api.call("expirations", { body: { instrument: item } });
  const dates = obj(body).expirations;
  if (!Array.isArray(dates))
    throw new Error("Unexpected Public.com response: missing expirations.");
  return dates
    .filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort() as string[];
}
async function fetchChain(api: Client, item: Instrument, expiry: string) {
  const body = await api.call("chain", {
    body: { instrument: item, expirationDate: expiry },
  });
  return (["calls", "puts"] as const)
    .flatMap((key) =>
      required(body, key).map((q): Row => {
        const detail = obj(q.optionDetails);
        const { symbol, type, spread, status, ...quote } = quoteRow(q);
        return {
          contract: symbol,
          expiry,
          side: key === "calls" ? "CALL" : "PUT",
          strike:
            num(detail.strikePrice) ?? option(String(symbol))?.strike ?? null,
          ...quote,
          mid: num(detail.midPrice) ?? quote.mid,
          volume_to_open_interest: ratio(
            num(quote.volume),
            num(quote.open_interest),
          ),
          ...greekRow(detail.greeks),
        };
      }),
    )
    .filter((r) => r.strike !== null);
}
type Strike = { strike: number; call?: Row; put?: Row };
const root = (r: Row) => option(String(r.contract))?.underlying ?? "";
// Some dates list a second root, such as SPX beside SPXW or an adjusted AAPL1.
const roots = (rows: Row[]) => new Set(rows.map(root)).size;
const ROOTS_NOTE =
  "Several contract roots share this expiration. Prices and volatility use the root with the most strikes.";
function byStrike(rows: Row[]) {
  const strikes = new Map<number, Strike>();
  const size = new Map<string, number>();
  for (const r of rows) size.set(root(r), (size.get(root(r)) ?? 0) + 1);
  // One root per curve. Taking whichever came first would mix them.
  const ranked = [...rows].sort(
    (a, b) => size.get(root(b))! - size.get(root(a))!,
  );
  for (const row of ranked) {
    const strike = Number(row.strike);
    const entry = strikes.get(strike) ?? { strike };
    if (row.side === "CALL") entry.call ??= row;
    else entry.put ??= row;
    strikes.set(strike, entry);
  }
  return [...strikes.values()].sort((a, b) => a.strike - b.strike);
}
// No spot price comes with a chain, so use the strike with delta nearest 0.5.
function atTheMoney(strikes: Strike[]) {
  const side = strikes.some((s) => num(s.call?.delta) !== null)
    ? "call"
    : "put";
  let best = -1,
    distance = Infinity;
  strikes.forEach((s, i) => {
    const delta = num(s[side]?.delta);
    if (delta === null) return;
    const d = Math.abs(Math.abs(delta) - 0.5);
    if (d < distance) {
      distance = d;
      best = i;
    }
  });
  return best;
}
function nearMoney(strikes: Strike[], count: number) {
  if (strikes.length <= count) return strikes;
  const at = atTheMoney(strikes);
  const middle = at < 0 ? Math.floor(strikes.length / 2) : at;
  const from = Math.min(
    Math.max(0, middle - Math.floor(count / 2)),
    strikes.length - count,
  );
  return strikes.slice(from, from + count);
}
function strikeRange(p: Params) {
  const min = p.number("min_strike") ?? -Infinity,
    max = p.number("max_strike") ?? Infinity;
  if (min > max) throw new Error("min_strike must not exceed max_strike.");
  return (r: Row) => Number(r.strike) >= min && Number(r.strike) <= max;
}
const nearNote = (shown: number, found: number) =>
  shown < found
    ? [
        `Showing the ${shown} strikes nearest the money of ${found}. Raise --limit for more.`,
      ]
    : [];
const GREEKS_NOTE =
  "Public.com calculates Greeks and implied volatility. 0.25 means 25%.";
const QUOTE_UNITS = {
  ...USD("strike", "last", "change", "previous_close", "bid", "ask", "mid"),
  ...PCT("change_percent"),
  implied_volatility: "ratio",
};

const expirations: Handler = async ({ api, p, limit }) => {
  const item = underlying(p);
  const { start, end } = p.range();
  const now = today();
  const dates = (await fetchExpirations(api, item)).filter(
    (d) => (!start || d >= start) && (!end || d <= end),
  );
  return {
    title: `${item.symbol} option expirations`,
    rows: dates
      .slice(0, limit)
      .map((expiry) => ({ expiry, days: daysFrom(now, expiry) })),
    x: "expiry",
    y: ["days"],
    chart: "table",
    units: { days: "days" },
    notes: cut(Math.min(limit, dates.length), dates.length, "the first"),
  };
};

const chain: Handler = async ({ api, p, limit }) => {
  const item = underlying(p);
  const expiry = day(p.need("expiry"), "expiry");
  const side = p.one("side", {
    CALL: "CALL",
    CALLS: "CALL",
    PUT: "PUT",
    PUTS: "PUT",
  });
  const inside = strikeRange(p);
  const interest = p.number("min_open_interest") ?? 0;
  const rows = (await fetchChain(api, item, expiry)).filter(
    (r) =>
      inside(r) &&
      (!side || r.side === side) &&
      (!interest || Number(r.open_interest) >= interest),
  );
  let shown = rows;
  if (rows.length > limit) {
    const strikes = byStrike(rows);
    const kept = new Set(
      nearMoney(strikes, Math.max(1, Math.floor(limit / (side ? 1 : 2)))).map(
        (s) => s.strike,
      ),
    );
    shown = rows.filter((r) => kept.has(Number(r.strike))).slice(0, limit);
  }
  return {
    title: `${item.symbol} ${expiry} option chain`,
    rows: shown,
    x: "strike",
    y: ["mid"],
    chart: "table",
    units: QUOTE_UNITS,
    notes: [
      GREEKS_NOTE,
      ...(shown.length < rows.length
        ? [
            `Showing ${shown.length} of ${rows.length} contracts, nearest the money. Raise --limit for more.`,
          ]
        : []),
    ],
    meta: { contracts: rows.length, expiry },
  };
};

const smile: Handler = async ({ api, p, limit }) => {
  const item = underlying(p);
  const expiry = day(p.need("expiry"), "expiry");
  const inside = strikeRange(p);
  const listed = (await fetchChain(api, item, expiry)).filter(inside);
  const several = roots(listed) > 1;
  const strikes = byStrike(listed).filter(
    (s) =>
      num(s.call?.implied_volatility) !== null ||
      num(s.put?.implied_volatility) !== null,
  );
  const shown = nearMoney(strikes, limit);
  return {
    title: `${item.symbol} ${expiry} volatility smile`,
    rows: shown.map(({ strike, call, put }) => ({
      strike,
      call_iv: num(call?.implied_volatility),
      put_iv: num(put?.implied_volatility),
      call_delta: num(call?.delta),
      put_delta: num(put?.delta),
    })),
    x: "strike",
    y: ["call_iv", "put_iv"],
    chart: "line",
    units: { ...USD("strike"), call_iv: "ratio", put_iv: "ratio" },
    notes: [
      GREEKS_NOTE,
      ...(several ? [ROOTS_NOTE] : []),
      ...nearNote(shown.length, strikes.length),
    ],
  };
};

const openInterest: Handler = async ({ api, p, limit }) => {
  const item = underlying(p);
  const expiry = day(p.need("expiry"), "expiry");
  const inside = strikeRange(p);
  const rows = (await fetchChain(api, item, expiry)).filter(inside);
  const strikes = byStrike(rows);
  const shown = nearMoney(strikes, limit);
  const calls = rows.filter((r) => r.side === "CALL"),
    puts = rows.filter((r) => r.side === "PUT");
  const several = roots(rows) > 1;
  // Contracts add across roots, unlike prices.
  const sum = (side: Row[], strike: number, key: string) =>
    total(
      side.filter((r) => Number(r.strike) === strike),
      key,
    );
  return {
    title: `${item.symbol} ${expiry} open interest by strike`,
    rows: shown.map(({ strike }) => ({
      strike,
      call_open_interest: sum(calls, strike, "open_interest"),
      put_open_interest: sum(puts, strike, "open_interest"),
      call_volume: sum(calls, strike, "volume"),
      put_volume: sum(puts, strike, "volume"),
    })),
    x: "strike",
    y: ["call_open_interest", "put_open_interest"],
    chart: "bar",
    units: {
      ...USD("strike"),
      call_open_interest: "contracts",
      put_open_interest: "contracts",
      call_volume: "contracts",
      put_volume: "contracts",
    },
    notes: [
      ...nearNote(shown.length, strikes.length),
      ...(several
        ? ["Counts add every contract root listed at each strike."]
        : []),
      "Put/call ratios cover every strike in the selected range.",
    ],
    meta: {
      put_call_open_interest: ratio(
        total(puts, "open_interest"),
        total(calls, "open_interest"),
      ),
      put_call_volume: ratio(total(puts, "volume"), total(calls, "volume")),
    },
  };
};

async function manyChains({ api, p, pages }: Context) {
  const item = underlying(p);
  const { start, end } = p.range();
  const inside = strikeRange(p);
  const listed = (await fetchExpirations(api, item)).filter(
    (d) => (!start || d >= start) && (!end || d <= end),
  );
  // Volatility of a contract that has stopped trading is noise, often several
  // hundred percent, and would set the scale for every other date.
  const dates = listed.filter((d) => !ended(d));
  const used = dates.slice(0, Math.min(pages, 24));
  const chains: { expiry: string; rows: Row[] }[] = [];
  for (const expiry of used)
    chains.push({
      expiry,
      rows: (await fetchChain(api, item, expiry)).filter(inside),
    });
  if (!chains.length)
    throw new Error("No unexpired option dates in that range.");
  const notes = [
    ...(dates.length < listed.length
      ? [`Left out ${listed[0]}, which has stopped trading.`]
      : []),
    ...(used.length < dates.length
      ? [
          `Read the first ${used.length} of ${dates.length} expirations. Raise the page limit or set --start for others.`,
        ]
      : []),
    ...(chains.some((c) => roots(c.rows) > 1) ? [ROOTS_NOTE] : []),
  ];
  return { item, chains, notes };
}

const termStructure: Handler = async (c) => {
  const { item, chains, notes } = await manyChains(c);
  const now = today();
  const rows = chains.slice(0, c.limit).map(({ expiry, rows }) => {
    const strikes = byStrike(rows);
    const at = strikes[atTheMoney(strikes)] as Strike | undefined;
    const calls = rows.filter((r) => r.side === "CALL"),
      puts = rows.filter((r) => r.side === "PUT");
    const callMid = num(at?.call?.mid),
      putMid = num(at?.put?.mid);
    return {
      expiry,
      days: daysFrom(now, expiry),
      atm_strike: at?.strike ?? null,
      atm_iv: mean(
        num(at?.call?.implied_volatility),
        num(at?.put?.implied_volatility),
      ),
      atm_straddle:
        callMid === null || putMid === null ? null : round(callMid + putMid),
      call_open_interest: total(calls, "open_interest"),
      put_open_interest: total(puts, "open_interest"),
      put_call_open_interest: ratio(
        total(puts, "open_interest"),
        total(calls, "open_interest"),
      ),
      put_call_volume: ratio(total(puts, "volume"), total(calls, "volume")),
    };
  });
  return {
    title: `${item.symbol} volatility term structure`,
    rows,
    x: "expiry",
    y: ["atm_iv"],
    chart: "line",
    units: {
      atm_iv: "ratio",
      days: "days",
      ...USD("atm_strike", "atm_straddle"),
    },
    notes: [
      GREEKS_NOTE,
      "At the money is the strike with delta nearest 0.5.",
      ...notes,
    ],
  };
};

const surface: Handler = async (c) => {
  const { item, chains, notes } = await manyChains(c);
  const grid = new Map<number, Row>();
  let unclear = 0;
  for (const { expiry, rows } of chains)
    for (const { strike, call, put } of byStrike(rows)) {
      // The out-of-the-money side is the one with the smaller delta.
      const sides = [call, put].filter(
        (r): r is Row => num(r?.implied_volatility) !== null,
      );
      sides.sort(
        (a, b) => Math.abs(num(a.delta) ?? 1) - Math.abs(num(b.delta) ?? 1),
      );
      if (!sides.length) continue;
      // Without both deltas, which side is out of the money is unknown.
      if (sides.length > 1 && sides.some((r) => num(r.delta) === null)) {
        unclear++;
        continue;
      }
      grid.set(strike, {
        ...(grid.get(strike) ?? { strike }),
        [expiry]: sides[0].implied_volatility,
      });
    }
  const expiries = chains.map((x) => x.expiry);
  const all = [...grid.values()].sort(
    (a, b) => Number(a.strike) - Number(b.strike),
  );
  let from = 0;
  if (all.length > c.limit) {
    const first = byStrike(chains[0].rows);
    const center = first[atTheMoney(first)]?.strike;
    const at =
      center === undefined
        ? Math.floor(all.length / 2)
        : all.findIndex((r) => Number(r.strike) >= center);
    from = Math.min(
      Math.max(0, at - Math.floor(c.limit / 2)),
      all.length - c.limit,
    );
  }
  const rows = all.slice(from, from + c.limit).map((r) => ({
    strike: r.strike,
    ...Object.fromEntries(expiries.map((e) => [e, r[e] ?? null])),
  }));
  return {
    title: `${item.symbol} volatility surface`,
    rows,
    x: "strike",
    y: expiries,
    chart: "heatmap",
    units: {
      ...USD("strike"),
      ...Object.fromEntries(expiries.map((e) => [e, "ratio"])),
    },
    notes: [
      GREEKS_NOTE,
      "Each cell uses the out-of-the-money contract when both sides are quoted. Each column is an expiration.",
      ...(unclear
        ? [`${unclear} cells are empty because a delta was missing.`]
        : []),
      ...nearNote(rows.length, all.length),
      ...notes,
    ],
  };
};

const greeks: Handler = async ({ api, p, limit }) => {
  const symbols = p.need("symbol").split(",").map(ticker);
  if (symbols.length > 250 || symbols.some((s) => !option(s)))
    throw new Error(
      "greeks needs 1 to 250 option symbols like AAPL271217C00250000.",
    );
  const body = await api.call("greeks", {
    query: symbols.map((s) => ["osiSymbols", s]),
  });
  const rows = required(body, "greeks").map((g) => {
    const contract = text(g.symbol);
    return { contract, ...option(contract), ...greekRow(g.greeks) };
  });
  const seen = new Set(rows.map((r) => r.contract?.replace(/\s+/g, "")));
  const missing = symbols.filter((s) => !seen.has(s));
  return {
    title: "Option Greeks",
    rows: rows.slice(0, limit),
    x: "contract",
    y: ["delta"],
    chart: "bar",
    units: { ...USD("strike"), implied_volatility: "ratio" },
    notes: [
      GREEKS_NOTE,
      ...(missing.length
        ? [`No Greeks returned for ${missing.join(", ")}.`]
        : []),
      ...cut(Math.min(limit, rows.length), rows.length, "the first"),
    ],
  };
};

const strategyQuote: Handler = async ({ api, p }) => {
  const legs = p
    .need("legs")
    .split(",")
    .map((leg) => {
      const [side, name = "", count = "1", effect = "OPEN"] = leg
        .trim()
        .split(":");
      const ratioQuantity = Number(count);
      if (
        !/^(BUY|SELL)$/i.test(side) ||
        !/^(OPEN|CLOSE)$/i.test(effect) ||
        !Number.isSafeInteger(ratioQuantity) ||
        ratioQuantity < 1
      )
        throw new Error(
          "Write legs as SIDE:SYMBOL:RATIO, like BUY:AAPL271217C00240000:1,SELL:AAPL271217C00250000:1.",
        );
      const symbol = ticker(name);
      return {
        symbol,
        side: side.toUpperCase(),
        ratioQuantity,
        ...(option(symbol) ? { openCloseIndicator: effect.toUpperCase() } : {}),
      };
    });
  const optionLegs = legs.filter((l) => option(l.symbol)),
    shares = legs.filter((l) => !option(l.symbol));
  if (!optionLegs.length || legs.length > 6 || shares.length > 1)
    throw new Error(
      "strategy-quote needs 1 to 6 legs, with at most one share leg.",
    );
  const base = p.get("symbol")
    ? ticker(p.need("symbol"))
    : option(optionLegs[0].symbol)!.underlying;
  const body = obj(
    await api.call("strategy", {
      body: {
        baseSymbol: base,
        optionLegs,
        ...(shares.length ? { equityLeg: shares[0] } : {}),
      },
    }),
  );
  const row = (leg: Obj): Row => {
    const i = obj(leg.instrument),
      q = obj(leg.quote);
    const bid = num(q.bid),
      ask = num(q.ask);
    return {
      symbol: text(i.symbol),
      side: text(leg.side),
      ratio: num(leg.ratioQuantity),
      option_type: text(i.type),
      strike: num(i.strikePrice),
      expiry: text(i.expirationDate),
      bid,
      ask,
      mid: mid(bid, ask),
      last: num(q.last),
      open_interest: num(q.openInterest),
      halted: flag(q.tradingHalted),
    };
  };
  const rows = required(body, "strategyLegs").map(row);
  if (isObj(body.equityQuote)) rows.push(row(body.equityQuote));
  return {
    title: `${base} ${text(body.strategyName) ?? "option strategy"}`,
    rows,
    x: "symbol",
    y: ["mid"],
    chart: "table",
    units: USD("strike", "bid", "ask", "mid", "last"),
    notes: ["Pricing lookup only. No order is created or checked."],
    meta: {
      strategy: text(body.strategyName),
      debit_credit: text(body.debitCredit),
      bid: num(body.bid),
      ask: num(body.ask),
      mark: num(body.mark),
      expiry: text(body.expirationDate),
    },
  };
};

// ----------------------------------------------------- reference and bonds

function instrumentRow(v: Obj): Row {
  const i = obj(v.instrument);
  return {
    symbol: text(i.symbol),
    type: text(i.type),
    trading: text(v.trading),
    fractional: text(v.fractionalTrading),
    options: text(v.optionTrading),
    option_spreads: text(v.optionSpreadTrading),
    shorting: text(v.shortingAvailability),
    borrow_rate: num(v.hardToBorrowPercentageRate),
    exchange: text(v.exchange),
    exchange_name: text(v.exchangeName),
  };
}
const instruments: Handler = async ({ api, p, limit }) => {
  const query: Query = [];
  for (const [name, key, choices] of [
    ["type", "typeFilter", TYPES],
    ["trading", "tradingFilter", ACCESS],
    ["fractional", "fractionalTradingFilter", ACCESS],
    ["options", "optionTradingFilter", ACCESS],
    ["option_spreads", "optionSpreadTradingFilter", ACCESS],
  ] as const)
    for (const value of p.many(name, choices)) query.push([key, value]);
  const search = p.get("search")?.toUpperCase();
  const shorting = p.one(
    "shorting",
    set("NOT_SHORTABLE EASY_TO_BORROW HARD_TO_BORROW"),
  );
  const rows = required(await api.call("instruments", { query }), "instruments")
    .map(instrumentRow)
    .filter(
      (r) =>
        (!search || String(r.symbol).toUpperCase().includes(search)) &&
        (!shorting || r.shorting === shorting),
    );
  const ranked = shorting === "HARD_TO_BORROW";
  if (ranked) rows.sort(byNumber("borrow_rate"));
  return {
    title: ranked ? "Hard-to-borrow stocks" : "Tradable instruments",
    rows: rows.slice(0, limit),
    x: "symbol",
    y: ["borrow_rate"],
    chart: ranked ? "rank" : "table",
    units: PCT("borrow_rate"),
    notes: cut(Math.min(limit, rows.length), rows.length, "the first"),
    meta: { matched: rows.length },
  };
};
const instrumentInfo: Handler = async ({ api, p }) => {
  const item = instrument(p.need("symbol"), p, Object.values(TYPES));
  const v = obj(
    await api.call("instrument", { path: [item.symbol, item.type] }),
  );
  if (!isObj(v.instrument))
    throw new Error("Unexpected Public.com response: missing instrument.");
  const detail = obj(v.instrumentDetails),
    step = obj(v.optionContractPriceIncrements);
  return {
    title: `${item.symbol} trading information`,
    rows: [
      {
        ...instrumentRow(v),
        option_tick_below_3: num(step.incrementBelow3),
        option_tick_above_3: num(step.incrementAbove3),
        crypto_quantity_decimals: num(detail.cryptoQuantityPrecision),
        crypto_price_decimals: num(detail.cryptoPricePrecision),
        crypto_in_new_york: flag(detail.tradableInNewYork),
        bond_outstanding: flag(detail.hasOutstanding),
      },
    ],
    chart: "table",
    units: {
      ...PCT("borrow_rate"),
      ...USD("option_tick_below_3", "option_tick_above_3"),
    },
  };
};

function bondRow(b: Obj): Row {
  return {
    symbol: text(b.symbol),
    cusip: text(b.cusip),
    issuer: text(b.issuer),
    issuer_symbol: text(b.issuerSymbol),
    description: text(b.descriptionShort) ?? text(b.description),
    bond_type: text(b.bondType),
    treasury_subtype: text(b.treasurySubtype),
    treasury_duration: text(b.treasuryDuration),
    status: text(b.bondStatus),
    price: num(b.currentPrice),
    current_yield: num(b.currentYield),
    coupon: num(b.coupon),
    coupon_frequency: text(b.couponFrequency),
    next_coupon: text(b.nextCouponDate),
    maturity: text(b.maturityDate),
    days_to_maturity: num(b.daysUntilMaturity),
    rating: text(b.rating),
    rating_category: text(b.ratingCategory),
    outlook: text(b.spOutlook),
    creditwatch: text(b.spCreditwatch),
    liquidity: num(b.liquidityRating),
    callable: flag(b.callable),
    next_call: text(b.nextCallDate),
    next_call_price: num(b.nextCallPrice),
    par_value: num(b.parValue),
    accrued_interest: num(b.accruedInterest),
    issue_date: text(b.issueDate),
    issue_price: num(b.issuePrice),
    issue_size: num(b.issueSize),
    seniority: text(b.seniority),
    perpetual: flag(b.perpetual),
    country: text(b.countryIssue),
    minimum_order: num(b.minimumOrderSize),
    order_increment: num(b.minimumOrderIncrement),
  };
}
const BOND_UNITS = {
  ...PCT("current_yield", "coupon"),
  days_to_maturity: "days",
};
const YIELD_NOTE =
  "current_yield is Public.com's current yield. It is not yield to maturity.";
const BOND_LISTS: [string, string, Record<string, string>][] = [
  [
    "type",
    "bondType",
    set("AGENCY CD CORPORATE GOVERNMENT MUNICIPAL TREASURY"),
  ],
  [
    "status",
    "bondStatus",
    set(
      "LIQUIDATED CONVERTED FUNGED REPAID RESTRUCTURED CALLED DEFAULTED MATURED OUTSTANDING PUT TENDERED REPURCHASED PRE_ISSUANCE UNKNOWN",
    ),
  ],
  [
    "treasury_subtype",
    "treasurySubtype",
    set("BOND BILL NOTE STRIPS TIPS FLOATING"),
  ],
  [
    "rating",
    "rating",
    set(
      "AAA AA+ AA AA- SP-1+ A-1+ A+ A A-1 A- SP-1 BBB+ A-2 BBB BBB- A-3 BB+ BB BB- B+ B B- CCC+ CCC CCC- CC C D NR",
    ),
  ],
  [
    "outlook",
    "spOutlook",
    set("POSITIVE NEGATIVE DEVELOPING STABLE NOT_RATED NOT_MEANINGFUL"),
  ],
  [
    "creditwatch",
    "spCreditwatch",
    set("POSITIVE NEGATIVE DEVELOPING NOT_MEANINGFUL"),
  ],
  [
    "coupon_frequency",
    "couponFrequency",
    set("AT_MATURITY ZERO MONTHLY QUARTERLY SEMI_ANNUAL ANNUAL"),
  ],
];
const BOND_NUMBERS: [string, string][] = [
  ["min_coupon", "minCoupon"],
  ["max_coupon", "maxCoupon"],
  ["min_yield", "minCurrentYield"],
  ["max_yield", "maxCurrentYield"],
  ["min_par", "minParValue"],
  ["max_par", "maxParValue"],
  ["min_liquidity", "minLiquidityRating"],
  ["max_liquidity", "maxLiquidityRating"],
];
const bonds: Handler = async ({ api, p, limit, pages }) => {
  const query: Query = [];
  for (const [name, key, choices] of BOND_LISTS)
    for (const value of p.many(name, choices)) query.push([key, value]);
  for (const [name, key] of BOND_NUMBERS) {
    const value = p.number(name);
    if (value !== undefined) query.push([key, String(value)]);
  }
  for (const s of p.list("symbol")) query.push(["issuerSymbol", ticker(s)]);
  const issuer = p.get("issuer");
  if (issuer) query.push(["issuer", issuer]);
  const { start, end } = p.range();
  if (start) query.push(["minMaturityDate", start]);
  if (end) query.push(["maxMaturityDate", end]);
  const category = p.one(
    "rating_category",
    set("INVESTMENT_GRADE SPECULATIVE_GRADE"),
  );
  if (category) query.push(["ratingCategory", category]);
  for (const [name, key] of [
    ["callable", "callable"],
    ["perpetual", "perpetual"],
    ["partial_par", "partialPar"],
  ]) {
    const value = p.bool(name);
    if (value !== undefined) query.push([key, String(value)]);
  }
  const sort = p.get("sort");
  if (sort) {
    if (!/^[A-Za-z]{1,40}$/.test(sort))
      throw new Error("sort must be a field name such as currentYield.");
    query.push(["sortProperty", sort]);
  }
  const direction = p.one("direction", set("ASC DESC"));
  if (direction) query.push(["sortDirection", direction]);
  const size = Math.min(limit, 100);
  const rows: Row[] = [];
  const seen = new Set<string>();
  let found: number | null = null,
    more = false,
    twice = 0;
  for (let page = 0; page < pages && rows.length < limit; page++) {
    const body = obj(
      await api.call("bonds", {
        query: [
          ...query,
          ["pageNumber", String(page)],
          ["pageSize", String(size)],
        ],
      }),
    );
    const content = required(body, "content");
    // Listings can shift between pages and appear on both.
    for (const row of content.map(bondRow)) {
      const id = row.cusip ?? row.symbol;
      if (id !== null && seen.has(String(id))) twice++;
      else rows.push(row);
      seen.add(String(id));
    }
    found = num(body.totalElements) ?? found;
    more = body.last !== true && content.length > 0;
    if (!more) break;
  }
  const shown = rows.slice(0, limit);
  return {
    title: "Bonds",
    rows: shown,
    x: "days_to_maturity",
    y: ["current_yield"],
    chart: "scatter",
    units: BOND_UNITS,
    notes: [
      YIELD_NOTE,
      ...(start
        ? []
        : [
            "Bonds maturing within 14 days are left out unless --start is set.",
          ]),
      ...(found !== null && shown.length < found
        ? [
            `Showing the first ${shown.length} of ${found}. Raise --limit or the page limit for more.`,
          ]
        : found === null && (more || rows.length > limit)
          ? ["More bonds are available. Raise --limit or the page limit."]
          : []),
      ...(twice ? [`Removed ${twice} bonds repeated across pages.`] : []),
    ],
    meta: { matched: found },
  };
};
const bond: Handler = async ({ api, p }) => {
  const symbol = ticker(p.need("symbol"));
  const body = obj(await api.call("bond", { path: [symbol] }));
  const row = bondRow(body);
  if (!row.symbol && !row.cusip)
    throw new Error("Unexpected Public.com response: missing bond symbol.");
  return {
    title: String(row.description ?? symbol),
    rows: [row],
    chart: "table",
    units: BOND_UNITS,
    notes: [YIELD_NOTE],
  };
};

// ------------------------------------------------------ prediction markets

const eventCategories: Handler = async ({ api, limit }) => {
  const all = required(await api.call("eventCategories"), "categories");
  return {
    title: "Prediction market categories",
    rows: all.slice(0, limit).map((c) => ({
      category: text(c.category),
      subcategories: texts(c.subcategories),
      frequencies: texts(obj(c.eventFrequency).frequencies),
    })),
    x: "category",
    chart: "table",
    notes: cut(Math.min(limit, all.length), all.length, "the first"),
  };
};
const events: Handler = async ({ api, p, limit, pages }) => {
  const symbols = p.list("symbol").map(ticker);
  const frequencies = p.many("frequency", FREQUENCIES);
  const { start, end } = p.range();
  const recent = p.number("created_within_days");
  if (recent !== undefined && (!Number.isSafeInteger(recent) || recent < 1))
    throw new Error("created_within_days must be a whole number from 1.");
  const request: Obj = {
    sortingMode:
      p.one("sort", set("VOLUME EXPIRATION RECENTLY_ADDED")) ?? "VOLUME",
    displayResolvedEvents: p.bool("resolved") ?? false,
  };
  const category = p.get("category"),
    subcategory = p.get("subcategory");
  if (category) request.category = category;
  if (subcategory) request.subcategory = subcategory;
  if (recent !== undefined) request.createdWithinDays = recent;
  if (symbols.length || frequencies.length || start || end)
    request.filters = {
      eventSymbols: symbols,
      frequencies,
      ...(start ? { resolutionTimeStart: start + "T00:00:00Z" } : {}),
      ...(end ? { resolutionTimeEnd: end + "T23:59:59Z" } : {}),
    };
  const { rows: found, more } = await paged(
    pages,
    limit,
    async (nextToken) =>
      api.call("events", {
        body: nextToken ? { ...request, nextToken } : request,
      }),
    "content",
  );
  return {
    title: "Prediction market events",
    rows: found.slice(0, limit).map((e) => ({
      event: text(e.eventSymbol),
      title: text(e.title),
      category: text(e.category),
      subcategories: texts(e.subcategories),
      volume: num(e.volume),
      resolves_at: text(e.resolutionTime),
      resolved: flag(e.resolved),
      halted: flag(e.halted),
      related_symbols: texts(e.symbols),
    })),
    x: "title",
    y: ["volume"],
    chart: "rank",
    notes:
      more || found.length > limit
        ? ["More events are available. Raise --limit or the page limit."]
        : [],
  };
};
const shortEvent = (p: Params) =>
  ticker(p.need("symbol")).replace(/-EVENT$/, "");
const EVENT_NOTE =
  "Contracts settle at $1 or $0. A price of 0.62 implies a 62% chance.";
const event: Handler = async ({ api, p, limit }) => {
  const symbol = shortEvent(p);
  const all = p.bool("all_outcomes") ?? true;
  const body = obj(
    await api.call("event", {
      path: [symbol],
      query: [["includeAllOutcomes", String(all)]],
    }),
  );
  const outcomes = required(body, "outcomes").map((o): Row => {
    const side = (name: string) =>
      items(o.contracts).find((c) => c.predictedOutcome === name) ?? {};
    const yes = side("YES"),
      no = side("NO"),
      time = obj(o.timeline);
    return {
      outcome: text(o.title),
      probability: num(yes.probability) ?? num(yes.last),
      yes_bid: num(yes.bid),
      yes_ask: num(yes.ask),
      yes_last: num(yes.last),
      no_bid: num(no.bid),
      no_ask: num(no.ask),
      no_last: num(no.last),
      yes_change_percent: num(yes.dailyGainPercentage),
      yes_open_interest: num(yes.openInterest),
      volume: num(o.volume),
      state: text(o.state)?.replace(/^STATE_/, "") ?? null,
      settled: text(o.settledOutcome)?.replace(/^SETTLED_OUTCOME_/, "") ?? null,
      floor_strike: num(o.floorStrike),
      opens_at: text(time.openTime),
      closes_at: text(time.closeTime),
      yes_contract: text(yes.symbol),
      no_contract: text(no.symbol),
      rules: text(o.rules),
    };
  });
  outcomes.sort(byNumber("probability"));
  return {
    title: text(body.title) ?? symbol,
    rows: outcomes.slice(0, limit),
    x: "outcome",
    y: ["probability"],
    chart: "rank",
    units: {
      probability: "ratio",
      ...USD("yes_bid", "yes_ask", "yes_last", "no_bid", "no_ask", "no_last"),
      ...PCT("yes_change_percent"),
    },
    notes: [
      EVENT_NOTE,
      ...cut(Math.min(limit, outcomes.length), outcomes.length, "the top"),
    ],
    meta: {
      event: text(body.eventSymbol),
      exchange: text(body.exchange),
      category: text(body.category),
      volume: num(body.volume),
      outcomes: num(body.outcomeCount),
      resolved: flag(body.resolved),
      halted: flag(body.halted),
      terms_url: text(obj(body.cftcContract).contractTermsUrl),
    },
  };
};
const eventBars: Handler = async ({ api, p, limit }) => {
  const symbol = shortEvent(p);
  const period =
    p.one("period", {
      "1D": "DAY",
      "1W": "WEEK",
      "1M": "MONTH",
      ...set("DAY WEEK MONTH ALL"),
    }) ?? "MONTH";
  const names = new Map<string, string>();
  const chosen = p.list("contracts").map(ticker);
  if (chosen.length > 8) throw new Error("event-bars takes up to 8 contracts.");
  for (const c of chosen) names.set(suffixed(c, "-EVENTCONTRACT"), c);
  let hidden = 0;
  if (!names.size) {
    // Chart the YES side of the leading outcomes.
    const body = await api.call("event", {
      path: [symbol],
      query: [["includeAllOutcomes", "false"]],
    });
    const used = new Set(["timestamp"]);
    const outcomes = required(body, "outcomes");
    hidden = Math.max(0, outcomes.length - 8);
    for (const o of outcomes.slice(0, 8)) {
      const yes = items(o.contracts).find((c) => c.predictedOutcome === "YES");
      const id = text(yes?.symbol);
      if (!id) continue;
      const title = text(o.title);
      const name = title && !used.has(title) ? title : id;
      used.add(name);
      names.set(suffixed(id, "-EVENTCONTRACT"), name);
    }
    if (!names.size) throw new Error(`No contracts found for ${symbol}.`);
  }
  const body = await api.call("eventBars", {
    path: [suffixed(symbol, "-EVENT"), period],
    query: [["symbols", [...names.keys()].join(",")]],
  });
  const times = new Map<string, Row>();
  const y: string[] = [];
  for (const chart of required(body, "charts")) {
    const id = text(chart.symbol) ?? "";
    const name = names.get(id) ?? names.get(suffixed(id, "-EVENTCONTRACT"));
    if (!name || y.includes(name)) continue;
    y.push(name);
    for (const b of items(chart.bars)) {
      const timestamp = text(b.timestamp);
      if (timestamp)
        times.set(timestamp, {
          ...(times.get(timestamp) ?? { timestamp }),
          [name]: num(b.close),
        });
    }
  }
  const all = [...times.values()].sort(byTime);
  const rows = all.slice(-limit).map((r) => ({
    timestamp: r.timestamp,
    ...Object.fromEntries(y.map((name) => [name, r[name] ?? null])),
  }));
  return {
    title: `${symbol} odds over time`,
    rows,
    x: "timestamp",
    y,
    chart: "line",
    units: Object.fromEntries(y.map((name) => [name, "ratio"])),
    notes: [
      EVENT_NOTE,
      ...(hidden
        ? [`Showing 8 outcomes. ${hidden} more need --param contracts.`]
        : []),
      ...cut(rows.length, all.length, "the latest"),
      ...(y.length < names.size
        ? [`${names.size - y.length} contracts had no prices in this period.`]
        : []),
    ],
    meta: { period },
  };
};

// --------------------------------------------------------------- account

async function paged(
  pages: number,
  limit: number,
  fetchPage: (token?: string) => Promise<unknown>,
  key: string,
  keep: (row: Obj) => boolean = () => true,
) {
  const rows: Obj[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  for (let page = 0; page < pages; page++) {
    const body = await fetchPage(token);
    rows.push(...required(body, key).filter(keep));
    const next = obj(body).nextToken;
    token = typeof next === "string" && next ? next : undefined;
    if (!token || rows.length >= limit || seen.has(token)) break;
    seen.add(token);
  }
  return { rows, more: token !== undefined };
}
async function fetchPortfolio(api: Client) {
  const body = obj(await api.call("portfolio"));
  required(body, "positions");
  return body;
}
function costRow(v: Obj): Row {
  const cost = obj(v.costBasis),
    daily = obj(v.positionDailyGain);
  return {
    day_gain: num(daily.gainValue),
    day_gain_percent: num(daily.gainPercentage),
    total_cost: num(cost.totalCost),
    unit_cost: num(cost.unitCost),
    total_gain: num(cost.gainValue),
    total_gain_percent: num(cost.gainPercentage),
  };
}
const HOLDING_UNITS = {
  ...USD(
    "current_value",
    "last_price",
    "day_gain",
    "total_cost",
    "unit_cost",
    "total_gain",
  ),
  ...PCT("percent_of_portfolio", "day_gain_percent", "total_gain_percent"),
};

const holdings: Handler = async ({ api, p, limit }) => {
  const type = p.one("type", TYPES);
  const symbols = p.list("symbol").map(ticker);
  const rows = items((await fetchPortfolio(api)).positions)
    .map((v): Row => {
      const i = obj(v.instrument),
        price = obj(v.lastPrice),
        symbol = text(i.symbol);
      const contract = i.type === "OPTION" ? option(symbol) : null;
      return {
        symbol,
        name: text(i.name),
        type: text(i.type),
        quantity: num(v.quantity),
        current_value: num(v.currentValue),
        percent_of_portfolio: num(v.percentOfPortfolio),
        last_price: num(price.lastPrice),
        ...costRow(v),
        underlying: contract?.underlying ?? symbol,
        expiry: contract?.expiry ?? null,
        option_type: contract?.side ?? null,
        strike: contract?.strike ?? null,
        opened_at: text(v.openedAt),
        priced_at: text(price.timestamp),
      };
    })
    .filter(
      (r) =>
        (!type || r.type === type) &&
        (!symbols.length ||
          symbols.includes(String(r.symbol)) ||
          symbols.includes(String(r.underlying))),
    )
    .sort(byNumber("current_value"));
  return {
    title: "Holdings",
    rows: rows.slice(0, limit),
    x: "symbol",
    y: ["current_value"],
    chart: "rank",
    units: { ...HOLDING_UNITS, ...USD("strike") },
    notes: [
      PERSONAL,
      ...cut(Math.min(limit, rows.length), rows.length, "the largest"),
    ],
    meta: {
      positions: rows.length,
      total_value: total(rows, "current_value"),
      total_gain: total(rows, "total_gain"),
      day_gain: total(rows, "day_gain"),
    },
  };
};
const allocation: Handler = async ({ api, limit }) => {
  const body = await fetchPortfolio(api);
  const rows = required(body, "equity")
    .map((e) => ({
      asset: text(e.type),
      value: num(e.value),
      percent_of_portfolio: num(e.percentageOfPortfolio),
    }))
    .sort(byNumber("value"));
  return {
    title: "Account equity by asset type",
    rows: rows.slice(0, limit),
    x: "asset",
    y: ["value"],
    chart: "bar",
    units: { ...USD("value"), ...PCT("percent_of_portfolio") },
    notes: [
      PERSONAL,
      "This is a snapshot. Public.com documents no account equity history.",
    ],
    meta: {
      total_account_value: num(body.totalAccountValue),
      cash: num(body.cash),
    },
  };
};
const balances: Handler = async ({ api, limit }) => {
  const body = await fetchPortfolio(api);
  const power = obj(body.buyingPower),
    out = obj(body.availableToWithdraw);
  const rows = (
    [
      ["Total account value", body.totalAccountValue],
      ["Cash", body.cash],
      ["Buying power", power.buyingPower],
      ["Cash-only buying power", power.cashOnlyBuyingPower],
      ["Options buying power", power.optionsBuyingPower],
      ["Day-trade buying power", power.dayTradeBuyingPower],
      ["Available to withdraw", out.availableToWithdraw],
      ["Cash available to withdraw", out.cashOnlyAvailableToWithdraw],
    ] as const
  ).map(([balance, value]) => ({ balance, value: num(value) }));
  return {
    title: "Account balances",
    rows: rows.slice(0, limit),
    x: "balance",
    y: ["value"],
    chart: "bar",
    units: USD("value"),
    notes: [PERSONAL, "These balances overlap. Do not add them together."],
  };
};
const strategies: Handler = async ({ api, limit }) => {
  const rows = items((await fetchPortfolio(api)).strategies)
    .map((s): Row => ({
      strategy: text(s.displayName),
      quantity: num(s.quantity),
      current_value: num(s.currentValue),
      percent_of_portfolio: num(s.percentOfPortfolio),
      last_price: num(obj(s.lastPrice).lastPrice),
      ...costRow(s),
      legs:
        items(s.optionLegs)
          .map((l) =>
            [text(l.positionType), num(l.ratioQuantity), text(l.symbol)]
              .filter((x) => x !== null)
              .join(" "),
          )
          .join("; ") || null,
    }))
    .sort(byNumber("current_value"));
  return {
    title: "Option strategies held",
    rows: rows.slice(0, limit),
    x: "strategy",
    y: ["total_gain"],
    chart: "bar",
    units: HOLDING_UNITS,
    notes: [
      PERSONAL,
      ...cut(Math.min(limit, rows.length), rows.length, "the largest"),
    ],
  };
};

function orderRow(o: Obj): Row {
  const i = obj(o.instrument),
    until = obj(o.expiration);
  return {
    created_at: text(o.createdAt),
    symbol: text(i.symbol),
    type: text(i.type),
    side: text(o.side),
    open_close: text(o.openCloseIndicator),
    order_type: text(o.type),
    status: text(o.status),
    quantity: num(o.quantity),
    notional: num(o.notionalValue),
    limit_price: num(o.limitPrice),
    stop_price: num(o.stopPrice),
    filled_quantity: num(o.filledQuantity),
    average_price: num(o.averagePrice),
    time_in_force: text(until.timeInForce),
    expires_at: text(until.expirationTime),
    session: text(o.equityMarketSession),
    filled_at: text(o.filledAt),
    closed_at: text(o.closedAt),
    legs:
      items(o.legs)
        .map((l) =>
          [
            text(l.side),
            text(l.openCloseIndicator),
            num(l.ratioQuantity),
            text(obj(l.instrument).symbol),
          ]
            .filter((x) => x !== null)
            .join(" "),
        )
        .join("; ") || null,
  };
}
const ORDER_UNITS = USD(
  "notional",
  "limit_price",
  "stop_price",
  "average_price",
);
const openOrders: Handler = async ({ api, limit }) => {
  const rows = required(await fetchPortfolio(api), "orders")
    .map(orderRow)
    .sort(byText("created_at"));
  const shown = rows.slice(-limit);
  return {
    title: "Open orders",
    rows: shown,
    x: "created_at",
    y: ["limit_price"],
    chart: "table",
    units: ORDER_UNITS,
    notes: [PERSONAL, ...cut(shown.length, rows.length, "the latest")],
  };
};
async function searchOrders(api: Client, p: Params, status?: string) {
  const { start, end } = p.range();
  const type = p.one("type", TYPES);
  const side = p.one("side", set("BUY SELL"));
  const effect = p.one("open_close", set("OPEN CLOSE"));
  const wanted = p
    .list("symbol")
    .map((s) => instrument(s, p, Object.values(TYPES)));
  const found = required(
    await api.call("orders", {
      body: {
        ...(status ? { status } : {}),
        ...(start ? { createdAfter: start + "T00:00:00Z" } : {}),
        ...(end ? { createdBefore: end + "T23:59:59Z" } : {}),
        ...(side ? { side } : {}),
        ...(effect ? { openCloseIndicator: effect } : {}),
        ...(wanted.length
          ? { instruments: wanted }
          : type
            ? { securityType: type }
            : {}),
      },
    }),
    "orders",
  );
  return {
    found,
    notes: [
      PERSONAL,
      "Public.com searches orders created in the last 30 days, up to 500.",
      ...(found.length >= 500
        ? ["The 500-order maximum was reached. Narrow the dates."]
        : []),
    ],
  };
}
const orders: Handler = async ({ api, p, limit }) => {
  const { found, notes } = await searchOrders(
    api,
    p,
    p.one("status", STATUSES),
  );
  const rows = found.map(orderRow).sort(byText("created_at"));
  const shown = rows.slice(-limit);
  return {
    title: "Recent orders",
    rows: shown,
    x: "created_at",
    y: ["average_price"],
    chart: "table",
    units: ORDER_UNITS,
    notes: [...notes, ...cut(shown.length, rows.length, "the latest")],
  };
};
const fills: Handler = async ({ api, p, limit }) => {
  const { found, notes } = await searchOrders(api, p);
  const rows = found
    .flatMap((o) =>
      items(o.trades).map((t): Row => {
        const i = isObj(t.instrument) ? t.instrument : obj(o.instrument);
        const quantity = num(t.quantity),
          price = num(t.price);
        const type = text(i.type);
        return {
          timestamp: text(t.timestamp),
          symbol: text(i.symbol),
          type,
          side: text(t.side) ?? text(o.side),
          quantity,
          price,
          // Option quantity is in contracts, so leave their value out.
          value:
            quantity !== null &&
            price !== null &&
            (type === "EQUITY" || type === "CRYPTO")
              ? round(quantity * price)
              : null,
          venue: text(t.marketIdentificationCode),
        };
      }),
    )
    .sort(byText("timestamp"));
  const shown = rows.slice(-limit);
  const absent = found.filter(
    (o) => (num(o.filledQuantity) ?? 0) > 0 && !items(o.trades).length,
  ).length;
  return {
    title: "Recent fills",
    rows: shown,
    x: "timestamp",
    y: ["price"],
    chart: "scatter",
    units: USD("price", "value"),
    notes: [
      ...notes,
      ...(absent ? [`${absent} filled orders had no fill details.`] : []),
      ...cut(shown.length, rows.length, "the latest"),
    ],
  };
};

const HISTORY_TYPES = set("TRADE MONEY_MOVEMENT POSITION_ADJUSTMENT");
async function fetchHistory(
  { api, p, pages }: Context,
  limit: number,
  keep?: (row: Obj) => boolean,
) {
  const { start, end } = p.range();
  const query: Query = [];
  if (start) query.push(["start", start + "T00:00:00Z"]);
  if (end) query.push(["end", end + "T23:59:59Z"]);
  query.push(["pageSize", "100"]);
  return paged(
    pages,
    limit,
    (token) =>
      api.call("history", {
        query: token ? [...query, ["nextToken", token]] : query,
      }),
    "transactions",
    keep,
  );
}
// Use the stated direction, so money out is always negative.
function signed(t: Obj) {
  const amount = num(t.netAmount);
  if (amount === null) return null;
  return t.direction === "OUTGOING"
    ? -Math.abs(amount)
    : t.direction === "INCOMING"
      ? Math.abs(amount)
      : amount;
}
const history: Handler = async (c) => {
  const { p, limit } = c;
  const type = p.one("type", TYPES),
    kind = p.one("kind", HISTORY_TYPES),
    detail = p.get("detail")?.toUpperCase(),
    side = p.one("side", set("BUY SELL"));
  const symbols = p.list("symbol").map(ticker);
  const { rows: found, more } = await fetchHistory(
    c,
    limit,
    (t) =>
      (!type || t.securityType === type) &&
      (!kind || t.type === kind) &&
      (!detail || t.subType === detail) &&
      (!side || t.side === side) &&
      (!symbols.length || symbols.includes(String(t.symbol))),
  );
  const rows = found
    .map((t): Row => ({
      timestamp: text(t.timestamp),
      kind: text(t.type),
      detail: text(t.subType),
      symbol: text(t.symbol),
      type: text(t.securityType),
      side: text(t.side),
      quantity: num(t.quantity),
      net_amount: signed(t),
      principal: num(t.principalAmount),
      fees: num(t.fees),
    }))
    .sort(byText("timestamp"));
  const shown = rows.slice(-limit);
  return {
    title: "Account history",
    rows: shown,
    x: "timestamp",
    y: ["net_amount"],
    chart: "bar",
    units: USD("net_amount", "principal", "fees"),
    notes: [
      PERSONAL,
      "Descriptions are left out because they can name banks or people. Dates use UTC.",
      ...(more || shown.length < rows.length
        ? ["More history is available. Raise --limit or the page limit."]
        : []),
    ],
  };
};
const FLOWS: Record<string, string> = {
  DEPOSIT: "deposits",
  DEPOSIT_RETURNED: "deposits",
  WITHDRAWAL: "withdrawals",
  WITHDRAWAL_RETURNED: "withdrawals",
  DIVIDEND: "dividends",
  INTEREST: "interest",
  REWARD: "rewards",
  FEE: "fees",
};
const cashFlow: Handler = async (c) => {
  const { rows: found, more } = await fetchHistory(c, Infinity);
  const kinds = [...new Set(Object.values(FLOWS)), "other"];
  const months = new Map<string, Record<string, number>>();
  let skipped = 0;
  for (const t of found) {
    if (t.type === "POSITION_ADJUSTMENT") continue;
    const month = text(t.timestamp)?.slice(0, 7),
      amount = signed(t);
    if (!month || amount === null) {
      skipped++;
      continue;
    }
    const row =
      months.get(month) ??
      Object.fromEntries([...kinds, "trades"].map((k) => [k, 0]));
    const kind =
      t.type === "TRADE" ? "trades" : (FLOWS[String(t.subType)] ?? "other");
    row[kind] += amount;
    months.set(month, row);
  }
  const rows = [...months]
    .map(([month, row]): Row => ({
      month,
      ...Object.fromEntries(Object.entries(row).map(([k, v]) => [k, round(v)])),
    }))
    .sort(byText("month"));
  const shown = rows.slice(-c.limit);
  // Withdrawals and fees are negative, which stacked bars cannot show.
  const active = kinds.filter((k) => shown.some((r) => r[k] !== 0));
  const chart =
    active.length > 6
      ? "table"
      : shown.some((r) => active.some((k) => Number(r[k]) < 0))
        ? "bar"
        : "stack";
  return {
    title: "Monthly account cash flow",
    rows: shown,
    x: "month",
    y: active.length ? active : kinds,
    chart,
    units: USD(...kinds, "trades"),
    notes: [
      PERSONAL,
      "Money in is positive and money out is negative. Months use UTC.",
      ...(more
        ? [
            "Only part of the history was read, so some months are incomplete. Raise the page limit.",
          ]
        : []),
      ...(skipped ? [`${skipped} entries had no date or amount.`] : []),
      ...cut(shown.length, rows.length, "the latest"),
    ],
    meta: { transactions: found.length, complete: !more },
  };
};

function lotRow(l: Obj): Row {
  return {
    quantity: num(l.quantity),
    cost_basis: num(l.costBasis),
    unit_cost: num(l.unitCost),
    current_price: num(l.currentPrice),
    current_value: num(l.currentValue),
    gain: num(l.gainLoss),
    short_term_gain: num(l.shortTermGainLoss),
    long_term_gain: num(l.longTermGainLoss),
    out_of_date: text(obj(l.outOfDateStatus).type),
  };
}
const taxLots: Handler = async ({ api, p, limit }) => {
  const symbol = p.get("symbol") ? ticker(p.need("symbol")) : undefined;
  const price = p.number("price");
  if (price !== undefined && (!symbol || price <= 0))
    throw new Error("price must be positive and needs a symbol.");
  const body = obj(
    symbol
      ? await api.call("symbolLots", {
          path: [symbol],
          query: price === undefined ? [] : [["price", String(price)]],
        })
      : await api.call("lots"),
  );
  if (!symbol) required(body, "lots");
  const rows = items(body.lots).map((l): Row =>
    symbol
      ? {
          opened: text(l.openDate),
          term: text(l.term),
          ...lotRow(l),
          wash_sale: flag(l.washSale),
        }
      : { symbol: text(l.symbol), company: text(l.companyName), ...lotRow(l) },
  );
  rows.sort(symbol ? byText("opened") : byNumber("gain"));
  return {
    title: symbol ? `${symbol} tax lots` : "Unrealized gains by holding",
    rows: rows.slice(0, limit),
    x: symbol ? "opened" : "symbol",
    y: ["gain"],
    chart: symbol ? "bar" : "rank",
    units: USD(
      "cost_basis",
      "unit_cost",
      "current_price",
      "current_value",
      "gain",
      "short_term_gain",
      "long_term_gain",
    ),
    notes: [
      PERSONAL,
      price === undefined
        ? "Prices are calculated once per trading session. This is not tax advice."
        : `Gains assume a price of $${price}. This is not tax advice.`,
      ...cut(Math.min(limit, rows.length), rows.length, "the first"),
    ],
    meta: {
      as_of: text(body.asOf),
      ...(symbol
        ? {}
        : {
            short_term_gain: num(body.shortTerm),
            long_term_gain: num(body.longTerm),
            sixty_forty_gain: num(body.sixtyFortyTerm),
            total_gain: num(body.totalProfitLoss),
          }),
    },
  };
};

const account: Handler = async ({ api }) => {
  const id = api.account();
  const found = required(await api.call("account"), "accounts");
  const match = found.find((a) => a.accountId === id);
  if (!match)
    throw new Error(
      "PUBLIC_ACCOUNT_ID is not one of the accounts this API key can read.",
    );
  return {
    title: "Account trading permissions",
    rows: [
      {
        account_type: text(match.accountType),
        brokerage_type: text(match.brokerageAccountType),
        margin: match.brokerageAccountType === "MARGIN",
        options_level: text(match.optionsLevel),
        trading: text(match.tradePermissions),
      },
    ],
    chart: "table",
    notes: [PERSONAL, "Public.com does not report crypto permission here."],
  };
};

// --------------------------------------------------------------- catalog

type Resource = {
  title: string;
  group: string;
  description: string;
  example: string;
  chart: string;
  fields: string;
  params: string;
  run: Handler;
};
const STRIKES = "min_strike max_strike";
const RESOURCES: Record<string, Resource> = {
  quotes: {
    title: "Live quotes",
    group: "Market data",
    description:
      "Last, bid, ask, volume and daily change for stocks, ETFs, options, crypto and indexes.",
    example: "--symbol AAPL,SPY,CRYPTO:BTC,INDEX:SPX",
    chart: "rank",
    fields:
      "symbol type last change change_percent previous_close bid ask mid spread bid_size ask_size volume open_interest last_at",
    params: "symbol type",
    run: quotes,
  },
  bars: {
    title: "Price history",
    group: "Market data",
    description:
      "Open, high, low, close and volume, from one-minute to yearly bars.",
    example:
      "--symbol AAPL --start 2026-01-01 --param aggregation=1D --limit 260",
    chart: "candle",
    fields: "timestamp open high low close volume gain gain_percent session",
    params:
      "symbol type start end period aggregation session purchase_date ipo_date",
    run: bars,
  },
  compare: {
    title: "Compare performance",
    group: "Market data",
    description: "Percent change for 2 to 10 symbols from a shared start.",
    example: "--symbol AAPL,MSFT,SPY --param period=1Y --param aggregation=1D",
    chart: "line",
    fields: "timestamp",
    params: "symbol type start end period aggregation session basis",
    run: compare,
  },
  expirations: {
    title: "Option expirations",
    group: "Options",
    description: "Expiration dates for a stock, ETF or index.",
    example: "--symbol AAPL",
    chart: "table",
    fields: "expiry days",
    params: "symbol type start end",
    run: expirations,
  },
  chain: {
    title: "Option chain",
    group: "Options",
    description:
      "Every call and put for one expiration, with prices, open interest and Greeks.",
    example: "--symbol AAPL --expiry 2027-12-17 --param side=call",
    chart: "table",
    fields:
      "contract expiry side strike last change change_percent previous_close bid ask mid bid_size ask_size volume open_interest last_at volume_to_open_interest implied_volatility delta gamma theta vega rho",
    params: `symbol type expiry side min_open_interest ${STRIKES}`,
    run: chain,
  },
  "volatility-smile": {
    title: "Volatility smile",
    group: "Options",
    description: "Call and put implied volatility by strike.",
    example: "--symbol AAPL --expiry 2027-12-17",
    chart: "line",
    fields: "strike call_iv put_iv call_delta put_delta",
    params: `symbol type expiry ${STRIKES}`,
    run: smile,
  },
  "volatility-term": {
    title: "Volatility term structure",
    group: "Options",
    description:
      "At-the-money volatility, straddle price and put/call ratios by expiration.",
    example: "--symbol SPY",
    chart: "line",
    fields:
      "expiry days atm_strike atm_iv atm_straddle call_open_interest put_open_interest put_call_open_interest put_call_volume",
    params: `symbol type start end ${STRIKES}`,
    run: termStructure,
  },
  "volatility-surface": {
    title: "Volatility surface",
    group: "Options",
    description: "Implied volatility by strike, with a column per expiration.",
    example: "--symbol SPY --param min_strike=500 --param max_strike=800",
    chart: "heatmap",
    fields: "strike",
    params: `symbol type start end ${STRIKES}`,
    run: surface,
  },
  "open-interest": {
    title: "Open interest by strike",
    group: "Options",
    description: "Call and put open interest and volume for one expiration.",
    example: "--symbol AAPL --expiry 2027-12-17",
    chart: "bar",
    fields:
      "strike call_open_interest put_open_interest call_volume put_volume",
    params: `symbol type expiry ${STRIKES}`,
    run: openInterest,
  },
  greeks: {
    title: "Option Greeks",
    group: "Options",
    description: "Greeks and implied volatility for up to 250 contracts.",
    example: "--symbol AAPL271217C00250000,AAPL271217P00250000",
    chart: "bar",
    fields:
      "contract underlying expiry side strike implied_volatility delta gamma theta vega rho",
    params: "symbol",
    run: greeks,
  },
  "strategy-quote": {
    title: "Option strategy quote",
    group: "Options",
    description: "Combined price of a spread or other multi-leg strategy.",
    example:
      "--param legs=BUY:AAPL271217C00240000:1,SELL:AAPL271217C00250000:1",
    chart: "table",
    fields:
      "symbol side ratio option_type strike expiry bid ask mid last open_interest halted",
    params: "symbol legs",
    run: strategyQuote,
  },
  instruments: {
    title: "Instrument list",
    group: "Reference",
    description:
      "Search what Public.com lists, including fractional, option and short availability.",
    example: "--type EQUITY --param shorting=HARD_TO_BORROW --limit 25",
    chart: "table",
    fields:
      "symbol type trading fractional options option_spreads shorting borrow_rate exchange exchange_name",
    params: "type trading fractional options option_spreads shorting search",
    run: instruments,
  },
  instrument: {
    title: "Instrument details",
    group: "Reference",
    description: "Trading rules, price steps and borrow cost for one symbol.",
    example: "--symbol BTC --type CRYPTO",
    chart: "table",
    fields:
      "symbol type trading fractional options option_spreads shorting borrow_rate exchange exchange_name option_tick_below_3 option_tick_above_3 crypto_quantity_decimals crypto_price_decimals crypto_in_new_york bond_outstanding",
    params: "symbol type",
    run: instrumentInfo,
  },
  bonds: {
    title: "Bond search",
    group: "Bonds",
    description:
      "Treasury, corporate, municipal, agency and CD listings by yield, rating and maturity.",
    example: "--type TREASURY --param treasury_subtype=NOTE --limit 100",
    chart: "scatter",
    fields: Object.keys(bondRow({})).join(" "),
    params: [
      "symbol issuer start end rating_category callable perpetual partial_par sort direction",
      ...BOND_LISTS.map(([name]) => name),
      ...BOND_NUMBERS.map(([name]) => name),
    ].join(" "),
    run: bonds,
  },
  bond: {
    title: "Bond details",
    group: "Bonds",
    description: "Price, coupon, rating, call and maturity terms by CUSIP.",
    example: "--symbol 912828YK0",
    chart: "table",
    fields: Object.keys(bondRow({})).join(" "),
    params: "symbol",
    run: bond,
  },
  "event-categories": {
    title: "Prediction market categories",
    group: "Prediction markets",
    description: "Categories, subcategories and event frequencies.",
    example: "",
    chart: "table",
    fields: "category subcategories frequencies",
    params: "",
    run: eventCategories,
  },
  events: {
    title: "Prediction market events",
    group: "Prediction markets",
    description: "Browse events by category, volume or resolution date.",
    example: "--param category=Economics --param sort=VOLUME --limit 20",
    chart: "rank",
    fields:
      "event title category subcategories volume resolves_at resolved halted related_symbols",
    params:
      "symbol category subcategory frequency sort resolved created_within_days start end",
    run: events,
  },
  event: {
    title: "Event odds",
    group: "Prediction markets",
    description: "Implied probability and YES/NO prices for every outcome.",
    example: "--symbol KALSHI.KXBALANCESHEET-EO26",
    chart: "rank",
    fields:
      "outcome probability yes_bid yes_ask yes_last no_bid no_ask no_last yes_change_percent yes_open_interest volume state settled floor_strike opens_at closes_at yes_contract no_contract rules",
    params: "symbol all_outcomes",
    run: event,
  },
  "event-bars": {
    title: "Event odds over time",
    group: "Prediction markets",
    description: "Price history for up to 8 contracts in one event.",
    example: "--symbol KALSHI.KXBALANCESHEET-EO26 --param period=ALL",
    chart: "line",
    fields: "timestamp",
    params: "symbol contracts period",
    run: eventBars,
  },
  holdings: {
    title: "Holdings",
    group: "Account",
    description: "Positions with value, weight, cost and gain.",
    example: "",
    chart: "rank",
    fields:
      "symbol name type quantity current_value percent_of_portfolio last_price day_gain day_gain_percent total_cost unit_cost total_gain total_gain_percent underlying expiry option_type strike opened_at priced_at",
    params: "symbol type",
    run: holdings,
  },
  allocation: {
    title: "Equity by asset type",
    group: "Account",
    description:
      "Account value split by cash, stocks, options, bonds and crypto.",
    example: "",
    chart: "bar",
    fields: "asset value percent_of_portfolio",
    params: "",
    run: allocation,
  },
  balances: {
    title: "Balances and buying power",
    group: "Account",
    description: "Account value, cash, buying power and withdrawable funds.",
    example: "",
    chart: "bar",
    fields: "balance value",
    params: "",
    run: balances,
  },
  strategies: {
    title: "Option strategies held",
    group: "Account",
    description: "Multi-leg option positions with value and gain.",
    example: "",
    chart: "bar",
    fields:
      "strategy quantity current_value percent_of_portfolio last_price day_gain day_gain_percent total_cost unit_cost total_gain total_gain_percent legs",
    params: "",
    run: strategies,
  },
  history: {
    title: "Account history",
    group: "Account",
    description: "Trades, dividends, interest, fees and transfers.",
    example: "--start 2026-01-01 --param kind=TRADE --limit 200",
    chart: "bar",
    fields:
      "timestamp kind detail symbol type side quantity net_amount principal fees",
    params: "symbol type kind detail side start end",
    run: history,
  },
  "cash-flow": {
    title: "Monthly cash flow",
    group: "Account",
    description:
      "Deposits, withdrawals, dividends, interest and fees by month.",
    example: "--start 2026-01-01",
    chart: "stack",
    fields:
      "month deposits withdrawals dividends interest rewards fees other trades",
    params: "start end",
    run: cashFlow,
  },
  "tax-lots": {
    title: "Unrealized tax lots",
    group: "Account",
    description:
      "Short and long-term gains by holding, or by lot for a symbol.",
    example: "--symbol AAPL",
    chart: "rank",
    fields:
      "symbol company opened term quantity cost_basis unit_cost current_price current_value gain short_term_gain long_term_gain out_of_date wash_sale",
    params: "symbol price",
    run: taxLots,
  },
  orders: {
    title: "Recent orders",
    group: "Trading",
    description: "Orders from the last 30 days with status and fill price.",
    example: "--param status=FILLED --limit 50",
    chart: "table",
    fields: Object.keys(orderRow({})).join(" "),
    params: "symbol type status side open_close start end",
    run: orders,
  },
  "open-orders": {
    title: "Open orders",
    group: "Trading",
    description: "Orders still working.",
    example: "",
    chart: "table",
    fields: Object.keys(orderRow({})).join(" "),
    params: "",
    run: openOrders,
  },
  fills: {
    title: "Recent fills",
    group: "Trading",
    description: "Individual executions from the last 30 days, with venue.",
    example: "--symbol AAPL",
    chart: "scatter",
    fields: "timestamp symbol type side quantity price value venue",
    params: "symbol type side open_close start end",
    run: fills,
  },
  account: {
    title: "Trading permissions",
    group: "Trading",
    description: "Account type, margin, options level and restrictions.",
    example: "",
    chart: "table",
    fields: "account_type brokerage_type margin options_level trading",
    params: "",
    run: account,
  },
};
const words = (s: string) => s.split(" ").filter(Boolean);

export const catalog: DataEntry[] = Object.entries(RESOURCES).map(
  ([id, r]) => ({
    id,
    title: r.title,
    group: r.group,
    description: r.description,
    example: ["tape public", id, r.example, "--run"].filter(Boolean).join(" "),
    fields: words(r.fields),
    chart: r.chart,
  }),
);

export async function load(req: ProviderRequest): Promise<DataTable> {
  if (!Object.hasOwn(RESOURCES, req.resource))
    throw new Error(
      `Unknown Public.com resource "${oneLine(req.resource)}". Use: ${Object.keys(RESOURCES).join(", ")}.`,
    );
  if (req.run !== true)
    throw new Error("Add --run to contact Public.com. Nothing was sent.");
  for (const [name, value] of [
    ["limit", req.limit],
    ["page limit", req.maxPages ?? 1],
  ] as const)
    if (!Number.isSafeInteger(value) || value < 1)
      throw new Error(`The ${name} must be a whole number from 1.`);
  const resource = RESOURCES[req.resource];
  const api = new Client(req.signal);
  const result = await resource.run({
    api,
    p: new Params(req.params, req.resource, words(resource.params)),
    limit: req.limit,
    pages: Math.min(req.maxPages ?? 6, 100),
  });
  // Rows are built from named fields. This also catches an account ID that
  // Public.com places inside a field that should not contain one.
  const clean = (v: Scalar): Scalar =>
    typeof v === "string" && api.accountId.length > 3
      ? v.replaceAll(api.accountId, "[hidden]")
      : v;
  const scrub = (row: Row): Row =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, clean(v)]));
  return {
    ...result,
    source: SOURCE,
    rows: result.rows.map(scrub),
    meta: scrub({
      ...result.meta,
      // Every note about rows left behind uses one of these phrases.
      partial: (result.notes ?? []).some((n) =>
        /Raise (--limit|the page limit)|need --param contracts|maximum was reached/.test(
          n,
        ),
      ),
      retrieved_at: new Date().toISOString(),
    }),
  };
}
