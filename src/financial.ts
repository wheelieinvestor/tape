import type { DataEntry, DataTable, ProviderRequest } from "./provider";
import source from "../data/financial-catalog.json";

// Read-only Financial Datasets connector. The catalog fixes every path, method
// and parameter, so user input can never choose a URL or reach an account,
// billing or webhook endpoint. See docs/financial.md.
type Scalar = string | number | boolean | null;
type Row = Record<string, Scalar>;
type Json = Record<string, unknown>;
type Param = {
  type?: "date" | "integer" | "boolean" | "uuid";
  enum?: string[];
  max?: number;
  scoped?: Record<string, number>;
  required?: boolean;
  default?: string;
  multi?: boolean;
};
type Shape = "tables" | "tree" | "segments" | "statements" | "curve" | "map";
export type Endpoint = {
  id: string;
  path: string;
  method?: "POST";
  title: string;
  group: string;
  description: string;
  keywords?: string;
  example: string;
  root: string[];
  shape?: Shape;
  expand?: string;
  x: string[];
  y: string[];
  chart: string;
  units?: Record<string, string>;
  hint?: string;
  params: Record<string, Param>;
  oneOf?: string[];
  exactly?: boolean;
  range?: [string, string];
  paged?: boolean;
  auth?: "none";
  cost: number;
  dynamic?: boolean;
  fields: string[];
  docs?: string;
  source?: string;
};

const origin = "https://api.financialdatasets.ai";
export const buildUsd = 0.02; // Build list price per request. Scale costs less.
const maxBytes = 64 * 1024 * 1024;
const maxRows = 200_000;
const local = ["path", "where", "sort", "fields", "pivot", "value"];
const endpoints = source.endpoints as unknown as Endpoint[];

export const catalog: DataEntry[] = endpoints.map((e) => ({
  id: e.id,
  title: e.title,
  group: e.group,
  description: e.description,
  keywords: e.keywords,
  example: e.example,
  fields: e.fields,
  chart: e.chart,
}));

const aliases: Record<string, string> = {
  income: "financials/income-statements",
  balance: "financials/balance-sheets",
  cashflow: "financials/cash-flow-statements",
  "cash-flow": "financials/cash-flow-statements",
  statements: "financials",
  metrics: "financial-metrics",
  ratios: "financial-metrics",
  segments: "financials/income-statements/segments",
  screener: "financials/search/screener",
  "line-items": "financials/search/line-items",
  kpi: "kpi/metrics",
  kpis: "kpi/metrics",
  facts: "company/facts",
  quote: "prices/snapshot",
  market: "prices/snapshot/market",
  insiders: "insider-trades",
  politicians: "politician-trades",
  "13f": "institutional-holdings",
  etf: "index-funds",
  funds: "index-funds",
  rates: "macro/interest-rates",
  yields: "macro/yield-curve",
  auctions: "macro/treasury-auctions",
  gpu: "macro/gpu-prices",
};

const isObject = (v: unknown): v is Json =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const clean = (s: string) =>
  s.replace(
    /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    " ",
  );
const brief = (s: string, n = 240) => {
  const t = clean(s).replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};
const list = (s: string) =>
  s
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
const invalid = (why: string) =>
  new Error(`Unexpected Financial Datasets response: ${why}.`);

/** Full catalog metadata, including parameters, for previews. No network. */
export function describe(resource: string): Endpoint {
  const id = resource
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, "");
  const find = (name: string) => endpoints.find((e) => e.id === name);
  const exact = find(id) ?? find(aliases[id] ?? "");
  if (exact) return exact;
  const tail = id ? endpoints.filter((e) => e.id.endsWith("/" + id)) : [];
  if (tail.length === 1) return tail[0];
  const near = tail.length
    ? tail
    : endpoints.filter((e) => id.length > 2 && e.id.includes(id));
  throw new Error(
    `Unknown Financial Datasets resource "${brief(resource, 60)}".` +
      (near.length
        ? ` Try ${near
            .slice(0, 6)
            .map((e) => e.id)
            .join(", ")}.`
        : ""),
  );
}

// Parameters

function day(value: string, name: string, last: boolean) {
  let text = value;
  if (/^\d{4}$/.test(text)) text += last ? "-12" : "-01";
  if (/^\d{4}-\d{2}$/.test(text)) {
    const [y, m] = text.split("-").map(Number);
    const end = last ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 1;
    text += "-" + String(end).padStart(2, "0");
  }
  const time = Date.parse(text);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== text
  )
    throw new Error(`${name} must be a date as YYYY-MM-DD.`);
  return text;
}

function ticker(value: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9.:&-]{0,79}$/.test(value))
    throw new Error("Use one valid ticker symbol.");
  // Token names such as NVDAc are case-sensitive, so only fix all-lowercase.
  return /^[a-z0-9.-]+$/.test(value) && !/^0x/.test(value)
    ? value.toUpperCase()
    : value;
}

function check(name: string, spec: Param, raw: string) {
  if (raw.length > 4000 || clean(raw) !== raw)
    throw new Error(`Invalid value for ${name}.`);
  if (name === "ticker" || name === "holding") return ticker(raw);
  if (name === "tickers") {
    const values = list(raw);
    if (values.length > 100) throw new Error("Use at most 100 tickers.");
    return values.map(ticker).join(",");
  }
  if (spec.type === "date")
    return day(raw, name, /(?:_lte|_gt|end_date)$/.test(name));
  if (spec.type === "integer" && !/^\d{1,15}$/.test(raw))
    throw new Error(`${name} must be a whole number.`);
  if (spec.type === "boolean" && !/^(true|false)$/.test(raw))
    throw new Error(`${name} must be true or false.`);
  if (
    spec.type === "uuid" &&
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(raw)
  )
    throw new Error(`${name} must be the UUID from the earlier response.`);
  if (spec.enum) {
    const match = (v: string) => {
      const hit = spec.enum!.find((e) => e.toLowerCase() === v.toLowerCase());
      if (!hit)
        throw new Error(
          `${name} must be ${brief(spec.enum!.join(", "), 400)}.`,
        );
      return hit;
    };
    return spec.multi ? list(raw).map(match).join(",") : match(raw);
  }
  return raw;
}

