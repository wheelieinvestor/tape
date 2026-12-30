import type { DataTable, Row, Scalar } from "./provider";
import { basename } from "node:path";
import { oneLine } from "./model";
import { columns, notation } from "./tables";
const cap = 16 * 1024 * 1024;
function named(s: string) {
  if (!s.trim() || s.length > 180 || /[\x00-\x1f\x7f-\x9f]/.test(s))
    throw new Error(
      "Choose printable, nonempty field names up to 180 characters.",
    );
  return s.trim();
}
function flatten(item: unknown, row: Row, prefix = "", depth = 0) {
  if (depth > 15)
    throw new Error(
      "JSON is too deeply nested. Select the records with --path.",
    );
  if (item !== null && typeof item === "object" && !Array.isArray(item)) {
    for (const [k, v] of Object.entries(item))
      flatten(v, row, prefix ? prefix + "." + named(k) : named(k), depth + 1);
    return;
  }
  const key = prefix || "value";
  if (Object.hasOwn(row, key)) throw new Error("Ambiguous field path in JSON.");
  row[key] = Array.isArray(item)
    ? JSON.stringify(item)
    : typeof item === "string" && !item.trim()
      ? null
      : (item as Scalar);
}
// Doubles round integers past 2^53, such as order IDs and nanosecond times.
// Keep those digits as text.
function exact(input: string): unknown {
  const value: unknown = JSON.parse(input);
  if (!/\d{16}/.test(input)) return value;
  const kept = input.replace(
    /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (s) =>
      /^-?\d{16,}$/.test(s) && !Number.isSafeInteger(Number(s)) ? `"${s}"` : s,
  );
  return kept === input ? value : JSON.parse(kept);
}
function json(input: string, format: string, path?: string): Row[] {
  let source: unknown;
  try {
    source =
      format === "jsonl" || format === "ndjson"
        ? input
            .split(/\r?\n/)
            .filter((s) => s.trim())
            .map((v) => exact(v))
        : exact(input);
  } catch {
    throw new Error(
      "Invalid JSON. For newline-delimited records use --format jsonl.",
    );
  }
  if (path)
    for (const part of path.split(".")) {
      if (!source || typeof source !== "object" || !Object.hasOwn(source, part))
        throw new Error("Missing --path in JSON.");
      source = (source as Record<string, unknown>)[part];
    }
  if (!Array.isArray(source) && source && typeof source === "object") {
    const obj = source as Record<string, unknown>;
    const key = ["rows", "data", "results", "items", "records", "values"].find(
      (x) => Array.isArray(obj[x]),
    );
    // {"dates":[…],"values":[…]} would lose its dates.
    const size = key ? (obj[key] as unknown[]).length : 0;
    const paired = Object.keys(obj).filter(
      (k) =>
        k !== key &&
        size > 1 &&
        Array.isArray(obj[k]) &&
        (obj[k] as unknown[]).length === size,
    );
    if (key && paired.length)
      throw new Error(
        `“${oneLine(key)}” and “${oneLine(paired[0])}” are parallel lists. Send one object per row, or choose a list with --path.`,
      );
    source = key ? obj[key] : [obj];
  }
  if (!Array.isArray(source))
    throw new Error(
      "Expected a JSON array, object, or records selected with --path.",
    );
  return source.map((item) => {
    const row: Row = Object.create(null);
    flatten(item, row);
    return row;
  });
}
function delimited(input: string, sep: string): Row[] {
  let field = "",
    line: string[] = [],
    quoted = false,
    closed = false,
    header: string[] = [];
  const rows: Row[] = [];
  const flush = () => {
    line.push(field.trim());
    field = "";
    closed = false;
    if (!line.every((v) => !v)) {
      if (!header.length) {
        header = line.map(named);
        if (new Set(header).size !== header.length)
          throw new Error("Column headers must be unique.");
      } else {
        if (line.length !== header.length)
          throw new Error(
            "Row " + (rows.length + 2) + " does not match the header.",
          );
        rows.push(
          Object.fromEntries(
            header.map((name, j) => [name, line[j] === "" ? null : line[j]]),
          ),
        );
      }
    }
    line = [];
  };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
      continue;
    }
    if (ch === sep) {
      line.push(field.trim());
      field = "";
      closed = false;
    } else if (ch === "\n" || ch === "\r") {
      flush();
      if (ch === "\r" && input[i + 1] === "\n") i++;
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (ch === '"' || (closed && ch.trim()))
      throw new Error(
        "Malformed quoted field in row " + (rows.length + 2) + ".",
      );
    else field += ch;
  }
  if (quoted) throw new Error("Unterminated quoted field.");
  flush();
  return rows;
}
export function parseTable(
  text: string,
  format = "auto",
  path?: string,
): Row[] {
  const data = text.replace(/^\uFEFF/, "").replace(/^[\r\n]+|[\r\n]+$/g, "");
  if (!data.trim()) throw new Error("Empty input.");
  if (data.length > cap) throw new Error("Use a file under 16 MB.");
  if (format === "auto")
    format = /^\s*[[{]/.test(data)
      ? "json"
      : data.split("\n", 1)[0].includes("\t")
        ? "tsv"
        : "csv";
  if (!["csv", "tsv", "json", "jsonl", "ndjson"].includes(format))
    throw new Error("Choose csv, tsv, json or jsonl.");
  const heading = data.split(/[\r\n]/, 1)[0];
  if (format === "csv" && heading.includes(";") && !heading.includes(","))
    throw new Error(
      "This file is separated by semicolons. Save it with commas or tabs and decimal points.",
    );
  const rows = ["csv", "tsv"].includes(format)
    ? delimited(data, format === "csv" ? "," : "\t")
    : json(data, format, path);
  if (!rows.length || rows.length > 50000)
    throw new Error("Use 1–50,000 observations.");
  if (columns(rows).length === 1 && !Object.hasOwn(rows[0], "row"))
    rows.forEach((r, i) => {
      r.row = i + 1;
    });
  return rows;
}
// Units a file states in its own cells. Mixed columns are left for the chart
// step, which refuses to plot them on one scale.
function written(rows: Row[]) {
  return Object.fromEntries(
    columns(rows)
      .map((k) => [k, notation(rows, k)])
      .filter(([, unit]) => unit && unit !== "mixed"),
  );
}
export async function local(
  path: string,
  format?: string,
  at?: string,
): Promise<DataTable> {
  if (!path) throw new Error("Enter a file path or use - for stdin.");
  const file = path === "-" ? null : Bun.file(path);
  if (file && file.size > cap) throw new Error("Use a file under 16 MB.");
  let text = "";
  if (file) text = await file.text();
  else {
    if (process.stdin.isTTY)
      throw new Error("Pipe CSV, TSV or JSON into tape data -.");
    const decoder = new TextDecoder();
    let bytes = 0;
    for await (const chunk of Bun.stdin.stream()) {
      bytes += chunk.length;
      if (bytes > cap) throw new Error("Input exceeds 16 MB.");
      text += decoder.decode(chunk, { stream: true });
    }
    text += decoder.decode();
  }
  const suffix = path.split(".").at(-1)!.toLowerCase();
  const rows = parseTable(
    text,
    format ||
      (["csv", "tsv", "json", "jsonl", "ndjson"].includes(suffix)
        ? suffix
        : "auto"),
    at,
  );
  return {
    title: path === "-" ? "Piped data" : oneLine(basename(path)),
    source: "Local data",
    rows,
    units: written(rows),
    x:
      columns(rows).length === 2 && columns(rows).includes("row")
        ? "row"
        : undefined,
  };
}
export function join(left: DataTable, right: DataTable, on: string): DataTable {
  const [a, b = a] = on.split("=");
  if (!columns(left.rows).includes(a) || !columns(right.rows).includes(b))
    throw new Error(
      "Supply matching keys with --on date or --on date=timestamp.",
    );
  const matches = new Map<string, Row>();
  for (const row of right.rows) {
    if (row[b] == null || row[b] === "") continue;
    const id = String(row[b]);
    if (matches.has(id))
      throw new Error(
        "Duplicate right-side key. A join would multiply observations.",
      );
    matches.set(id, row);
  }
  const keys = columns(left.rows),
    add = columns(right.rows).filter((k) => k !== b);
  const output = add.map((k) => (keys.includes(k) ? "right." + k : k));
  if (
    output.some((k) => keys.includes(k)) ||
    new Set(output).size !== output.length
  )
    throw new Error(
      "Join column name collision. Rename duplicate fields first.",
    );
  let aligned = 0;
  const rows = left.rows.map((r) => {
    const found =
      r[a] == null || r[a] === "" ? undefined : matches.get(String(r[a]));
    if (found) aligned++;
    const extra = Object.fromEntries(
      add.map((k) => [keys.includes(k) ? "right." + k : k, found?.[k] ?? null]),
    );
    return { ...r, ...extra };
  });
  if (!aligned) throw new Error("The inputs had no matching keys.");
  const units = { ...left.units };
  add.forEach((k, i) => {
    if (right.units?.[k]) units[output[i]] = right.units[k];
  });
  const misses = rows.length - aligned;
  return {
    ...left,
    rows,
    units,
    notes: [
      ...(left.notes ?? []),
      aligned +
        " matched rows · exact left join" +
        (misses ? " · " + misses + " unmatched" : ""),
      ...(right.notes ?? []),
    ],
  };
}
