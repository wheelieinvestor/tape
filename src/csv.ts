// Each label and observation occupies one terminal line, so embedded
// newlines are invalid even inside a quoted field.
function fields(line: string, row: number) {
  const token = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  const cells: string[] = [];
  while (true) {
    const match = token.exec(line);
    if (!match || cells.length === 4)
      throw new Error(
        `CSV line ${row} has invalid quoting or too many columns.`,
      );
    cells.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim());
    if (!match[3]) return cells;
  }
}

function numberOrBlank(raw: string, row: number, column: number) {
  if (!raw) return null;
  const value = Number(raw.replaceAll(",", ""));
  // Restrict the exponent range so chart scaling cannot overflow.
  if (
    !/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(
      raw,
    ) ||
    Math.abs(value) > 1e300 ||
    (Math.abs(value) < 1e-300 && /[1-9]/.test(raw.split(/e/i)[0]))
  )
    throw new Error(
      `CSV line ${row}, column ${column} needs a number or a blank.`,
    );
  return value;
}

export function parseCsv(text: string) {
  if (text.length > 4_000_000)
    throw new Error("CSV exceeds 4 million characters.");
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const header = fields(lines[0], 1);
  if (header.length < 2 || !/^(date|period|year|month|day)$/i.test(header[0]))
    throw new Error("Start the CSV with date and one to three named series.");
  if (
    header.some(
      (s) => !s || s.length > 120 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s),
    ) ||
    new Set(header.map((s) => s.toLowerCase())).size !== header.length
  )
    throw new Error(
      "Use distinct, printable CSV headers of up to 120 characters.",
    );

  const rows = new Map<string, (number | null)[]>();
  let precision = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const [date, ...cells] = fields(lines[i], i + 1);
    if (cells.length !== header.length - 1)
      throw new Error(`CSV line ${i + 1} must have ${header.length} columns.`);
    const iso = date + "0000-01-01".slice(date.length);
    const time = Date.parse(iso + "T00:00:00Z");
    if (
      !/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date) ||
      !Number.isFinite(time) ||
      new Date(time).toISOString().slice(0, 10) !== iso ||
      (precision && date.length !== precision)
    )
      throw new Error(
        `Use one date format (YYYY, YYYY-MM or YYYY-MM-DD). Check CSV line ${i + 1}.`,
      );
    precision = date.length;
    if (rows.has(date)) throw new Error(`Duplicate CSV date on line ${i + 1}.`);
    if (rows.size >= 20_000)
      throw new Error("CSV exceeds 20,000 observations.");
    rows.set(
      date,
      cells.map((value, j) => numberOrBlank(value, i + 1, j + 2)),
    );
  }
  const dates = [...rows.keys()].sort();
  const series = header.slice(1).map((name, i) => {
    const values = dates.map((date) => rows.get(date)![i]);
    if (values.every((value) => value === null))
      throw new Error(`CSV column ${i + 2} has no observations.`);
    return { name, values };
  });
  return { dates, series };
}