type Query = {
  api: Record<string, string>;
  options: Record<string, string>;
  limit: number;
  sent?: number;
  cursor?: string;
  notes: string[];
};

function prepare(e: Endpoint, req: ProviderRequest): Query {
  if (!Number.isSafeInteger(req.limit) || req.limit < 1)
    throw new Error("--limit must be a positive whole number.");
  const api: Record<string, string> = {};
  const options: Record<string, string> = {};
  const notes: string[] = [];
  let cursor: string | undefined;
  const allowed = Object.keys(e.params);
  const set = (name: string, raw: string) => {
    const value = check(name, e.params[name], raw);
    if (api[name] !== undefined && api[name] !== value)
      throw new Error(`Conflicting values for ${name}.`);
    api[name] = value;
  };
  for (const [name, input] of Object.entries(req.params)) {
    const raw = input?.trim();
    if (!raw) continue;
    if (local.includes(name)) options[name] = raw;
    else if (name === "cursor" && e.paged) {
      if (!/^[\w.~+/=-]{1,4000}$/.test(raw)) throw new Error("Invalid cursor.");
      cursor = raw;
    } else if (name === "symbol" || (name === "ticker" && !e.params.ticker)) {
      const target = ["ticker", "tickers"].find((k) => e.params[k]);
      if (!target) throw new Error(`${e.id} does not take a symbol.`);
      set(target, raw);
    } else if (name === "start" || name === "end") {
      if (!e.range) throw new Error(`${e.id} does not take a date range.`);
      const last = name === "end";
      set(e.range[last ? 1 : 0], day(raw, "--" + name, last));
    } else if (Object.hasOwn(e.params, name)) set(name, raw);
    else
      throw new Error(
        `${e.id} has no parameter "${brief(name, 40)}". ` +
          (allowed.length
            ? `Available: ${allowed.join(", ")}.`
            : "It takes no parameters."),
      );
  }
  if (e.range && (api[e.range[0]] ?? "") > (api[e.range[1]] ?? "9999"))
    throw new Error("The start date must not follow the end date.");

  let sent: number | undefined;
  if (e.params.limit) {
    let max = e.params.limit.max ?? Infinity;
    for (const [k, v] of Object.entries(e.params.limit.scoped ?? {}))
      if (api[k]) max = Math.min(max, v);
    sent = Math.min(api.limit ? Number(api.limit) : req.limit, max);
    if (sent < 1) throw new Error("limit must be at least 1.");
    if (sent < req.limit && !api.limit)
      notes.push(`The provider accepts at most ${sent} records here.`);
    delete api.limit;
  }
  const query = { api, options, limit: sent ?? req.limit, sent, cursor, notes };
  // A cursor carries the filters of its original request.
  if (cursor) return query;

  for (const [name, spec] of Object.entries(e.params))
    if (spec.default && !api[name]) {
      api[name] = spec.default;
      notes.push(`Used the default ${name}=${spec.default}.`);
    }
  if (e.id === "prices" && api.start_date && !api.end_date)
    api.end_date = new Date().toISOString().slice(0, 10);
  const lists = endpoints
    .filter((d) => d.cost === 0 && d.id.startsWith(e.id + "/"))
    .map((d) => d.id);
  const help = lists.length ? ` Free lists: ${lists.join(", ")}.` : "";
  const missing = Object.keys(e.params).filter(
    (k) => e.params[k].required && !api[k],
  );
  if (missing.length)
    throw new Error(`${e.id} requires ${missing.join(", ")}.${help}`);
  const given = (e.oneOf ?? []).filter((k) => api[k]);
  if (e.oneOf && (!given.length || (e.exactly && given.length > 1)))
    throw new Error(
      `${e.id} requires ${e.exactly ? "exactly one" : "one"} of ${e.oneOf.join(", ")}.${help}`,
    );
  return query;
}

// The screener takes JSON, or a compact form such as
// "market_cap>1e12;sector=Technology;industry in Software|Semiconductors".
function filters(text: string) {
  const operators = {
    ">": "gt",
    ">=": "gte",
    "<": "lt",
    "<=": "lte",
    "=": "eq",
  };
  const names = [...Object.values(operators), "in"];
  const textFields = ["sector", "industry", "ticker", "chain"];
  const scalar = (field: string, raw: string) => {
    if (textFields.includes(field)) return raw;
    if (!raw || !Number.isFinite(Number(raw)))
      throw new Error(`The ${field} filter needs a number.`);
    return Number(raw);
  };
  let parsed: unknown;
  if (text.startsWith("[")) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("filters is not valid JSON.");
    }
  } else
    parsed = text
      .split(";")
      .filter((p) => p.trim())
      .map((part) => {
        const m = /^\s*([a-z]\w*)\s*(>=|<=|[><=]|\sin\s)\s*(.+?)\s*$/i.exec(
          part,
        );
        if (!m)
          throw new Error(
            `Cannot read filter "${brief(part, 60)}". Use field>number, field=value or field in a|b.`,
          );
        const operator =
          m[2].trim().toLowerCase() === "in"
            ? "in"
            : operators[m[2] as keyof typeof operators];
        const value =
          operator === "in"
            ? m[3].split(/[|,]/).map((v) => scalar(m[1], v.trim()))
            : scalar(m[1], m[3]);
        return { field: m[1], operator, value };
      });
  if (
    !Array.isArray(parsed) ||
    !parsed.length ||
    !parsed.every(
      (f) =>
        isObject(f) &&
        /^[a-z]\w*$/i.test(String(f.field)) &&
        names.includes(String(f.operator)) &&
        f.value !== undefined &&
        !isObject(f.value),
    )
  )
    throw new Error("Each filter needs a field, operator and value.");
  return parsed.map((f) => ({
    field: f.field,
    operator: f.operator,
    value: f.value,
  }));
}

