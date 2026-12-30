import { expect, test } from "bun:test";
import { parseCsv } from "../src/csv";

test("sort quoted CSV records without shifting missing values between series", () => {
  const input =
    '\ufeffDate,"Fees, net","Sales ""A""",Returns\r\n' +
    '"2024-03-01",,"1,234.5",-2.2e1\r\n' +
    '2024-02-29, 0 ,4,""\r\n';
  expect(parseCsv(input)).toEqual({
    dates: ["2024-02-29", "2024-03-01"],
    series: [
      { name: "Fees, net", values: [0, null] },
      { name: 'Sales "A"', values: [4, 1234.5] },
      { name: "Returns", values: [null, -22] },
    ],
  });
});

test("annual and monthly imports preserve source precision", () => {
  expect(parseCsv("year,count\n2024,1\n2021,2").dates).toEqual([
    "2021",
    "2024",
  ]);
  expect(
    parseCsv("date,debt\n2025-06,-.5\n\n2025-07,").series[0].values,
  ).toEqual([-0.5, null]);
});

test("reject ambiguous or unsafe headers and malformed rows", () => {
  for (const csv of [
    "",
    "date,Sales",
    "date,Sales\n2024,",
    "date,,costs\n2024,1,2",
    "date,Sales, sales\n2024,1,2",
    "date,a,b,c,d\n2024,1,2,3,4",
    "date,\x1b[31mred\n2024,1",
    "date,a\u202eb\n2024,1",
    'date,"unclosed\n2024,1',
    'date,a"b\n2024,1',
    'date,a\n2024,"1"x',
    "date,a\n2024,1,2",
    "date,a,b\n2024,1",
    "date,a\n2024,1\n2024,2",
  ])
    expect(() => parseCsv(csv)).toThrow();
});

test("reject impossible or inconsistent dates and nondecimal or unsafe values", () => {
  for (const date of [
    "2023-02-29",
    "2024-13",
    "2025-05-32",
    "next week",
    "2023-1",
    "2024",
  ]) {
    expect(() => parseCsv(`date,A\n2024-01-01,1\n${date},2`)).toThrow(
      "date format",
    );
  }
  for (const value of [
    '"12,34"',
    "0x10",
    "=1+2",
    "NaN",
    "Infinity",
    "1e309",
    "1e-330",
    "3%",
  ]) {
    expect(() => parseCsv(`date,A\n2024,${value}`)).toThrow("line 2, column 2");
  }
});
