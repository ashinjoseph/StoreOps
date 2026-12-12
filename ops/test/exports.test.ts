// Take the figures out: a CSV of the books, of pay, and of each day's sales (card S2; ADR-0043; review item B2).
// Everything through the Worker's own fetch (src/index.ts): the RPC through the real router and merged contract,
// the file through POST /files/export/<file>, against a real database holding the repo's fictional store (the
// fixture the parity harness loads) plus fictional receipts made through the RPCs. Invented people and figures only.
//
// What they hold down:
//   - who may make which file, by the call and by the route (the pay file: admin and payroll admin only);
//   - a ticket is single use, short lived, bound to the person who asked and to the exact export;
//   - the range (at most 370 days) and the row limit (at most 20,000, refused with words, never a cut file);
//   - each file's totals equal its screen's totals for the same range, to the cent;
//   - voided and replaced receipts are not rows of the books, and are rows (with their status) on request;
//   - every download is audited (who, which file, the range, the business, the rows), never its contents;
//   - the headers a download goes out with.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { MAX_ROWS, RANGE_MAX_DAYS } from "../src/exports/files";
import { NO_TICKET_WORDS } from "../src/exports/route";
import worker from "../src/index";
import { Config } from "../src/lib/config";
import * as originals from "../src/receipts/originals";
import { bucketStorage, memoryBucket } from "../src/receipts/storage";
import { createTestDb, type TestDb } from "./helpers/db";
import { loadFixture } from "./helpers/fixture";

const ORIGIN = "https://ops.test";
const ADMIN = "S_001"; // Priya Nair
const MANAGER = "S_002"; // Daniel Okafor
const EMPLOYEE = "S_003"; // Maya Chen
const PAYROLL = "S_009"; // added below
const T: Record<string, string> = {};

let testDb: TestDb;
let owner: Db & { close(): Promise<void> };
let app: Db & { close(): Promise<void> };
const bucket = memoryBucket();
const env = (): Record<string, unknown> => ({ OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: "s2-test-pepper-not-a-secret", RECEIPTS: bucket });

type Answer = { ok: boolean; result?: any; error?: { message: string } };
async function rpc(name: string, args: unknown[]): Promise<Answer> {
  const res = await worker.fetch(new Request(`${ORIGIN}/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }), env());
  return (await res.json()) as Answer;
}
async function ok(name: string, args: unknown[]): Promise<any> {
  const r = await rpc(name, args);
  if (!r.ok) throw new Error(`${name}: ${r.error?.message}`);
  return r.result;
}
async function refused(name: string, args: unknown[]): Promise<string> {
  const r = await rpc(name, args);
  expect(r.ok, `${name} should be refused`).toBe(false);
  return r.error?.message ?? "";
}
/** The page's hidden form: the ticket and the session token in the body, from the app's own origin. */
function post(file: string, body: Record<string, string>, headers: Record<string, string> = {}): Promise<Response> {
  return worker.fetch(
    new Request(`${ORIGIN}/files/export/${file}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN, ...headers },
      body: new URLSearchParams(body).toString(),
    }),
    env(),
  );
}
const download = (file: string, ticket: string, by: string) => post(file, { ticket, token: T[by] as string });
const start = (by: string, input: Record<string, unknown>) => rpc("rpcStartExport", [T[by], input]);
const hashOf = (ticket: string) => createHash("sha256").update(ticket).digest("hex");

/** The body as written, BOM and all (Response.text() drops a BOM, as a browser's decoder does). */
const bodyText = async (res: Response): Promise<string> => new TextDecoder("utf-8", { ignoreBOM: true, fatal: false }).decode(await res.arrayBuffer());

