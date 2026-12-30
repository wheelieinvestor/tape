// Read-only client for Databento's Historical and Reference HTTP APIs.
// https://databento.com/docs/api-historical
// Metadata and symbology are free. Time series are billed per byte, and every
// repeated request is billed again, so nothing here retries.
import type { DataEntry, DataTable, ProviderRequest } from "./provider";

type Row = DataTable["rows"][number];
type Json = Record<string, unknown>;
type Params = Record<string, string>;

const api = "https://hist.databento.com/v0/";
const source = "Databento";
const docs = "https://databento.com/docs/";
const maxRows = 25_000;
const maxSymbols = 2_000;

// Offline guide to the documented venues. `tape db datasets` is authoritative.
type Venue = {
  title: string;
  assets: string;
  continuous?: boolean;
  parent?: boolean;
  note: string;
};
const futures = { continuous: true, parent: true };
export const venues: Record<string, Venue> = {
  "GLBX.MDP3": {
    title: "CME Globex MDP 3.0",
    assets: "futures, options on futures",
    ...futures,
    note: "CME, CBOT, NYMEX and COMEX. ES, NQ, ZN, CL, NG, GC, 6E, BTC",
  },
  "IFUS.IMPACT": {
    title: "ICE Futures US",
    assets: "futures, options on futures",
    ...futures,
    note: "Softs, US dollar index, MSCI index futures",
  },
  "IFEU.IMPACT": {
    title: "ICE Europe Commodities",
    assets: "futures, options on futures",
    ...futures,
    note: "Brent, gasoil, emissions",
  },
  "IFLL.IMPACT": {
    title: "ICE Europe Financials",
    assets: "futures, options on futures",
    ...futures,
    note: "SONIA, Euribor, gilts, FTSE",
  },
  "NDEX.IMPACT": {
    title: "ICE Endex",
    assets: "futures, options on futures",
    ...futures,
    note: "TTF gas and European power",
  },
  "XEUR.EOBI": {
    title: "Eurex",
    assets: "futures, options",
    ...futures,
    note: "Bund, Bobl, Euro Stoxx 50, DAX",
  },
  "XEEE.EOBI": {
    title: "European Energy Exchange",
    assets: "futures, options",
    ...futures,
    note: "European power, gas and emissions",
  },
  "XCBF.PITCH": {
    title: "Cboe Futures Exchange",
    assets: "futures, options on futures",
    ...futures,
    note: "VX and VXM volatility futures",
  },
  "OPRA.PILLAR": {
    title: "OPRA",
    assets: "US equity and index options",
    parent: true,
    note: "All US options venues, NBBO, open interest. Trade side is unavailable",
  },
  "DBIX.CORE": {
    title: "Databento Core Indices",
    assets: "indices",
    note: "Cboe, MSCI, FTSE Russell, Morningstar, crypto indices, ETF iNAV",
  },
  "EQUS.SUMMARY": {
    title: "Databento US Equities Summary",
    assets: "US equities",
    note: "Consolidated end of day. Only ohlcv-1d, statistics and definition",
  },
  "EQUS.MINI": {
    title: "Databento US Equities Mini",
    assets: "US equities",
    note: "Derived, anonymized top of book, trades and bars",
  },
  "EQUS.SIP": {
    title: "US Equities Consolidated SIP",
    assets: "US equities",
    note: "CTA and UTP trades, NBBO, halts and market-wide breakers",
  },
  "XNAS.ITCH": {
    title: "Nasdaq TotalView-ITCH",
    assets: "US equities",
    note: "Full order book and auction imbalance",
  },
  "XNAS.BASIC": {
    title: "Nasdaq Basic with NLS Plus",
    assets: "US equities",
    note: "Nasdaq quotes with TRF trades",
  },
  "XBOS.ITCH": {
    title: "Nasdaq Texas TotalView-ITCH",
    assets: "US equities",
    note: "Full order book",
  },
  "XPSX.ITCH": {
    title: "Nasdaq PSX TotalView-ITCH",
    assets: "US equities",
    note: "Full order book",
  },
  "XNYS.PILLAR": {
    title: "NYSE Integrated",
    assets: "US equities",
    note: "Full order book and auction imbalance. CMS symbols, e.g. BRK B",
  },
  "XNYS.TRADES": {
    title: "NYSE Trades",
    assets: "US equities",
    note: "NYSE and TRF trades",
  },
  "ARCX.PILLAR": {
    title: "NYSE Arca Integrated",
    assets: "US equities",
    note: "ETF order books and auctions. CMS symbols",
  },
  "XASE.PILLAR": {
    title: "NYSE American Integrated",
    assets: "US equities",
    note: "Full order book. CMS symbols",
  },
  "XCHI.PILLAR": {
    title: "NYSE Texas Integrated",
    assets: "US equities",
    note: "Full order book. CMS symbols",
  },
  "XCIS.TRADESBBO": {
    title: "NYSE National Trades and BBO",
    assets: "US equities",
    note: "Top of book. CMS symbols",
  },
  "BATS.PITCH": {
    title: "Cboe BZX Depth",
    assets: "US equities",
    note: "Full order book",
  },
  "BATY.PITCH": {
    title: "Cboe BYX Depth",
    assets: "US equities",
    note: "Full order book",
  },
  "EDGA.PITCH": {
    title: "Cboe EDGA Depth",
    assets: "US equities",
    note: "Full order book",
  },
  "EDGX.PITCH": {
    title: "Cboe EDGX Depth",
    assets: "US equities",
    note: "Full order book",
  },
  "MEMX.MEMOIR": {
    title: "MEMX MEMOIR Depth",
    assets: "US equities",
    note: "Full order book. CMS symbols",
  },
  "EPRL.DOM": {
    title: "MIAX Pearl Depth of Market",
    assets: "US equities",
    note: "Full order book",
  },
  "IEXG.TOPS": {
    title: "IEX TOPS",
    assets: "US equities",
    note: "IEX top of book and trades",
  },
  "OCEA.MEMOIR": {
    title: "Blue Ocean ATS MEMOIR Depth",
    assets: "US equities",
    note: "Overnight session, 8 PM to 4 AM ET. CMS symbols",
  },
};

type Schema = {
  title: string;
  level: "L0" | "L1" | "L2" | "L3";
  description: string;
  chart: string;
  x: string;
  y: string[];
  fields: string[];
  args: string;
};
const header = ["symbol", "publisher_id", "instrument_id"];
const top = ["bid_px_00", "ask_px_00", "bid_sz_00", "ask_sz_00"];
const derived = ["mid", "spread", "spread_bps"];
const bar = (word: string, args: string): Schema => ({
  title: word + " bars",
  level: "L0",
  description: `Open, high, low, close and volume built from trades every ${word.toLowerCase()} in UTC. Intervals without a trade have no row. Set pivot=close to compare symbols.`,
  chart: "candle",
  x: "ts_event",
  y: ["open", "high", "low", "close", "volume"],
  fields: [
    "ts_event",
    ...header,
    "open",
    "high",
    "low",
    "close",
    "volume",
    "contract",
  ],
  args,
});
const quote = (title: string, description: string, args: string): Schema => ({
  title,
  level: "L1",
  description,
  chart: "line",
  x: "ts_recv",
  y: ["bid_px_00", "ask_px_00"],
  fields: [
    "ts_recv",
    "ts_event",
    ...header,
    "price",
    "size",
    ...top,
    ...derived,
  ],
  args,
});
const day = "--start 2026-12-15T14:30 --end 2026-12-15T15:00";
const es = `--symbol ES.v.0 --dataset GLBX.MDP3 ${day}`;
const option = `--symbol 'SPY   261218C00680000' --dataset OPRA.PILLAR ${day}`;
const ladder = Array.from({ length: 10 }, (_, i) => "0" + i);

