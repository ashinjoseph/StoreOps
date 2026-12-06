// Finds every UPDATE the code can send (card R7, ADR-0039): the statements the app role ops_app
// may run, read straight out of the source text, so a test can hold them against the checked-in
// list of columns the app may update (ops/src/db/app-updates.json) and against the grants.
//
// What it reads: every .ts file under ops/src and ops/tools (the Worker, and the tools that sign
// in as ops_app: import, import-purchases, set-pin). It finds
//   - `update [ops.]<table> [[as] <alias>] set <list>` anywhere in the text (a query is a string or
//     a template literal, on one line or several), and
//   - `insert into [ops.]<table> ... on conflict ... do update set <list>`,
// and reads the columns of <list>: each `<column> =` at the top level of the list, up to the first
// `where`, `from` or `returning`, or the end of the string.
//
// Built SQL. When <list> holds `${...}`, the columns are put together at run time (a "builder").
// Such a site is reported as `dynamic`, with the column names the code before it, in the same
// function, can put in: every string literal that starts with `<column> =` (as in
// sets.push(`scheduled_start = $${n}`) or a literal list "status = 'closed'") and every
// `["<column>", value]` pair (as in commission-rules). The test then checks that set against the
// builder's entry in the list. What it cannot see: a column name that comes from anything else
// (a variable, a caller's input, a table read at run time). The code has no such builder today
// except the restore tool, which runs as the owner and is listed as such; a new one must be
// written in one of the two shapes above, or the test fails with "unreadable builder".
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

export interface UpdateSite {
  /** ops-relative path, with forward slashes (src/modules/payments.ts). */
  file: string;
  line: number;
  table: string;
  /** Columns read from the SET list (static), or found in the builder before it (dynamic). */
  columns: string[];
  dynamic: boolean;
  /** For a dynamic site: true when no column at all could be read from the builder. */
  unreadable: boolean;
  /** The enclosing function's name, when one can be found. */
  fn: string | null;
  kind: "update" | "upsert";
}

const IDENT = "[a-z_][a-z0-9_]*";

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".ts")) out.push(p);
  }
}

/** Blank out // line comments and /* block comments *\/ (keeping offsets and line numbers). */
export function stripComments(text: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < text.length) {
    const ch = text[i] as string;
    const next = text[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        out += text[i] === "\n" ? "\n" : " ";
        i++;
      }
      out += "  ";
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    out += ch;
    i++;
  }
  return out;
}

/** The SET list: from `from` to the first where/from/returning, or the end of the string literal. */
function setList(text: string, from: number): string {
  let depth = 0; // inside ${ ... }
  let paren = 0;
  let inQuote = false; // inside '...' in SQL
  let i = from;
  for (; i < text.length && i < from + 2000; i++) {
    const ch = text[i];
    if (depth > 0) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      continue;
    }
    if (ch === "$" && text[i + 1] === "{") {
      depth = 1;
      i++;
      continue;
    }
    if (inQuote) {
      if (ch === "'") inQuote = false;
      continue;
    }
    if (ch === "'") {
      inQuote = true;
      continue;
    }
    if (ch === "(") paren++;
    if (ch === ")") {
      if (paren === 0) break;
      paren--;
    }
    if (ch === "`" || ch === '"') break;
    if (paren === 0 && /\s/.test(ch as string) && /^\s(where|from|returning)\b/i.test(text.slice(i, i + 12))) break;
  }
  return text.slice(from, i);
}

/** Top-level `col =` assignments of a SET list (ignoring ${...} parts). */
function columnsOfList(list: string): string[] {
  const cleaned = list.replace(/\$\{[^}]*\}/g, " ");
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  let inQuote = false;
  for (const ch of cleaned) {
    if (inQuote) {
      if (ch === "'") inQuote = false;
      cur += ch;
      continue;
    }
    if (ch === "'") inQuote = true;
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  const cols: string[] = [];
  for (const p of parts) {
    const m = new RegExp(`^\\s*"?(${IDENT})"?\\s*=`, "i").exec(p);
    if (m) cols.push((m[1] as string).toLowerCase());
  }
  return cols;
}

