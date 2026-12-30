import { expect, test } from "bun:test";
import { filingPoints, fundamentals } from "../src/fundamentals";

const first = "2023-10-01";
const ends = ["2023-12-31", "2024-03-31", "2024-06-30", "2024-09-30"];
function fact(q: number, val: number, start: string | undefined = first) {
  return {
    start,
    end: ends[q - 1],
    val,
    filed: q === 4 ? "2024-11-01" : "2024-07-31",
    form: q === 4 ? "10-K" : "10-Q",
  };
}
type Row = Omit<ReturnType<typeof fact>, "start"> & { start?: string };
const usd = (...rows: Row[]) => ({ units: { USD: rows } });
const cashFlow = {
  NetCashProvidedByUsedInOperatingActivities: usd(
    fact(1, 10),
    fact(2, 12),
    fact(3, 20),
    fact(4, 30),
  ),
  PaymentsToAcquirePropertyPlantAndEquipment: usd(
    fact(1, 3),
    fact(2, 7),
    fact(3, 8),
    fact(4, 11),
  ),
};

test("cash flow quarters use the same fiscal-year start, even across New Year", () => {
  expect(filingPoints(cashFlow, "fcf", 2024, true)).toEqual([
    { date: ends[1], value: -2 },
    { date: ends[2], value: 7 },
    { date: ends[3], value: 7 },
  ]);
  expect(filingPoints(cashFlow, "fcf", 2024, false)).toEqual([
    { date: ends[3], value: 19 },
  ]);
});

test("missing YTD or capex stays missing, explicit zero is retained", () => {
  const partial = {
    ...cashFlow,
    PaymentsToAcquirePropertyPlantAndEquipment: usd(
      fact(1, 0),
      fact(3, 7),
      fact(4, 8),
    ),
  };
  expect(filingPoints(partial, "fcf", 2023, true)).toEqual([
    { date: ends[0], value: 10 },
    { date: ends[3], value: 9 },
  ]);
});

test("direct quarters take precedence, latest amendments win across tag changes", () => {
  const amendment = { ...fact(4, 104), form: "10-K/A", filed: "2025-01-03" };
  const facts = {
    SalesRevenueNet: usd(fact(3, 85), fact(4, 100)),
    Revenues: usd(amendment, fact(4, 18, "2024-07-01"), {
      ...amendment,
      form: "8-K",
      val: 456,
      filed: "2025-01-05",
    }),
  };
  expect(filingPoints(facts, "revenue", 2024, false)).toEqual([
    { date: ends[3], value: 104 },
  ]);
  expect(filingPoints(facts, "revenue", 2024, true)).toEqual([
    { date: ends[3], value: 18 },
  ]);
});

test("EPS is never derived by subtracting other periods", () => {
  const eps = {
    EarningsPerShareDiluted: {
      units: {
        "USD/shares": [fact(1, 1), fact(2, 2.1), fact(3, 3), fact(4, 4.3)],
      },
    },
  };
  expect(filingPoints(eps, "eps", 2023, true)).toEqual([
    { date: ends[0], value: 1 },
  ]);
});

test("balance sheets use period-end instants and long-term debt includes current maturities", () => {
  const instant = (q: number, val: number) => ({
    ...fact(q, val),
    start: undefined,
  });
  const facts = {
    ...cashFlow,
    LongTermDebtCurrent: usd(
      instant(1, 3),
      instant(2, 4),
      instant(3, 5),
      instant(4, 1),
    ),
    LongTermDebtNoncurrent: usd(instant(1, 6), instant(2, 8), instant(4, 9)),
    LongTermDebt: usd(instant(2, 11)),
  };
  expect(filingPoints(facts, "debt", 2023, true)).toEqual([
    { date: ends[0], value: 9 },
    { date: ends[1], value: 11 },
    { date: ends[3], value: 10 },
  ]);
  expect(filingPoints(facts, "debt", 2023, false)).toEqual([
    { date: ends[3], value: 10 },
  ]);
});

test("gross profit is derived only for matching periods without a reported gross profit", () => {
  const facts = {
    Revenues: usd(fact(1, 50), fact(2, 120)),
    CostOfRevenue: usd(fact(1, 10), fact(2, 20)),
    GrossProfit: usd(fact(1, 39)),
  };
  expect(filingPoints(facts, "grossprofit", 2023, true)).toEqual([
    { date: ends[0], value: 39 },
    { date: ends[1], value: 60 },
  ]);
});

test("invalid and cancelled queries do not perform requests", async () => {
  await expect(fundamentals("../AAPL", "revenue", 2023, false)).rejects.toThrow(
    "valid US ticker",
  );
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  await expect(
    fundamentals("AAPL", "revenue", 2023, false, controller.signal),
  ).rejects.toThrow("cancelled");
});