/** RFC 4180, as a spreadsheet reads it: the BOM dropped, quoted cells unquoted. */
function parseCsv(text: string): string[][] {
  expect(text.charCodeAt(0)).toBe(0xfeff);
  const s = text.slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && s[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  expect(cell).toBe("");
  expect(row).toEqual([]);
  return rows;
}
/** The file as objects by header. */
async function table(res: Response): Promise<Array<Record<string, string>>> {
  expect(res.status, await res.clone().text()).toBe(200);
  const [head, ...body] = parseCsv(await bodyText(res));
  return body.map((r) => Object.fromEntries((head as string[]).map((h, i) => [h, r[i] as string])));
}
const cents = (v: string | number | null | undefined): number => (v === "" || v === null || v === undefined ? 0 : Math.round(Number(v) * 100));
const sum = (rows: Array<Record<string, string>>, col: string): number => rows.reduce((s, r) => s + cents(r[col]), 0);

/** Make the file end to end: ticket, then the form. */
async function file(by: string, input: Record<string, unknown>): Promise<Array<Record<string, string>>> {
  const t = await ok("rpcStartExport", [T[by], input]);
  return table(await download(input["file"] as string, t.ticket, by));
}

// ── Fictional receipts, through the RPCs ───────────────────

let serial = 0;
async function original(): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% fictional export receipt ${++serial} ${Math.random()}\n%%EOF\n`);
  const sha256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const r = await withTransaction(app, (tx) =>
    originals.add(tx, bucketStorage(bucket), { bytes, sha256, contentType: "application/pdf", business: null, source: "upload", fileName: `e${serial}.pdf`, note: null }, { staffId: EMPLOYEE, role: "employee" }, new Date()),
  );
  return (r.record as { id: string }).id;
}
let inv = 0;
/** A receipt from original to the books of `business`: typed, settled, confirmed. Answers the receipt's id. */
async function onBooks(business: "cstore" | "vape", supplierId: string, fields: Record<string, unknown>, opts: { reason?: string; replaces?: string } = {}): Promise<string> {
  const id = await original();
  const all = { invoice_number: `EX-${++inv}`, date: "2026-11-20", paid: { how: "cash" }, kind: "stock", ...fields };
  await ok("rpcEnterReceiptDraft", [T[MANAGER], { original_id: id, ...all }]);
  const r0 = await ok("rpcGetReceiptReview", [T[MANAGER], { id }]);
  const c = await ok("rpcSaveReceiptCorrection", [T[MANAGER], { original_id: id, draft_id: r0.draft.id, business, supplier_id: supplierId, ...all }]);
  const done = await ok("rpcConfirmReceipt", [T[MANAGER], { originalId: id, draftId: c.review.draft.id, reason: opts.reason, learnSigns: [], rememberSpelling: false, ...(opts.replaces ? { replaces: opts.replaces } : {}) }]);
  return done.receipt.id as string;
}
const supplier = async (name: string): Promise<string> => (await ok("rpcCreateReceiptSupplier", [T[MANAGER], { displayName: name }])).supplier.id;

const R: Record<string, string> = {};
let fixtureFrom = "";
let fixtureTo = "";

beforeAll(async () => {
  testDb = await createTestDb();
  await loadFixture(testDb);
  owner = await connect(testDb.ownerUrl);
  app = await connect(testDb.appUrl);
  await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, 'Fictional Payroll Clerk', true, 'payroll_admin', 'cstore,vape')", [PAYROLL]);
  for (const [k, v] of [["cstore_business_name", "Fictional Corner Mart"], ["vape_business_name", "Fictional Vape Co"]]) {
    await owner.query("insert into ops.config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [k, v]);
  }
  for (const id of [ADMIN, MANAGER, EMPLOYEE, PAYROLL]) T[id] = (await createSession(app, id, Config.fromRows([]), new Date())).token;
  const span = await owner.one<{ from: string; to: string }>("select min(date)::text as from, max(date)::text as to from ops.sales");
  fixtureFrom = span.from;
  fixtureTo = span.to;

  // The books of cstore for November 2026: one of every kind, a voided one, a replaced one, and one in October.
  const grocer = await supplier("Fictional Grocer");
  const hostile = await supplier("=cmd|' /C calc'!A0");
  const cafe = await supplier('Café Élise, "Fictif"');
  const usd = await supplier("Fictional Vapour Works Inc.");
  R["plain"] = await onBooks("cstore", grocer, { amounts: { subtotal: "10.00", hst: "1.30", total: "11.40", other: [{ label: "Bottle deposit", amount: "0.10" }] } });
  R["noHst"] = await onBooks("cstore", cafe, { amounts: { total: "7.25" } });
  R["hostile"] = await onBooks("cstore", hostile, { amounts: { subtotal: "100.00", hst: "13.00", total: "113.00" }, paid: { how: "card", card_last4: "4821" } });
  R["credit"] = await onBooks("cstore", grocer, { document_kind: "credit_note", amounts: { subtotal: "-40.00", hst: "-5.20", total: "-45.20" } });
  R["statement"] = await onBooks("cstore", grocer, { document_kind: "statement", amounts: { total: "312.40" } });
  R["waiting"] = await onBooks("cstore", usd, { document_kind: "invoice", currency: "USD", amounts: { subtotal: "20.00", total: "20.00" } }, { reason: "Paid by card in US dollars" });
  R["foreign"] = await onBooks("cstore", usd, { document_kind: "invoice", currency: "USD", amounts: { subtotal: "100.00", total: "100.00" } }, { reason: "Paid by card in US dollars" });
  await ok("rpcAddReceiptCanadianAmount", [T[MANAGER], { receiptId: R["foreign"], totalCad: "137.02" }]);
  R["voided"] = await onBooks("cstore", grocer, { amounts: { subtotal: "5.00", hst: "0.65", total: "5.65" } });
  await ok("rpcVoidReceipt", [T[MANAGER], { receiptId: R["voided"], reason: "Entered for the wrong store" }]);
  R["old"] = await onBooks("cstore", grocer, { invoice_number: "FW-2001", amounts: { subtotal: "100.00", hst: "13.00", total: "113.00" } });
  R["update"] = await onBooks("cstore", grocer, { invoice_number: "FW-2001", amounts: { subtotal: "80.00", hst: "10.40", total: "90.40" } }, { replaces: R["old"] });
  R["october"] = await onBooks("cstore", grocer, { date: "2026-10-15", amounts: { subtotal: "1.00", hst: "0.13", total: "1.13" } });
  R["vape"] = await onBooks("vape", grocer, { amounts: { subtotal: "50.00", hst: "6.50", total: "56.50" } });
}, 240_000);

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await testDb?.drop();
});

const NOV = { from: "2026-11-01", to: "2026-11-30" };

// ── Who may make which file ────────────────────────────────

describe("who may make which file, by the call", () => {
  const table: Array<[string, string, boolean]> = [
    ["books", ADMIN, true], ["books", MANAGER, true], ["books", PAYROLL, true], ["books", EMPLOYEE, false],
    ["pay", ADMIN, true], ["pay", PAYROLL, true], ["pay", MANAGER, false], ["pay", EMPLOYEE, false],
    ["sales", ADMIN, true], ["sales", MANAGER, true], ["sales", PAYROLL, true], ["sales", EMPLOYEE, false],
  ];
  it.each(table)("%s by %s: %s", async (kind, by, allowed) => {
    const input = { file: kind, ...NOV, ...(kind === "books" ? { business: "cstore" } : {}) };
    const r = await start(by, input);
    if (!allowed) {
      expect(r.ok).toBe(false);
      expect(r.error?.message).toMatch(/^FORBIDDEN: requires /);
      return;
    }
    expect(r.ok, r.error?.message).toBe(true);
    expect(r.result).toMatchObject({ action: `/files/export/${kind}`, fileName: kind === "books" ? "books-cstore-2026-11-01-2026-11-30.csv" : kind === "pay" ? "pay-2026-11-01-2026-11-30.csv" : "sales-both-2026-11-01-2026-11-30.csv" });
    expect(r.result.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const res = await download(kind, r.result.ticket, by);
    expect(res.status).toBe(200);
  });

  it("no session: NOT_LOGGED_IN, by the call and by the route", async () => {
    expect(await refused("rpcStartExport", ["not-a-token", { file: "sales", ...NOV }])).toBe("NOT_LOGGED_IN");
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "sales", ...NOV }]);
    const res = await post("sales", { ticket: t.ticket, token: "not-a-token" });
    expect([res.status, await res.text()]).toEqual([401, "NOT_LOGGED_IN"]);
    const none = await post("sales", { ticket: t.ticket });
    expect(none.status).toBe(401);
    // Refused by the session: the ticket was not spent, and still works for the person it was made for.
    expect((await download("sales", t.ticket, ADMIN)).status).toBe(200);
  });

  it("a manager is refused pay even when the input is dressed up (a role or a staff id in it is ignored)", async () => {
    expect(await refused("rpcStartExport", [T[MANAGER], { file: "pay", ...NOV, role: "admin", staffId: ADMIN, actorId: ADMIN }])).toBe("FORBIDDEN: requires admin or payroll_admin, got manager");
  });
});

describe("a ticket is the person's, once, for one export, for two minutes", () => {
  it("the pay file by the route with a ticket made for someone else: refused to a manager and an employee, and the ticket still the owner's", async () => {
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "pay", ...NOV }]);
    for (const by of [MANAGER, EMPLOYEE, PAYROLL]) {
      const res = await download("pay", t.ticket, by);
      expect([res.status, await res.text()]).toEqual([404, NO_TICKET_WORDS]);
    }
    expect(await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log where action = 'export.download' and target_id = $1", [hashOf(t.ticket)])).toEqual({ n: 0 });
    expect((await download("pay", t.ticket, ADMIN)).status).toBe(200);
  });

  it("a ticket used twice: the second is refused with the same words as one that never existed; one download recorded", async () => {
    const t = await ok("rpcStartExport", [T[MANAGER], { file: "books", business: "cstore", ...NOV }]);
    expect((await download("books", t.ticket, MANAGER)).status).toBe(200);
    const again = await download("books", t.ticket, MANAGER);
    expect([again.status, await again.text()]).toEqual([404, NO_TICKET_WORDS]);
    const never = await download("books", "A".repeat(43), MANAGER);
    expect([never.status, await never.text()]).toEqual([404, NO_TICKET_WORDS]);
    const junk = await download("books", "not a ticket", MANAGER);
    expect([junk.status, await junk.text()]).toEqual([404, NO_TICKET_WORDS]);
    expect(await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log where action = 'export.download' and target_id = $1", [hashOf(t.ticket)])).toEqual({ n: 1 });
  });

  it("two presentations of one ticket at the same moment: exactly one file", async () => {
    const t = await ok("rpcStartExport", [T[PAYROLL], { file: "pay", ...NOV }]);
    const answers = await Promise.all([1, 2, 3].map(() => download("pay", t.ticket, PAYROLL)));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 404, 404]);
    expect(await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log where action = 'export.download' and target_id = $1", [hashOf(t.ticket)])).toEqual({ n: 1 });
  });

  it("a ticket for one export used for another: refused, and still good for its own", async () => {
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "books", business: "cstore", ...NOV }]);
    for (const other of ["pay", "sales"]) {
      const res = await download(other, t.ticket, ADMIN);
      expect([res.status, await res.text()]).toEqual([404, NO_TICKET_WORDS]);
    }
    const res = await download("books", t.ticket, ADMIN);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="books-cstore-2026-11-01-2026-11-30.csv"');
  });

  it("a ticket older than two minutes is refused", async () => {
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "sales", ...NOV }]);
    await owner.query(`update ops.audit_log set "timestamp" = "timestamp" - interval '121 seconds' where action = 'export.ticket' and target_id = $1`, [hashOf(t.ticket)]);
    const res = await download("sales", t.ticket, ADMIN);
    expect([res.status, await res.text()]).toEqual([404, NO_TICKET_WORDS]);
  });

  it("a person whose role changed after the ticket was made may not use it", async () => {
    const t = await ok("rpcStartExport", [T[PAYROLL], { file: "pay", ...NOV }]);
    await owner.query("update ops.staff set role = 'manager' where staff_id = $1", [PAYROLL]);
    try {
      const res = await download("pay", t.ticket, PAYROLL);
      expect(res.status).toBe(403);
      expect(await res.text()).toMatch(/^FORBIDDEN/);
    } finally {
      await owner.query("update ops.staff set role = 'payroll_admin' where staff_id = $1", [PAYROLL]);
    }
  });

  it("the door: POST only, the app's own origin only, a known file only", async () => {
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "sales", ...NOV }]);
    const get = await worker.fetch(new Request(`${ORIGIN}/files/export/sales?ticket=${t.ticket}&token=${T[ADMIN]}`), env());
    expect([get.status, get.headers.get("allow")]).toEqual([405, "POST"]);
    const evil = await post("sales", { ticket: t.ticket, token: T[ADMIN] as string }, { origin: "https://evil.example" });
    expect(evil.status).toBe(403);
    expect((await post("everything", { ticket: t.ticket, token: T[ADMIN] as string })).status).toBe(404);
    // The page is served with no-referrer, so a browser sends its form with `Origin: null`: taken only when the
    // browser's Fetch Metadata says same-origin (a sandboxed frame on another site sends null and cross-site).
    const body = { ticket: t.ticket, token: T[ADMIN] as string };
    expect((await post("sales", body, { origin: "null" })).status).toBe(403);
    expect((await post("sales", body, { origin: "null", "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post("sales", body, { "sec-fetch-site": "same-site" })).status).toBe(403);
    expect((await post("sales", body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post("sales", { ticket: "x" }, { origin: "null", "sec-fetch-site": "same-origin" })).status).toBe(401);
    // None of those spent it; and the browser's own form (Origin null, same-origin) gets the file.
    expect((await post("sales", body, { origin: "null", "sec-fetch-site": "same-origin" })).status).toBe(200);
  });
});

describe("the range and the row limit", () => {
  it("at most 370 days, both ends counted; real days; the last not before the first; the books need one business", async () => {
    expect((await start(ADMIN, { file: "sales", from: "2026-01-01", to: "2027-01-05" })).ok).toBe(true); // 370 days
    expect(RANGE_MAX_DAYS).toBe(370);
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "sales", from: "2026-01-01", to: "2027-01-06" }])).toBe("A file covers at most 370 days. Choose a shorter range, or make two files.");
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "sales", from: "2026-02-30", to: "2026-03-01" }])).toBe("Give the first and the last day of the file as dates (YYYY-MM-DD).");
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "sales", from: "2026-03-01" }])).toBe("Give the first and the last day of the file as dates (YYYY-MM-DD).");
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "sales", from: "2026-03-02", to: "2026-03-01" }])).toBe("The last day is before the first day.");
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "books", ...NOV }])).toBe("Choose one business: cstore or vape. The two are never in one file.");
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "books", business: "both", ...NOV }])).toBe("Choose one business: cstore or vape. The two are never in one file.");
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "everything", ...NOV }])).toBe("Choose a file: books, purchases, pay or sales.");
    expect(await refused("rpcStartExport", [T[ADMIN], { file: "sales", business: "lotto", ...NOV }])).toBe("Choose a till: cstore, vape, or both.");
  });

  it("more than 20,000 rows: refused with words by the call, and by the route when the rows came after the ticket; never a cut file", async () => {
    const day = "2025-06-01";
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "pay", from: day, to: day }]);
    expect(t.rows).toBe(0);
    await owner.query("insert into ops.payments (payment_id, staff_id, paid_on, total_amount, method, recorded_by) values ('P_LIMIT', 'S_003', $1, 0, 'cash', 'S_001')", [day]);
    await owner.query(`insert into ops.payment_items (item_id, payment_id, item_type, ref_id, amount) select 'I_LIMIT_' || g, 'P_LIMIT', 'bonus', 'B_NONE_' || g, 0 from generate_series(1, $1::int) g`, [MAX_ROWS + 1]);
    try {
      const before = await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log where action like 'export.%'");
      expect(await refused("rpcStartExport", [T[ADMIN], { file: "pay", from: day, to: day }])).toBe("This file would have more than 20,000 rows, more than one file holds (20,000). Choose a shorter range and make two files. Nothing was made.");
      const res = await download("pay", t.ticket, ADMIN);
      expect(res.status).toBe(413);
      expect(res.headers.get("content-disposition")).toBe(null);
      expect(await res.text()).toBe("This file would have more than 20,000 rows, more than one file holds (20,000). Choose a shorter range and make two files. Nothing was made.");
      // Nothing written by the refused call, and the ticket not spent by the refused download.
      expect(await owner.one<{ n: number }>("select count(*)::int as n from ops.audit_log where action like 'export.%'")).toEqual(before);
      // At exactly 20,000 the file is made, whole.
      await owner.query("delete from ops.payment_items where item_id = 'I_LIMIT_1'");
      const full = await file(ADMIN, { file: "pay", from: day, to: day });
      expect(full).toHaveLength(MAX_ROWS);
    } finally {
      await owner.query("delete from ops.payment_items where payment_id = 'P_LIMIT'");
      await owner.query("delete from ops.payments where payment_id = 'P_LIMIT'");
    }
  }, 60_000);
});

// ── The books ──────────────────────────────────────────────

describe("the books", () => {
  it("one row per receipt on the books of one business for the range; voided and replaced ones are not rows; the totals are the screen's to the cent", async () => {
    const screen = await ok("rpcGetReceiptBooks", [T[MANAGER], { business: "cstore", ...NOV, limit: 50 }]);
    const rows = await file(MANAGER, { file: "books", business: "cstore", ...NOV });
    const refs = rows.map((r) => r["Reference"]);
    for (const k of ["plain", "noHst", "hostile", "credit", "statement", "waiting", "foreign", "update"]) expect(refs).toContain(R[k]);
    for (const k of ["voided", "old", "october", "vape"]) expect(refs).not.toContain(R[k]);
    expect(rows).toHaveLength(screen.totals.shown - screen.totals.voided);
    expect(rows.filter((r) => r["Total on the books (CAD)"] !== "")).toHaveLength(screen.totals.count);
    expect(sum(rows, "Total on the books (CAD)")).toBe(cents(screen.totals.total));
    expect(sum(rows, "Subtotal on the books (CAD)")).toBe(cents(screen.totals.subtotal));
    expect(sum(rows, "HST on the books (CAD)")).toBe(cents(screen.totals.hst));
    expect(Object.keys(rows[0] as object)).toEqual([
      "Date", "Business", "Supplier", "Invoice number", "Kind of purchase", "Document", "How it counts",
      "Subtotal on the books (CAD)", "HST on the books (CAD)", "Total on the books (CAD)", "Other charges as printed", "Total as printed",
      "Currency as printed", "Paid how", "Confirmed by", "Confirmed at", "Reference",
    ]);
  });

  it("each receipt as the screen counts it: blanks blank, a credit note minus, another currency by its Canadian amount, a statement and a waiting one not counted", async () => {
    const rows = await file(PAYROLL, { file: "books", business: "cstore", ...NOV });
    const by = (k: string) => rows.find((r) => r["Reference"] === R[k]) as Record<string, string>;
    expect(by("plain")).toMatchObject({ Date: "2026-11-20", Business: "Fictional Corner Mart", Supplier: "Fictional Grocer", "Kind of purchase": "Stock for resale", Document: "", "How it counts": "Counted", "Subtotal on the books (CAD)": "10.00", "HST on the books (CAD)": "1.30", "Total on the books (CAD)": "11.40", "Other charges as printed": "0.10", "Total as printed": "11.40", "Currency as printed": "", "Paid how": "Cash", "Confirmed by": "Daniel Okafor" });
    expect(by("plain")["Confirmed at"]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // No HST and no subtotal on the receipt: blank, never 0.00.
    expect(by("noHst")).toMatchObject({ Supplier: 'Café Élise, "Fictif"', "Subtotal on the books (CAD)": "", "HST on the books (CAD)": "", "Total on the books (CAD)": "7.25", "Other charges as printed": "" });
    expect(by("hostile")).toMatchObject({ Supplier: "'=cmd|' /C calc'!A0", "Paid how": "Card" });
    expect(by("credit")).toMatchObject({ Document: "Credit note", "How it counts": "Credit note: counted as minus", "Subtotal on the books (CAD)": "-40.00", "HST on the books (CAD)": "-5.20", "Total on the books (CAD)": "-45.20", "Total as printed": "-45.20" });
    expect(by("statement")).toMatchObject({ Document: "Statement", "How it counts": "Statement: kept on file, not counted", "Total on the books (CAD)": "", "Total as printed": "312.40" });
    expect(by("waiting")).toMatchObject({ "How it counts": "Other currency: waiting for the Canadian amount paid, not counted", "Total on the books (CAD)": "", "Total as printed": "20.00", "Currency as printed": "USD" });
    expect(by("foreign")).toMatchObject({ "How it counts": "Other currency: counted as the Canadian amount paid", "Subtotal on the books (CAD)": "", "HST on the books (CAD)": "", "Total on the books (CAD)": "137.02", "Total as printed": "100.00", "Currency as printed": "USD" });
    // Sorted by the receipt's date, then when it was confirmed.
    const dates = rows.map((r) => r["Date"]);
    expect([...dates].sort()).toEqual(dates);
  });

  it("the raw bytes: a BOM, CRLF lines, the formula-looking supplier prefixed and the quoted one quoted", async () => {
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "books", business: "cstore", ...NOV }]);
    const text = await bodyText(await download("books", t.ticket, ADMIN));
    expect(text.startsWith("﻿Date,Business,Supplier,")).toBe(true);
    expect(text.endsWith("\r\n")).toBe(true);
    expect(text.replace(/\r\n/g, "")).not.toMatch(/\n/);
    expect(text).toContain(",'=cmd|' /C calc'!A0,");
    expect(text).toContain(',"Café Élise, ""Fictif""",');
    expect(text).not.toMatch(/,=|,\+|,@/);
  });

  it("with voided and replaced: every receipt of the range with its status, and the totals unchanged", async () => {
    const screen = await ok("rpcGetReceiptBooks", [T[MANAGER], { business: "cstore", ...NOV, limit: 50 }]);
    const t = await ok("rpcStartExport", [T[MANAGER], { file: "books", business: "cstore", ...NOV, withVoided: true }]);
    expect(t.fileName).toBe("books-cstore-with-voided-2026-11-01-2026-11-30.csv");
    const rows = await table(await download("books", t.ticket, MANAGER));
    expect(rows).toHaveLength(screen.totals.shown);
    const by = (k: string) => rows.find((r) => r["Reference"] === R[k]) as Record<string, string>;
    expect(by("voided")).toMatchObject({ Status: "Voided", "Voided by": "Daniel Okafor", "Why voided": "Entered for the wrong store", "Replaced by": "", "How it counts": "Voided: not counted", "Total on the books (CAD)": "", "Total as printed": "5.65" });
    expect(by("voided")["Voided at"]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(by("old")).toMatchObject({ Status: "Replaced by an updated invoice", "Replaced by": R["update"], "Total on the books (CAD)": "" });
    expect(by("plain")).toMatchObject({ Status: "On the books", "Voided by": "", "Voided at": "", "Why voided": "" });
    expect(sum(rows, "Total on the books (CAD)")).toBe(cents(screen.totals.total));
  });

  it("filtered by kind as the screen is; and the other business's books are never in the file", async () => {
    const screen = await ok("rpcGetReceiptBooks", [T[MANAGER], { business: "cstore", ...NOV, kind: "stock", limit: 50 }]);
    const rows = await file(MANAGER, { file: "books", business: "cstore", ...NOV, kind: "stock" });
    expect(sum(rows, "Total on the books (CAD)")).toBe(cents(screen.totals.total));
    const vape = await file(MANAGER, { file: "books", business: "vape", ...NOV });
    expect(vape.map((r) => r["Reference"])).toEqual([R["vape"]]);
    expect(vape[0]).toMatchObject({ Business: "Fictional Vape Co" });
  });
});

// ── Pay ────────────────────────────────────────────────────

describe("pay", () => {
  it("one row per payment item, voided payments marked; the standing amounts are the History screen's for the range to the cent", async () => {
    // Void one payment first, as the History screen does it.
    const history0 = await ok("rpcGetPaymentHistory", [T[ADMIN], 100000]);
    const victim = history0.find((p: any) => p.staffName !== "Maya Chen" && p.items.length > 0);
    await ok("rpcUndoPayment", [T[ADMIN], victim.paymentId, "Paid twice by mistake"]);
    const history = await ok("rpcGetPaymentHistory", [T[ADMIN], 100000]);
    const days = await owner.one<{ from: string; to: string }>("select min(paid_on)::text as from, max(paid_on)::text as to from ops.payments where payment_id <> 'P_LIMIT'");
    const rows = await file(PAYROLL, { file: "pay", from: days.from, to: days.to });
    const standing = rows.filter((r) => r["Voided"] === "No");
    const screenCents = history.reduce((s: number, p: any) => s + cents(p.totalAmount), 0);
    expect(standing.length).toBeGreaterThan(50);
    expect(sum(standing, "Amount")).toBe(screenCents);
    const items = await owner.one<{ n: number }>("select count(*)::int as n from ops.payment_items i join ops.payments p using (payment_id) where p.paid_on between $1 and $2", [days.from, days.to]);
    expect(rows).toHaveLength(items.n);
    const voided = rows.filter((r) => r["Payment reference"] === victim.paymentId);
    expect(voided.length).toBe(victim.items.length);
    for (const v of voided) expect(v).toMatchObject({ Voided: "Yes", "Why voided": "Paid twice by mistake" });
    expect(Object.keys(rows[0] as object)).toEqual(["Paid on", "Person", "Paid for", "Day", "Hours", "Rate", "Amount", "Method", "Paid by", "Note", "Voided", "Voided at", "Why voided", "Payment reference"]);
    const day = standing.find((r) => r["Paid for"] === "Worked day" && r["Person"] === "Maya Chen") as Record<string, string>;
    expect(day).toMatchObject({ Rate: "17.60", Method: "e-Transfer", Voided: "No", "Voided at": "", "Why voided": "" });
    expect(day["Hours"]).toMatch(/^\d+(\.\d+)?$/);
    expect(day["Day"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(day["Paid on"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // A bonus row: what it paid, no hours and no rate (blank, not 0).
    const bonus = rows.find((r) => r["Paid for"] !== "Worked day") as Record<string, string>;
    expect(bonus["Paid for"]).toMatch(/^(Bonus|Commission|Incentive|Tip|Adjustment|Deduction)$/);
    expect([bonus["Hours"], bonus["Rate"]]).toEqual(["", ""]);
  });

  it("a worked day with no rate set reads blank, never 0", async () => {
    const one = await owner.one<{ ref_id: string; paid_on: string; day: string; name: string }>(
      `select i.ref_id, p.paid_on::text as paid_on, a.date::text as day, st.name from ops.payment_items i join ops.payments p using (payment_id)
         join ops.attendance a on a.attendance_id = i.ref_id join ops.staff st on st.staff_id = a.staff_id
        where i.item_type = 'shift' and p.voided_at is null order by i.item_id limit 1`,
    );
    await owner.query("update ops.attendance set rate_at_attendance = null, hours_worked = null where attendance_id = $1", [one.ref_id]);
    const rows = await file(ADMIN, { file: "pay", from: one.paid_on, to: one.paid_on });
    const row = rows.find((r) => r["Paid for"] === "Worked day" && r["Day"] === one.day && r["Person"] === one.name) as Record<string, string>;
    expect([row["Hours"], row["Rate"]]).toEqual(["", ""]);
  });
});

// ── Sales by day ───────────────────────────────────────────

describe("sales by day", () => {
  it("one row per close; the totals are the Sales screen's for the range to the cent, both tills and each", async () => {
    for (const company of [null, "cstore", "vape"]) {
      const screen = await ok("rpcGetSalesDashboard", [T[MANAGER], { startDate: fixtureFrom, endDate: fixtureTo, company, page: 1, pageSize: 1000 }]);
      const rows = await file(MANAGER, { file: "sales", from: fixtureFrom, to: fixtureTo, business: company });
      expect(rows).toHaveLength(screen.rowCount);
      expect(sum(rows, "Total")).toBe(cents(screen.totals.total));
      expect(sum(rows, "Cash sales")).toBe(cents(screen.totals.cash));
      expect(sum(rows, "Credit")).toBe(cents(screen.totals.credit));
      expect(sum(rows, "Debit")).toBe(cents(screen.totals.debit));
      expect(sum(rows, "Card total")).toBe(cents(screen.totals.card));
      expect(sum(rows, "Misc cash") + sum(rows, "Misc credit") + sum(rows, "Misc debit") + sum(rows, "Misc card")).toBe(cents(screen.totals.misc));
      if (company) for (const r of rows) expect(r["Till"]).toBe(company);
    }
  });

  it("each close in its own card shape: the other shape's columns blank, never 0; the cash counted and the variance from the close", async () => {
    const rows = await file(ADMIN, { file: "sales", from: fixtureFrom, to: fixtureTo });
    const vape = rows.find((r) => r["Till"] === "vape") as Record<string, string>;
    expect(vape["Credit"]).not.toBe("");
    expect([vape["Card total"], vape["Misc card"]]).toEqual(["", ""]);
    const cstore = rows.filter((r) => r["Till"] === "cstore").pop() as Record<string, string>;
    expect(cstore["Card total"]).not.toBe("");
    expect([cstore["Credit"], cstore["Debit"], cstore["Misc credit"], cstore["Misc debit"]]).toEqual(["", "", "", ""]);
    const s = await owner.one<any>("select closing_cash_counted::text as c, closing_variance::text as v, variance_status from ops.till_sessions where session_id = $1", [vape["Close reference"]]);
    expect([cents(vape["Cash counted"]), cents(vape["Variance"])]).toEqual([cents(s.c), cents(s.v)]);
    expect(vape["Variance status"]).toBe({ OK: "OK", minor: "Minor", investigate: "Investigate", pending_validation: "Waiting for validation" }[s.variance_status as string] ?? "");
    expect(Object.keys(vape)).toEqual(["Date", "Till", "Cashier", "Cash sales", "Credit", "Debit", "Card total", "Misc cash", "Misc credit", "Misc debit", "Misc card", "E-transfer", "Total", "Cashback paid", "Cash counted", "Expected cash", "Variance", "Variance status", "Close reference"]);
  });

  it("a close whose cash sales nobody entered: blank in the file (the screen says not entered), and a negative cash figure stays a number", async () => {
    const one = await owner.one<{ sales_id: string; date: string }>("select sales_id, date::text as date from ops.sales where company = 'cstore' order by seq limit 1");
    await owner.query("update ops.sales set cash_sales = null where sales_id = $1", [one.sales_id]);
    const other = await owner.one<{ sales_id: string; date: string }>("select sales_id, date::text as date from ops.sales where company = 'cstore' order by seq desc limit 1");
    await owner.query("update ops.sales set cash_sales = -12.5 where sales_id = $1", [other.sales_id]);
    const rows = await file(ADMIN, { file: "sales", from: one.date, to: other.date, business: "cstore" });
    expect((rows.find((r) => r["Close reference"] === one.sales_id) as Record<string, string>)["Cash sales"]).toBe("");
    expect((rows.find((r) => r["Close reference"] === other.sales_id) as Record<string, string>)["Cash sales"]).toBe("-12.50");
    const screen = await ok("rpcGetSalesDashboard", [T[ADMIN], { startDate: one.date, endDate: other.date, company: "cstore", page: 1, pageSize: 1000 }]);
    expect(sum(rows, "Total")).toBe(cents(screen.totals.total));
  });
});

// ── Audit and headers ──────────────────────────────────────

describe("every export is audited, never its contents; the headers", () => {
  it("the ticket and the download: who, which file, the range, the business, the rows", async () => {
    const t = await ok("rpcStartExport", [T[MANAGER], { file: "books", business: "cstore", ...NOV, withVoided: true }]);
    const res = await download("books", t.ticket, MANAGER);
    const rows = parseCsv(await bodyText(res)).length - 1;
    const a = await owner.query<any>(`select actor_id, action, target_type, target_id, "before", "after", details from ops.audit_log where target_id = $1 order by seq`, [hashOf(t.ticket)]);
    expect(a.map((x: any) => [x.actor_id, x.action, x.target_type, x.before, x.details])).toEqual([
      [MANAGER, "export.ticket", "export", null, null],
      [MANAGER, "export.download", "export", null, null],
    ]);
    for (const x of a) expect(JSON.parse(x.after)).toEqual({ file: "books", from: "2026-11-01", to: "2026-11-30", business: "cstore", withVoided: true, rows });
    // Never the contents: no supplier, amount or reference of the file, and never the ticket itself.
    const all = await owner.query<any>(`select "after" from ops.audit_log where action like 'export.%'`);
    const text = JSON.stringify(all);
    for (const leak of ["Fictional Grocer", "=cmd", "113.00", R["plain"] as string, t.ticket]) expect(text).not.toContain(leak);
    const pay = await ok("rpcStartExport", [T[ADMIN], { file: "pay", ...NOV }]);
    await download("pay", pay.ticket, ADMIN);
    const p = await owner.one<any>(`select actor_id, "after" from ops.audit_log where action = 'export.download' and target_id = $1`, [hashOf(pay.ticket)]);
    expect([p.actor_id, JSON.parse(p.after)]).toEqual([ADMIN, { file: "pay", from: "2026-11-01", to: "2026-11-30", business: null, rows: pay.rows }]);
  });

  it("an attachment with a plain name, never cached, nosniff, and the security headers every answer carries", async () => {
    const t = await ok("rpcStartExport", [T[ADMIN], { file: "sales", ...NOV, business: "vape" }]);
    const res = await download("sales", t.ticket, ADMIN);
    expect(Object.fromEntries([...res.headers].filter(([k]) => k !== "content-length"))).toEqual({
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="sales-vape-2026-11-01-2026-11-30.csv"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy": "frame-ancestors 'none'",
    });
    expect(Number(res.headers.get("content-length"))).toBe((await res.arrayBuffer()).byteLength);
  });
});