const schemas: Record<string, Schema> = {
  "ohlcv-1d": bar(
    "Day",
    "--symbol ES.v.0 --dataset GLBX.MDP3 --start 2026-01-01 --end 2026-12-01 --limit 400",
  ),
  "ohlcv-1h": bar(
    "Hour",
    "--symbol CL.c.0 --dataset GLBX.MDP3 --start 2026-12-01 --end 2026-12-08",
  ),
  "ohlcv-1m": bar("Minute", `--symbol AAPL --dataset EQUS.MINI ${day}`),
  "ohlcv-1s": bar(
    "Second",
    "--symbol ES.v.0 --dataset GLBX.MDP3 --start 2026-12-15T14:30 --end 2026-12-15T14:35 --limit 300",
  ),
  trades: {
    title: "Trades",
    level: "L1",
    description: "Every trade with price, size and aggressor when published.",
    chart: "line",
    x: "ts_recv",
    y: ["price"],
    fields: [
      "ts_recv",
      "ts_event",
      ...header,
      "price",
      "size",
      "side",
      "aggressor",
    ],
    args: es,
  },
  tbbo: {
    title: "Trades with quotes",
    level: "L1",
    description:
      "Every trade with the best bid and offer immediately before it, for slippage and effective spread.",
    chart: "line",
    x: "ts_recv",
    y: ["price", "bid_px_00", "ask_px_00"],
    fields: [
      "ts_recv",
      ...header,
      "price",
      "size",
      "aggressor",
      ...top,
      ...derived,
    ],
    args: es,
  },
  tcbbo: {
    title: "Trades with consolidated quotes",
    level: "L1",
    description:
      "Every trade with the consolidated best bid and offer before it. Best way to place option trades against the NBBO.",
    chart: "line",
    x: "ts_recv",
    y: ["price", "bid_px_00", "ask_px_00"],
    fields: [
      "ts_recv",
      ...header,
      "price",
      "size",
      ...top,
      "bid_pb_00",
      "ask_pb_00",
    ],
    args: option,
  },
  "bbo-1s": quote(
    "Quotes every second",
    "Last best bid, best offer and sale in each second.",
    es,
  ),
  "bbo-1m": quote(
    "Quotes every minute",
    "Last best bid, best offer and sale in each minute.",
    `--symbol AAPL --dataset EQUS.MINI ${day}`,
  ),
  "cbbo-1s": quote(
    "Consolidated quotes every second",
    "Consolidated best bid and offer across venues, each second.",
    option,
  ),
  "cbbo-1m": quote(
    "Consolidated quotes every minute",
    "Consolidated best bid and offer across venues, each minute.",
    option,
  ),
  "mbp-1": quote(
    "Top of book updates",
    "Every change to the best bid or offer, and every trade.",
    es,
  ),
  "cmbp-1": quote(
    "Consolidated top of book updates",
    "Every change to the consolidated best bid or offer, and every trade.",
    option,
  ),
  "mbp-10": {
    title: "Book depth, ten levels",
    level: "L2",
    description:
      "Every update to the top ten price levels with size and order count. Rows are updates, columns are levels. For one snapshot use `book`.",
    chart: "heatmap",
    x: "ts_recv",
    y: [
      ...Array.from({ length: 10 }, (_, i) => "ask_sz_0" + (9 - i)),
      ...Array.from({ length: 10 }, (_, i) => "bid_sz_0" + i),
    ],
    fields: [
      "ts_recv",
      ...header,
      "action",
      "side",
      "depth",
      ...top,
      "bid_ct_00",
      "ask_ct_00",
    ],
    args: es,
  },
  mbo: {
    title: "Market by order",
    level: "L3",
    description:
      "Every order event with its order ID, for queue position and book building. Start at UTC midnight to receive the opening book snapshot.",
    chart: "table",
    x: "ts_recv",
    y: ["price"],
    fields: [
      "ts_recv",
      ...header,
      "action",
      "side",
      "price",
      "size",
      "order_id",
    ],
    args: es,
  },
  imbalance: {
    title: "Auction imbalance",
    level: "L3",
    description:
      "Paired and unpaired size and indicative prices ahead of opening, closing and halt auctions.",
    chart: "line",
    x: "ts_recv",
    y: ["paired_qty", "total_imbalance_qty"],
    fields: [
      "ts_recv",
      ...header,
      "ref_price",
      "ind_match_price",
      "paired_qty",
      "total_imbalance_qty",
      "side",
    ],
    args: "--symbol AAPL --dataset XNAS.ITCH --start 2026-12-15T20:50 --end 2026-12-15T21:01",
  },
  statistics: {
    title: "Official statistics",
    level: "L0",
    description:
      "Venue-published settlement, open interest, cleared volume, limits and official prices. Set stat=settlement_price or another type to filter rows after download.",
    chart: "table",
    x: "ts_recv",
    y: ["price", "quantity"],
    fields: [
      "ts_recv",
      "ts_ref",
      ...header,
      "stat_type",
      "stat_name",
      "price",
      "quantity",
    ],
    args: "--symbol CL.c.0 --dataset GLBX.MDP3 --start 2026-12-01 --end 2026-12-08 --param stat=settlement_price --limit 1000",
  },
  status: {
    title: "Trading status",
    level: "L0",
    description: "Halts, pauses, auctions and short sale restrictions.",
    chart: "table",
    x: "ts_recv",
    y: [],
    fields: [
      "ts_recv",
      ...header,
      "action_name",
      "reason_name",
      "is_trading",
      "is_quoting",
      "is_short_sell_restricted",
    ],
    args: "--symbol GME --dataset XNAS.ITCH --start 2026-12-15 --end 2026-12-16",
  },
  definition: {
    title: "Instrument definitions",
    level: "L0",
    description:
      "Expiration, strike, tick, multiplier, currency and spread legs. Start at UTC midnight for the daily snapshot.",
    chart: "table",
    x: "raw_symbol",
    y: [],
    fields: [
      "ts_recv",
      ...header,
      "raw_symbol",
      "instrument_class",
      "expiration",
      "strike_price",
      "min_price_increment",
      "unit_of_measure_qty",
      "currency",
      "underlying",
    ],
    args: "--symbol ES.FUT --dataset GLBX.MDP3 --start 2026-12-15 --end 2026-12-16",
  },
};

// Friendly names for the schemas people reach for first.
const aliases: Record<string, string> = {
  bars: "ohlcv-1d",
  quotes: "bbo-1m",
  "option-quotes": "cbbo-1m",
  "option-trades": "tcbbo",
  depth: "mbp-10",
  orders: "mbo",
  auction: "imbalance",
  halts: "status",
  definitions: "definition",
};

// https://databento.com/docs/schemas/statistics
const stats: Record<number, string> = {
  1: "opening_price",
  2: "indicative_opening_price",
  3: "settlement_price",
  4: "session_low",
  5: "session_high",
  6: "cleared_volume",
  7: "lowest_offer",
  8: "highest_bid",
  9: "open_interest",
  10: "fixing_price",
  11: "close_price",
  12: "net_change",
  13: "vwap",
  14: "volatility",
  15: "delta",
  16: "uncrossing_price",
  17: "upper_price_limit",
  18: "lower_price_limit",
  19: "block_volume",
  20: "indicative_close_price",
  21: "mwcb_level_1",
  22: "mwcb_level_2",
  23: "mwcb_level_3",
  24: "auction_collar_reference",
  25: "auction_collar_upper",
  26: "auction_collar_lower",
  10001: "venue_volume_1",
  10002: "venue_price_1",
};
// https://databento.com/docs/schemas/status
const actions =
  "none,pre-open,pre-cross,quoting,cross,rotation,new price indication,trading,halt,pause,suspend,pre-close,close,post-close,short sale restriction change,not available".split(
    ",",
  );
const reasons: Record<number, string> = {
  0: "none",
  1: "scheduled",
  2: "surveillance intervention",
  3: "market event",
  4: "instrument activation",
  5: "instrument expiration",
  6: "recovery in process",
  10: "regulatory",
  11: "administrative",
  12: "non-compliance",
  13: "filings not current",
  14: "SEC trading suspension",
  15: "new issue",
  16: "issue available",
  17: "issues reviewed",
  18: "filing requirements satisfied",
  30: "news pending",
  31: "news released",
  32: "news and resumption times",
  33: "news not forthcoming",
  40: "order imbalance",
  50: "LULD pause",
  60: "operational",
  70: "additional information requested",
  80: "merger effective",
  90: "ETF",
  100: "corporate action",
  110: "new security offering",
  120: "market-wide halt level 1",
  121: "market-wide halt level 2",
  122: "market-wide halt level 3",
  123: "market-wide halt carryover",
  124: "market-wide halt resumption",
  130: "quotation not available",
};

type Reference = {
  title: string;
  description: string;
  endpoint: string;
  x: string;
  y: string[];
  chart: string;
  fields: string[];
  args: string;
  params: string[];
};
const listing = ["symbol", "issuer_name", "exchange", "isin"];
const reference: Record<string, Reference> = {
  "corporate-actions": {
    title: "Corporate actions",
    description:
      "Point-in-time dividends, splits, mergers, listings, meetings and more, worldwide. Filter with events=DIV,FSPLT and countries=US.",
    endpoint: "corporate_actions.get_range",
    x: "event_date",
    y: [],
    chart: "table",
    fields: [
      "event_date",
      "event",
      ...listing,
      "ex_date",
      "record_date",
      "payment_date",
      "ratio_old",
      "ratio_new",
    ],
    args: "--symbol AAPL --start 2026-01-01 --end 2026-12-01 --param countries=US --param events=DIV",
    params: [
      "start",
      "end",
      "index",
      "events",
      "countries",
      "exchanges",
      "security_types",
    ],
  },
  "adjustment-factors": {
    title: "Adjustment factors",
    description:
      "Price adjustment factors by ex-date for dividends, splits and other capital events. Multiply them to back-adjust prices.",
    endpoint: "adjustment_factors.get_range",
    x: "ex_date",
    y: ["factor"],
    chart: "bar",
    fields: [
      "ex_date",
      "event",
      ...listing,
      "factor",
      "close",
      "currency",
      "gross_dividend",
      "status",
      "detail",
    ],
    args: "--symbol MSFT --start 2020-01-01 --end 2026-12-01 --param countries=US",
    params: ["start", "end", "countries", "security_types"],
  },
  "security-master": {
    title: "Security master",
    description:
      "Latest listing record: identifiers, exchange, industry codes and shares outstanding.",
    endpoint: "security_master.get_last",
    x: "symbol",
    y: ["shares_outstanding"],
    chart: "table",
    fields: [
      ...listing,
      "cik",
      "lei",
      "figi",
      "sic",
      "naics",
      "shares_outstanding",
      "shares_outstanding_date",
    ],
    args: "--symbol AAPL,MSFT --param countries=US",
    params: ["countries", "security_types"],
  },
  "security-master-history": {
    title: "Security master history",
    description:
      "Point-in-time listing records, including the last one before the start date.",
    endpoint: "security_master.get_range",
    x: "ts_effective",
    y: ["shares_outstanding"],
    chart: "line",
    fields: [
      "ts_effective",
      ...listing,
      "shares_outstanding",
      "listing_status",
    ],
    args: "--symbol AAPL --start 2020-01-01 --end 2026-12-01 --param countries=US",
    params: ["start", "end", "index", "countries", "security_types"],
  },
};

const paid = "--max-cost 1 --run";
const entry = (
  id: string,
  group: string,
  title: string,
  description: string,
  args: string,
  chart = "table",
  fields?: string[],
): DataEntry => ({
  id,
  group,
  title,
  description,
  example: `tape db ${id} ${args}`.trim(),
  chart,
  ...(fields && { fields }),
});
const groups = {
  L0: "Bars and venue records",
  L1: "Trades and quotes",
  L2: "Order book",
  L3: "Order book",
};