function body(e: Endpoint, { api, sent }: Query): Json {
  if (e.id === "financials/search/screener") {
    const [field, direction = "desc"] = (api.order_by ?? "").split(":");
    if (
      field &&
      (!/^[a-z]\w*$/i.test(field) || !/^(asc|desc)$/.test(direction))
    )
      throw new Error("Use order_by=field:asc or order_by=field:desc.");
    return {
      filters: filters(api.filters),
      limit: sent,
      ...(field ? { order_by: { field, direction } } : {}),
      ...(api.as_of ? { as_of: api.as_of } : {}),
      ...(api.currency ? { currency: api.currency.toUpperCase() } : {}),
    };
  }
  if (e.id === "financials/search/line-items")
    return {
      ...api,
      tickers: list(api.tickers),
      line_items: list(api.line_items),
      limit: sent,
    };
  if (api.query.length > 300)
    throw new Error("query can hold at most 300 characters.");
  const some = (o: Json) => (Object.keys(o).length ? o : undefined);
  const lists = (names: string[]) =>
    Object.fromEntries(
      names.filter((k) => api[k]).map((k) => [k, list(api[k])]),
    );
  const date = {
    ...(api.start_date ? { after: api.start_date } : {}),
    ...(api.end_date ? { before: api.end_date } : {}),
  };
  return {
    query: api.query,
    limit: sent,
    filters: some({
      ...(some(lists(["ticker", "cik"])) && {
        identifiers: lists(["ticker", "cik"]),
      }),
      ...(some(date) && { date }),
      ...lists(["document_type"]),
    }),
  };
}

// Transport

async function read(response: Response) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body)
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw invalid("it exceeds 64 MB");
      chunks.push(chunk);
    }
  return Buffer.concat(chunks).toString("utf8");
}

async function send(
  url: URL,
  key: string,
  payload?: Json,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(30_000);
  let response: Response;
  let text: string;
  try {
    for (let hop = 0; ; hop++) {
      response = await fetch(url, {
        method: payload ? "POST" : "GET",
        headers: {
          Accept: "application/json",
          ...(key ? { "X-API-KEY": key } : {}),
          ...(payload ? { "Content-Type": "application/json" } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.status < 300 || response.status > 399) break;
      // The docs mix /path and /path/. Follow that difference and nothing else.
      const next = URL.parse(response.headers.get("location") ?? "", url);
      const same = (u: URL) => u.pathname.replace(/\/$/, "");
      if (hop || !next || next.host !== url.host || same(next) !== same(url))
        throw new Error("Unexpected Financial Datasets redirect.");
      url = new URL(url);
      url.pathname = next.pathname;
    }
    text = await read(response);
  } catch (error) {
    signal?.throwIfAborted();
    if (timeout.aborted)
      throw new Error("Financial Datasets request timed out.");
    if (error instanceof Error && /^Unexpected Financial/.test(error.message))
      throw error;
    throw new Error("Could not connect to Financial Datasets.");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    if (response.ok) throw invalid("it is not JSON");
  }
  if (!response.ok) {
    const known: Record<number, string> = {
      401: "The API key is missing or invalid.",
      402: "This needs credits or a paid plan. Tape never makes payments.",
      403: "This key cannot access the resource.",
      404: "No data found.",
      429: "Request limit reached. Try again in a minute.",
      503: "The data is temporarily unavailable. Try again shortly.",
    };
    let detail = "";
    if (isObject(json) && [400, 404, 422].includes(response.status)) {
      const inner = isObject(json.error) ? json.error : json;
      detail = [inner.message, inner.hint, inner.error, inner.detail]
        .filter((v): v is string => typeof v === "string")
        .slice(0, 2)
        .join(" ");
      if (key) detail = detail.replaceAll(key, "[key]");
    }
    throw new Error(
      `Financial Datasets HTTP ${response.status}. ${brief(detail) || known[response.status] || "Request failed."}`,
    );
  }
  if (!isObject(json)) throw invalid("it is not an object");
  return { json, status: response.status };
}

function nextPage(value: unknown, path: string) {
  if (value === undefined || value === null || value === "") return;
  const url = typeof value === "string" ? URL.parse(value, origin) : null;
  if (
    !url ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname.replace(/\/$/, "") !== path ||
    !url.searchParams.get("cursor")
  )
    throw new Error("Invalid Financial Datasets pagination link.");
  return url;
}

// Extraction. Nested objects become dotted columns. Arrays of objects become
// rows through the resource's shape or an explicit path.

function flatten(node: Json, known: string[] = [], keepArrays = true): Row {
  const row: Row = {};
  const visit = (value: Json, prefix: string) => {
    for (const [k, v] of Object.entries(value)) {
      const name = prefix + k;
      if (isObject(v)) visit(v, name + ".");
      else if (Array.isArray(v) && v.some((i) => i && typeof i === "object")) {
        if (keepArrays)
          row[name] = `${v.length} item${v.length > 1 ? "s" : ""}`;
      } else if (Array.isArray(v)) {
        if (keepArrays || v.length) row[name] = clean(v.join("; ")) || null;
      } else if (typeof v === "string") row[name] = clean(v);
      else if (typeof v === "number" || typeof v === "boolean") row[name] = v;
      // An absent nested object must not create a stray empty column.
      else if (!known.some((f) => f.startsWith(name + "."))) row[name] = null;
    }
  };
  visit(node, "");
  return row;
}

function arraysIn(records: unknown[]) {
  const found = new Set<string>();
  const visit = (node: unknown, prefix: string, depth: number) => {
    if (depth > 6) return;
    if (Array.isArray(node)) {
      const items = node.filter(isObject).slice(0, 5);
      if (items.length && prefix) found.add(prefix);
      items.forEach((i) => visit(i, prefix, depth + 1));
    } else if (isObject(node))
      for (const [k, v] of Object.entries(node))
        visit(v, prefix ? `${prefix}.${k}` : k, depth + 1);
  };
  records.slice(0, 20).forEach((r) => visit(r, "", 0));
  return [...found];
}

function expand(records: Json[], path: string, keepEmpty: boolean): Row[] {
  const steps = path.replaceAll("[]", "").split(".").filter(Boolean);
  if (!steps.length) throw new Error("path needs a field name.");
  type Leaf = { context: Row; name: string; value: unknown };
  const leaves: Leaf[] = [];
  const walk = (node: unknown, context: Row, at: number): void => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, context, at));
    if (node === undefined || node === null) return;
    if (at === steps.length)
      leaves.push({ context, name: steps[at - 1], value: node });
    else if (isObject(node)) {
      const own: Row = at ? {} : context;
      if (at)
        for (const [k, v] of Object.entries(flatten(node, [], false)))
          own[`${steps[at - 1]}.${k}`] = v;
      walk(node[steps[at]], at ? { ...context, ...own } : context, at + 1);
    }
  };
  for (const record of records) {
    const { [steps[0]]: _, ...rest } = record;
    const before = leaves.length;
    const context = flatten(rest, [], false);
    walk(record, context, 0);
    if (keepEmpty && leaves.length === before)
      leaves.push({ context, name: "", value: {} });
  }
  if (records.length && !leaves.length) {
    const options = arraysIn(records);
    throw new Error(
      `No values at path "${brief(path, 80)}".` +
        (options.length ? ` Try ${brief(options.join(", "), 300)}.` : ""),
    );
  }
  const taken = new Set(leaves.flatMap((l) => Object.keys(l.context)));
  return leaves.map(({ context, name, value }) => {
    const row = { ...context };
    const own = isObject(value)
      ? flatten(value)
      : { [name]: flatten({ v: value }).v ?? null };
    for (const [k, v] of Object.entries(own))
      row[taken.has(k) ? `${name}.${k}` : k] = v;
    return row;
  });
}

