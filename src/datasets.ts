import { oneLine } from "./model";

// Read-only Financial Datasets adapter. One budget covers all symbols, endpoints
// and pages of a query. Never return a partial history when the budget runs out.
type Range = { since: number; until: number; maxPages?: number };
export type Ipo = {
  date: string;
  ticker: string;
  name: string;
  value: number;
  price: number | null;
  stepUp: number | null;
  roundDate: string | null;
};
export type DatasetQuery = Range & {
  kind: "guidance" | "banks" | "hedges" | "fair";
  ticker: string;
};
export type Dataset = { dates: string[]; series: (number | null)[][] };
type Row = Record<string, unknown>;
type Params = Record<string, string>;
type Series = Map<string, number>;

const origin = "https://api.financialdatasets.ai";
const invalid = () =>
  new Error("Unexpected Financial Datasets response. No partial results used.");

function isRow(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function rows(value: unknown): Row[] {
  if (!Array.isArray(value) || !value.every(isRow)) throw invalid();
  return value;
}
function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function date(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw invalid();
  return value;
}
function symbol(ticker: string) {
  if (!/^[A-Z][A-Z0-9.-]{0,14}$/i.test(ticker))
    throw new Error("Invalid stock ticker.");
  return ticker.toUpperCase();
}
function validate({ since, until, maxPages }: Range) {
  if (
    ![since, until].every(Number.isInteger) ||
    since < 2010 ||
    since > until ||
    until > 9999
  )
    throw new Error(
      "Financial Datasets requires an ordered year range beginning in 2010 or later.",
    );
  if (
    maxPages !== undefined &&
    (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 1000)
  )
    throw new Error("--max-pages must be an integer from 1 to 1000.");
}

function client(cap: number, expected: number, signal?: AbortSignal) {
  const key = process.env.FINANCIAL_DATASETS_API_KEY?.trim();
  if (!key)
    throw new Error(
      "Set FINANCIAL_DATASETS_API_KEY for --live. Provider requests are metered.",
    );
  if (cap < expected)
    throw new Error(
      `Allow --max-pages ${expected} for this range or narrow it. Each page is metered. No requests sent.`,
    );
  let remaining = cap;
  return async (path: string, field: string, params: Params) => {
    const items: Row[] = [];
    const visited = new Set<string>();
    let url = new URL(path, origin);
    url.search = new URLSearchParams(params).toString();
    for (;;) {
      signal?.throwIfAborted();
      if (visited.has(url.href))
        throw new Error(
          "Repeated Financial Datasets page. No partial results used.",
        );
      visited.add(url.href);
      if (remaining === 0)
        throw new Error(
          `Stopped at ${cap} metered pages. Narrow the range or increase --max-pages. No partial results used.`,
        );
      remaining--;
      const timeout = AbortSignal.timeout(20_000);
      let response: Response;
      try {
        response = await fetch(url, {
          headers: { "X-API-KEY": key, Accept: "application/json" },
          redirect: "error",
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch {
        signal?.throwIfAborted();
        throw new Error(
          timeout.aborted
            ? "Financial Datasets request timed out."
            : "Could not connect to Financial Datasets.",
        );
      }
      if (!response.ok) {
        const message: Record<number, string> = {
          401: "Invalid API key.",
          402: "This dataset requires a paid plan.",
          403: "This key cannot access the dataset.",
          429: "Request limit reached.",
        };
        throw new Error(
          `Financial Datasets HTTP ${response.status}. ${message[response.status] ?? "Request failed."}`,
        );
      }
      const payload: unknown = await response.json().catch(() => {
        signal?.throwIfAborted();
        throw invalid();
      });
      if (!isRow(payload)) throw invalid();
      const page = rows(payload[field]);
      // IPOs can legitimately carry a historical ticker from the prospectus.
      if (
        field !== "valuations" &&
        page.some((row) => row.ticker != null && row.ticker !== params.ticker)
      )
        throw new Error("Unexpected ticker in Financial Datasets response.");
      items.push(...page);
      const next = payload.next_page_url;
      if (next == null) return items;
      if (typeof next !== "string" || !URL.canParse(next)) throw invalid();
      url = new URL(next);
      if (
        url.origin !== origin ||
        url.username ||
        url.password ||
        url.hash ||
        url.pathname.replace(/\/$/, "") !== path ||
        !url.searchParams.get("cursor")
      )
        throw new Error("Invalid Financial Datasets pagination link.");
    }
  };
}

// One plan drives both the estimate shown to the model and the HTTP budget.
export function storyPlan(
  kind: DatasetQuery["kind"] | "ipo",
  since: number,
  until: number,
  ticker?: string,
) {
  validate({ since, until });
  if (kind === "ipo")
    return {
      windows: [] as Params[],
      pages:
        !ticker && since === 2010 && until >= 2026 ? Math.ceil(2865 / 10) : 1,
    };
  const statements = kind === "fair" || kind === "hedges";
  // As-reported financials cap the total at 20 periods, KPIs at 50.
  const windows: Params[] = [];
  const years = statements ? 5 : 12;
  let pages = 0;
  for (let year = since; year <= until; year += years) {
    const last = Math.min(year + years - 1, until);
    windows.push({
      report_period_gte: `${year}-01-01`,
      report_period_lte: `${last}-12-31`,
      period: "quarterly",
      limit: statements ? "20" : "50",
    });
    pages += Math.ceil((4 * (last - year + 1)) / 10);
  }
  return {
    windows,
    pages: pages * (kind === "banks" ? 3 : kind === "guidance" ? 2 : 1),
  };
}
export async function ipos(
  options: Range & { ticker?: string; signal?: AbortSignal },
): Promise<Ipo[]> {
  validate(options);
  const { since, until, ticker, signal, maxPages } = options;
  if (ticker === undefined && maxPages === undefined)
    throw new Error(
      "Market-wide IPO data requires --max-pages N. Each page covers up to 10 IPOs and consumes premium credits.",
    );
  // The reference recording alone shows 2,865 rows over this range.
  const expected = storyPlan("ipo", since, until, ticker).pages;
  const cap = maxPages ?? 5;
  const get = client(cap, expected, signal);
  const values = await get("/ipos/valuations", "valuations", {
    filing_date_gte: `${since}-01-01`,
    filing_date_lte: `${until}-12-31`,
    ...(ticker !== undefined ? { ticker: symbol(ticker) } : {}),
    // Request one extra row so exhaustion always produces a continuation.
    limit: String(cap * 10 + 1),
  });
  const seen = new Set<string>();
  const result: Ipo[] = [];
  for (const row of values) {
    const filed = date(row.filing_date);
    const valuation = number(row.valuation);
    if (
      typeof row.company_name !== "string" ||
      !row.company_name.trim() ||
      valuation === null ||
      valuation <= 0 ||
      filed < `${since}-01-01` ||
      filed > `${until}-12-31`
    )
      throw invalid();
    if (typeof row.accession_number === "string") {
      if (seen.has(row.accession_number)) throw invalid();
      seen.add(row.accession_number);
    }
    const round = isRow(row.last_private_round)
      ? row.last_private_round.date
      : null;
    result.push({
      date: filed,
      ticker:
        typeof row.ticker === "string"
          ? row.ticker.replace(/[^A-Za-z0-9.-]/g, "")
          : "",
      name: oneLine(row.company_name),
      value: valuation,
      price: number(row.offering_price),
      stepUp: number(row.step_up),
      roundDate:
        typeof round === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(round)
          ? round
          : null,
    });
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

function set(series: Series, key: string, value: number) {
  if (series.has(key) && series.get(key) !== value)
    throw new Error(
      "Conflicting values for one reporting period. No partial results used.",
    );
  series.set(key, value);
}

function bank(row: Row, series: Series) {
  if (
    row.metric_name !== "trading_revenue" ||
    row.period_type !== "quarterly" ||
    !["USD", "dollars"].includes(String(row.unit)) ||
    (row.basis && row.basis !== "reported")
  )
    return;
  const label = [row.segment, row.label].join(" ");
  if (
    !/\bequit(?:y|ies)\b/i.test(label) ||
    /fixed income|FICC|derivatives|financing|prime brokerage/i.test(label)
  )
    return;
  const period = /^Q([1-4]) (\d{4})$/.exec(String(row.period));
  const value = number(row.value);
  if (period && value !== null)
    set(
      series,
      `${period[2]}-${String(+period[1] * 3).padStart(2, "0")}`,
      value,
    );
}

// Only a standalone level row can supply a whole-company fair-value total.
// For notionals prefer a risk total to summing its hedge designations.
function disclosure(report: Row, fair: boolean, series: Series[]) {
  const month = date(report.report_period).slice(0, 7);
  const exposures = series.map(() => new Map<string, number>());
  for (const table of rows(report.tables))
    for (const row of rows(table.rows)) {
      const name = String(row.name).trim().toLowerCase();
      for (const line of rows(row.line_items)) {
        const value = number(line.value);
        if (line.unit !== "USD" || value === null) continue;
        if (fair) {
          const match = /^level ([123])$/.exec(name);
          if (match && line.standard_label === "Assets, Fair Value Disclosure")
            set(series[Number(match[1]) - 1], month, value);
          continue;
        }
        if (line.standard_label !== "Derivative, Notional Amount") continue;
        const parts = name.split(/\s*\|\s*/);
        const risk = [
          /currenc|foreign exchange|\bfx\b/,
          /interest rate/,
          /commodit/,
        ].findIndex((r) => r.test(name));
        if (risk < 0) continue;
        const designation = parts.find((p) =>
          /cash flow hedge|fair value hedge|net investment hedge|not designated|non.?designated/.test(
            p,
          ),
        );
        if (parts.length === 1) set(series[risk], month, value);
        else if (parts.length === 2 && designation)
          set(exposures[risk], parts.sort().join("|"), value);
      }
    }
  exposures.forEach((items, i) => {
    if (items.size && !series[i].has(month))
      set(
        series[i],
        month,
        [...items.values()].reduce((a, b) => a + b, 0),
      );
  });
}

function fiscalKey(period: unknown) {
  const text = String(period);
  const q = /^Q([1-4]) (\d{4})$/.exec(text);
  const y = /^(\d{4})-Q([1-4])$/.exec(text);
  if (q) return +q[2] * 4 + +q[1] - 1;
  if (y) return +y[1] * 4 + +y[2] - 1;
  throw invalid();
}

function guidance(guides: Row[], incomes: Row[], series: Series[]) {
  const [guided, reported, percent, classification] = series;
  const actuals = new Map<number, Row>();
  for (const row of incomes) {
    if (row.period !== "quarterly" || row.currency !== "USD") continue;
    const key = fiscalKey(row.fiscal_period);
    const existing = actuals.get(key);
    if (
      existing &&
      (existing.revenue !== row.revenue ||
        existing.report_period !== row.report_period)
    )
      throw new Error("Conflicting income statements for one fiscal quarter.");
    actuals.set(key, row);
  }
  const latest = Math.max(...actuals.keys());
  const revisions = new Map<number, Row>();
  for (const row of guides) {
    if (
      row.metric_name !== "revenue" ||
      row.period_type !== "quarterly" ||
      row.segment ||
      !row.filing_date ||
      !["dollars", "USD"].includes(String(row.unit)) ||
      (row.basis && !["gaap", "reported"].includes(String(row.basis)))
    )
      continue;
    const key = fiscalKey(row.period);
    const actual = actuals.get(key);
    const filed = date(row.filing_date);
    // Do not let a post-quarter update leak into the backtest.
    if (actual && filed >= date(actual.report_period)) continue;
    const existing = revisions.get(key);
    if (
      existing &&
      filed === existing.filing_date &&
      ["low", "high", "point_estimate"].some(
        (field) => row[field] !== existing[field],
      )
    )
      throw new Error("Conflicting revenue guidance issued on the same day.");
    if (!existing || filed > String(existing.filing_date))
      revisions.set(key, row);
  }
  for (const [key, row] of revisions) {
    const actual = actuals.get(key);
    const previous = actuals.get(key - 4);
    let month: string;
    if (actual) month = date(actual.report_period).slice(0, 7);
    else {
      // Guidance only gives a fiscal label. For the next open quarter only,
      // place it in the prior fiscal year's corresponding reporting month.
      if (key !== latest + 1 || !previous) continue;
      const prior = date(previous.report_period);
      month = String(+prior.slice(0, 4) + 1) + prior.slice(4, 7);
      if (date(row.filing_date).slice(0, 7) >= month) continue;
    }
    let low = number(row.low),
      high = number(row.high);
    const point = number(row.point_estimate);
    if (point !== null && low === null && high === null) {
      const tolerance =
        /(?:±|\+\s*\/\s*[-−]|plus or minus)\s*(\d+(?:\.\d+)?)\s*(?:%|percent\b)/i.exec(
          String(row.raw_text),
        );
      if (tolerance) {
        const spread = (point * Number(tolerance[1])) / 100;
        low = point - spread;
        high = point + spread;
      }
    }
    if (low !== null && high !== null && low > high) throw invalid();
    const middle = low !== null && high !== null ? (low + high) / 2 : point;
    if (middle === null || middle <= 0) continue;
    set(guided, month, middle);
    const value = number(actual?.revenue);
    if (value === null) continue;
    set(reported, month, value);
    set(percent, month, ((value - middle) / middle) * 100);
    if (low !== null && high !== null)
      set(classification, month, value > high ? 1 : value < low ? -1 : 0);
  }
}

export async function dataset(
  query: DatasetQuery,
  signal?: AbortSignal,
): Promise<Dataset> {
  validate(query);
  const { kind, since, until, maxPages } = query;
  const symbols =
    kind === "banks" ? ["GS", "MS", "JPM"] : [symbol(query.ticker)];
  const { windows, pages } = storyPlan(kind, since, until, query.ticker);
  const get = client(maxPages ?? 5, pages, signal);
  const series = Array.from(
    { length: kind === "guidance" ? 4 : 3 },
    () => new Map<string, number>(),
  );
  const guides: Row[] = [],
    incomes: Row[] = [];
  for (const [index, ticker] of symbols.entries())
    for (const window of windows) {
      const params = { ...window, ticker };
      if (kind === "banks") {
        const results = await get("/kpi/metrics", "kpi_metrics", {
          ...params,
          metric_name: "trading_revenue",
        });
        for (const row of results) bank(row, series[index]);
      } else if (kind === "guidance") {
        guides.push(
          ...(await get("/kpi/guidance", "kpi_guidance", {
            ...params,
            metric_name: "revenue",
            revisions: "true",
          })),
        );
        incomes.push(
          ...(await get(
            "/financials/income-statements",
            "income_statements",
            params,
          )),
        );
      } else {
        const fair = kind === "fair";
        const reports = await get(
          fair ? "/financials/fair-value" : "/financials/derivatives",
          fair ? "fair_value" : "derivatives",
          params,
        );
        for (const report of reports) disclosure(report, fair, series);
      }
    }
  if (kind === "guidance") guidance(guides, incomes, series);
  const dates = [...new Set(series.flatMap((s) => [...s.keys()]))]
    .filter((month) => month >= `${since}-01` && month <= `${until}-12`)
    .sort();
  if (!dates.length)
    throw new Error("No comparable quarterly USD data found for this query.");
  return {
    dates,
    series: series.map((s) => dates.map((d) => s.get(d) ?? null)),
  };
}
