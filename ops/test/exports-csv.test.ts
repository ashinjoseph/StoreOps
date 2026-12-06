// The one function every download is made with (card S2; ADR-0043; src/exports/csv.ts), as a table. Pure: no
// database. The files themselves, through the real router and the Worker, are test/exports.test.ts.
import { describe, expect, it } from "vitest";
import { BOM, buildCsv, cellText, CsvValueError, quote, type Column } from "../src/exports/csv";

const T: Column = { name: "Note", type: "text" };
const M: Column = { name: "Amount", type: "money" };
const R: Column = { name: "Rate", type: "rate" };
const N: Column = { name: "Hours", type: "number" };
const D: Column = { name: "Date", type: "date" };
const W: Column = { name: "At", type: "when" };

describe("a cell, by its column's type", () => {
  const table: Array<[string, unknown, Column, string]> = [
    // text: as stored; formulas defused; a blank is blank
    ["plain text", "Fictional Grocer", T, "Fictional Grocer"],
    ["accents kept", "Café Élise, Montréal", T, "Café Élise, Montréal"],
    ["a name starting with =", "=cmd|' /C calc'!A0", T, "'=cmd|' /C calc'!A0"],
    ["a name starting with +", "+1 416 555 0100", T, "'+1 416 555 0100"],
    ["a text starting with -", "-2+3", T, "'-2+3"],
    ["a text starting with @", "@SUM(A1:A9)", T, "'@SUM(A1:A9)"],
    ["a text starting with a tab", "\t=1", T, "'\t=1"],
    ["a text starting with a CR", "\r=1", T, "'\r=1"],
    ["= inside the text is left alone", "a=b", T, "a=b"],
    ["an apostrophe already there is kept", "'quoted", T, "'quoted"],
    ["a blank text", "", T, ""],
    ["null text", null, T, ""],
    ["undefined text", undefined, T, ""],
    // money: two decimals, no sign of currency, no separator; a negative number stays a number
    ["money as numeric text", "12.5", M, "12.50"],
    ["money with two decimals", "1234.56", M, "1234.56"],
    ["a large amount, no thousands separator", 1234567.891, M, "1234567.89"],
    ["a negative amount stays a number", "-45.20", M, "-45.20"],
    ["a negative number", -0.5, M, "-0.50"],
    ["zero is zero", 0, M, "0.00"],
    ["zero as text", "0.00", M, "0.00"],
    ["minus zero is zero", -0, M, "0.00"],
    ["a float sum is written as its cents", 0.1 + 0.2, M, "0.30"],
    ["a blank amount is blank, never 0", null, M, ""],
    ["an empty amount is blank, never 0", "", M, ""],
    // rate: at least two decimals, up to four
    ["a rate", "17.6000", R, "17.60"],
    ["a rate with three decimals", "17.2550", R, "17.255"],
    ["a blank rate (no rate set)", null, R, ""],
    // hours: as stored
    ["hours", "6.50", N, "6.5"],
    ["whole hours", "8.00", N, "8"],
    ["blank hours", null, N, ""],
    // dates
    ["a day", "2026-11-20", D, "2026-11-20"],
    ["an instant, in Toronto", new Date("2026-12-06T15:04:59Z"), W, "2026-12-06 10:04"],
    ["a summer instant, in Toronto", new Date("2026-07-01T03:30:00Z"), W, "2026-06-30 23:30"],
    ["a blank instant", null, W, ""],
  ];
  it.each(table)("%s", (_label, value, column, expected) => {
    expect(cellText(value, column)).toBe(expected);
  });

  it("a value that is not its column's type is refused, never written as something else", () => {
    expect(() => cellText("twelve", M)).toThrow(CsvValueError);
    expect(() => cellText("12,50", M)).toThrow(CsvValueError);
    expect(() => cellText("$12.50", M)).toThrow(CsvValueError);
    expect(() => cellText(Number.NaN, M)).toThrow(CsvValueError);
    expect(() => cellText("20/11/2026", D)).toThrow(CsvValueError);
    expect(() => cellText("2026-12-06", W)).toThrow(CsvValueError);
  });
});

describe("quoting (RFC 4180)", () => {
  const table: Array<[string, string, string]> = [
    ["nothing to quote", "Fictional Grocer", "Fictional Grocer"],
    ["a comma", "Smith, J.", '"Smith, J."'],
    ["a double quote, doubled", 'The "Best" Shop', '"The ""Best"" Shop"'],
    ["an LF in a note", "first line\nsecond line", '"first line\nsecond line"'],
    ["a CRLF in a note", "first\r\nsecond", '"first\r\nsecond"'],
    ["a lone CR", "a\rb", '"a\rb"'],
    ["spaces are not quoted", "  padded  ", "  padded  "],
    ["empty", "", ""],
  ];
  it.each(table)("%s", (_label, text, expected) => {
    expect(quote(text)).toBe(expected);
  });
});

describe("the whole file", () => {
  const columns: Column[] = [D, { name: "Supplier, as printed", type: "text" }, M, { name: "Note", type: "text" }];
  const file = buildCsv(columns, [
    ["2026-11-20", "=cmd", "-45.20", 'Said "credit", then\nrefunded'],
    ["2026-11-21", "Café Élise", null, ""],
  ]);

  it("UTF-8 with a BOM, a header in plain English, CRLF after every line, quoted where needed", () => {
    expect(file.startsWith(BOM)).toBe(true);
    expect(file).toBe(
      BOM +
        'Date,"Supplier, as printed",Amount,Note\r\n' +
        '2026-11-20,\'=cmd,-45.20,"Said ""credit"", then\nrefunded"\r\n' +
        "2026-11-21,Café Élise,,\r\n",
    );
    // Encoded as UTF-8, the BOM is the three bytes Excel looks for.
    const bytes = new TextEncoder().encode(file);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("a header with only a header row (no rows) is still a file", () => {
    expect(buildCsv(columns, [])).toBe(BOM + 'Date,"Supplier, as printed",Amount,Note\r\n');
  });

  it("a row of the wrong width is refused", () => {
    expect(() => buildCsv(columns, [["2026-11-20"]])).toThrow(/1 cells for 4 columns/);
  });

  it("no cell of a text column begins with = + - or @ unless it is quoted text whose first character is the apostrophe", () => {
    const hostile = ["=1+1", "+1", "-1", "@1", "=HYPERLINK(\"http://example.invalid\")", "-", "="];
    const out = buildCsv([T], hostile.map((h) => [h]));
    const cells = out.slice(BOM.length).split("\r\n").slice(1, -1).map((c) => (c.startsWith('"') ? c.slice(1, -1).replace(/""/g, '"') : c));
    for (const c of cells) expect(c[0]).toBe("'");
  });
});