const objects = (v: unknown) => (Array.isArray(v) ? v.filter(isObject) : []);
const scalars = (record: Json) =>
  flatten(
    Object.fromEntries(
      Object.entries(record).filter(([, v]) => !v || typeof v !== "object"),
    ),
  );

const shapes: Record<Shape, (records: Json[], e: Endpoint) => Row[]> = {
  // Disclosure tables: company-wide lines have no row name.
  tables: (records) =>
    records.flatMap((record) =>
      objects(record.tables).flatMap((table) => {
        const { name, ...rest } = scalars(table);
        const base = { ...scalars(record), table: name ?? null };
        const lines = (node: Json, extra: Row) =>
          objects(node.line_items).map((line) => ({
            ...base,
            ...extra,
            ...flatten(line),
          }));
        return [
          ...lines(table, { row: null, ...rest }),
          ...objects(table.rows).flatMap((row) => {
            const { name: label, ...own } = scalars(row);
            return lines(row, { row: label ?? null, ...rest, ...own });
          }),
        ];
      }),
    ),
  // As-reported statements: one row per line of the filed hierarchy.
  tree: (records, e) =>
    records.flatMap((record) => {
      const rows: Row[] = [];
      const base = scalars(record);
      const visit = (
        nodes: unknown,
        statement: string,
        parent: string | null,
        depth: number,
      ) => {
        if (depth > 40) throw invalid("line items nest too deeply");
        for (const node of objects(nodes)) {
          const own = scalars(node);
          rows.push({ ...base, statement, depth, parent, ...own });
          const label = own.label == null ? null : String(own.label);
          visit(node.children, statement, label, depth + 1);
        }
      };
      if (Array.isArray(record.line_items))
        visit(record.line_items, e.root[0].replace(/s$/, ""), null, 0);
      else
        for (const [k, v] of Object.entries(record))
          if (isObject(v)) visit(v.line_items, k, null, 0);
      return rows;
    }),
  segments: (records) =>
    records.flatMap((record) => {
      const rows: Row[] = [];
      const base = scalars(record);
      const visit = (node: Json, metric: string) => {
        for (const [k, v] of Object.entries(node))
          if (Array.isArray(v))
            for (const item of objects(v))
              rows.push({ ...base, metric, dimension: k, ...flatten(item) });
          else if (isObject(v)) visit(v, metric ? `${metric}.${k}` : k);
      };
      visit(record, "");
      return rows;
    }),
  statements: (records) => {
    const joined = new Map<string, Row>();
    const columns = new Map<string, string>();
    for (const kind of [
      "income_statements",
      "balance_sheets",
      "cash_flow_statements",
    ])
      for (const record of records.flatMap((r) => objects(r[kind]))) {
        const own = flatten(record);
        const id = ["ticker", "report_period", "period"]
          .map((k) => own[k])
          .join("|");
        const row = joined.get(id) ?? {};
        for (const [k, v] of Object.entries(own)) {
          const shared =
            /^(ticker|cik|report_period|fiscal_period|period|currency|accession_number|form_type|filing_\w+)$/.test(
              k,
            );
          if (!columns.has(k)) columns.set(k, kind);
          if (shared) row[k] ??= v;
          else row[columns.get(k) === kind ? k : `${kind}.${k}`] = v;
        }
        joined.set(id, row);
      }
    return [...joined.values()];
  },
  curve: (records) =>
    records.flatMap((record) => {
      const base: Row = {};
      const tenors = new Map<string, Row>();
      for (const [k, v] of Object.entries(scalars(record))) {
        const m = /^(\d+)(?:_(\d))?_(week|month|year)(?:_(\w+))?$/.exec(k);
        if (!m) {
          base[k] = v;
          continue;
        }
        const n = Number(m[1] + (m[2] ? "." + m[2] : ""));
        const per = { week: 52, month: 12, year: 1 }[m[3]] ?? 1;
        const tenor = `${n} ${m[3]}`;
        const row = tenors.get(tenor) ?? { tenor, years: n / per };
        row[m[4] ?? "yield"] = v;
        tenors.set(tenor, row);
      }
      return [...tenors.values()].map((t) => ({ ...base, ...t }));
    }),
  map: (records) =>
    records.flatMap((record) => {
      const rows: Row[] = [];
      const visit = (node: Json, prefix: string) => {
        for (const [k, v] of Object.entries(node)) {
          const group = prefix + k;
          if (Array.isArray(v))
            for (const item of v)
              rows.push({
                group,
                ...flatten(isObject(item) ? item : { value: item }),
              });
          else if (isObject(v)) visit(v, group + ".");
          else rows.push({ group, ...flatten({ value: v }) });
        }
      };
      visit(record, "");
      return rows;
    }),
};