export const catalog: DataEntry[] = [
  entry(
    "coverage",
    "Discover (free)",
    "Venue guide",
    "Documented datasets by asset class. Works offline, without a key.",
    "",
    "table",
    ["dataset", "title", "assets", "continuous", "parent", "note"],
  ),
  entry(
    "datasets",
    "Discover (free)",
    "Datasets",
    "Dataset IDs currently available from the API.",
    "",
    "table",
    ["dataset", "title", "assets"],
  ),
  entry(
    "schemas",
    "Discover (free)",
    "Schemas",
    "Record types and suggested charts. Add a dataset to list what it supports.",
    "--dataset GLBX.MDP3",
    "table",
    ["schema", "title", "level", "chart"],
  ),
  entry(
    "fields",
    "Discover (free)",
    "Schema fields",
    "Field names and types for one schema.",
    "--param schema=trades",
    "table",
    ["name", "type"],
  ),
  entry(
    "publishers",
    "Discover (free)",
    "Publishers",
    "Meaning of publisher_id, by dataset and venue.",
    "--dataset OPRA.PILLAR --limit 200",
    "table",
    ["publisher_id", "dataset", "venue", "description"],
  ),
  entry(
    "prices",
    "Discover (free)",
    "Unit prices",
    "US dollars per GB for each schema and feed mode.",
    "--dataset GLBX.MDP3",
    "rank",
    ["schema", "historical-streaming", "historical", "live"],
  ),
  entry(
    "availability",
    "Discover (free)",
    "Date range",
    "First and last available time for each schema under your access.",
    "--dataset GLBX.MDP3",
    "table",
    ["schema", "start", "end"],
  ),
  entry(
    "condition",
    "Discover (free)",
    "Data quality",
    "Daily flags for degraded, pending or missing data.",
    "--dataset GLBX.MDP3 --start 2026-12-01 --end 2026-12-15",
    "table",
    ["date", "condition", "last_modified_date"],
  ),
  entry(
    "resolve",
    "Discover (free)",
    "Resolve symbols",
    "Map symbols to instrument IDs. Continuous symbols show each roll and its contract.",
    "--symbol ES.v.0 --dataset GLBX.MDP3 --start 2026-01-01 --end 2026-12-01",
    "table",
    ["symbol", "start", "end", "resolved", "contract", "status"],
  ),
  entry(
    "cost",
    "Discover (free)",
    "Compare costs",
    "Quote up to six schemas for the whole window without a row limit.",
    `${es} --param schema=ohlcv-1m,trades,mbp-1,mbp-10,mbo`,
    "rank",
    ["schema", "cost_usd", "records", "billable_bytes"],
  ),
  ...Object.entries(schemas).map(([id, s]) =>
    entry(
      id,
      groups[s.level],
      s.title,
      s.description,
      `${s.args} ${paid}`,
      s.chart,
      s.fields,
    ),
  ),
  entry(
    "futures-curve",
    "Recipes",
    "Futures curve",
    "Closing price of each listed expiry on one day, nearest first. Pass a product root and a trading day.",
    `--symbol CL --start 2026-12-15 --param contracts=12 ${paid}`,
    "line",
    ["rank", "symbol", "contract", "close", "vs_front", "volume"],
  ),
  entry(
    "option-chain",
    "Recipes",
    "Option chain",
    "Listed calls and puts for an underlying. Filter downloaded rows with expiry=YYYY-MM-DD and right=C.",
    `--symbol SPY --start 2026-12-15 --end 2026-12-16 --limit 20000 --param expiry=2026-12-18 ${paid}`,
    "table",
    ["raw_symbol", "expiration", "right", "strike", "instrument_id"],
  ),
  entry(
    "open-interest",
    "Recipes",
    "Open interest",
    "Latest open interest per contract, counted once across venues. One expiry charts calls and puts by strike.",
    `--symbol SPY --start 2026-12-15T11:00 --end 2026-12-15T12:00 --limit 25000 --param expiry=2026-12-18 ${paid}`,
    "bar",
    ["symbol", "expiration", "right", "strike", "open_interest"],
  ),
  entry(
    "book",
    "Recipes",
    "Book snapshot",
    "Ten bid and ask levels from the first book update at or after the start.",
    `${es} ${paid}`,
    "bar",
    ["price", "side", "level", "bid_size", "ask_size", "orders", "cumulative"],
  ),
  ...Object.entries(reference).map(([id, r]) =>
    entry(
      id,
      "Reference (licensed)",
      r.title,
      r.description,
      `${r.args} --param license=confirmed ${paid}`,
      r.chart,
      r.fields,
    ),
  ),
  entry(
    "corporate-action-events",
    "Discover (free)",
    "Corporate action types",
    "Event codes such as DIV and SHOCH, with descriptions.",
    "",
    "table",
    ["code", "name", "category", "level", "participation"],
  ),
  entry(
    "corporate-action-enums",
    "Discover (free)",
    "Corporate action codes",
    "Lookup values used in reference data.",
    "--param group=ACTION",
    "table",
    ["group", "code", "description"],
  ),
];

const fail = (message: string): never => {
  throw new Error(message);
};
const count = (n: number) => n.toLocaleString("en-US");
const usd = (n: number) =>
  "$" + (n === 0 ? "0" : n < 0.01 ? n.toPrecision(2) : n.toFixed(2));
const plural = (n: number, word: string) =>
  `${count(n)} ${word}${n === 1 ? "" : "s"}`;

function apiKey(): string {
  const key = process.env.DATABENTO_API_KEY?.trim();
  if (!key)
    return fail(
      "Set DATABENTO_API_KEY in your environment. `tape db coverage` works without a key.",
    );
  // A malformed key can be some other credential. Never send or print it.
  if (!/^db-[A-Za-z0-9_-]{8,128}$/.test(key))
    return fail(
      "DATABENTO_API_KEY is not a Databento key. Keys start with db-.",
    );
  return key;
}

// Provider text can reach the terminal, so drop control characters and secrets.
function safe(text: string): string {
  const key = process.env.DATABENTO_API_KEY?.trim();
  let clean = text;
  if (key)
    for (const secret of [btoa(unescape(encodeURIComponent(key + ":"))), key])
      clean = clean.replaceAll(secret, "[redacted]");
  return clean
    .replace(/db-[A-Za-z0-9]{16,}/g, "[redacted]")
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+/g, " ")
    .trim()
    .slice(0, 600);
}

const advice: Record<number, string> = {
  401: "Check DATABENTO_API_KEY.",
  402: "Check billing in your Databento portal.",
  403: "Your key or plan does not include this data.",
  404: "Check the dataset and symbol.",
  422: "Check the schema, symbols and dates with `schemas`, `availability` and `resolve`.",
  429: "Rate limit reached.",
  503: "Databento is overloaded or offline.",
  504: "Databento timed out.",
};

function detail(body: string): string {
  try {
    const value = (JSON.parse(body) as Json).detail;
    if (typeof value === "string") return value;
    if (Array.isArray(value))
      return value
        .map((v: Json) => [v?.loc, v?.msg].filter(Boolean).join(" "))
        .join(". ");
    if (value && typeof value === "object")
      return String((value as Json).message ?? (value as Json).case ?? "");
  } catch {}
  return "";
}

type Call = { req: ProviderRequest; warnings: Set<string> };

async function send(
  call: Call,
  method: "GET" | "POST",
  endpoint: string,
  params: Params,
  timeout = 30_000,
): Promise<Response> {
  const query = new URLSearchParams(params);
  const time = AbortSignal.timeout(timeout);
  const signal = call.req.signal
    ? AbortSignal.any([call.req.signal, time])
    : time;
  let res: Response;
  try {
    res = await fetch(
      api + endpoint + (method === "GET" && query.size ? "?" + query : ""),
      {
        method,
        headers: { Authorization: "Basic " + btoa(apiKey() + ":") },
        ...(method === "POST" && { body: query }),
        redirect: "error",
        signal,
      },
    );
  } catch (e) {
    return broken(call, endpoint, time, e);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const wait = res.headers.get("retry-after");
    return fail(
      safe(
        [
          `Databento ${endpoint} failed (${res.status}).`,
          detail(text),
          advice[res.status],
          wait && `Retry after ${wait} seconds.`,
        ]
          .filter(Boolean)
          .join(" "),
      ),
    );
  }
  const header = res.headers.get("x-warning");
  if (header) {
    let list: unknown = header;
    try {
      list = JSON.parse(header);
    } catch {}
    for (const w of Array.isArray(list) ? list : [list])
      call.warnings.add(safe(String(w).replace(/^Warning: /, "")));
  }
  if (res.status === 206)
    call.warnings.add("Some requested symbols did not resolve.");
  return res;
}

function broken(
  call: Call,
  endpoint: string,
  time: AbortSignal,
  e: unknown,
): never {
  if (call.req.signal?.aborted) return fail("Databento request cancelled.");
  if (time.aborted) return fail(`Databento ${endpoint} timed out.`);
  // Our own errors are already safe and specific.
  if (e instanceof Error && /^(Set )?DATABENTO|^Databento /.test(e.message))
    throw e;
  return fail(
    safe(
      `Databento ${endpoint} did not complete. ${e instanceof Error ? e.message : e}`,
    ),
  );
}

async function json(
  call: Call,
  method: "GET" | "POST",
  endpoint: string,
  params: Params = {},
): Promise<unknown> {
  const res = await send(call, method, endpoint, params);
  try {
    return await res.json();
  } catch {
    return fail(`Databento ${endpoint} returned an unreadable response.`);
  }
}
const badShape = (endpoint: string) =>
  fail(`Databento ${endpoint} returned an unexpected response.`);
async function list(
  call: Call,
  endpoint: string,
  params?: Params,
): Promise<unknown[]> {
  const value = await json(call, "GET", endpoint, params);
  return Array.isArray(value) ? value : badShape(endpoint);
}
async function object(
  call: Call,
  method: "GET" | "POST",
  endpoint: string,
  params?: Params,
): Promise<Json> {
  const value = await json(call, method, endpoint, params);
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : badShape(endpoint);
}

