import { expect, test } from "bun:test";
import { monthlyCloses, prices } from "../src/prices";

const sec = (iso: string) => Date.parse(iso) / 1000;
function chart(dates: string[], close: (number | null)[]) {
  return {
    meta: {
      symbol: "XYZ",
      currency: "USD",
      exchangeTimezoneName: "America/New_York",
      dataGranularity: "1d",
      longName: "XYZ Holdings",
      currentTradingPeriod: {
        regular: {
          start: sec("2025-04-04T13:30Z"),
          end: sec("2025-04-04T20:00Z"),
        },
      },
    },
    timestamp: dates.map(sec),
    indicators: {
      quote: [{ close }],
      adjclose: [{ adjclose: close.map(() => 1) }],
    },
  };
}

test("select the latest valid regular close in each observed exchange month", () => {
  const data = chart(
    [
      "2024-12-31T14:30Z",
      "2025-01-30T14:30Z",
      "2025-01-29T14:30Z",
      "2025-01-31T14:30Z",
      "2025-02-28T14:30Z",
      "2025-04-01T01:00Z",
      "2026-01-02T14:30Z",
    ],
    [2, 51.5, 49, null, NaN, 62, 90],
  );
  expect(
    monthlyCloses(data, "XYZ", 2025, 2025, Date.UTC(2026, 2, 1)).points,
  ).toEqual([
    { date: "2025-01-30", value: 51.5 },
    { date: "2025-03-31", value: 62 },
  ]);
});

test("current month keeps the actual completed session date, excluding provisional intraday bars", () => {
  const data = chart(["2025-04-03T13:30Z", "2025-04-04T13:30Z"], [30, 32]);
  expect(
    monthlyCloses(data, "XYZ", 2025, 2025, Date.parse("2025-04-04T17:30Z"))
      .points,
  ).toEqual([{ date: "2025-04-03", value: 30 }]);
  expect(
    monthlyCloses(data, "XYZ", 2025, 2025, Date.parse("2025-04-04T20:30Z"))
      .points,
  ).toEqual([{ date: "2025-04-04", value: 32 }]);
});

test("reject mismatched symbols, foreign currency, malformed or empty prices", () => {
  const data = chart(["2025-04-03T13:30Z"], [20]);
  expect(() => monthlyCloses(data, "AAA", 2025, 2025)).toThrow("Unexpected");
  data.meta.currency = "EUR";
  expect(() => monthlyCloses(data, "XYZ", 2025, 2025)).toThrow("USD");
  expect(() => monthlyCloses(chart([], [2]), "XYZ", 2025, 2025)).toThrow(
    "Unexpected",
  );
  expect(() => monthlyCloses(chart([], []), "XYZ", 2025, 2025)).toThrow(
    "No completed",
  );
});

test("reject invalid ticker and year bounds and respect cancellation before I/O", async () => {
  await expect(prices("TSLA?foo=bar", 2020, 2025)).rejects.toThrow("ticker");
  await expect(prices("AAPL", 2021, 2020)).rejects.toThrow("year range");
  await expect(
    prices("ABC", 2020, 2021, AbortSignal.abort(new Error("cancelled"))),
  ).rejects.toThrow("cancelled");
});