function extract(e: Endpoint, payload: Json) {
  const { next_page_url: _, ...whole } = payload;
  const has = (k: string) => k === "" || Object.hasOwn(payload, k);
  const filled = (k: string) => {
    const v = payload[k];
    return Array.isArray(v) ? v.length > 0 : v != null;
  };
  const key =
    e.root.find((k) => k && has(k) && filled(k)) ??
    e.root.find(has) ??
    // Helper lists outside the OpenAPI file have no published field name.
    (e.source === "docs"
      ? Object.keys(payload).find((k) => Array.isArray(payload[k]))
      : undefined);
  if (key === undefined) throw invalid(`${e.root.join(" or ")} is missing`);
  const value = key ? payload[key] : whole;
  const items = Array.isArray(value) ? value : value == null ? [] : [value];
  const parent = payload.ticker;
  const records = items.map((item): Json => {
    if (!isObject(item)) return { value: item };
    return typeof parent === "string" && !("ticker" in item) && !e.shape
      ? { ticker: parent, ...item }
      : item;
  });
  const context: Row = {};
  if (key)
    for (const [k, v] of Object.entries(flatten(whole, [], false)))
      if (
        !k.startsWith(key + ".") &&
        !e.root.includes(k) &&
        !/^(resource|attribution|.*\.(returned|offset))$/.test(k)
      )
        context[k] = v;
  return { records, context };
}

// Shaping

function column(rows: Row[], name: string) {
  if (!rows.length || rows.some((r) => Object.hasOwn(r, name))) return name;
  throw new Error(
    `No field "${brief(name, 60)}". Available: ${brief(Object.keys(rows[0]).join(", "), 600)}.`,
  );
}

function conditions(text: string) {
  return text
    .split(";")
    .filter((p) => p.trim())
    .map((part) => {
      const m = /^\s*([^:=<>~]+?)\s*(>=|<=|[:=<>~])\s*(.*?)\s*$/.exec(part);
      if (!m)
        throw new Error("Use where=field:value, field>number or field~text.");
      if (/[<>]/.test(m[2]) && (!m[3] || !Number.isFinite(Number(m[3]))))
        throw new Error("where comparisons need a number.");
      return { name: m[1], op: m[2], value: m[3] };
    });
}

function where(rows: Row[], text: string) {
  for (const { name, op, value } of conditions(text)) {
    column(rows, name);
    const want = value.toLowerCase();
    const kept = rows.filter((row) => {
      const v = row[name] ?? null;
      if (op === ">") return isNumber(v) && v > Number(value);
      if (op === ">=") return isNumber(v) && v >= Number(value);
      if (op === "<") return isNumber(v) && v < Number(value);
      if (op === "<=") return isNumber(v) && v <= Number(value);
      const have = v === null ? "" : String(v).toLowerCase();
      return op === "~"
        ? have.includes(want)
        : have === want || (isNumber(v) && value !== "" && v === Number(value));
    });
    if (rows.length && !kept.length) {
      const seen = [...new Set(rows.map((r) => String(r[name] ?? "")))];
      throw new Error(
        `No rows match ${brief(name, 40)}${op}${brief(value, 60)}. Values include ${brief(seen.slice(0, 12).join(" | "), 400)}.`,
      );
    }
    rows = kept;
  }
  return rows;
}

function compare(a: Scalar, b: Scalar) {
  return isNumber(a) && isNumber(b)
    ? a - b
    : String(a) < String(b)
      ? -1
      : +(a !== b);
}