// A top-level function: a declaration, or a top-level `const name = (async) (...) =>`.
const FN_START = /(?:^|\n)(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_]+)|(?:^|\n)(?:export\s+)?const\s+([A-Za-z0-9_]+)\s*=\s*(?:async\s*)?\(/g;

/** The start offset and name of the function that encloses `at`. */
function enclosing(text: string, at: number): { start: number; name: string | null } {
  let start = 0;
  let name: string | null = null;
  FN_START.lastIndex = 0;
  for (let m = FN_START.exec(text); m && m.index < at; m = FN_START.exec(text)) {
    start = m.index;
    name = m[1] ?? m[2] ?? null;
  }
  return { start, name };
}

/** Column names a builder can put in: literals that start with `col =`, and ["col", value] pairs. */
function builderColumns(body: string): string[] {
  const found = new Set<string>();
  const literal = new RegExp(`[\`"']\\s*(${IDENT})\\s*=\\s*`, "gi");
  for (let m = literal.exec(body); m; m = literal.exec(body)) {
    // Only a literal that STARTS with the assignment: the character before the quote is not a word.
    found.add((m[1] as string).toLowerCase());
  }
  const pair = new RegExp(`\\[\\s*["'](${IDENT})["']\\s*,`, "gi");
  for (let m = pair.exec(body); m; m = pair.exec(body)) found.add((m[1] as string).toLowerCase());
  return [...found];
}

const lineOf = (text: string, at: number): number => text.slice(0, at).split("\n").length;

export function scanText(file: string, raw: string): UpdateSite[] {
  const text = stripComments(raw);
  const sites: UpdateSite[] = [];
  const upd = new RegExp(`\\bupdate\\s+(?:ops\\.)?"?(${IDENT}|\\$\\{[^}]*\\})"?(?:\\s+(?:as\\s+)?(?!set\\b)(${IDENT}))?\\s+set\\s`, "gi");
  for (let m = upd.exec(text); m; m = upd.exec(text)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    if (/do\s+$/i.test(before)) continue; // an upsert: below
    const list = setList(text, m.index + m[0].length);
    sites.push(site(file, text, m.index, (m[1] as string).toLowerCase(), list, "update"));
  }
  const ups = new RegExp(`insert\\s+into\\s+(?:ops\\.)?"?(${IDENT}|\\$\\{[^}]*\\})"?[\\s\\S]{0,3000}?\\bdo\\s+update\\s+set\\s`, "gi");
  const upsertEnds = new Set<number>();
  for (let m = ups.exec(text); m; m = ups.exec(text)) {
    const list = setList(text, m.index + m[0].length);
    upsertEnds.add(m.index + m[0].length);
    sites.push(site(file, text, m.index, (m[1] as string).toLowerCase(), list, "upsert"));
  }
  // A `do update set` with no `insert into <table>` before it in reach: the table is not known here.
  const bare = /\bdo\s+update\s+set\s/gi;
  for (let m = bare.exec(text); m; m = bare.exec(text)) {
    if (upsertEnds.has(m.index + m[0].length)) continue;
    const list = setList(text, m.index + m[0].length);
    sites.push(site(file, text, m.index, "<unknown>", list, "upsert"));
  }
  return sites;
}

function site(file: string, text: string, at: number, table: string, list: string, kind: UpdateSite["kind"]): UpdateSite {
  const fn = enclosing(text, at);
  const dynamic = list.includes("${") || table.startsWith("${");
  let columns = columnsOfList(list);
  if (dynamic) columns = [...new Set([...columns, ...builderColumns(text.slice(fn.start, at))])];
  return { file, line: lineOf(text, at), table, columns: [...new Set(columns)].sort(), dynamic, unreadable: dynamic && columns.length === 0, fn: fn.name, kind };
}

/** Every UPDATE site under ops/src and ops/tools. `opsRoot` is the ops/ folder. */
export function scanUpdates(opsRoot: string): UpdateSite[] {
  const files: string[] = [];
  for (const d of ["src", "tools"]) walk(join(opsRoot, d), files);
  files.sort();
  return files.flatMap((p) => scanText(relative(opsRoot, p).split(sep).join("/"), readFileSync(p, "utf8")));
}
