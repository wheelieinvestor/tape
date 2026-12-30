import {
  demos,
  type Demo,
  type Report,
  color as c,
  yearly,
  money,
  pct,
  num,
  series,
  oneLine,
} from "./model";
import { replay, specialized, liveIpos } from "./stories";
import { ipos, dataset } from "./datasets";
import { fundamentals } from "./fundamentals";
import { prices } from "./prices";
import { parseCsv } from "./csv";

export type Options = {
  live?: boolean;
  maxPages?: number;
  since?: number;
  until?: number;
  ticker?: string;
  quarterly?: boolean;
  csv?: string;
};
const aliases: Record<string, string> = {
  "coca cola": "KO",
  "coca-cola": "KO",
  goldman: "GS",
  "goldman sachs": "GS",
  "morgan stanley": "MS",
  "jp morgan": "JPM",
  jpmorgan: "JPM",
  apple: "AAPL",
  nvidia: "NVDA",
  tesla: "TSLA",
  alphabet: "GOOGL",
  google: "GOOGL",
  microsoft: "MSFT",
  amazon: "AMZN",
  facebook: "META",
  meta: "META",
  netflix: "NFLX",
  palantir: "PLTR",
  uber: "UBER",
  snowflake: "SNOW",
  broadcom: "AVGO",
  intel: "INTC",
  berkshire: "BRK-B",
  walmart: "WMT",
  amd: "AMD",
  bitcoin: "BTC-USD",
  ethereum: "ETH-USD",
  "s&p 500": "^GSPC",
  "s&p": "^GSPC",
};
const metrics: [string, string, RegExp][] = [
  ["fcf", "Free cash flow", /\b(free cash flow|fcf)\b/i],
  [
    "ocf",
    "Operating cash flow",
    /\b(operating cash flow|cash (?:flow )?from operations|ocf)\b/i,
  ],
  [
    "capex",
    "Capital spending",
    /\b(capex|capital (expenditures?|spending))\b/i,
  ],
  ["grossprofit", "Gross profit", /\b(gross profit|grossprofit)\b/i],
  ["operating", "Operating income", /\boperating( income| profit)?\b/i],
  ["eps", "Diluted EPS", /\b(eps|earnings per share)\b/i],
  [
    "income",
    "Net income",
    /\b(net (income|profit|earnings)|profits?|income|earnings)\b/i,
  ],
  [
    "research",
    "Research and development",
    /\b(r&d|research( and development)?)\b/i,
  ],
  ["cash", "Cash & equivalents", /\bcash( and equivalents)?\b/i],
  ["debt", "Long-term debt", /\b(long.term )?debt\b/i],
  ["assets", "Total assets", /\b(total )?assets\b/i],
  ["revenue", "Revenue", /\b(revenues?|sales|top line)\b/i],
  [
    "price",
    "Monthly close",
    /\b(prices?|stock chart|stock performance|closing prices?|close|quotes?)\b/i,
  ],
];
const defaults = {
  ipo: "",
  guidance: "NVDA",
  banks: "",
  fair: "GS",
  hedges: "KO",
};
const firstYear = {
  ipo: 2010,
  guidance: 2019,
  banks: 2010,
  fair: 2016,
  hedges: 2021,
};
const stop = new Set(
  "a an all and are as at backtest bank banks beat beats between by can chart compare comparison did do does dollar dollars each every for from graph had has have history how i in is it its last latest make me million monthly most much of on or over own past performance plot please quarter quarterly quarters report reported see show since so stock stocks than the their this through to us v versus vs what when which with year years yearly annual annually trend trends growth grew change now yoy ytd big were worth prices market rates models numbers valued valuations valuation initial public offering round private per share filings spending top line company companies ticker guidance guided revenue revenues sales equity trading equities hedging derivatives fair hedge hedges ipo ipos kpi fiscal million billion price".split(
    " ",
  ),
);
function symbols(question: string, opt: Options) {
  if (opt.ticker) return [opt.ticker.toUpperCase()];
  // Match multiword company names before parsing ticker tokens.
  let s = question.replace(/['’]s\b/gi, "");
  for (const [alias, sym] of Object.entries(aliases).sort(
    (a, b) => b[0].length - a[0].length,
  )) {
    s = s.replace(
      new RegExp("\\b" + alias + "\\b", "gi"),
      () => " $" + sym + " ",
    );
  }
  const found: string[] = [];
  for (const tok of s.split(/[\s,;?()!:\/]+/)) {
    const raw = tok.replace(/\.$/, "").replace(/^\$/, "");
    const symbol = raw.toUpperCase();
    if (!/^\^?[A-Z][A-Z0-9.-]{0,14}$/.test(symbol)) continue;
    if (
      tok.startsWith("$") ||
      (!stop.has(raw.toLowerCase()) &&
        (symbol === raw ||
          Object.values(aliases).includes(symbol) ||
          /^(spy|qqq|iwm|dia|voo|vti|smh|coin|nflx|hood|mu|dis|cost|orcl|ba|adbe|crm|shop|tsm|mstr|goog|sofi|rblx|panw|amd|ibm|spy|avgo|pltr|amzn|brk[.-]b|brk[.-]a|btc-usd|eth-usd|spacex|anthropic)$/i.test(
            raw,
          )))
    ) {
      found.push(symbol);
    }
  }
  return [...new Set(found)];
}
function detect(s: string): Demo | undefined {
  if (/\b(ipos?|initial public offering|last private round)\b/i.test(s))
    return "ipo";
  if (/\b(guidance|guided|beat its own)\b/i.test(s)) return "guidance";
  if (/\b(banks|kpi|trading revenue|stock trading)\b/i.test(s)) return "banks";
  if (/\b(hedge|hedges|hedging|derivatives)\b/i.test(s)) return "hedges";
  if (/\b(fair( value)?|own models|level [123])\b/i.test(s)) return "fair";
}
function period(text: string, options: Options, first: number, ending: number) {
  const years = text.match(/\b(?:19|20)\d\d\b/g)?.map(Number) ?? [];
  const span = /\b(?:past|last)\s+(\d{1,2})\s+(?:years?|yrs?)\b/i.exec(text);
  const since =
    options.since ??
    (span
      ? ending - Number(span[1]) + 1
      : years.length
        ? Math.min(...years)
        : first);
  const until =
    options.until ??
    (years.length > 1
      ? Math.max(...years)
      : years.length === 1 &&
          /\b(in|during|through|until|for)\s+(?:19|20)\d\d\b/i.test(text)
        ? years[0]
        : ending);
  if (since > until || since < 1900 || until > ending + 1)
    throw new Error("Check the years. Try --since 2018 --until 2025.");
  return { since, until };
}
export function parseQuestion(input: string, options: Options = {}) {
  const question = oneLine(input) || "ipo";
  if (
    options.ticker &&
    !/^\^?[A-Za-z0-9][A-Za-z0-9.-]{0,14}$/.test(options.ticker)
  )
    throw new Error("Use a single valid ticker symbol.");
  const demo = detect(question);
  const now = new Date().getFullYear();
  if (demo) {
    const canonical = question.toLowerCase() === demos[demo].toLowerCase();
    const tickers =
      canonical && !options.ticker ? [] : symbols(question, options);
    // A missing symbol is fine for a named replay. Reject unrecognized
    // subjects instead of attributing the sample company to a new prompt.
    if (!canonical && !tickers.length) {
      const args =
        question
          .toLowerCase()
          .replace(/['’]s\b/g, "")
          .match(/[a-z]+/g) ?? [];
      const okay = new Set(
        "wall street compared performed value level biggest large largest historical guide backtesting backtested deals american charting priced makes number against risk issuers them".split(
          " ",
        ),
      );
      const unknown = args.find(
        (token) => !stop.has(token) && !okay.has(token),
      );
      if (unknown)
        throw new Error(
          "Couldn't identify the subject. Use an uppercase ticker or the short replay name " +
            demo +
            ".",
        );
    }
    const ticker = tickers[0] || defaults[demo];
    const last = (options.live ? now : 2026) + (demo === "guidance" ? 1 : 0);
    const { since, until } = period(question, options, firstYear[demo], last);
    if (tickers.length > 1 || (demo === "banks" && tickers.length))
      throw new Error(
        "Use one ticker, or enter banks for the GS / MS / JPM comparison.",
      );
    const snapshot =
      !options.live &&
      ticker === defaults[demo] &&
      since === firstYear[demo] &&
      until === (demo === "guidance" ? 2027 : 2026);
    if (!options.live && !snapshot)
      throw new Error(
        `This query needs Financial Datasets. Use --live with your key, or type ${demo} for the recorded example.`,
      );
    return {
      demo,
      ticker,
      since,
      until,
      question:
        question.toLowerCase() === demo && !options.live
          ? demos[demo]
          : question,
    } as const;
  }
  if (options.live)
    throw new Error(
      "Use --live with ipo, guidance, banks, hedges or fair. Stock prices and SEC filings already fetch public data.",
    );
  const entry = metrics.find(([, , pattern]) => pattern.test(question));
  if (
    /\b(margin|employees|dividends?|valuation|market cap|ratio|returns?|p\/e|forecast|ebitda|estimates?)\b/i.test(
      question,
    )
  )
    throw new Error(
      "That measure isn't available. Type /help to see supported metrics.",
    );
  const [, title, pattern] = entry ?? metrics.at(-1)!;
  const metric = entry?.[0] ?? "price";
  const stripped = question.replace(pattern, " ").trim();
  if (entry && metrics.some(([, , re]) => re.test(stripped)))
    throw new Error(
      "Ask for one measure at a time, with up to three companies.",
    );
  let tickers = symbols(stripped, options);
  if (
    !tickers.length &&
    entry &&
    !/^(show|what|when|why|how)\b/i.test(stripped)
  ) {
    const tokens = stripped
      .split(/[\s,?!]+/)
      .filter(
        (word) => !stop.has(word.toLowerCase()) && /^[a-z]{1,5}$/i.test(word),
      );
    if (tokens.length && tokens.length <= 3)
      tickers = tokens.map((x) => x.toUpperCase());
  }
  if (
    !entry &&
    !tickers.length &&
    /^[a-z]{1,5}$/i.test(question) &&
    !stop.has(question.toLowerCase())
  )
    tickers = [question.toUpperCase()];
  if (
    tickers.length < 1 ||
    tickers.length > 3 ||
    (!entry &&
      tickers.length === 1 &&
      question.split(" ").length > 2 &&
      !/\b(chart|plot|stock|performance)\b/i.test(question))
  )
    throw new Error(
      "Try “NVDA revenue since 2018”, “price AAPL MSFT”, or /help.",
    );
  const bounds = period(
    question,
    options,
    metric === "price" ? now - 4 : 2016,
    now,
  );
  return {
    question,
    tickers,
    metric,
    title,
    quarterly:
      options.quarterly ??
      /\b(quarterly|quarter|quarters|qtr)\b/i.test(question),
    ...bounds,
  } as const;
}

type History = {
  ticker: string;
  name: string;
  source: string;
  points: { date: string; value: number }[];
};
export function comparison(
  question: string,
  history: History[],
  title: string,
  annual: boolean,
  price: boolean,
): Report {
  const years = new Set<string>();
  const maps = history.map(({ points }) => {
    const keyed = new Map<string, (typeof points)[number]>();
    for (const p of points) {
      // A 52/53-week fiscal quarter may end in the first week of the
      // next month. Give it a seven-day grace period at the boundary.
      const periodEnd = new Date(
        Date.parse(p.date) - 7 * 86400000,
      ).toISOString();
      const key = annual
        ? p.date.slice(0, 4) + "-12"
        : price
          ? p.date.slice(0, 7)
          : periodEnd.slice(0, 5) +
            String(Math.ceil(+periodEnd.slice(5, 7) / 3) * 3).padStart(2, "0");
      years.add(key);
      if (keyed.has(key))
        throw new Error(
          "Two fiscal periods fall in one calendar bucket. Narrow the dates or change the frequency.",
        );
      keyed.set(key, p);
    }
    return keyed;
  });
  const keys = [...years].sort();
  const dates: string[] = [];
  const end = keys.at(-1)!;
  if (!keys.length) throw new Error("No observations for these years.");
  for (
    let t = new Date(keys[0] + "-01");
    t.toISOString().slice(0, 7) <= end;
    t.setUTCMonth(t.getUTCMonth() + (annual ? 12 : price ? 1 : 3))
  )
    dates.push(t.toISOString().slice(0, 7));
  const rows = history.map(({ ticker, name }, i) => {
    const nameShort = Object.keys(aliases).find(
      (k) =>
        aliases[k] === ticker &&
        k !== "facebook" &&
        k !== "goldman" &&
        k !== "coca cola",
    );
    const brand = nameShort
      ? nameShort.replace(/\b\w/g, (v) => v.toUpperCase())
      : name;
    return {
      ...series(
        brand,
        brand === ticker ? "" : ticker,
        history.length === 1 ? c.lime : [c.blue, c.lime, c.red][i],
        dates.map((d) => maps[i].get(d)?.value ?? null),
      ),
      dates: dates.map((d) => maps[i].get(d)?.date ?? ""),
    };
  });
  const freq = annual ? "Annual" : price ? "Monthly" : "Quarterly";
  const source = history[0].source;
  const { points, ticker } = history[0];
  const first = points[0],
    last = points.at(-1)!;
  const change = (a: number, b: number) =>
    a > 0 ? pct(100 * (b / a - 1)) : "";
  const count = history.reduce((n, h) => n + h.points.length, 0);
  let notes: string[];
  if (history.length === 1) {
    const peak = points.reduce((a, b) => (a.value > b.value ? a : b)),
      delta = change(first.value, last.value);
    notes = [
      `${ticker} · ${money(first.value)} on ${first.date} → ${money(last.value)} on ${last.date}${delta ? "  (" + delta + ")" : ""}`,
      `Highest ${title.toLowerCase()} · ${money(peak.value)} on ${peak.date}. ${price ? "Excludes dividends." : title === "Diluted EPS" ? "As filed, with possible split effects." : "Fiscal periods, latest filings."}`,
    ];
  } else {
    const aligned = dates.filter((d) => maps.every((m) => m.has(d)));
    if (!aligned.length)
      throw new Error("No overlapping periods for the comparison.");
    const end = aligned.at(-1)!,
      start = aligned[0];
    const summary = history
      .map(({ ticker }, i) => ticker + " " + money(maps[i].get(end)!.value))
      .join("   ");
    const moves = history
      .map(
        ({ ticker }, i) =>
          ticker +
          " " +
          (change(maps[i].get(start)!.value, maps[i].get(end)!.value) || "n/a"),
      )
      .join("   ");
    notes = [
      `${end.slice(0, annual ? 4 : 7)} · ${summary}`,
      `Change from ${start.slice(0, annual ? 4 : 7)} · ${moves}`,
    ];
  }
  const names = history.map((h) => h.ticker).join(", ");
  return {
    kind: price ? "price" : "facts",
    source,
    question,
    subject: title + " for " + names,
    api: source,
    params: price ? "USD · monthly close" : "period=" + freq.toLowerCase(),
    count: num(count) + " observations",
    span: yearly(dates),
    title:
      (price
        ? "Monthly USD closes, last completed session in each month"
        : freq + " " + title.toLowerCase() + " by period end") +
      (rows.length > 1 ? " · shared scale" : ""),
    dates: annual ? dates.map((x) => x.slice(0, 4)) : dates,
    rows,
    annual,
    shared: true,
    notes,
    duration: 5500,
  };
}
export async function answer(
  input: string,
  opts: Options = {},
  signal?: AbortSignal,
): Promise<Report> {
  if (opts.csv) {
    const file = Bun.file(opts.csv);
    if (file.size > 4_000_000)
      throw new Error("Choose a CSV smaller than 4 MB.");
    const { dates, series: columns } = parseCsv(await file.text());
    const rows = columns.map(({ name, values }, i) => ({
      ...series(name, "", [c.lime, c.blue, c.red][i], values),
      dates,
    }));
    return {
      kind: "facts",
      question: oneLine(input) || "Chart my data",
      source: "Local CSV",
      subject: columns.map((c) => c.name).join(", "),
      api: "Local CSV",
      params: "",
      count: num(dates.length) + " periods",
      span: yearly(dates),
      title: "Reported values · shared scale",
      dates,
      rows,
      shared: true,
      duration: 5000,
      notes: [
        dates.at(-1) +
          " · " +
          rows.map((r) => r.name + " " + (r.values.at(-1) ?? "—")).join("   "),
        "Source · " + oneLine(opts.csv.split("/").at(-1)!),
      ],
    };
  }
  const p = parseQuestion(input, opts);
  if (p.demo) {
    if (!opts.live) return { ...replay(p.demo), question: p.question };
    const { since, until, ticker } = p,
      maxPages = opts.maxPages;
    const result =
      p.demo === "ipo"
        ? liveIpos(
            await ipos({
              since,
              until,
              maxPages,
              ticker: ticker || undefined,
              signal,
            }),
            since,
            until,
            ticker,
          )
        : specialized(
            p.demo,
            await dataset(
              { kind: p.demo, ticker, since, until, maxPages },
              signal,
            ),
            ticker,
          );
    return { ...result, question: p.question };
  }
  const price = p.metric === "price";
  const history: History[] = [];
  for (const ticker of p.tickers) {
    signal?.throwIfAborted();
    const data = price
      ? await prices(ticker, p.since, p.until, signal)
      : await fundamentals(ticker, p.metric, p.since, p.quarterly, signal);
    const points = data.points.filter(
      (x) => Number(x.date.slice(0, 4)) <= p.until,
    );
    if (!points.length)
      throw new Error("No results in that period for " + ticker + ".");
    history.push({ ...data, ticker, points });
  }
  return comparison(
    p.question,
    history,
    p.title,
    !price && !p.quarterly,
    price,
  );
}