// Orders dates and fiscal labels such as Q3 2026, FY 2025, 9M 2026 or 2025-Q4.
function chronology(value: Scalar) {
  const text = String(value ?? "");
  // A time without an offset would otherwise use this computer's zone.
  if (/^\d{4}-\d{2}(-\d{2})?(T[\d:.]+(Z|[+-]\d\d:?\d\d)?)?$/.test(text))
    return Date.parse(/T[\d:.]+$/.test(text) ? text + "Z" : text);
  const year = /\b((?:19|20)\d{2})\b/.exec(text)?.[1];
  if (!year) return NaN;
  const part = text.replace(year, "").replace(/[\s-]/g, "").toUpperCase();
  const months = "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC".indexOf(
    part.slice(0, 3),
  );
  const n = /^Q([1-4])$/.exec(part)?.[1];
  const h = /^H([12])$/.exec(part)?.[1];
  const m = /^(\d{1,2})M$/.exec(part)?.[1];
  const month = n
    ? +n * 3
    : h
      ? +h * 6
      : m
        ? +m
        : part === "" || part === "FY" || part === "CY"
          ? 12
          : part.length >= 3 && months >= 0 && months % 3 === 0
            ? months / 3 + 1
            : NaN;
  return Date.UTC(+year, month, 0);
}

function pivot(rows: Row[], by: string[], x: string, value: string) {
  const result = new Map<Scalar, Row>();
  const names = new Set<string>();
  const sources = new Map<string, Row[]>();
  let skipped = 0;
  for (const row of rows) {
    const at = row[x] ?? null;
    const label = by
      .map((k) => row[k])
      .filter((v) => v !== null && v !== undefined)
      .join(" / ");
    if (at === null || !label) skipped++;
    if (at === null || !label || row[value] == null) continue;
    // Object keys that are plain integers would change column order.
    const name = label === x ? label + " value" : label;
    const target = result.get(at) ?? { [x]: at };
    if (Object.hasOwn(target, name) && target[name] !== row[value])
      return `Several ${value} entries exist for "${brief(name, 60)}" at ${brief(String(at), 30)}. Narrow them with where or add a field to pivot.`;
    target[name] = row[value];
    names.add(name);
    if (!sources.has(name)) sources.set(name, []);
    sources.get(name)!.push(row);
    result.set(at, target);
  }
  if (!names.size) return `There are no ${value} entries.`;
  if (names.size > 200)
    return `It would create ${names.size} columns. Narrow the rows with where.`;
  return { rows: [...result.values()], names: [...names], sources, skipped };
}

const identifier =
  /(^|\.)(cik|year|quarter|depth|number|sic_code|time_milliseconds|offset|row_num|founded_year|incorporated_year|amendment_number)$/;
function measures(rows: Row[], names: string[]) {
  return names.filter(
    (k) => !identifier.test(k) && rows.some((r) => isNumber(r[k])),
  );
}
const distinct = (rows: Row[], k: string) =>
  new Set(rows.map((r) => r[k] ?? null)).size;

