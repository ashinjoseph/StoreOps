// The one function every download of the Operations app is made with (card S2; ADR-0043). Pure: no
// database, no clock. ops/test/exports-csv.test.ts is its table.
//
// The file, for a bookkeeper's spreadsheet:
//   - UTF-8 with a byte order mark (so Excel reads accents as accents), lines ending CRLF, the last one too;
//   - RFC 4180 quoting: a cell holding a comma, a double quote, a CR or an LF is put in double quotes, with
//     each double quote inside doubled; nothing else is quoted;
//   - a header row in plain English, then one row per record;
//   - every column has a type, and a cell is written by its column's type only:
//       text   the text as stored. A text cell that begins with = + - @ (or a tab or a CR) is prefixed with an
//              apostrophe, so a spreadsheet never reads it as a formula (a supplier named "=cmd" is written
//              '=cmd). A negative NUMBER is never text: it stays a number.
//       money  a plain number with two decimals: no currency sign, no thousands separator ("-45.20", "1234.50")
//       rate   a plain number with two decimals, or up to four when the stored value has them ("17.60", "17.2550" is "17.255")
//       number a plain number as stored ("6.5"), for hours
//       date   YYYY-MM-DD
//       when   YYYY-MM-DD HH:MM, in Toronto
//   - a blank stays blank, whatever the type: null, undefined and "" are written as nothing, never 0 (AGENTS.md
//     hard rule 1). A value that is not what its type says (a word in a money column) is refused with an
//     error, never written as something else.
import { formatDateTime } from "../lib/dates";

export type ColumnType = "text" | "money" | "rate" | "number" | "date" | "when";
export interface Column {
  /** The header, in plain English. */
  name: string;
  type: ColumnType;
}

/** The byte order mark, at the start of every file. */
export const BOM = "﻿";
export const CRLF = "\r\n";
/** What a text cell may not begin with (OWASP's CSV injection list). */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;
const NUMBER_TEXT = /^-?\d+(\.\d+)?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class CsvValueError extends Error {
  constructor(column: string, type: ColumnType) {
    super(`A ${type} value in the column "${column}" is not one: nothing was written.`);
    this.name = "CsvValueError";
  }
}

const blank = (v: unknown): boolean => v === null || v === undefined || v === "";

/** A decimal as text with at least `min` and at most `max` decimals, from a number or numeric text; null when not a number. */
function decimal(v: unknown, min: number, max: number): string | null {
  let text: string;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    // Rounded to `max` decimals first, so a sum of cents that drifted (0.1 + 0.2) is written as its cents.
    text = (Math.round(v * 10 ** max) / 10 ** max).toFixed(max);
  } else if (typeof v === "string" && NUMBER_TEXT.test(v.trim())) {
    text = v.trim();
  } else return null;
  const negative = text.startsWith("-");
  const [whole = "0", frac = ""] = (negative ? text.slice(1) : text).split(".");
  let digits = frac;
  if (digits.length > max) {
    // Numeric text with more decimals than the column shows: rounded half away from zero, as the money columns are.
    const n = Math.round(Number(`${whole}.${digits}`) * 10 ** max) / 10 ** max;
    return decimal(negative ? -n : n, min, max);
  }
  while (digits.length > min && digits.endsWith("0")) digits = digits.slice(0, -1);
  while (digits.length < min) digits += "0";
  const wholeClean = whole.replace(/^0+(?=\d)/, "");
  const zero = /^0*$/.test(wholeClean + digits);
  return `${negative && !zero ? "-" : ""}${wholeClean}${digits === "" ? "" : `.${digits}`}`;
}

/** One cell's text, before quoting. */
export function cellText(value: unknown, column: Column): string {
  if (blank(value)) return "";
  switch (column.type) {
    case "money": {
      const t = decimal(value, 2, 2);
      if (t === null) throw new CsvValueError(column.name, column.type);
      return t;
    }
    case "rate": {
      const t = decimal(value, 2, 4);
      if (t === null) throw new CsvValueError(column.name, column.type);
      return t;
    }
    case "number": {
      const t = decimal(value, 0, 4);
      if (t === null) throw new CsvValueError(column.name, column.type);
      return t;
    }
    case "date": {
      const t = value instanceof Date ? formatDateTime(value).slice(0, 10) : String(value);
      if (!DAY.test(t)) throw new CsvValueError(column.name, column.type);
      return t;
    }
    case "when": {
      if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new CsvValueError(column.name, column.type);
      return formatDateTime(value).slice(0, 16);
    }
    case "text": {
      const t = String(value);
      return FORMULA_START.test(t) ? `'${t}` : t;
    }
  }
}

/** A cell as it is written: quoted when RFC 4180 says it must be. */
export function quote(text: string): string {
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The whole file: the BOM, the header, one line per row, every line ending CRLF. */
export function buildCsv(columns: readonly Column[], rows: readonly (readonly unknown[])[]): string {
  const lines: string[] = [columns.map((c) => quote(cellText(c.name, { name: c.name, type: "text" }))).join(",")];
  for (const row of rows) {
    if (row.length !== columns.length) throw new Error(`A row has ${row.length} cells for ${columns.length} columns.`);
    lines.push(columns.map((c, i) => quote(cellText(row[i], c))).join(","));
  }
  return BOM + lines.join(CRLF) + CRLF;
}
