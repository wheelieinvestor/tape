import { test, expect } from "bun:test";
import { answer, comparison, parseQuestion } from "../src/query";
import { replay, liveIpos, specialized } from "../src/stories";
import { draw } from "../src/plot";
import { paint } from "../src/terminal";
import { demos, type Demo, color } from "../src/model";
import { makePage } from "../src/export";
import { resolve } from "node:path";

const keys = Object.keys(demos) as Demo[];
test("Five exact questions and short names resolve to the matching offline report", async () => {
  for (const name of keys) {
    const a = await answer(name),
      b = await answer(demos[name]);
    expect(a).toEqual(b);
    expect(a.replay).toBe(true);
    expect(a.source).toStartWith("https://x.com/virattt/status/");
    for (const row of a.rows) expect(row.values.length).toBe(a.dates.length);
  }
});
test("prompt identifies the measure, company, years and cadence", () => {
  expect(
    parseQuestion("Compare Apple and Microsoft free cash flow since 2016"),
  ).toMatchObject({ metric: "fcf", since: 2016, tickers: ["AAPL", "MSFT"] });
  expect(
    parseQuestion("What was NVDA's quarterly revenue from 2019 to 2024?"),
  ).toMatchObject({
    tickers: ["NVDA"],
    since: 2019,
    until: 2024,
    quarterly: true,
    metric: "revenue",
  });
  expect(parseQuestion("price TSLA vs SPY since 2022")).toMatchObject({
    metric: "price",
    tickers: ["TSLA", "SPY"],
    since: 2022,
  });
  expect(parseQuestion("Chart Google's R&D")).toMatchObject({
    metric: "research",
    tickers: ["GOOGL"],
  });
  expect(parseQuestion("fair -- GS", { live: true })).toMatchObject({
    demo: "fair",
    ticker: "GS",
  });
  expect(parseQuestion("ipo", { live: true, ticker: "tsla" })).toMatchObject({
    demo: "ipo",
    ticker: "TSLA",
  });
  expect(() => parseQuestion("cash and debt AAPL")).toThrow(/one measure/);
  expect(() => parseQuestion("NVDA guidance since 2022")).toThrow(/--live/);
  expect(() => parseQuestion("MSFT guidance")).toThrow(/--live/);
  expect(() => parseQuestion("What is Ford's guidance?")).toThrow(/ticker/);
  expect(() => parseQuestion("NVDA market cap")).toThrow(/available/);
  expect(() => parseQuestion("quarterly revenue")).toThrow();
  expect(() => parseQuestion("IPO", { since: 2024, until: 2020 })).toThrow(
    /years/,
  );
});
test("IPO clip hits the visible counters, dynamic rescale, color labels and end notes", () => {
  const r = replay("ipo");
  const frame = (s: number) => draw(r, 96, 33, (1000 * s) / r.duration);
  const times: [[number, string], ...[number, string][]] = [
    [1, "918"],
    [2, "1,919"],
    [2.8, "2,513"],
    [3, "2,662"],
    [4, "2,783"],
    [5, "2,828"],
    [6, "2,865"],
  ];
  for (const [sec, n] of times)
    expect(frame(sec).text().split("\n")[7]).toContain(n + " IPOs");
  expect(frame(0).text()).not.toContain("● What");
  expect(frame(3).text()).not.toContain("SpaceX");
  expect(frame(5).text()).not.toContain("Anthropic");
  expect(frame(6).text()).not.toContain("● -");
  const end = frame(7);
  for (const mark of r.marks!) expect(end.text()).toContain(mark.name);
  expect(end.text()).toContain("$1.77T");
  expect(end.text()).toContain("$1.03T");
  expect(
    end.cells[8].some((cell) => cell.ch === "█" && cell.ink === color.blue),
  ).toBe(true);
  expect(frame(3).cells[8].some((cell) => cell.ch === "█")).toBe(false);
  expect(paint(end).join("")).toContain("38;2;140;238;8");
});
test("replay observations match the results at the end of each video", () => {
  const g = replay("guidance").rows;
  expect(g[1].values.at(-1)).toBeNull();
  expect(g[3].values.filter((n) => n === 1)).toHaveLength(26);
  expect(g[3].values.slice(-16, -1).every((n) => n === 1)).toBe(true);
  const ko = replay("hedges");
  expect(ko.rows.reduce((sum, r) => sum + r.values.at(-1)!, 0)).toBe(40.6e9);
  const banks = replay("banks");
  expect(banks.rows.map((row) => row.values.at(-1))).toEqual([
    6.4e9, 5.8e9, 5e9,
  ]);
  expect(Math.max(...(replay("fair").rows[2].values as number[]))).toBe(30.8e9);
});
test("all intermediate frames are bounded and terminal escape sequences from text are inert", () => {
  for (const kind of keys) {
    const r = replay(kind);
    r.question = "\x1b]52;c;bad\x07" + r.question;
    for (const [w, h] of [
      [42, 16],
      [55, 18],
      [80, 22],
      [96, 33],
      [125, 40],
    ]) {
      for (const t of [0, 0.04, 0.3, 0.435, 0.66, 0.92, 1]) {
        const grid = draw(r, w, h, t);
        expect(grid.cells.length).toBe(h);
        expect(grid.cells.every((row) => row.length === w)).toBe(true);
        expect(grid.text()).not.toMatch(/\x1b|undefined|NaN|Infinity/);
      }
    }
  }
});
test("a 53-week fiscal year avoids collisions and a missing observation stays null", () => {
  const points = [
    { date: "2023-04-01", value: 10 },
    { date: "2023-07-01", value: 20 },
    { date: "2023-09-30", value: 30 },
    { date: "2024-03-30", value: 50 },
  ];
  const report = comparison(
    "test",
    [{ name: "Example", ticker: "XYZ", source: "EDGAR", points }],
    "Revenue",
    false,
    false,
  );
  expect(report.dates).toEqual([
    "2023-03",
    "2023-06",
    "2023-09",
    "2023-12",
    "2024-03",
  ]);
  expect(report.rows[0].values).toEqual([10, 20, 30, null, 50]);
  expect(report.rows[0].dates?.[1]).toBe("2023-07-01");
});
test("new filings drive the totals, cumulative counts, private step up and peak", () => {
  const ipo = {
    name: "Example",
    ticker: "ABC",
    date: "2024-01-02",
    value: 2000,
    price: 10,
    stepUp: 1.35,
    roundDate: "2023-04",
  };
  const market = liveIpos(
    [
      ipo,
      { ...ipo, value: 200 },
      { ...ipo, ticker: "XYZ", date: "2024-09-02", value: 3200 },
    ],
    2024,
    2024,
  );
  expect(market.counts).toEqual([2, 2, 3]);
  expect(market.rows[0].values).toEqual([2200, 0, 3200]);
  expect(market.marks![0].name).toBe("XYZ");
  const company = liveIpos([ipo], 2010, 2026, "ABC");
  expect(company.dates).toEqual(["2024-03"]);
  expect(company.notes[1]).toContain("1.35×");
  expect(company.replay).toBe(false);
  const guidance = specialized(
    "guidance",
    { dates: ["2025-12"], series: [[120], [133], [10.83], [1]] },
    "ABC",
  );
  expect(guidance.notes.join(" ")).toContain("1 of 1");
  expect(guidance.notes.join(" ")).not.toContain("Nvidia");
});
test("embedded data cannot break out of the offline viewer", async () => {
  const r = replay("ipo");
  r.question = "</script><script>globalThis.injected=true</script>";
  const html = await makePage([r]);
  expect(html).not.toContain("</script><script>globalThis.injected");
  expect(html).toContain("application/json");
  expect(html).not.toMatch(/<script src=/);
});
test("installed-style CLI runs from a different directory and reports errors cleanly", () => {
  const launch = resolve(import.meta.dir, "../bin/tape");
  const run = (...args: string[]) =>
    Bun.spawnSync([launch, ...args], {
      cwd: import.meta.dir,
      env: {
        ...process.env,
        TAPE_NO_CONNECTIONS: "1",
        FINANCIAL_DATASETS_API_KEY: "",
      },
    });
  const json = run("banks", "--json");
  expect(json.exitCode).toBe(0);
  expect(JSON.parse(json.stdout.toString()).count).toBe("201 rows");
  expect(run("hedges", "--static").stdout.toString()).not.toContain("\x1b");
  const fail = run("ipo", "--live", "--ticker", "TSLA");
  expect(fail.exitCode).toBe(1);
  expect(fail.stderr.toString()).toContain("FINANCIAL_DATASETS_API_KEY");
  expect(run("ipo", "--live").stderr.toString()).toContain("--max-pages");
});