function shape(
  e: Endpoint,
  records: Json[],
  options: Record<string, string>,
  cap: number,
) {
  const notes: string[] = [];
  let rows = options.path
    ? expand(records, options.path, false)
    : e.shape
      ? shapes[e.shape](records, e)
      : e.expand
        ? expand(records, e.expand, true)
        : records.map((r) => flatten(r, e.fields));
  if (rows.length > maxRows)
    throw new Error(`The response expands to over ${maxRows} rows.`);
  if (!options.path) {
    const skip = e.shape === "tree" ? /line_items|children/ : /./;
    const nested = arraysIn(records).filter((p) =>
      e.shape === "tables"
        ? !p.startsWith("tables")
        : e.shape
          ? !skip.test(p)
          : p !== e.expand && !p.includes("."),
    );
    if (nested.length && e.shape !== "statements" && e.shape !== "map")
      notes.push(`Nested lists: use --param path=${nested.join(" or path=")}.`);
  }
  if (options.where) rows = where(rows, options.where);
  if (options.sort) {
    const down = options.sort.startsWith("-");
    const by = column(rows, options.sort.replace(/^-/, ""));
    rows = rows
      .filter((r) => r[by] != null)
      .sort((a, b) => compare(a[by], b[by]) * (down ? -1 : 1))
      .concat(rows.filter((r) => r[by] == null));
  }
  const available = rows.length;
  rows = rows.slice(0, cap);

  // Give every row the same columns, with the default fields first.
  let columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  let x = e.x.filter((k) => columns.includes(k));
  let y: string[] = [];
  const units: Record<string, string> = {};
  const unit = (k: string, from = rows) => {
    // The catalog files share counts under the statement's currency.
    if (
      /(^|\.)(weighted_average_shares(_diluted)?|outstanding_shares)$/.test(k)
    )
      return "shares";
    const token =
      e.units?.[k] ??
      (k === "price_per_share"
        ? "$currency per share"
        : (e.units?.["*"] ?? ""));
    const m = /^\$(currency|unit)(.*)$/.exec(token);
    if (!m) return token;
    const all = new Set(from.map((r) => r[m[1]]).filter((v) => v != null));
    return all.size === 1 ? [...all][0] + m[2] : "";
  };
  let pivoted = false;
  if (options.pivot && rows.length) {
    const by = list(options.pivot).map((k) => column(rows, k));
    const at =
      x.find((k) => !by.includes(k) && distinct(rows, k) > 1) ??
      x.find((k) => !by.includes(k));
    if (!at) throw new Error(`${e.id} has no axis left to pivot on.`);
    const value = column(
      rows,
      options.value ??
        e.y.find((k) => columns.includes(k)) ??
        measures(rows, columns)[0] ??
        "value",
    );
    // The rows are already paid for, so a conflict keeps them unpivoted.
    const wide = pivot(rows, by, at, value);
    if (typeof wide === "string") notes.push(`NOT PIVOTED: ${wide}`);
    else {
      // Each column keeps its own unit. AAPL in USD beside TSM in TWD must
      // not share an axis.
      for (const k of wide.names) {
        const own = unit(value, wide.sources.get(k));
        if (own) units[k] = own;
      }
      if (new Set(wide.names.map((k) => units[k] ?? "")).size > 1)
        notes.push(
          `The columns use different units: ${brief(
            wide.names.map((k) => `${k} ${units[k] ?? "unknown"}`).join(", "),
          )}.`,
        );
      if (wide.skipped)
        notes.push(`${wide.skipped} rows had no ${at} or ${by.join(" or ")}.`);
      rows = wide.rows;
      columns = [at, ...wide.names];
      x = [at];
      y = measures(rows, wide.names);
      pivoted = true;
    }
  }
  if (options.fields) {
    const wanted = list(options.fields);
    // Providers omit empty fields, so accept any field the catalog names.
    for (const k of wanted)
      if (pivoted || options.path || !e.fields.includes(k)) column(rows, k);
    columns = [...new Set(wanted)];
    x = x.filter((k) => columns.includes(k));
    if (!x.length)
      x = columns.filter((k) => rows.some((r) => typeof r[k] === "string"));
    y = measures(rows, columns).filter((k) => k !== x[0]);
  }
  const axis = x.find((k) => distinct(rows, k) > 1) ?? x[0];
  if (!y.length && !options.fields)
    y = measures(
      rows,
      e.y.filter((k) => columns.includes(k)),
    );
  if (!y.length && (e.dynamic || options.path))
    y = measures(rows, columns)
      .filter((k) => k !== axis)
      .slice(0, 3);
  // Label every measure, since a later view can chart any of them.
  if (!pivoted)
    for (const k of new Set([...y, ...measures(rows, columns)]))
      if (unit(k)) units[k] = unit(k);
  if (!options.fields) {
    const lead = [
      ...["ticker"].filter((k) => columns.includes(k)),
      ...(axis ? [axis] : []),
      ...y,
    ];
    columns = [...new Set([...lead, ...columns])];
  }

  let chart = e.chart;
  if (pivoted && chart === "rank") chart = "line";
  if (chart === "candle" && e.y.some((k) => !y.includes(k))) chart = "line";
  if (e.id.endsWith("line-items") && axis === "report_period") chart = "line";
  if (chart === "rank" && options.path && axis === undefined) chart = "table";
  if (!axis || !y.length || (rows.length < 2 && chart !== "rank"))
    chart = "table";
  if (
    axis &&
    /^(line|bar|area|stack|candle)$/.test(chart) &&
    distinct(rows, axis) < rows.length
  ) {
    chart = "table";
    notes.push(
      `Several rows share one ${axis}. To chart them, select one with --param where=field:value or compare them with --param pivot=field.`,
    );
  }
  // Fiscal year ends differ, so two companies can share a line without ever
  // sharing a date.
  const owner = ["ticker", "series", "series_id", "bank"].find(
    (k) => k !== axis && columns.includes(k) && distinct(rows, k) > 1,
  );
  if (owner && !pivoted && /^(line|bar|area|stack|candle)$/.test(chart)) {
    chart = "table";
    notes.push(
      `The rows mix ${distinct(rows, owner)} ${owner} values. Compare them with --param pivot=${owner}.`,
    );
  }
  if (axis && !options.sort && chart !== "rank") {
    const order = new Map(rows.map((r) => [r, chronology(r[axis] ?? null)]));
    if ([...order.values()].every(Number.isFinite))
      rows = [...rows].sort((a, b) => order.get(a)! - order.get(b)!);
  }
  if (columns.includes("currency") && distinct(rows, "currency") > 1)
    notes.push("Rows use more than one currency.");
  return {
    rows: rows.map((r) =>
      Object.fromEntries(
        columns.map((k): [string, Scalar] => [k, r[k] ?? null]),
      ),
    ),
    x: axis,
    y,
    chart,
    units,
    notes,
    available,
  };
}

// Catch misspelled fields before a metered request, where the catalog can.
function precheck(e: Endpoint, options: Record<string, string>) {
  const named = [
    ...(options.where ? conditions(options.where).map((c) => c.name) : []),
    ...(options.sort ? [options.sort.replace(/^-/, "")] : []),
    ...(options.pivot ? list(options.pivot) : []),
    ...(options.value ? [options.value] : []),
    ...(options.fields && !options.pivot ? list(options.fields) : []),
  ];
  if (options.value && !options.pivot)
    throw new Error("value selects the numbers for pivot. Add --param pivot.");
  if (options.path || e.dynamic || !e.fields.length) return;
  const known = e.fields.map((f) => f.replace("[]", ""));
  const wrong = named.find((k) => !known.includes(k));
  if (wrong)
    throw new Error(
      `${e.id} has no field "${brief(wrong, 60)}". Available: ${brief(known.join(", "), 900)}.`,
    );
}

