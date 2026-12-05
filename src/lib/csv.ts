/** One CSV cell: quoted, with spreadsheet formulas neutralised (CSV injection) in customer-written text. */
export const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

/** A CSV document: the header line as given, then one quoted line per row. */
export const csvOf = (head: string, rows: unknown[][]) => [head, ...rows.map((r) => r.map(cell).join(","))].join("\n");
