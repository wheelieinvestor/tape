import { emitKeypressEvents, type Key } from "node:readline";
import { draw } from "./plot";
import { demos, type Report, type Demo, color as c, oneLine } from "./model";
import { Grid, shorten } from "./grid";
import {
  parse,
  execute,
  reshape,
  inspect,
  tokenize,
  type Source,
  type Command,
} from "./commands";
import { savePage } from "./export";
import { Explorer, example } from "./explore";
import { replot, views, type View } from "./tables";
import { replay } from "./stories";

const out = process.stdout,
  input = process.stdin;
const esc = "\x1b[",
  normal = esc + "0m",
  hide = esc + "?25l",
  show = esc + "?25h";
const swatches = new Map<string, string>();
function rgb(hex: string) {
  if (!swatches.has(hex))
    swatches.set(
      hex,
      hex
        .slice(1)
        .match(/../g)!
        .map((s) => Number.parseInt(s, 16))
        .join(";"),
    );
  return swatches.get(hex);
}
export function paint(grid: Grid) {
  return grid.cells.map((row) => {
    let last = "",
      line = "";
    for (const { ch, bg, bold, ink } of row) {
      const id = ink + bg + bold;
      if (id !== last) {
        line +=
          esc +
          (bold ? "1" : "22") +
          ";38;2;" +
          rgb(ink) +
          ";48;2;" +
          rgb(bg) +
          "m";
        last = id;
      }
      line += ch;
    }
    return line + normal;
  });
}
const demoNames = Object.keys(demos) as Demo[];
const examples = [
  "NVDA quarterly revenue since 2019",
  "Compare Apple and Microsoft free cash flow since 2016",
  "Price TSLA vs SPY since 2022",
];
function help(w: number, h: number) {
  const g = new Grid(w, h);
  g.put(0, 0, " ❯ Tape   /help".padEnd(w), c.white, true, c.charcoal);
  g.put(1, 2, "Replays", c.green, true);
  let y = 3;
  demoNames.forEach((key, i) => {
    g.put(1, y, "" + (i + 1), c.lime, true);
    g.put(4, y, key, c.white, true);
    g.put(14, y++, shorten(demos[key], w - 15), c.gray);
  });
  g.put(1, ++y, "Ask a question", c.green, true);
  for (const q of examples) g.put(1, ++y, shorten(q, w - 2));
  if (h >= 20) {
    g.put(
      1,
      (y += 2),
      "SEC filings  ·  choose one measure and up to three tickers",
      c.green,
      true,
    );
    for (const s of [
      "revenue   income   gross profit   EPS   operating income   R&D",
      "capex     assets   debt   cash   free cash flow   operating cash flow",
    ])
      g.put(1, ++y, shorten(s, w - 2), c.gray);
  }
  if (h >= 24) {
    g.put(1, (y += 2), "Playback", c.green, true);
    g.put(
      1,
      ++y,
      "Space   pause     ← →   seek     Tab   next chart     Enter   ask",
    );
    g.put(
      1,
      ++y,
      "↑ ↓     history   /     prompt   Esc   back           q       quit",
    );
    g.put(
      1,
      (y += 2),
      "e library   v rechart   c cycle   t table   f fields   [ ] page   , . fields",
      c.gray,
    );
  }
  g.put(1, h - 1, "Esc  back    1–5  choose    Enter  ask", c.lime);
  return g;
}
export type Playback = {
  motion: boolean;
  speed: number;
  width?: number;
  height?: number;
};
function size(o: Playback, app: boolean) {
  const w = Math.min(out.columns || 96, o.width ?? 144);
  const h = Math.min((out.rows || 34) - (app ? 0 : 1), o.height ?? 42);
  return { w: Math.max(1, w), h: Math.max(1, h) };
}
export async function playOnce(report: Report, o: Playback) {
  const { w, h } = size(o, false);
  if (!o.motion || h < 16 || w < 42) {
    out.write(paint(draw(report, w, h)).join("\n") + "\n");
    return;
  }
  let end = false,
    done = false;
  const stop = () => {
    end = true;
  };
  const clean = () => {
    if (!done) {
      done = true;
      out.write(normal + show);
    }
  };
  process.on("exit", clean);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  out.on("resize", stop);
  out.write(hide);
  try {
    const start = performance.now();
    let first = true;
    while (!end) {
      const t = Math.min(
        1,
        ((performance.now() - start) * o.speed) / report.duration,
      );
      const lines = paint(draw(report, w, h, t));
      out.write((first ? "" : "\r" + esc + (h - 1) + "A") + lines.join("\r\n"));
      if (t === 1) break;
      first = false;
      await Bun.sleep(1000 / 30);
    }
    out.write("\n");
  } finally {
    clean();
    process.off("exit", clean);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    out.off("resize", stop);
  }
}
export async function interact(
  o: Playback,
  initial?: Command,
  scope?: Source,
  term = "",
) {
  const library = new Explorer(scope, term);
  if (!scope && term) library.scope = undefined;
  let hint = "";
  let origin: Report | undefined;
  let report: Report = replay("ipo");
  let screen: "chart" | "edit" | "help" | "fetch" | "error" | "explore" =
    initial ? "chart" : "explore";
  let typed = "",
    cursor = 0,
    status = "",
    progress = o.motion ? 0 : 1,
    playing = o.motion;
  let now = performance.now(),
    prev: string[] = [];
  const history: string[] = [];
  let index = 0,
    stopped = false,
    request: AbortController | undefined;
  let timer: ReturnType<typeof setInterval>;
  function refresh(force = false) {
    if (stopped) return;
    const { w, h } = size(o, true);
    const full = screen === "help" || screen === "explore";
    const g =
      screen === "explore"
        ? library.draw(w, h)
        : full
          ? help(w, h)
          : draw(report, w, Math.max(1, h - 2), progress);
    if (!full) {
      g.cells.push(...new Grid(w, 2).cells);
      const y = h - 1;
      if (screen === "edit") {
        if (hint) g.put(1, y - 1, shorten(hint, w - 2), c.blue);
        g.put(0, y, " ".repeat(w), c.white, false, c.charcoal);
        g.put(0, y, " ❯ ", c.green, true, c.charcoal);
        const left = Math.max(0, cursor - w + 6);
        g.put(3, y, typed.slice(left), c.white, false, c.charcoal);
        g.put(
          3 + cursor - left,
          y,
          typed[cursor] || " ",
          c.black,
          false,
          c.lime,
        );
        if (!typed)
          g.put(
            5,
            y,
            shorten(
              "bars NVDA --ma 10   ·   AAPL revenue   ·   /explore   ·   /help",
              w - 6,
            ),
            c.gray,
            false,
            c.charcoal,
          );
      } else if (screen === "fetch") {
        const spinner = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
        g.put(
          0,
          y,
          spinner[Math.floor(performance.now() / 90) % spinner.length] +
            " Fetching " +
            shorten(typed, w - 25),
          c.green,
        );
        g.right(y, "Esc  cancel", c.gray);
      } else if (screen === "error") {
        g.put(0, y - 1, shorten(status, w), c.red);
        g.put(0, y, "Enter  edit    ?  help    Esc  back", c.gray);
      } else {
        if (status.startsWith("Saved "))
          g.put(1, y - 1, shorten(status, w - 2), c.green);
        const hint =
          w >= 96
            ? "e library  / ask  v rechart  c cycle  t table  f fields  s save  Space " +
              (playing ? "pause" : "play") +
              "   ? help   q quit"
            : w >= 60
              ? "e library  / ask  v rechart  t table  ? help  q quit"
              : "e library  / ask  v edit  ? help  q quit";
        const x = g.put(0, y, "❯ ", c.green, true);
        g.put(x, y, shorten(hint, w - 3), c.gray);
      }
    }
    const rows = paint(g);
    let output = force ? esc + "2J" : "";
    for (let j = 0; j < rows.length; j++)
      if (force || prev[j] !== rows[j])
        output += esc + (j + 1) + ";1H" + rows[j];
    if (output) out.write(output);
    prev = rows;
  }
  function showReport(next: Report, change = false) {
    status = "";
    if (!change) origin = next;
    report = next;
    screen = "chart";
    progress = o.motion ? 0 : 1;
    playing = o.motion;
    now = performance.now();
    refresh();
  }
  function browse(id: number) {
    showReport(replay(demoNames[(id + demoNames.length) % demoNames.length]));
  }
  function edit(text = "", note = "") {
    hint = note;
    playing = false;
    screen = "edit";
    typed = text;
    cursor = text.length;
    index = history.length;
  }
  function explore() {
    playing = false;
    screen = "explore";
    refresh();
  }
  function change(view?: View, fields = false) {
    const base = origin ?? report;
    try {
      if (!view && !fields) {
        showReport(base, true);
        return;
      }
      const candle = base.figure?.view === "candle";
      const choice =
        view === "scatter" && candle && base.figure?.y[4]
          ? { x: base.figure.y[4] }
          : {};
      const next = replot(base, {
        chart: view,
        fields,
        y:
          candle && view !== "candle" && view !== "table"
            ? base.figure!.y[3]
            : undefined,
        ...choice,
      });
      showReport(next, true);
      return true;
    } catch {
      return false;
    }
  }
  async function runQuestion(q: string, command?: Command) {
    if (/^\/?(explore|catalog|list)$/i.test(q)) {
      explore();
      return;
    }
    if (/^\/?(quit|exit)$/i.test(q)) {
      stop();
      return;
    }
    if (/^\/?(help|\?)$/i.test(q)) {
      screen = "help";
      refresh();
      return;
    }
    if (q === "/replay") {
      showReport(report, true);
      return;
    }
    if (!q) {
      screen = "chart";
      refresh();
      return;
    }
    history.push(q);
    index = history.length;
    typed = q;
    playing = false;
    const controller = new AbortController();
    request = controller;
    screen = "fetch";
    refresh();
    try {
      const words = command ? [] : tokenize(q);
      if (words[0] === "save") {
        if (words.length !== 2 || !words[1].toLowerCase().endsWith(".html"))
          throw new Error(
            "Use save filename.html for an offline copy of this chart.",
          );
        await savePage(words[1], [report]);
        if (!controller.signal.aborted) {
          screen = "chart";
          progress = 1;
          status = "Saved " + oneLine(words[1]);
          refresh();
        }
        return;
      }
      status = "";
      const cmd = command ?? parse(words);
      if (cmd.v.json || cmd.v.rows || cmd.v.video || cmd.v.html)
        throw new Error("Use output flags in your shell for exports.");
      if (cmd.first === "view") {
        const next = reshape(origin ?? report, cmd);
        showReport(next, true);
        return;
      }
      if (cmd.provider && !cmd.args[1]) {
        library.scope = cmd.provider;
        library.find("");
        explore();
        return;
      }
      const guide = inspect(cmd);
      if (guide) {
        edit(
          q,
          "Review the command, then add --run to fetch. " +
            (guide.provider === "fd"
              ? "Metered endpoints may use credits."
              : "Read only."),
        );
        refresh();
        return;
      }
      const data = await execute(cmd, controller.signal);
      if (!controller.signal.aborted) showReport(data);
    } catch (e) {
      if (!controller.signal.aborted) {
        screen = "error";
        status = oneLine(e instanceof Error ? e.message : String(e));
        refresh();
      }
    }
  }
  function keypress(ch: string | undefined, key: Key) {
    if (stopped) return;
    const k = key.name;
    if (key.ctrl && (k === "c" || k === "d")) {
      stop();
      return;
    }
    if (k === "escape") {
      request?.abort();
      if (screen === "explore" && library.filter) library.find("");
      else if (screen === "explore" && !origin) {
        stop();
        return;
      } else screen = screen === "explore" || origin ? "chart" : "explore";
      refresh();
      return;
    }
    if (screen === "fetch") return;
    const enter = k === "return" || k === "enter";
    if (screen === "explore") {
      if (k === "tab" || k === "left" || k === "right")
        library.tab(key.shift || k === "left" ? -1 : 1);
      else if (k === "up" || k === "down") library.move(k === "up" ? -1 : 1);
      else if (k === "pageup" || k === "pagedown")
        library.move(k === "pageup" ? -10 : 10);
      else if (k === "home" || k === "end")
        library.move(k === "home" ? -10000 : 10000);
      else if (k === "backspace") library.find(library.filter.slice(0, -1));
      else if (key.ctrl && k === "u") library.find("");
      else if (ch === "/" && !library.filter) edit();
      else if (ch === "?") {
        screen = "help";
        playing = false;
      } else if (ch && !library.filter && /^[1-5]$/.test(ch))
        browse(Number(ch) - 1);
      else if (enter) {
        const item = library.results[library.cursor];
        if (item) {
          const q = example(item);
          if (
            (item.provider === "ready" && item.id !== "local") ||
            item.provider === "replay"
          ) {
            void runQuestion(q);
            return;
          }
          edit(
            q,
            item.id === "local"
              ? "Enter a local file path. Quote paths with spaces."
              : item.provider === "db"
                ? "Enter for metadata or a cost estimate. Downloads require --run and --max-cost."
                : item.provider === "fd"
                  ? "Edit parameters and add --run to fetch. Metered endpoints may use credits."
                  : "Edit parameters and add --run to fetch from Public.com.",
          );
        }
      } else if (
        ch &&
        !key.ctrl &&
        !key.meta &&
        /^[^\x00-\x1f\x7f]+$/.test(ch) &&
        library.filter.length < 100
      )
        library.find(library.filter + ch);
    } else if (screen === "edit") {
      if (enter) {
        void runQuestion(typed.trim());
        return;
      }
      if (k === "left") cursor = Math.max(0, cursor - 1);
      else if (k === "right") cursor = Math.min(typed.length, cursor + 1);
      else if (k === "home" || (key.ctrl && k === "a")) cursor = 0;
      else if (k === "end" || (key.ctrl && k === "e")) cursor = typed.length;
      else if (k === "up" || k === "down") {
        index = Math.min(
          history.length,
          Math.max(0, index + (k === "up" ? -1 : 1)),
        );
        typed = history[index] || "";
        cursor = typed.length;
      } else if (key.ctrl && k === "u") {
        typed = "";
        cursor = 0;
      } else if (k === "backspace" && cursor > 0) {
        typed = typed.slice(0, cursor - 1) + typed.slice(cursor);
        cursor--;
      } else if (k === "delete")
        typed = typed.slice(0, cursor) + typed.slice(cursor + 1);
      else if (
        ch &&
        !key.ctrl &&
        !key.meta &&
        /^[^\x00-\x1f\x7f]+$/.test(ch) &&
        typed.length < 400
      ) {
        typed = typed.slice(0, cursor) + ch + typed.slice(cursor);
        cursor += ch.length;
      }
    } else if (ch === "e") explore();
    else if (ch === "s")
      edit(
        "save ",
        "Save this chart and its data locally · choose a new .html filename",
      );
    else if (ch === "v")
      edit(
        "view ",
        "Local only · try --y close --chart area --ma 10 or --table --select symbol,last",
      );
    else if (ch === "t")
      change(report.figure?.view === "table" ? undefined : "table");
    else if (ch === "f") change(undefined, true);
    else if (ch === "c") {
      const start = views.indexOf(report.figure?.view ?? "table");
      for (let i = 1; i <= views.length; i++) {
        const view = views[(start + i) % views.length];
        if (change(view)) break;
      }
    } else if (ch && "[],.".includes(ch) && report.figure) {
      const f = report.figure;
      const step = ch === "[" || ch === "," ? -1 : 1;
      if ("[]".includes(ch)) {
        const height = size(o, true).h;
        const per = Math.max(1, height - (f.view === "rank" ? 9 : 10));
        f.page = Math.min(
          Math.floor((f.table.rows.length - 1) / per),
          Math.max(0, (f.page ?? 0) + step),
        );
      } else
        f.offset = Math.max(
          0,
          Math.min(
            (f.view === "heatmap" ? f.y : f.fields).length - 1,
            (f.offset ?? 0) + step,
          ),
        );
      playing = false;
      progress = 1;
    } else if (ch === "q") {
      stop();
      return;
    } else if (ch === "?") {
      playing = false;
      screen = screen === "help" ? "chart" : "help";
    } else if (ch && /^[1-5]$/.test(ch)) browse(Number(ch) - 1);
    else if (k === "tab")
      browse(demoNames.indexOf(report.kind as Demo) + (key.shift ? -1 : 1));
    else if (enter || ch === "/") edit(screen === "error" ? typed : "");
    else if (k === "up" && history.length) {
      edit(history.at(-1));
      index--;
    } else if (k === "space") {
      screen = "chart";
      if (progress >= 1) progress = 0;
      playing = !playing;
      now = performance.now();
    } else if (k === "left" || k === "right" || k === "home" || k === "end") {
      screen = "chart";
      playing = false;
      progress =
        k === "home"
          ? 0
          : k === "end"
            ? 1
            : Math.min(
                1,
                Math.max(0, progress + (k === "right" ? 1 : -1) * 0.025),
              );
    } else if (ch && !key.ctrl && ch.length === 1) edit(ch);
    refresh();
  }
  const resize = () => refresh(true);
  function restore() {
    out.write(esc + "?7h" + normal + show + esc + "?1049l");
  }
  let finish: () => void;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  function stop() {
    if (stopped) return;
    stopped = true;
    request?.abort();
    clearInterval(timer);
    input.off("keypress", keypress);
    input.off("end", stop);
    input.setRawMode(false);
    input.pause();
    out.off("resize", resize);
    process.off("exit", restore);
    for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(sig, stop);
    restore();
    finish();
  }
  emitKeypressEvents(input);
  input.setRawMode(true);
  input.resume();
  out.write(esc + "?1049h" + hide + esc + "?7l");
  process.on("exit", restore);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, stop);
  input.on("keypress", keypress);
  input.on("end", stop);
  out.on("resize", resize);
  timer = setInterval(() => {
    if (screen === "fetch") refresh();
    if (!playing || screen !== "chart") return;
    const time = performance.now();
    progress = Math.min(
      1,
      progress + ((time - now) * o.speed) / report.duration,
    );
    now = time;
    if (progress >= 1) playing = false;
    refresh();
  }, 1000 / 30);
  try {
    if (initial)
      await runQuestion(
        process.argv
          .slice(2)
          .filter((s) => s !== "-i" && s !== "--interactive")
          .map((v) => (/\s/.test(v) ? JSON.stringify(v) : v))
          .join(" "),
        initial,
      );
    else refresh(true);
    await closed;
  } finally {
    stop();
  }
}
