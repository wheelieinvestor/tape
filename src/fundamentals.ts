// U.S. issuers, USD, US GAAP. Dates are fiscal period ends, not filing dates.
// https://www.sec.gov/search-filings/edgar-application-programming-interfaces
type Fact = {
  start?: string;
  end: string;
  val: number;
  filed: string;
  form: string;
};
type Gaap = Record<string, { units: Record<string, Fact[]> }>;
type Company = { cik: number; entityName: string; facts: { "us-gaap"?: Gaap } };
type Values = Map<string, number>;

const tags = {
  revenue: [
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "Revenues",
    "SalesRevenueNet",
    "RevenueFromContractWithCustomerIncludingAssessedTax",
  ],
  income: ["NetIncomeLoss"],
  operating: ["OperatingIncomeLoss"],
  eps: ["EarningsPerShareDiluted"],
  research: ["ResearchAndDevelopmentExpense"],
  grossprofit: ["GrossProfit"],
  cost: ["CostOfRevenue", "CostOfGoodsAndServicesSold"],
  capex: [
    "PaymentsToAcquirePropertyPlantAndEquipment",
    "PaymentsToAcquireProductiveAssets",
  ],
  ocf: ["NetCashProvidedByUsedInOperatingActivities"],
  assets: ["Assets"],
  cash: ["CashAndCashEquivalentsAtCarryingValue"],
  debt: ["LongTermDebt"],
  current: ["LongTermDebtCurrent"],
  noncurrent: ["LongTermDebtNoncurrent"],
};
type Key = keyof typeof tags;

const days = (start: string, end: string) =>
  (Date.parse(end) - Date.parse(start)) / 86_400_000;
const quarter = (span: number) => span >= 75 && span <= 105;
const annual = (span: number) => span >= 345 && span <= 380;

function filings(gaap: Gaap, key: Key): Fact[] {
  const selected = new Map<string, Fact>();
  for (const tag of tags[key]) {
    const unit = key === "eps" ? "USD/shares" : "USD";
    for (const f of gaap[tag]?.units[unit] ?? []) {
      if (
        !/^10-[KQ](\/A)?$/.test(f.form) ||
        !Number.isFinite(f.val) ||
        !(days(f.end, f.filed) >= 0)
      )
        continue;
      const interval = (f.start ?? "") + "/" + f.end;
      // Prior years appear in later filings too. Use the latest restatement
      // for an identical period, breaking same-filing ties in tag order.
      const old = selected.get(interval);
      if (!old || f.filed > old.filed) selected.set(interval, f);
    }
  }
  return [...selected.values()];
}

function flows(gaap: Gaap, key: Key, quarterly: boolean): Values {
  const result: Values = new Map();
  const cumulative = new Map<string, Fact[]>();
  for (const f of filings(gaap, key)) {
    if (!f.start) continue;
    const span = days(f.start, f.end) + 1;
    if (!quarterly) {
      if (annual(span) && f.form.startsWith("10-K")) result.set(f.end, f.val);
      continue;
    }
    if (quarter(span)) result.set(f.end, f.val);
    if (!cumulative.has(f.start)) cumulative.set(f.start, []);
    cumulative.get(f.start)!.push(f);
  }
  // Cash flows often appear only as year-to-date totals. Q4 often appears
  // only in the full year. Difference consecutive YTD periods sharing the
  // exact fiscal start. A missing period is not zero and EPS isn't additive.
  if (key !== "eps") {
    for (const rows of cumulative.values()) {
      rows.sort((a, b) => a.end.localeCompare(b.end));
      for (let i = 1; i < rows.length; i++) {
        const curr = rows[i],
          prev = rows[i - 1];
        if (!result.has(curr.end) && quarter(days(prev.end, curr.end))) {
          result.set(curr.end, curr.val - prev.val);
        }
      }
    }
  }
  return result;
}

function combine(
  a: Values,
  b: Values,
  sign: number,
  result: Values = new Map(),
) {
  for (const [date, val] of a) {
    if (!result.has(date) && b.has(date))
      result.set(date, val + sign * b.get(date)!);
  }
  return result;
}