// Reads JSON lines up to `limit`. Databento bills for bytes sent, so stop the
// transfer once the limit is reached. A cut record is an error, never a gap.
async function records(
  call: Call,
  endpoint: string,
  params: Params,
  limit: number,
): Promise<{ rows: Json[]; more: boolean }> {
  const time = AbortSignal.timeout(180_000);
  const res = await send(call, "POST", endpoint, params, 180_000);
  const rows: Json[] = [];
  const maxBytes = 1_000_000 + limit * 16_384;
  const decoder = new TextDecoder();
  let rest = "";
  let bytes = 0;
  const parse = (line: string) => {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      // Databento's encoder can escape a lone character as \' or \xNN.
      try {
        value = JSON.parse(
          line.replace(/"\\(?:'|x([0-9a-f]{2}))"/g, (_, hex?: string) =>
            hex ? `"\\u00${hex}"` : `"'"`,
          ),
        );
      } catch {
        return fail(
          `Databento ${endpoint} ended or broke inside record ${rows.length + 1}. The download is incomplete and may still be billed.`,
        );
      }
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
      return badShape(endpoint);
    rows.push(value as Json);
  };
  if (!res.body) return { rows, more: false };
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) {
        bytes += value.length;
        if (bytes > maxBytes)
          return fail(
            `Databento ${endpoint} sent more than ${count(maxBytes)} bytes. Use a smaller limit.`,
          );
      }
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = rest.split("\n");
      rest = done ? "" : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        if (rows.length === limit) return { rows, more: true };
        parse(line);
      }
      if (done) return { rows, more: false };
    }
  } catch (e) {
    return broken(call, endpoint, time, e);
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Accepts the documented ISO 8601 forms or UNIX nanoseconds. Dates are UTC.
function nanos(value: string, name: string): bigint {
  if (/^\d{16,19}$/.test(value)) return BigInt(value);
  const m =
    /^(\d{4})-(\d\d)(?:-(\d\d)(?:T(\d\d)(?::(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?)?(Z|[+-]\d\d(?::?\d\d)?)?)?)?$/.exec(
      value,
    );
  if (m) {
    const [year, month, date, hour, minute, second] = [1, 2, 3, 4, 5, 6].map(
      (i) => Number(m[i] ?? (i === 3 ? 1 : 0)),
    );
    const ms = Date.UTC(year, month - 1, date, hour, minute, second);
    const back = new Date(ms);
    if (
      back.getUTCMonth() === month - 1 &&
      back.getUTCDate() === date &&
      back.getUTCHours() === hour &&
      minute < 60 &&
      second < 60
    ) {
      const zone = /^([+-])(\d\d):?(\d\d)?$/.exec(m[8] ?? "");
      const offset = zone
        ? Number(zone[1] + "1") * (Number(zone[2]) * 60 + Number(zone[3] ?? 0))
        : 0;
      return (
        BigInt(ms - offset * 60_000) * 1_000_000n +
        BigInt((m[7] ?? "").padEnd(9, "0"))
      );
    }
  }
  return fail(
    `Invalid ${name}. Use YYYY-MM-DD, YYYY-MM-DDTHH:MM in UTC or UNIX nanoseconds.`,
  );
}
function dateOnly(value: string, name: string): string {
  if (!/^\d{4}-\d\d-\d\d$/.test(value))
    return fail(`Use a plain YYYY-MM-DD ${name} here.`);
  nanos(value, name);
  return value;
}
const shift = (date: string, days: number) =>
  new Date(Date.parse(date + "T00:00Z") + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

function only(params: Params, allowed: string[]) {
  const unknown = Object.keys(params).filter(
    (k) => params[k] !== "" && !allowed.includes(k),
  );
  if (unknown.length)
    fail(
      safe(
        `Unknown parameter ${unknown.join(", ")}. ${allowed.length ? "Use " + allowed.join(", ") + "." : "This view takes none."}`,
      ),
    );
}
function dataset(params: Params, fallback?: string): string {
  const id = (params.dataset || fallback || "").trim().toUpperCase();
  if (!id)
    return fail(
      "Choose a --dataset, such as GLBX.MDP3 for CME futures, OPRA.PILLAR for options or EQUS.MINI for US stocks. See `tape db coverage`.",
    );
  if (!/^[A-Z0-9]+\.[A-Z0-9]+$/.test(id))
    return fail("Invalid dataset. Use an ID such as GLBX.MDP3.");
  return id;
}

// OCC symbols are 21 characters with the root padded to six.
const occ = /^([A-Z0-9]{1,6}) *(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;
function symbols(params: Params, id: string): string[] {
  const raw = params.symbol || params.symbols || "";
  const all = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = id === "OPRA.PILLAR" ? occ.exec(s) : null;
      return m ? m[1].padEnd(6) + m.slice(2).join("") : s;
    });
  if (!all.length)
    return fail(
      "Choose a --symbol. Use ALL_SYMBOLS only when you want the whole dataset.",
    );
  if (all.length > maxSymbols)
    return fail(`Use at most ${count(maxSymbols)} symbols.`);
  if (all.some((s) => s.length > 71 || /[\x00-\x1f\x7f]/.test(s)))
    return fail("A symbol contains invalid characters or is too long.");
  if (all.includes("ALL_SYMBOLS") && all.length > 1)
    return fail("ALL_SYMBOLS cannot be combined with other symbols.");
  return [...new Set(all)];
}

const types = ["raw_symbol", "instrument_id", "parent", "continuous"];
function symbolType(all: string[], chosen: string | undefined, id: string) {
  const guess = (s: string) =>
    /.\.[cnv]\.\d+$/.test(s)
      ? "continuous"
      : /.\.(FUT|OPT)$/.test(s)
        ? "parent"
        : "raw_symbol";
  if (chosen && !types.includes(chosen))
    return fail(`Invalid stype_in. Use ${types.join(", ")}.`);
  const kinds = new Set(all.map(guess));
  if (!chosen && kinds.size > 1)
    return fail(
      "Request continuous, parent and exact symbols separately, or set stype_in.",
    );
  const type = chosen || [...kinds][0];
  const venue = venues[id];
  if (venue && type === "continuous" && !venue.continuous)
    return fail(
      `${id} has no continuous contracts. See \`tape db coverage\` for futures datasets.`,
    );
  if (venue && type === "parent" && !venue.parent)
    return fail(`${id} does not support parent symbols such as ES.FUT.`);
  if (all[0] === "ALL_SYMBOLS" && type !== "raw_symbol" && type !== "parent")
    return fail("ALL_SYMBOLS needs stype_in raw_symbol or parent.");
  return type;
}

type Query = {
  dataset: string;
  schema: string;
  symbols: string[];
  stype: string;
  start: string;
  end: string;
};
function window(params: Params) {
  const { start, end } = params;
  if (!start || !end)
    return fail(
      "Set both --start and --end so the cost is bounded. The end is exclusive.",
    );
  if (nanos(start, "start") >= nanos(end, "end"))
    return fail("--end must be after --start. The end is exclusive.");
  return { start, end };
}
function build(params: Params, schema: string, fallback?: string): Query {
  const id = dataset(params, fallback);
  const all = symbols(params, id);
  return {
    dataset: id,
    schema,
    symbols: all,
    stype: symbolType(all, params.stype_in, id),
    ...window(params),
  };
}
const form = (q: Query, limit?: number): Params => ({
  dataset: q.dataset,
  schema: q.schema,
  symbols: q.symbols.join(","),
  stype_in: q.stype,
  start: q.start,
  end: q.end,
  ...(limit !== undefined && { limit: String(limit) }),
});

type Quote = { available: number; bytes: number; cost: number };
// Every number must be sane. A missing, null or negative estimate stops here,
// before any billable request.
async function estimate(call: Call, q: Query, limit?: number): Promise<Quote> {
  const get = async (method: string, params: Params) => {
    const value = await json(call, "POST", "metadata." + method, params);
    return typeof value === "number" && Number.isFinite(value) && value >= 0
      ? value
      : fail(
          `Databento ${method} returned no usable estimate. Nothing was downloaded.`,
        );
  };
  const [available, bytes, cost] = await Promise.all([
    get("get_record_count", form(q)),
    get("get_billable_size", form(q, limit)),
    get("get_cost", form(q, limit)),
  ]);
  return { available, bytes, cost };
}

const wantsRun = (req: ProviderRequest) => {
  if (!req.run) return false;
  if (req.maxCost === undefined)
    return fail(
      "Set --max-cost in US dollars with --run. Drop --run for a free quote.",
    );
  if (!Number.isFinite(req.maxCost) || req.maxCost < 0)
    return fail("--max-cost must be zero or a positive number of US dollars.");
  return true;
};

const shown = (all: string[]) =>
  all.length > 4
    ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more`
    : all.map((s) => s.replace(/ +/g, " ")).join(", ");

function table(call: Call, value: Omit<DataTable, "source">): DataTable {
  const warnings = [...call.warnings].map((w) => "Databento: " + w);
  const notes = [...warnings, ...(value.notes ?? [])];
  return { source, ...value, ...(notes.length && { notes }) };
}
// Free lists arrive whole, so a shortened view can always say what is missing.
function clipped(
  call: Call,
  value: Omit<DataTable, "source">,
  endpoint: string,
): DataTable {
  const total = value.rows.length;
  const limit = call.req.limit;
  const cut = total > limit;
  return table(call, {
    ...value,
    rows: value.rows.slice(0, limit),
    notes: [
      ...(cut
        ? [
            `Showing ${count(limit)} of ${count(total)} rows. Raise --limit to see more.`,
          ]
        : []),
      ...(value.notes ?? []),
    ],
    meta: {
      api: endpoint,
      free: true,
      records: total,
      truncated: cut,
      ...value.meta,
    },
  });
}

const numeric =
  /^(open|high|low|close|volume|price|quantity|(bid|ask)_px_\d\d|\w+_(price|collar|increment|increment_amount|variation|qty|factor|ratio|delta))$/;
const small =
  /^(maturity_(year|month|day|week)|main_fraction|sub_fraction|price_display_format|underlying_product|tick_rule|decay_start_date)$/;

// 64-bit fields arrive as strings. Convert measurements only, so order IDs and
// numeric-looking symbols stay exact. Undefined values use the type's maximum.
function scalar(key: string, value: unknown, schema: string): Row[string] {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    if (/_id$|^ts_in_delta$/.test(key)) return value;
    if (value === 2147483647 || value === 4294967295) return null;
    if (
      schema === "definition" &&
      small.test(key) &&
      (value === 255 || value === 65535)
    )
      return null;
    return value;
  }
  if (typeof value !== "string") return JSON.stringify(value);
  if (
    value === "9223372036854775807" ||
    value === "18446744073709551615" ||
    value === "9223372036.854775807"
  )
    return null;
  if (numeric.test(key) && /^-?\d+(\.\d+)?$/.test(value)) {
    const n = Number(value);
    return value.includes(".") || Number.isSafeInteger(n) ? n : value;
  }
  // Whole seconds do not need nine zeros. Finer times keep every digit.
  return value.replace(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)\.0+Z$/, "$1Z");
}

function flatten(record: Json, schema: string): Row {
  const flat: Json = {};
  const { hd, levels, symbol, ...body } = record;
  if (body.ts_recv !== undefined) flat.ts_recv = body.ts_recv;
  const head = hd && typeof hd === "object" ? { ...(hd as Json) } : {};
  delete head.rtype;
  flat.ts_event = head.ts_event ?? body.ts_event;
  if (symbol !== undefined) flat.symbol = symbol;
  Object.assign(flat, head, body);
  if (Array.isArray(levels))
    levels.forEach((level: Json, i) => {
      for (const [k, v] of Object.entries(level ?? {}))
        flat[`${k}_${String(i).padStart(2, "0")}`] = v;
    });
  const row: Row = {};
  for (const [k, v] of Object.entries(flat))
    if (v !== undefined) row[k] = scalar(k, v, schema);
  return row;
}

function contractOf(symbol: Row[string]) {
  const m = typeof symbol === "string" ? occ.exec(symbol) : null;
  return m
    ? {
        underlying: m[1],
        expiration: `20${m[2]}-${m[3]}-${m[4]}`,
        right: m[5],
        strike: Number(m[6]) / 1000,
      }
    : null;
}

function enrich(row: Row, schema: string, id: string): Row {
  const bid = row.bid_px_00,
    ask = row.ask_px_00;
  if (bid !== undefined && ask !== undefined) {
    const both = typeof bid === "number" && typeof ask === "number";
    // Undo binary rounding noise. Prices carry nine decimals.
    const mid = both ? Number(((bid + ask) / 2).toFixed(10)) : null;
    const spread = both ? Number((ask - bid).toFixed(9)) : null;
    row.mid = mid;
    row.spread = spread;
    row.spread_bps = mid && mid > 0 ? (spread! / mid) * 10_000 : null;
  }
  if (["trades", "tbbo", "tcbbo"].includes(schema))
    row.aggressor = row.side === "A" ? "sell" : row.side === "B" ? "buy" : null;
  if (schema === "statistics")
    row.stat_name = stats[Number(row.stat_type)] ?? `type ${row.stat_type}`;
  if (schema === "status") {
    row.action_name = actions[Number(row.action)] ?? `code ${row.action}`;
    row.reason_name = reasons[Number(row.reason)] ?? `code ${row.reason}`;
  }
  if (id === "OPRA.PILLAR")
    Object.assign(row, contractOf(row.raw_symbol ?? row.symbol) ?? {});
  if (schema === "ohlcv-1d" && typeof row.ts_event === "string")
    row.ts_event = row.ts_event.replace(/T00:00:00Z$/, "");
  return row;
}

type Interval = { d0: string; d1: string; s: string };
type Resolution = {
  result: Record<string, Interval[]>;
  partial: string[];
  missing: string[];
};
async function resolve(
  call: Call,
  q: { dataset: string; symbols: string[]; stype: string },
  out: string,
  start: string,
  end?: string,
): Promise<Resolution> {
  const endpoint = "symbology.resolve";
  const value = await object(call, "POST", endpoint, {
    dataset: q.dataset,
    symbols: q.symbols.join(","),
    stype_in: q.stype,
    stype_out: out,
    start_date: start,
    ...(end && { end_date: end }),
  });
  const result = value.result as Resolution["result"];
  if (!result || typeof result !== "object") return badShape(endpoint);
  return {
    result,
    partial: (value.partial as string[]) ?? [],
    missing: (value.not_found as string[]) ?? [],
  };
}

// A continuous symbol maps to a numeric ID, and that ID to a contract such as
// ESH7. IDs can be reused, so match on dates too. Both lookups are free.
async function contracts(
  call: Call,
  q: { dataset: string; symbols: string[]; stype: string },
  start: string,
  end?: string,
  known?: Resolution,
): Promise<(id: string, date: string) => string | null> {
  const first = known ?? (await resolve(call, q, "instrument_id", start, end));
  const ids = [
    ...new Set(Object.values(first.result).flatMap((v) => v.map((i) => i.s))),
  ];
  if (!ids.length || ids.length > maxSymbols) return () => null;
  const names = await resolve(
    call,
    { dataset: q.dataset, symbols: ids, stype: "instrument_id" },
    "raw_symbol",
    start,
    end,
  );
  return (id, date) =>
    names.result[id]?.find((i) => i.d0 <= date && date < i.d1)?.s ?? null;
}

type Pull = { rows: Row[]; notes: string[]; meta: Row; quote: Quote };
// The single path to billable data: estimate, check the cap, then fetch once.
async function pull(
  call: Call,
  q: Query,
  limit: number,
): Promise<Pull | DataTable> {
  const run = wantsRun(call.req);
  const quote = await estimate(call, q, limit);
  const billed = Math.min(limit, quote.available);
  const meta: Row = {
    api: "timeseries.get_range",
    dataset: q.dataset,
    schema: q.schema,
    stype_in: q.stype,
    start: q.start,
    end: q.end,
    quoted_cost_usd: quote.cost,
    billable_bytes: quote.bytes,
    records_available: quote.available,
    limit,
  };
  const cut = quote.available > limit;
  if (!run) {
    const cap = Math.max(0.01, Math.ceil(quote.cost * 100) / 100).toFixed(2);
    return table(call, {
      title: `Quote for ${shown(q.symbols)}, ${schemas[q.schema].title.toLowerCase()}`,
      rows: [
        {
          schema: q.schema,
          symbols: shown(q.symbols),
          cost_usd: quote.cost,
          records_to_bill: billed,
          records_available: quote.available,
          billable_bytes: quote.bytes,
        },
      ],
      x: "schema",
      y: ["cost_usd"],
      chart: "table",
      units: { cost_usd: "USD", billable_bytes: "bytes" },
      notes: [
        `Free quote: ${usd(quote.cost)}. Nothing was downloaded.`,
        ...(quote.available
          ? [
              `To download, add --max-cost ${cap} --run. Repeating a download is billed again.`,
            ]
          : ["No records match this window."]),
        ...(cut
          ? [
              `--limit ${count(limit)} covers part of up to ${count(quote.available)} records.`,
            ]
          : []),
      ],
      meta: { ...meta, quote: true, truncated: cut },
    });
  }
  const max = call.req.maxCost!;
  if (quote.cost > max)
    return fail(
      `The quote is ${usd(quote.cost)}, above your --max-cost of ${usd(max)}. Nothing was downloaded. Shorten the window, lower --limit or raise the cap.`,
    );
  Object.assign(meta, { quote: false, max_cost_usd: max });
  const notes: string[] = [];
  let contract: ((id: string, date: string) => string | null) | undefined;
  if (q.stype === "continuous" && quote.available) {
    // Labels are optional, so their failure must not block the data.
    const iso = (value: string, up: boolean) =>
      new Date(
        Number(nanos(value, "date") / 1_000_000n) + (up ? 86_399_999 : 0),
      )
        .toISOString()
        .slice(0, 10);
    try {
      contract = await contracts(
        call,
        q,
        iso(q.start, false),
        iso(q.end, true),
      );
    } catch (e) {
      if (call.req.signal?.aborted) throw e;
      notes.push("Contract names are unavailable. Use instrument_id instead.");
    }
  }
  // Documented counts only run high, so an empty window needs no request.
  // Reusing the count as the limit keeps the bill within the quote.
  const got = billed
    ? await records(
        call,
        "timeseries.get_range",
        {
          ...form(q, billed),
          encoding: "json",
          compression: "none",
          pretty_px: "true",
          pretty_ts: "true",
          ...(q.symbols[0] !== "ALL_SYMBOLS" && { map_symbols: "true" }),
        },
        billed,
      )
    : { rows: [], more: false };
  const rows = got.rows.map((r) => {
    const row = enrich(flatten(r, q.schema), q.schema, q.dataset);
    if (contract)
      row.contract = contract(
        String(row.instrument_id),
        String(row.ts_recv ?? row.ts_event).slice(0, 10),
      );
    return row;
  });
  const truncated = got.more || (cut && rows.length >= billed);
  if (truncated)
    notes.push(
      `Partial result: the first ${count(rows.length)} of up to ${count(quote.available)} records. Raise --limit or shorten the window.`,
    );
  else if (rows.length < billed)
    notes.push(
      `Databento sent ${count(rows.length)} records against an estimate of ${count(billed)}. Estimates can run high when times are not on 10-minute boundaries, or on UTC midnight for definitions and status.`,
    );
  if (!rows.length)
    notes.push("No records match. Check market hours, dates and symbols.");
  notes.push(
    `Quoted at ${usd(quote.cost)}. Databento bills for the bytes it sends.`,
  );
  Object.assign(meta, { records: rows.length, truncated });
  return { rows, notes, meta, quote };
}
const isTable = (value: Pull | DataTable): value is DataTable =>
  "title" in value;

const dollars = (id: string) =>
  /^(EQUS|DBEQ|OPRA|X(NAS|NYS|ASE|CHI|CIS|BOS|PSX)|ARCX|BAT[SY]|EDG[AX]|MEMX|EPRL|IEXG|OCEA)\./.test(
    id,
  );

// One line needs one series. Several symbols, or several venues for one
// symbol, become one column each.
function pivot(rows: Row[], x: string, field: string) {
  const venuesSeen = new Set(rows.map((r) => r.publisher_id));
  const name = (r: Row) =>
    String(r.symbol ?? r.instrument_id) +
    (venuesSeen.size > 1 ? " @" + r.publisher_id : "");
  const names = [...new Set(rows.map(name))];
  if (names.length > 24)
    return fail(
      `${names.length} series are too many to compare. Use 24 or fewer.`,
    );
  const out = new Map<Row[string], Row>();
  let repeated = 0;
  for (const r of rows) {
    const at = r[x] ?? null;
    if (!out.has(at))
      out.set(at, {
        [x]: at,
        ...Object.fromEntries(names.map((n) => [n, null])),
      });
    const target = out.get(at)!,
      v = r[field] ?? null;
    if (target[name(r)] !== null && v !== target[name(r)]) repeated++;
    target[name(r)] = v;
  }
  return { rows: [...out.values()], names, repeated };
}

const base = ["symbol", "symbols", "dataset", "start", "end", "stype_in"];

async function series(call: Call, schema: string): Promise<DataTable> {
  const { params, limit } = call.req;
  const info = schemas[schema];
  const comparable = schema.startsWith("ohlcv") || /bbo-1[sm]$/.test(schema);
  only(params, [
    ...base,
    ...(schema === "statistics" ? ["stat"] : []),
    ...(comparable ? ["pivot"] : []),
  ]);
  const stat = params.stat
    ? (Object.entries(stats).find(([n, s]) =>
        [n, s].includes(params.stat.toLowerCase()),
      )?.[1] ??
      fail(`Unknown stat. Use one of ${Object.values(stats).join(", ")}.`))
    : undefined;
  const fields = schema.startsWith("ohlcv")
    ? info.y
    : ["mid", "spread", "spread_bps", "price", ...top];
  // Reject a bad option before paying for the data it would shape.
  if (params.pivot && !fields.includes(params.pivot))
    fail(`Invalid pivot. Use one of ${fields.join(", ")}.`);
  const q = build(params, schema);
  if (params.pivot && q.symbols.length > 24)
    fail("Compare 24 or fewer symbols.");
  const got = await pull(call, q, limit);
  if (isTable(got)) return got;
  const { notes, meta } = got;
  let { rows } = got;
  let { chart } = info;
  let y = [...info.y];
  if (stat) {
    const before = rows.length;
    rows = rows.filter((r) => r.stat_name === stat);
    notes.unshift(
      `Kept ${count(rows.length)} ${stat} rows of ${count(before)} billed.`,
    );
    y = y.filter((k) => rows.some((r) => r[k] != null));
    chart = "line";
    const gone = rows.filter((r) => r.update_action === 2).length;
    if (gone)
      notes.push(
        `${plural(gone, "row")} delete an earlier value. See update_action.`,
      );
  }
  const lines = new Set(
    rows.map((r) => `${r.symbol ?? r.instrument_id}/${r.publisher_id}`),
  );
  if (params.pivot) {
    const wide = pivot(rows, info.x, params.pivot);
    rows = wide.rows;
    y = wide.names;
    chart = y.length > 6 ? "table" : "line";
    if (wide.repeated)
      notes.push(
        `${plural(wide.repeated, "time")}, one series had several values at one time. The last is kept.`,
      );
    if (y.length > 6)
      notes.push("Charts show up to six series. Choose them with --y.");
  } else if (lines.size > 1 && chart !== "table") {
    chart = "table";
    notes.push(
      `${count(lines.size)} symbol and venue series share this table.` +
        (comparable
          ? ` Set pivot=${fields.includes("close") ? "close" : "mid"} to chart them.`
          : ""),
    );
  }
  const rolls = rows.filter(
    (r, i) =>
      i > 0 &&
      r.contract &&
      rows[i - 1].contract &&
      r.symbol === rows[i - 1].symbol &&
      r.contract !== rows[i - 1].contract,
  );
  if (q.stype === "continuous" && !params.pivot && q.symbols.length === 1)
    notes.push(
      rolls.length
        ? `Rolled ${plural(rolls.length, "time")}, first into ${rolls[0].contract} on ${String(rolls[0][info.x]).slice(0, 10)}. Prices are not back-adjusted, so rolls can jump.`
        : "Continuous prices are real contract prices and are not back-adjusted.",
    );
  if (q.dataset === "OPRA.PILLAR" && /trades|tcbbo/.test(schema))
    notes.push("OPRA does not publish trade side, so aggressor is blank.");
  if (schema === "mbp-10")
    notes.push(
      "All ten price levels per side. Scroll horizontally with , and . to see more.",
    );
  const units: Record<string, string> = {};
  const present = new Set(rows.flatMap((r) => Object.keys(r)));
  // Volatility and delta statistics reuse the price field.
  const priced =
    dollars(q.dataset) &&
    (schema !== "statistics" ||
      (stat !== undefined && !/volatility|delta/.test(stat)));
  if (priced)
    for (const k of present)
      if (
        /^(open|high|low|close|price|mid|spread|(bid|ask)_px_\d\d|\w+_price|(upper|lower)_collar)$/.test(
          k,
        )
      )
        units[k] = "USD";
  if (present.has("spread_bps")) units.spread_bps = "bps";
  if (params.pivot) {
    const unit = params.pivot.endsWith("_bps")
      ? "bps"
      : dollars(q.dataset) && !/volume|_sz_/.test(params.pivot)
        ? "USD"
        : "";
    for (const k of y) if (unit) units[k] = unit;
  }
  return table(call, {
    title: `${shown(q.symbols)} ${info.title.toLowerCase()}`,
    rows,
    x: info.x,
    y,
    chart,
    units,
    notes,
    meta,
  });
}

async function curve(call: Call): Promise<DataTable> {
  const { params } = call.req;
  only(params, ["symbol", "dataset", "start", "contracts"]);
  const root = (params.symbol ?? "").trim().replace(/\.FUT$/, "");
  if (!root || /[,.]/.test(root))
    return fail("Use one product root such as CL, ES or ZN.");
  const n = Number(params.contracts || 8);
  if (!Number.isInteger(n) || n < 2 || n > 36)
    return fail("contracts must be a whole number from 2 to 36.");
  if (n > call.req.limit)
    return fail("--limit must cover the number of contracts.");
  const start = dateOnly(params.start ?? "", "--start");
  const all = Array.from({ length: n }, (_, i) => `${root}.c.${i}`);
  const q = build(
    {
      dataset: params.dataset ?? "",
      symbol: all.join(","),
      start,
      end: shift(start, 1),
    },
    "ohlcv-1d",
    "GLBX.MDP3",
  );
  const got = await pull(call, q, call.req.limit);
  if (isTable(got)) return got;
  const rows = got.rows
    .map((r): Row => ({
      rank: Number(String(r.symbol).split(".").at(-1)),
      ...r,
    }))
    .sort((a, b) => Number(a.rank) - Number(b.rank));
  const front = rows.find((r) => r.rank === 0)?.close;
  for (const r of rows)
    r.vs_front =
      typeof front === "number" && typeof r.close === "number"
        ? Number((r.close - front).toFixed(9))
        : null;
  const traded = new Set(rows.map((r) => r.symbol));
  const idle = all.filter((s) => !traded.has(s));
  return table(call, {
    title: `${root} futures curve on ${start}`,
    rows,
    x: rows.length && rows.every((r) => r.contract) ? "contract" : "rank",
    y: ["close"],
    chart: "line",
    notes: [
      "Last trade of the UTC day by expiry. This is not the official settlement.",
      ...(rows.length && idle.length ? [`No trades: ${idle.join(", ")}.`] : []),
      ...got.notes,
    ],
    meta: got.meta,
  });
}

function optionFilters(params: Params) {
  const expiry = params.expiry ? dateOnly(params.expiry, "expiry") : undefined;
  const right = params.right?.toUpperCase().slice(0, 1);
  if (right && right !== "C" && right !== "P")
    return fail("right must be C or P.");
  return (r: Row) =>
    (!expiry || String(r.expiration).slice(0, 10) === expiry) &&
    (!right || r.right === right);
}
// A plain root such as SPY means every listed option on it.
const optionParams = (params: Params): Params => ({
  ...params,
  symbol: (params.symbol || params.symbols || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) =>
      params.stype_in || s.includes(".") || /\d{6}|\s/.test(s) ? s : s + ".OPT",
    )
    .join(","),
});

async function chain(call: Call): Promise<DataTable> {
  const { params, limit } = call.req;
  only(params, [...base, "expiry", "right"]);
  const keep = optionFilters(params);
  const q = build(optionParams(params), "definition", "OPRA.PILLAR");
  const got = await pull(call, q, limit);
  if (isTable(got)) return got;
  // Venues can repeat a definition. The latest one wins.
  const latest = new Map<string, Row>();
  for (const r of got.rows) {
    if (r.instrument_class !== "C" && r.instrument_class !== "P") continue;
    const row: Row = {
      raw_symbol: r.raw_symbol ?? null,
      underlying: r.underlying || null,
      expiration: String(r.expiration ?? "").slice(0, 10) || null,
      right: r.instrument_class,
      strike: r.strike ?? r.strike_price ?? null,
      instrument_id: r.instrument_id ?? null,
      min_price_increment: r.min_price_increment ?? null,
      unit_of_measure_qty: r.unit_of_measure_qty ?? null,
      currency: r.currency || null,
    };
    if (r.security_update_action === "D") latest.delete(String(row.raw_symbol));
    else latest.set(String(row.raw_symbol), row);
  }
  const rows = [...latest.values()]
    .filter(keep)
    .sort(
      (a, b) =>
        String(a.expiration).localeCompare(String(b.expiration)) ||
        Number(a.strike) - Number(b.strike) ||
        String(a.right).localeCompare(String(b.right)),
    );
  return table(call, {
    title: `${shown(q.symbols)} option chain`,
    rows,
    x: "strike",
    y: [],
    chart: "table",
    notes: [
      `${count(rows.length)} contracts from ${count(got.rows.length)} billed records. Spreads are excluded.`,
      ...got.notes,
    ],
    meta: got.meta,
  });
}

async function openInterest(call: Call): Promise<DataTable> {
  const { params, limit } = call.req;
  only(params, [...base, "expiry", "right"]);
  const filtered = Boolean(params.expiry || params.right);
  if (filtered && dataset(params, "OPRA.PILLAR") !== "OPRA.PILLAR")
    return fail("expiry and right filters work with OPRA.PILLAR only.");
  const keep = optionFilters(params);
  const id = dataset(params, "OPRA.PILLAR");
  const q = build(
    id === "OPRA.PILLAR" ? optionParams(params) : params,
    "statistics",
    id,
  );
  const got = await pull(call, q, limit);
  if (isTable(got)) return got;
  // Each options venue repeats the same total. Adding them would overcount.
  const latest = new Map<string, Row>();
  for (const r of got.rows) {
    if (r.stat_type !== 9) continue;
    const key = String(r.symbol ?? r.instrument_id);
    if (r.update_action === 2) latest.delete(key);
    if (r.update_action === 2 || r.quantity == null) continue;
    latest.set(key, {
      symbol: key,
      underlying: r.underlying ?? null,
      expiration: r.expiration ?? null,
      right: r.right ?? null,
      strike: r.strike ?? null,
      open_interest: r.quantity,
      as_of: r.ts_ref ?? r.ts_event ?? null,
    });
  }
  let rows = [...latest.values()].filter(keep);
  const contractsKept = rows.length;
  let x = "symbol",
    y = ["open_interest"],
    chart = "rank";
  const one = (key: string) => new Set(rows.map((r) => r[key])).size === 1;
  if (
    rows.length &&
    one("expiration") &&
    one("underlying") &&
    rows.every((r) => r.strike !== null)
  ) {
    const strikes = new Map<number, Row>();
    for (const r of rows) {
      const strike = Number(r.strike);
      const at = strikes.get(strike) ?? { strike, calls: null, puts: null };
      at[r.right === "C" ? "calls" : "puts"] = r.open_interest;
      strikes.set(strike, at);
    }
    rows = [...strikes.values()].sort(
      (a, b) => Number(a.strike) - Number(b.strike),
    );
    [x, y, chart] = ["strike", ["calls", "puts"], "bar"];
  } else rows.sort((a, b) => Number(b.open_interest) - Number(a.open_interest));
  return table(call, {
    title: `${shown(q.symbols)} open interest`,
    rows,
    x,
    y,
    chart,
    units: Object.fromEntries(y.map((k) => [k, "contracts"])),
    notes: [
      `${count(contractsKept)} contracts from ${count(got.rows.length)} billed statistics records.`,
      ...(id === "OPRA.PILLAR"
        ? [
            "OPRA publishes open interest around 6:30 AM ET. Each contract is counted once.",
          ]
        : []),
      ...got.notes,
    ],
    meta: got.meta,
  });
}

async function book(call: Call): Promise<DataTable> {
  const { params } = call.req;
  only(params, base);
  const q = build(params, "mbp-10");
  if (
    q.symbols.length > 1 ||
    q.stype === "parent" ||
    q.symbols[0] === "ALL_SYMBOLS"
  )
    return fail("Use one instrument for a book snapshot.");
  const got = await pull(call, q, 1);
  if (isTable(got)) return got;
  const update = got.rows[0] ?? {};
  const rows: Row[] = [];
  for (const side of ["bid", "ask"] as const) {
    let cumulative = 0;
    ladder.forEach((n, level) => {
      const price = update[`${side}_px_${n}`];
      const size = update[`${side}_sz_${n}`];
      if (typeof price !== "number" || typeof size !== "number") return;
      cumulative += size;
      rows.push({
        price,
        side,
        level,
        bid_size: side === "bid" ? size : null,
        ask_size: side === "ask" ? size : null,
        orders: update[`${side}_ct_${n}`] ?? null,
        cumulative,
      });
    });
  }
  rows.sort((a, b) => Number(a.price) - Number(b.price));
  return table(call, {
    title: `${shown(q.symbols)} order book`,
    rows,
    x: "price",
    y: ["bid_size", "ask_size"],
    chart: "bar",
    notes: [
      ...(update.ts_recv
        ? [
            `First update at or after the start, received ${update.ts_recv}. The trade or quote that caused it is included.`,
          ]
        : []),
      ...(rows.length || !got.rows.length
        ? []
        : ["The book was empty at this update."]),
      // One record is the whole request here, not a shortened answer.
      ...got.notes.filter((n) => !n.startsWith("Partial result")),
    ],
    meta: {
      ...got.meta,
      truncated: false,
      ts_recv: update.ts_recv ?? null,
      mid: update.mid ?? null,
      spread: update.spread ?? null,
    },
  });
}

// Reference records are nested JSON with no quote and no server-side limit.
function flat(record: Json, prefix = ""): Row {
  const row: Row = {};
  for (const [k, v] of Object.entries(record)) {
    const key = prefix + k;
    if (v && typeof v === "object" && !Array.isArray(v))
      Object.assign(row, flat(v as Json, key + "."));
    else if (Array.isArray(v)) row[key] = JSON.stringify(v);
    else if (
      prefix &&
      typeof v === "string" &&
      /(shares|outstanding|price|amount|qty|dividend|rate|percentage|ratio)/.test(
        k,
      ) &&
      !/currency|date|flag|type/.test(k) &&
      /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) &&
      Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER
    )
      row[key] = Number(v);
    else row[key] = v as Row[string];
  }
  return row;
}

const referenceTypes =
  "raw_symbol,nasdaq_symbol,isin,us_code,bbg_comp_id,bbg_comp_ticker,figi,figi_ticker,listing_id,issuer_id,security_id".split(
    ",",
  );
async function licensed(call: Call, id: string): Promise<DataTable> {
  const { params, limit } = call.req;
  const info = reference[id];
  only(params, ["symbol", "symbols", "stype_in", "license", ...info.params]);
  const all = symbols(params, "");
  if (all[0] === "ALL_SYMBOLS")
    return fail("Name the symbols for reference data.");
  const allowed =
    id === "adjustment-factors"
      ? ["raw_symbol", "nasdaq_symbol", "isin", "us_code", "security_id"]
      : referenceTypes;
  if (params.stype_in && !allowed.includes(params.stype_in))
    return fail(`Invalid stype_in. Use ${allowed.join(", ")}.`);
  const indexes =
    id === "corporate-actions"
      ? ["event_date", "ex_date", "ts_record"]
      : ["ts_effective", "ts_record"];
  if (params.index && !indexes.includes(params.index))
    return fail(`Invalid index. Use ${indexes.join(", ")}.`);
  const dated = info.params.includes("start");
  const body: Params = {
    symbols: all.join(","),
    stype_in: params.stype_in || "raw_symbol",
    ...(dated && window(params)),
    // Never spend an ISIN-limited plan's allowance on the user's behalf.
    allocate_isins: "false",
    compression: "none",
  };
  for (const k of [
    "index",
    "events",
    "countries",
    "exchanges",
    "security_types",
  ])
    if (params[k]) body[k] = params[k];
  const why =
    "Databento cannot quote reference data. It needs a dataset license, so --max-cost cannot be checked.";
  const run = wantsRun(call.req);
  const meta: Row = {
    api: info.endpoint,
    quoted_cost_usd: null,
    allocate_isins: false,
  };
  if (!run)
    return table(call, {
      title: `${info.title} for ${shown(all)}: no quote available`,
      rows: [
        {
          resource: id,
          symbols: shown(all),
          cost_usd: null,
          needs: "dataset license",
        },
      ],
      chart: "table",
      notes: [
        why,
        "Nothing was requested. If your plan includes it, add --param license=confirmed --max-cost 0 --run.",
      ],
      meta: { ...meta, quote: true },
    });
  if (params.license !== "confirmed")
    return fail(
      `${why} Add --param license=confirmed if your plan includes it.`,
    );
  const got = await records(call, info.endpoint, body, limit);
  const rows = got.rows.map((r) => flat(r));
  const x = params.index || info.x;
  // One axis fits one listing, and factors that are in force.
  const listings = new Set(
    rows.map((r) => [r.symbol, r.exchange, r.isin].join("|")),
  ).size;
  const voided = rows.filter(
    (r) => id === "adjustment-factors" && r.status && r.status !== "A",
  ).length;
  const crowded = info.chart !== "table" && (listings > 1 || voided > 0);
  return table(call, {
    title: `${info.title} for ${shown(all)}`,
    rows,
    x,
    y: info.y,
    chart: crowded ? "table" : info.chart,
    notes: [
      ...(crowded
        ? [
            listings > 1
              ? `The rows cover ${count(listings)} listings. Select one with --where to chart it.`
              : `${plural(voided, "factor")} not in force. Use --where status=A to chart the rest.`,
          ]
        : []),
      ...(got.more
        ? [
            `Partial result: the first ${count(limit)} records. The total is unknown. Raise --limit or narrow the filters.`,
          ]
        : []),
      "ISIN-limited plans omit securities outside their current allowance.",
      ...(rows.length ? [] : ["No records were returned."]),
      ...(id === "adjustment-factors"
        ? [
            "Use rows with status A. R is rescinded and P is pending. Avoid mixing currencies or dividend options.",
          ]
        : []),
    ],
    meta: { ...meta, quote: false, records: rows.length, truncated: got.more },
  });
}

const schemaRow = (schema: string): Row => ({
  schema,
  title: schemas[schema]?.title ?? null,
  level: schemas[schema]?.level ?? null,
  chart: schemas[schema]?.chart ?? null,
  description: schemas[schema]?.description ?? null,
});
const text = (value: unknown): Row[string] =>
  typeof value === "string" || typeof value === "number" ? value : null;

const free: Record<string, (call: Call) => Promise<DataTable>> = {
  async coverage(call) {
    only(call.req.params, []);
    return clipped(
      call,
      {
        title: "Databento venues",
        rows: Object.entries(venues).map(([id, v]) => ({
          dataset: id,
          title: v.title,
          assets: v.assets,
          continuous: Boolean(v.continuous),
          parent: Boolean(v.parent),
          note: v.note,
        })),
        chart: "table",
        notes: [
          "Built-in guide from Databento's documentation. `tape db datasets` lists current IDs.",
          "Corporate actions, adjustment factors and security master are separate licensed resources.",
        ],
      },
      "offline",
    );
  },
  async datasets(call) {
    only(call.req.params, ["start", "end"]);
    const { start, end } = call.req.params;
    const endpoint = "metadata.list_datasets";
    const ids = await list(call, endpoint, {
      ...(start && { start_date: dateOnly(start, "--start") }),
      ...(end && { end_date: dateOnly(end, "--end") }),
    });
    return clipped(
      call,
      {
        title: "Available Databento datasets",
        rows: ids.map((id) => ({
          dataset: String(id),
          title: venues[String(id)]?.title ?? null,
          assets: venues[String(id)]?.assets ?? null,
          note: venues[String(id)]?.note ?? null,
        })),
        chart: "table",
      },
      endpoint,
    );
  },
  async schemas(call) {
    only(call.req.params, ["dataset"]);
    const endpoint = "metadata.list_schemas";
    const id = call.req.params.dataset && dataset(call.req.params);
    const names = id
      ? (await list(call, endpoint, { dataset: id })).map(String)
      : Object.keys(schemas);
    return clipped(
      call,
      {
        title: id ? `${id} schemas` : "Databento schemas",
        rows: names.map(schemaRow),
        chart: "table",
        notes: id
          ? []
          : [
              "Built-in guide. Add --dataset to list what one dataset supports.",
            ],
      },
      id ? endpoint : "offline",
    );
  },
  async fields(call) {
    only(call.req.params, ["schema", "dataset"]);
    const schema = known(call.req.params.schema);
    const endpoint = "metadata.list_fields";
    const rows = await list(call, endpoint, {
      schema,
      encoding: "json",
      ...(call.req.params.dataset && { dataset: dataset(call.req.params) }),
    });
    return clipped(
      call,
      {
        title: `${schema} fields`,
        rows: rows.map((r) => ({
          name: text((r as Json)?.name),
          type: text((r as Json)?.type),
        })),
        chart: "table",
      },
      endpoint,
    );
  },
  async publishers(call) {
    only(call.req.params, ["dataset"]);
    const id = call.req.params.dataset && dataset(call.req.params);
    const endpoint = "metadata.list_publishers";
    const rows = (await list(call, endpoint)) as Json[];
    return clipped(
      call,
      {
        title: `${id || "Databento"} publishers`,
        rows: rows
          .filter((r) => !id || r.dataset === id)
          .map((r) => ({
            publisher_id: text(r.publisher_id),
            dataset: text(r.dataset),
            venue: text(r.venue),
            description: text(r.description),
          })),
        chart: "table",
      },
      endpoint,
    );
  },
  async prices(call) {
    only(call.req.params, ["dataset"]);
    const id = dataset(call.req.params);
    const endpoint = "metadata.list_unit_prices";
    const modes = (await list(call, endpoint, { dataset: id })) as {
      mode: string;
      unit_prices: Record<string, number>;
    }[];
    if (modes.some((m) => !m?.mode || typeof m.unit_prices !== "object"))
      return badShape(endpoint);
    const names = [
      ...new Set(modes.flatMap((m) => Object.keys(m.unit_prices))),
    ];
    const mode = modes.some((m) => m.mode === "historical-streaming")
      ? "historical-streaming"
      : "historical";
    const rows = names
      .map((schema): Row => ({
        schema,
        ...Object.fromEntries(
          modes.map((m) => [m.mode, m.unit_prices[schema] ?? null]),
        ),
      }))
      .sort((a, b) => Number(b[mode]) - Number(a[mode]));
    return clipped(
      call,
      {
        title: `${id} price per GB`,
        rows,
        x: "schema",
        y: [mode],
        chart: "rank",
        units: Object.fromEntries(modes.map((m) => [m.mode, "USD/GB"])),
        notes: [
          "A high price per GB can still be cheap, since bars are tiny. Compare real requests with `tape db cost`.",
        ],
      },
      endpoint,
    );
  },
  async availability(call) {
    only(call.req.params, ["dataset"]);
    const id = dataset(call.req.params);
    const endpoint = "metadata.get_dataset_range";
    const value = await object(call, "GET", endpoint, { dataset: id });
    const spans = Object.entries((value.schema as Record<string, Json>) ?? {});
    return clipped(
      call,
      {
        title: `${id} available dates`,
        rows: (spans.length ? spans : [["all", value] as const]).map(
          ([schema, r]) => ({
            schema,
            start: scalar("start", r.start, ""),
            end: scalar("end", r.end, ""),
          }),
        ),
        chart: "table",
        notes: ["Reflects your key's access. End times are exclusive."],
      },
      endpoint,
    );
  },
  async condition(call) {
    const { params } = call.req;
    only(params, ["dataset", "start", "end"]);
    const id = dataset(params);
    const { start, end } = window(params);
    const endpoint = "metadata.get_dataset_condition";
    dateOnly(start, "--start");
    const rows = (await list(call, endpoint, {
      dataset: id,
      start_date: start,
      // This endpoint alone includes its end date.
      end_date: shift(dateOnly(end, "--end"), -1),
    })) as Json[];
    const tally = new Map<string, number>();
    for (const r of rows)
      tally.set(String(r.condition), (tally.get(String(r.condition)) ?? 0) + 1);
    return clipped(
      call,
      {
        title: `${id} data quality`,
        rows: rows.map((r) => ({
          date: text(r.date),
          condition: text(r.condition),
          last_modified_date: text(r.last_modified_date),
        })),
        x: "date",
        chart: "table",
        notes: [
          [...tally].map(([k, n]) => `${count(n)} ${k}`).join(", ") ||
            "No dates returned.",
        ],
      },
      endpoint,
    );
  },
  async resolve(call) {
    const { params } = call.req;
    only(params, [...base, "stype_out"]);
    const id = dataset(params);
    const all = symbols(params, id);
    const stype = symbolType(all, params.stype_in, id);
    const out =
      params.stype_out ||
      (stype === "instrument_id" ? "raw_symbol" : "instrument_id");
    if (
      out !== "instrument_id" &&
      !(stype === "instrument_id" && out === "raw_symbol")
    )
      return fail(
        "Resolve to instrument_id, or from instrument_id to raw_symbol.",
      );
    const start = dateOnly(params.start ?? "", "--start");
    const end = params.end ? dateOnly(params.end, "--end") : undefined;
    if (end && end <= start) return fail("--end must be after --start.");
    const q = { dataset: id, symbols: all, stype };
    const found = await resolve(call, q, out, start, end);
    const name =
      stype === "continuous"
        ? await contracts(call, q, start, end, found)
        : null;
    const rows = Object.entries(found.result).flatMap(([symbol, spans]) =>
      spans.map((i): Row => ({
        symbol,
        start: i.d0,
        end: i.d1,
        resolved: i.s,
        ...(name && { contract: name(i.s, i.d0) }),
        status: found.partial.includes(symbol) ? "partial" : "ok",
      })),
    );
    for (const symbol of found.missing)
      rows.push({
        symbol,
        start: null,
        end: null,
        resolved: null,
        ...(name && { contract: null }),
        status: "not found",
      });
    return clipped(
      call,
      {
        title: `${shown(all)} symbol map`,
        rows,
        x: "start",
        chart: "table",
        notes: [
          ...(found.missing.length
            ? [`Not found: ${shown(found.missing)}.`]
            : []),
          ...(found.partial.length
            ? [`Found for only part of the dates: ${shown(found.partial)}.`]
            : []),
        ],
      },
      "symbology.resolve",
    );
  },
  async cost(call) {
    const { params } = call.req;
    only(params, [...base, "schema"]);
    const names = [
      ...new Set(
        (params.schema || "trades").split(",").map((s) => known(s.trim())),
      ),
    ];
    // Three metadata calls each, against a limit of twenty a second.
    if (names.length > 6) return fail("Compare six or fewer schemas.");
    const rows: Row[] = [];
    let q!: Query;
    for (const schema of names) {
      q = build(params, schema);
      const quote = await estimate(call, q);
      rows.push({
        schema,
        cost_usd: quote.cost,
        records: quote.available,
        billable_bytes: quote.bytes,
      });
    }
    return clipped(
      call,
      {
        title: `Cost of ${shown(q.symbols)} by schema`,
        rows: rows.sort((a, b) => Number(b.cost_usd) - Number(a.cost_usd)),
        x: "schema",
        y: ["cost_usd"],
        chart: "rank",
        units: { cost_usd: "USD", billable_bytes: "bytes" },
        notes: [
          "Free quote for the whole window, without a row limit. Nothing was downloaded.",
        ],
        meta: { dataset: q.dataset, start: q.start, end: q.end },
      },
      "metadata.get_cost",
    );
  },
  async "corporate-action-events"(call) {
    only(call.req.params, []);
    const endpoint = "corporate_actions.list_events";
    const value = await object(call, "GET", endpoint);
    return clipped(
      call,
      {
        title: "Corporate action types",
        rows: Object.entries(value).map(([code, v]) => {
          const e = (v ?? {}) as Json;
          return {
            code,
            name: text(e.name),
            category: text(e.category),
            level: text(e.level),
            participation: text(e.participation),
            description: text(e.description),
          };
        }),
        chart: "table",
      },
      endpoint,
    );
  },
  async "corporate-action-enums"(call) {
    only(call.req.params, ["group"]);
    const endpoint = "corporate_actions.list_enums";
    const value = await object(call, "GET", endpoint);
    const group = call.req.params.group?.toUpperCase();
    if (group && !(group in value))
      return fail(
        safe(`Unknown group. Use one of ${Object.keys(value).join(", ")}.`),
      );
    return clipped(
      call,
      {
        title: group ? `${group} codes` : "Corporate action codes",
        rows: Object.entries(value)
          .filter(([k]) => !group || k === group)
          .flatMap(([k, v]) =>
            (Array.isArray(v) ? (v as Json[]) : []).map((e) => ({
              group: k,
              code: text(e.code),
              description: text(e.description),
            })),
          ),
        chart: "table",
      },
      endpoint,
    );
  },
};

function known(name: string | undefined): string {
  const id = aliases[name ?? ""] ?? name ?? "";
  if (Object.hasOwn(schemas, id)) return id;
  return fail(`Choose --param schema from ${Object.keys(schemas).join(", ")}.`);
}

export async function load(req: ProviderRequest): Promise<DataTable> {
  if (!Number.isInteger(req.limit) || req.limit < 1 || req.limit > maxRows)
    return fail(`--limit must be a whole number from 1 to ${count(maxRows)}.`);
  const call: Call = { req, warnings: new Set() };
  const id = req.resource.trim().toLowerCase();
  const stamped = async (answer: Promise<DataTable>) => {
    const result = await answer;
    return result.meta?.api === "offline"
      ? result
      : {
          ...result,
          meta: { ...result.meta, retrieved_at: new Date().toISOString() },
        };
  };
  const recipes: Record<string, (call: Call) => Promise<DataTable>> = {
    "futures-curve": curve,
    "option-chain": chain,
    "open-interest": openInterest,
    book,
  };
  if (Object.hasOwn(free, id)) return stamped(free[id](call));
  if (Object.hasOwn(recipes, id)) return stamped(recipes[id](call));
  if (Object.hasOwn(reference, id)) return stamped(licensed(call, id));
  const schema = Object.hasOwn(aliases, id) ? aliases[id] : id;
  if (Object.hasOwn(schemas, schema)) return stamped(series(call, schema));
  return fail(
    safe(
      `Unknown Databento resource ${id}. Use ${catalog.map((e) => e.id).join(", ")}.`,
    ),
  );
}
