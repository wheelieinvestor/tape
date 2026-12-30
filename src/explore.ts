import { Grid, shorten } from "./grid";
import { version } from "../package.json";
import { color as c } from "./model";
import {
  search,
  sourceNames,
  providers,
  type Listing,
  type Source,
} from "./commands";
const muted = c.gray,
  bright = c.white,
  accent = c.lime,
  panel = c.charcoal,
  selected = "#1c1c1c";
const origins: Record<string, string> = {
  schema: "Databento",
  macro: "Financial Datasets",
  cash: "SEC EDGAR",
  revenue: "SEC EDGAR",
  local: "Local file",
};
const scopes: (Source | undefined)[] = [
  "ready",
  undefined,
  "public",
  "db",
  "fd",
  "replay",
];
const icons: Record<string, string> = {
  candle: "╷╽╿│╻╹",
  line: "⣀⠔⠉⠢⠔⠋",
  bar: "▂▅▇▃▆█",
  stack: "▃▅▆▅▇█",
  area: "▅▆█▃▁▃",
  rank: "▆▅▄▃▂▁",
  scatter: "⡂⠢⢄⠌⡐⠁",
  histogram: "▁▄▇█▅▂",
  heatmap: "░▒▓█▒░",
  table: "▤ ▤ ▤ ",
};
export function example(item: Listing) {
  const q = item.example.replace(/^tape /, "");
  if (item.provider === "ready" || item.provider === "replay") return q;
  return q
    .replace(/\s+--run\b/g, "")
    .replace(/\s+--max-cost(?:=|\s+)\S+/g, "")
    .replace(/\s+--param\s+license=confirmed\b/g, "")
    .trim();
}
export class Explorer {
  cursor = 0;
  constructor(
    public scope: Source | undefined = "ready",
    public filter = "",
  ) {}
  get results() {
    return search(this.filter, this.scope);
  }
  move(n: number) {
    const count = this.results.length;
    this.cursor = Math.max(0, Math.min(count - 1, this.cursor + n));
  }
  tab(n: number) {
    this.scope =
      scopes[(scopes.indexOf(this.scope) + scopes.length + n) % scopes.length];
    this.cursor = 0;
  }
  find(s: string) {
    if (s && this.scope === "ready") this.scope = undefined;
    this.filter = s;
    this.cursor = 0;
  }
  draw(w: number, h: number) {
    const g = new Grid(w, h),
      rows = this.results,
      item = rows[this.cursor];
    if (w < 42 || h < 16) {
      g.put(1, 0, "Resize to 42 × 16", c.gray);
      return g;
    }
    const wide = w >= 85;
    const band = (line: number, bg: string) =>
      g.put(0, line, " ".repeat(w), c.white, false, bg);
    band(0, panel);
    g.put(1, 0, "❯ TAPE", accent, true, panel);
    g.put(10, 0, "/  DATA LIBRARY", bright, true, panel);
    const subtitle = wide
      ? "Markets    ·    Companies    ·    Portfolios    ·    Files"
      : "v" + version.split(".").slice(0, 2).join(".");
    g.put(w - subtitle.length - 2, 0, subtitle, muted, false, panel);
    let x = 1;
    for (const scope of scopes) {
      const active = scope === this.scope;
      const name = wide
        ? scope
          ? sourceNames[scope]
          : "All"
        : scope === "ready"
          ? "Start"
          : scope === "replay"
            ? "Play"
            : scope === "public"
              ? "Public"
              : scope === "db"
                ? "DB"
                : scope === "fd"
                  ? "FD"
                  : "All";
      x =
        g.put(
          x,
          2,
          " " + name + " ",
          active ? c.black : bright,
          active,
          active ? accent : c.black,
        ) + (wide ? 2 : 0);
    }
    const match = rows.length
      ? this.cursor + 1 + " / " + rows.length
      : "0 results";
    g.put(2, 4, "⌕ ", accent, true);
    g.put(
      5,
      4,
      shorten(
        this.filter
          ? this.filter + "▏"
          : "Type to filter by topic, field or symbol…",
        w - match.length - 9,
      ),
      this.filter ? c.white : muted,
    );
    g.put(w - match.length - 2, 4, match, accent);
    const detail = h >= 24 ? 7 : 5,
      base = h - detail,
      visible = Math.max(1, base - 7);
    const start = Math.min(
      Math.max(0, this.cursor - Math.floor(visible * 0.5)),
      Math.max(0, rows.length - visible),
    );
    const left = wide ? 21 : 12,
      right = wide ? 18 : 10;
    g.put(2, 6, "SOURCE", muted, true);
    g.put(left, 6, "DATASET", muted, true);
    g.put(w - right, 6, "VIEW", muted, true);
    rows.slice(start, start + visible).forEach((e, j) => {
      const line = j + 7,
        active = e === item,
        bg = active ? selected : c.black;
      if (active) {
        band(line, bg);
        g.put(0, line, "▎", accent, true, bg);
      }
      const source =
        e.provider === "ready"
          ? (origins[e.id] ?? "Public.com")
          : wide
            ? sourceNames[e.provider]
            : e.provider;
      const tag = e.chart ?? (e.provider === "replay" ? "replay" : "auto");
      g.put(
        2,
        line,
        shorten(source, left - 3),
        active ? accent : muted,
        active,
        bg,
      );
      g.put(
        left,
        line,
        shorten(e.title, w - left - right - 1),
        active ? c.white : bright,
        active,
        bg,
      );
      g.put(
        w - right,
        line,
        shorten(tag, 9),
        active ? accent : muted,
        false,
        bg,
      );
      if (wide)
        g.put(
          w - 8,
          line,
          icons[tag] ?? "······",
          active ? accent : c.slate,
          false,
          bg,
        );
    });
    if (!rows.length)
      g.put(
        2,
        7,
        shorten(
          "No matches. Try Tab for another source or Esc to clear.",
          w - 3,
        ),
        c.gray,
      );
    g.put(1, base, "─".repeat(w - 2), c.charcoal);
    if (item) {
      const fee =
        item.provider === "fd"
          ? providers.fd.describe(item.id).auth === "none"
            ? "Free list"
            : providers.fd.describe(item.id).cost
              ? "Metered"
              : "Key required"
          : item.provider === "db"
            ? item.group === "Discover (free)"
              ? "Metadata"
              : item.group === "Reference (licensed)"
                ? "License required"
                : "Quote first"
            : item.provider === "public"
              ? "Read only"
              : item.provider === "replay"
                ? "Offline"
                : "";
      if (fee)
        g.put(
          w - fee.length - 2,
          base + 1,
          fee,
          fee === "Metered" ? c.blue : accent,
          true,
        );
      g.put(
        2,
        base + 1,
        shorten(item.group + "  /  " + item.id, w - fee.length - 6),
        c.blue,
        true,
      );
      if (h >= 24) {
        g.put(2, base + 2, shorten(item.description, w - 4), bright);
        if (item.fields?.length)
          g.put(2, base + 3, shorten(item.fields.join("  ·  "), w - 4), muted);
      }
      const action =
        item.provider === "ready" && item.id !== "local"
          ? "Enter to chart"
          : item.provider === "replay"
            ? "Enter to replay"
            : "Enter to customize";
      g.put(
        2,
        h - 3,
        shorten("❯ " + action + "   ·   " + item.title, w - 4),
        accent,
      );
    }
    band(h - 1, panel);
    g.put(
      1,
      h - 1,
      shorten(
        wide
          ? "↑↓ select   Tab source   Enter open   / ask   1–5 replays   Esc back   ^C quit"
          : "↑↓ move   Tab source   Enter open   / ask",
        w - 2,
      ),
      bright,
      false,
      panel,
    );
    return g;
  }
}