function series(gaap: Gaap, metric: string, quarterly: boolean): Values {
  const flow = (key: Key) => flows(gaap, key, quarterly);
  if (metric === "fcf") return combine(flow("ocf"), flow("capex"), -1);
  if (metric === "grossprofit")
    return combine(flow("revenue"), flow("cost"), -1, flow("grossprofit"));
  if (["assets", "cash", "debt"].includes(metric)) {
    // A 10-Q also contains prior year-end balances, and a 10-K can
    // include interim dates. Match instants to the issuer's fiscal periods.
    const periods = new Set([
      ...flow("income").keys(),
      ...flow("revenue").keys(),
      ...flow("ocf").keys(),
    ]);
    const balance = (key: Key) => {
      const result: Values = new Map();
      for (const f of filings(gaap, key)) {
        if (!f.start && periods.has(f.end)) result.set(f.end, f.val);
      }
      return result;
    };
    return metric === "debt"
      ? combine(balance("current"), balance("noncurrent"), 1, balance("debt"))
      : balance(metric as Key);
  }
  if (
    Object.hasOwn(tags, metric) &&
    !["cost", "current", "noncurrent"].includes(metric)
  )
    return flow(metric as Key);
  throw new Error("Unknown SEC metric.");
}

export function filingPoints(
  gaap: Gaap,
  metric: string,
  since: number,
  quarterly: boolean,
) {
  return [...series(gaap, metric, quarterly)]
    .filter(([date]) => date >= since + "-01-01")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value }));
}

const known = new Map(
  Object.entries({
    AAPL: "0000320193",
    MSFT: "0000789019",
    AMZN: "0001018724",
    NVDA: "0001045810",
    TSLA: "0001318605",
    META: "0001326801",
    GOOGL: "0001652044",
    GOOG: "0001652044",
  }),
);

const cache = new Map<string, { time: number; body: unknown }>();
let nextRequest = 0;
async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const entry = cache.get(url);
  if (entry && Date.now() - entry.time < 600_000) return entry.body as T;
  const sec = new URL(url).hostname === "data.sec.gov";
  if (sec) {
    const booked = Math.max(Date.now(), nextRequest);
    nextRequest = booked + 180; // Keep concurrent ticker lookups below SEC fair-access limits.
    const delay = booked - Date.now();
    if (delay > 0) await Bun.sleep(delay);
    signal?.throwIfAborted();
  }
  const timeout = AbortSignal.timeout(12_000);
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent":
        (sec && process.env.SEC_USER_AGENT) ||
        "Tape CLI 1.0 (personal financial research; interactive terminal)",
    },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
  });
  if (!response.ok)
    throw new Error(
      `${sec ? "SEC EDGAR" : "Ticker directory"} returned HTTP ${response.status}.`,
    );
  const body = await response.json();
  if (cache.size >= 20) cache.delete(cache.keys().next().value!);
  cache.set(url, { time: Date.now(), body });
  return body as T;
}

async function resolveCik(symbol: string, signal?: AbortSignal) {
  const fixed = known.get(symbol);
  if (fixed) return fixed;
  // Public directory supplies a candidate identifier only. Verify that the
  // SEC itself still associates this ticker with that issuer.
  const index = await read<Record<string, string>>(
    "https://raw.githubusercontent.com/jadchaar/sec-cik-mapper/main/mappings/stocks/ticker_to_cik.json",
    signal,
  );
  const cik = index[symbol];
  if (typeof cik !== "string" || !/^\d{10}$/.test(cik))
    throw new Error(`No SEC issuer found for ${symbol}.`);
  const issuer = await read<{ tickers: string[] }>(
    `https://data.sec.gov/submissions/CIK${cik}.json`,
    signal,
  );
  if (!issuer.tickers?.includes(symbol))
    throw new Error(`SEC could not confirm the ticker ${symbol}.`);
  return cik;
}

export async function fundamentals(
  ticker: string,
  metric: string,
  since: number,
  quarterly: boolean,
  signal?: AbortSignal,
) {
  const symbol = ticker.trim().toUpperCase().replace(".", "-");
  if (!/^[A-Z][A-Z0-9-]{0,9}$/.test(symbol))
    throw new Error("Enter a valid US ticker.");
  const cik = await resolveCik(symbol, signal);
  const company = await read<Company>(
    `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`,
    signal,
  );
  const gaap = company.facts?.["us-gaap"];
  if (Number(company.cik) !== Number(cik) || !gaap)
    throw new Error(`No US GAAP filings for ${symbol}.`);
  const points = filingPoints(gaap, metric, since, quarterly);
  if (!points.length)
    throw new Error(
      `No ${quarterly ? "quarterly" : "annual"} ${metric} for ${symbol} since ${since} in SEC filings.`,
    );
  return { name: company.entityName, source: "SEC EDGAR", points };
}
