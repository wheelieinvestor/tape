import { oneLine } from "./model";

type ChartResult = {
  meta: {
    symbol: string;
    longName?: string;
    shortName?: string;
    currency: string;
    exchangeTimezoneName: string;
    dataGranularity: string;
    currentTradingPeriod?: { regular?: { start: number; end: number } };
  };
  timestamp: number[];
  indicators: { quote: { close: (number | null)[] }[] };
};

export function monthlyCloses(
  data: ChartResult,
  symbol: string,
  since: number,
  until: number,
  now = Date.now(),
) {
  const { meta, timestamp } = data;
  // quote.close already reflects stock splits. adjclose also accounts for dividends.
  const close = data.indicators?.quote?.[0]?.close;
  if (
    meta?.symbol !== symbol ||
    meta.dataGranularity !== "1d" ||
    !meta.exchangeTimezoneName ||
    !Array.isArray(timestamp) ||
    !Array.isArray(close) ||
    close.length !== timestamp.length
  )
    throw new Error(`Unexpected daily price data for ${symbol}.`);
  if (meta.currency !== "USD")
    throw new Error(
      `Only USD prices are supported. Check the exchange for ${symbol}.`,
    );

  const day = new Intl.DateTimeFormat("sv-SE", {
    timeZone: meta.exchangeTimezoneName,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const regular = meta.currentTradingPeriod?.regular;
  const months = new Map<string, { time: number; value: number }>();
  for (let i = 0; i < timestamp.length; i++) {
    const time = timestamp[i],
      value = close[i];
    if (
      !Number.isSafeInteger(time) ||
      time * 1000 > now ||
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value <= 0
    )
      continue;
    // During regular trading Yahoo includes a provisional daily bar.
    if (regular && time >= regular.start && now < regular.end * 1000) continue;
    const date = day.format(time * 1000);
    const year = Number(date.slice(0, 4));
    if (year < since || year > until) continue;
    const month = date.slice(0, 7);
    const prev = months.get(month);
    if (!prev || time >= prev.time) months.set(month, { time, value });
  }
  const points = [...months.values()]
    .sort((a, b) => a.time - b.time)
    .map(({ time, value }) => ({ date: day.format(time * 1000), value }));
  if (!points.length)
    throw new Error(
      `No completed daily closes for ${symbol} in ${since}–${until}.`,
    );
  return {
    name: oneLine(meta.longName || meta.shortName || symbol),
    source: "Yahoo Finance",
    points,
  };
}

export async function prices(
  ticker: string,
  since: number,
  until: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const symbol = ticker
    .trim()
    .toUpperCase()
    .replace(/^([A-Z]+)\.([AB])$/, "$1-$2");
  if (!/^\^?[A-Z0-9][A-Z0-9.-]{0,14}$/.test(symbol))
    throw new Error("Enter a valid stock, fund or index ticker.");
  if (
    !Number.isInteger(since) ||
    !Number.isInteger(until) ||
    since < 1900 ||
    until > 9999 ||
    since > until
  )
    throw new Error("Enter an ordered year range from 1900 onward.");
  const url = new URL(
    "https://query1.finance.yahoo.com/v8/finance/chart/" +
      encodeURIComponent(symbol),
  );
  // Pad for the exchange timezone, then enforce the requested years locally.
  url.search = new URLSearchParams({
    interval: "1d",
    period1: String(Date.UTC(since, 0, 0) / 1000),
    period2: String(Date.UTC(until + 1, 0, 2) / 1000),
  }).toString();
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent":
        "Tape CLI 1.0 (personal financial research; interactive terminal)",
    },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
  });
  if (response.status === 404)
    throw new Error(`No price history found for ${symbol}. Check the ticker.`);
  if (!response.ok)
    throw new Error(
      `Yahoo Finance returned HTTP ${response.status} for ${symbol}.`,
    );
  const body = (await response.json()) as {
    chart?: { result?: ChartResult[] | null; error?: unknown };
  };
  const data = body?.chart?.result?.[0];
  if (!data || body.chart?.error)
    throw new Error(`Yahoo Finance returned no history for ${symbol}.`);
  return monthlyCloses(data, symbol, since, until);
}