export async function load(req: ProviderRequest): Promise<DataTable> {
  const e = describe(req.resource);
  const maxPages = req.maxPages ?? 1;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 1000)
    throw new Error("--max-pages must be a whole number from 1 to 1000.");
  const query = prepare(e, req);
  precheck(e, query.options);
  const payload = e.method === "POST" ? body(e, query) : undefined;
  const cap = e.paged ? maxPages : 1;
  const ceiling = cap * e.cost * buildUsd;
  if (!req.run)
    throw new Error(
      e.cost
        ? `Add --run to request ${e.id}: up to ${cap * e.cost} metered requests.`
        : `Add --run to request ${e.id}. It is free.`,
    );
  if (req.maxCost !== undefined) {
    if (!Number.isFinite(req.maxCost) || req.maxCost < 0)
      throw new Error("--max-cost must be zero or more US dollars.");
    if (ceiling > req.maxCost + 1e-9)
      throw new Error(
        `This can cost up to $${ceiling.toFixed(2)} at the Build list price, above --max-cost ${req.maxCost}. No requests sent.`,
      );
  }
  // Free lists cost nothing only when called without a key.
  const key =
    e.auth === "none"
      ? ""
      : (process.env.FINANCIAL_DATASETS_API_KEY?.trim() ?? "");
  if (!key && e.auth !== "none")
    throw new Error("Set FINANCIAL_DATASETS_API_KEY to use this resource.");

  const path =
    e.path + (query.api.request_id ? "/" + query.api.request_id : "");
  let url: URL | undefined = new URL(path, origin);
  if (query.cursor) url.searchParams.set("cursor", query.cursor);
  else if (!payload) {
    for (const [k, v] of Object.entries(query.api))
      if (k !== "request_id")
        for (const part of e.params[k].multi ? list(v) : [v])
          url.searchParams.append(k, part);
    if (query.sent) url.searchParams.set("limit", String(query.sent));
  }

  const records: Json[] = [];
  const notes = [...query.notes];
  const visited = new Set<string>();
  let context: Row = {};
  let pages = 0;
  let status: string | undefined;
  while (url && pages < cap && (pages === 0 || records.length < query.limit)) {
    req.signal?.throwIfAborted();
    if (visited.has(url.href))
      throw new Error("Financial Datasets repeated a page.");
    visited.add(url.href);
    let page: Awaited<ReturnType<typeof send>>;
    let next: URL | undefined;
    try {
      page = await send(url, key, payload, req.signal);
      next = e.paged ? nextPage(page.json.next_page_url, path) : undefined;
      const { json } = page;
      if (
        e.id.startsWith("filings/items") &&
        !Object.hasOwn(json, "items") &&
        typeof json.status === "string"
      ) {
        status = brief(json.status, 40);
        records.push(json);
      } else {
        const got = extract(e, json);
        for (const record of got.records) records.push(record);
        if (!pages) context = got.context;
      }
      if (typeof json.attribution === "string" && !pages)
        notes.push(brief(json.attribution));
      for (const w of objects(json.warnings))
        notes.push(brief([w.message, w.hint].filter(Boolean).join(" ")));
    } catch (error) {
      if (pages && error instanceof Error && !req.signal?.aborted)
        error.message += ` The ${pages} earlier page${pages > 1 ? "s were" : " was"} discarded.`;
      throw error;
    }
    pages++;
    url = next;
  }

  const label = [
    query.api.ticker,
    query.api.holding,
    query.api.tickers,
    query.api.cik,
    query.api.filer_cik,
    query.api.series,
    query.api.bank,
  ].filter(Boolean)[0];
  const title = [
    label && brief(label, 48),
    e.title,
    query.api.metric_name,
    query.api.period,
  ]
    .filter(Boolean)
    .join(" · ");
  const meta: Row = {
    provider: "financial-datasets",
    resource: e.id,
    pages,
    max_pages: cap,
    records: records.length,
    partial: false,
    billed_requests_build: pages * e.cost,
    retrieved_at: new Date().toISOString(),
  };
  const table = {
    title,
    source: `Financial Datasets · ${e.path}`,
  };
  if (status) {
    notes.push(
      status === "failed"
        ? "The filing could not be prepared. Repeat the original request."
        : `The filing is still being prepared. Later: tape fd filings/items/requests --param request_id=${records[0].request_id} --run`,
    );
    return {
      ...table,
      rows: records.map((r) => flatten(r)),
      chart: "table",
      notes,
      meta: { ...meta, status, partial: true },
    };
  }

  // Resources without a limit parameter are trimmed here instead.
  const rowCap = query.sent === undefined ? query.limit : Infinity;
  const view = shape(e, records, query.options, rowCap);
  const cursor = url?.searchParams.get("cursor");
  const trimmed = view.available > rowCap;
  const partial = !!cursor || trimmed;
  if (cursor)
    notes.unshift(
      records.length < query.limit
        ? `PARTIAL: stopped after ${pages} of the allowed ${cap} page${cap > 1 ? "s" : ""} with ${records.length} records. More exist. Raise --max-pages.`
        : `PARTIAL: reached --limit ${query.limit}. More records exist.`,
    );
  else if (trimmed)
    notes.unshift(
      `PARTIAL: kept ${rowCap} of ${view.available} rows. Raise --limit.`,
    );
  else if (query.sent !== undefined && records.length >= query.sent)
    notes.push(`Reached the limit of ${query.sent} records. More may exist.`);
  if (!records.length) notes.push("No data matched this query.");
  if (e.cost > 1)
    notes.push(
      `Premium data: each page counts as ${e.cost} requests on Build and 2 on Scale.`,
    );
  if (e.hint) notes.push(e.hint);
  return {
    ...table,
    rows: view.rows,
    ...(view.x ? { x: view.x } : {}),
    ...(view.y.length ? { y: view.y } : {}),
    chart: view.chart,
    units: view.units,
    notes: [...notes, ...view.notes],
    meta: {
      ...context,
      ...meta,
      rows: view.rows.length,
      partial,
      ...(cursor ? { next_cursor: cursor } : {}),
    },
  };
}
