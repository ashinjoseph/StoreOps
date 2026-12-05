// Card R2: four holes from the review of Dec 5 (docs/plans/2026-12-review-before-real-data.md, A2, A3, A4
// with A12). Each through the REAL router (the merged contract, the registry's handlers, a real session)
// against a real database, and the report pages through the Worker's own fetch. Invented people only.
// (A8, a copy of an invoice on the books, is in receipt-revisions.test.ts, beside the updated invoices.)
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { viewerCanSeePay } from "../src/auth/roles";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import worker from "../src/index";
import { Config } from "../src/lib/config";
import * as reportLink from "../src/modules/report-link";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

// Friday 20 November 2026, 10:30 Toronto.
const NOW = new Date("2026-11-20T15:30:00Z");
const STAFF: Array<[string, string, string, boolean]> = [
  ["S_001", "Ada Quill", "admin", true],
  ["S_002", "Bram Hale", "manager", true],
  ["S_003", "Cleo Marsh", "employee", true],
  ["S_004", "Dara Vance", "payroll_admin", true],
  ["S_005", "Eli Stone", "employee", true],
  ["S_006", "Fay Ortega", "manager", true],
  ["S_007", "Gus Inactive", "employee", false],
];
const T: Record<string, string> = {};

const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
type Answer = { ok: boolean; result?: any; error?: { message: string } };
async function rpc(name: string, args: unknown[], origin = "https://ops.example.test"): Promise<Answer> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => NOW, log: () => undefined });
  const res = await router(new Request(`${origin}/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as Answer;
}
async function ok(name: string, args: unknown[], origin?: string): Promise<any> {
  const r = await rpc(name, args, origin);
  if (!r.ok) throw new Error(`${name}: ${r.error?.message}`);
  return r.result;
}
const count = async (t: string) => (await owner.one<{ n: number }>(`select count(*)::int as n from ops.${t}`)).n;

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
});
afterAll(async () => {
  await db?.close();
  await owner?.close();
  await testDb?.drop();
});

beforeEach(async () => {
  for (const t of ["audit_log", "cash_handover_items", "cash_handovers", "payment_items", "payments", "sales", "till_sessions", "attendance", "sessions", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const [id, name, role, active] of STAFF) {
    await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,$4,$5,'cstore,vape')", [id, name, 17 + Number(id.slice(-1)), active, role]);
  }
  await owner.query("insert into ops.config (key, value) values ('cash_manager_staff_id', 'S_002')");
  for (const [id, , , active] of STAFF) if (active) T[id] = (await createSession(db, id, Config.fromRows([]), NOW)).token;
});

/** A closed till that sent `removed` out of the drawer with `staffId`. */
async function closed(id: string, staffId: string, date: string, removed: number): Promise<void> {
  const att = `A_${date.replace(/-/g, "")}_${staffId}`;
  await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ($1, $2, $3, 'worked') on conflict do nothing", [att, staffId, date]);
  await owner.query(
    `insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time, cash_removed_at_close)
     values ($1, $2, $3, 'cstore', $4, 'closed', $5, $6, $7)`,
    [id, att, staffId, date, `${date}T14:00:00Z`, `${date}T22:00:00Z`, removed],
  );
}

// ── Part A: nobody hands cash to themselves (A2) ────────────

describe("A2: a handover to oneself is refused", () => {
  const SELF = "You cannot hand cash to yourself: choose who is taking it.";

  it("a cashier naming themselves as the receiver is refused in words, and nothing is written", async () => {
    await closed("CS1", "S_003", "2026-11-18", 300);
    const r = await rpc("rpcRecordCashHandover", [T["S_003"], { toStaffId: "S_003", amount: 50, notes: "to self" }]);
    expect(r).toEqual({ ok: false, error: expect.objectContaining({ message: SELF }) });
    expect(await count("cash_handovers")).toBe(0);
    expect(await count("cash_handover_items")).toBe(0);
    expect((await ok("rpcGetCashOutstandingFor", [T["S_003"], "S_003"])).totalOutstanding).toBe(300);
  });

  it("the cash manager handing over their own cash with no receiver named (it would default to themselves) is refused", async () => {
    await closed("CS2", "S_002", "2026-11-18", 120);
    const r = await rpc("rpcRecordCashHandover", [T["S_002"], { amount: 120 }]);
    expect(r.error?.message).toBe(SELF);
    expect(await count("cash_handovers")).toBe(0);
  });

  it("an admin recording on someone's behalf with the same giver and receiver is refused the same way (the cash manager, not a party, is refused as before)", async () => {
    await closed("CS3", "S_005", "2026-11-18", 80);
    expect((await rpc("rpcRecordCashHandover", [T["S_001"], { fromStaffId: "S_005", toStaffId: "S_005", amount: 80 }])).error?.message).toBe(SELF);
    expect((await rpc("rpcRecordCashHandover", [T["S_002"], { fromStaffId: "S_005", toStaffId: "S_005", amount: 80 }])).error?.message).toBe("Only Eli Stone, the cash manager, or an admin can record this handover");
    expect(await count("cash_handovers")).toBe(0);
  });

  it("handing to any other active person is still allowed (the cash manager, a colleague, the admin)", async () => {
    await closed("CS4", "S_003", "2026-11-18", 300);
    await ok("rpcRecordCashHandover", [T["S_003"], { amount: 100, notes: "part" }]);
    await ok("rpcRecordCashHandover", [T["S_003"], { toStaffId: "S_005", amount: 100, notes: "part" }]);
    await ok("rpcRecordCashHandover", [T["S_001"], { fromStaffId: "S_003", toStaffId: "S_001", amount: 100 }]);
    expect((await owner.query<{ to_staff_id: string }>("select to_staff_id from ops.cash_handovers order by seq")).map((r) => r.to_staff_id)).toEqual(["S_002", "S_005", "S_001"]);
  });

  it("a row the old app wrote with giver = receiver is left alone and reads as it always did: its cash counts as handed over (held by nobody) until it is voided", async () => {
    await closed("CS5", "S_003", "2026-11-10", 200);
    await owner.query(
      `insert into ops.cash_handovers (handover_id, from_staff_id, to_staff_id, amount, handed_on, recorded_by, recorded_at, method, status)
       values ('H_OLDSELF', 'S_003', 'S_003', 200, '2026-11-10', 'S_003', '2026-11-10T23:00:00Z', 'cash', 'recorded')`,
    );
    await owner.query("insert into ops.cash_handover_items (item_id, handover_id, session_id, amount) values ('CI_OLDSELF', 'H_OLDSELF', 'CS5', 200)");
    // Cleo holds nothing; the roster shows nobody holding that $200.
    expect((await ok("rpcGetCashOutstandingFor", [T["S_003"], "S_003"])).totalOutstanding).toBe(0);
    const position = await ok("rpcGetCashPosition", [T["S_001"]]);
    expect(position.holders).toEqual([]);
    // It is in the ledger as it was, both sides named.
    const h = (await ok("rpcGetCashHandoverHistory", [T["S_001"], 10, null])).handovers;
    expect(h).toEqual([expect.objectContaining({ handoverId: "H_OLDSELF", fromStaffId: "S_003", toStaffId: "S_003", fromName: "Cleo Marsh", toName: "Cleo Marsh", amount: 200, status: "recorded" })]);
    // Voiding it puts the cash back in Cleo's hands, where the owner can then see it.
    await ok("rpcVoidCashHandover", [T["S_001"], "H_OLDSELF"]);
    expect((await ok("rpcGetCashOutstandingFor", [T["S_003"], "S_003"])).totalOutstanding).toBe(200);
    expect(await owner.one("select from_staff_id, to_staff_id, status from ops.cash_handovers where handover_id = 'H_OLDSELF'")).toEqual({ from_staff_id: "S_003", to_staff_id: "S_003", status: "voided" });
  });
});

// ── Part B: a manager does not see everyone's pay (A3) ──────

describe("A3: pay is seen by an admin or payroll admin only", () => {
  beforeEach(async () => {
    await owner.query(
      `insert into ops.payments (payment_id, staff_id, paid_on, total_amount, method, recorded_by) values
         ('P_A', 'S_003', '2026-11-13', 410.25, 'cash', 'S_001'),
         ('P_B', 'S_002', '2026-11-13', 655.50, 'bank', 'S_001'),
         ('P_C', 'S_005', '2026-11-14', 390.00, 'cash', 'S_004'),
         ('P_D', 'S_006', '2026-11-14', 512.00, 'cash', 'S_004')`,
    );
  });
  const ids = (list: Array<{ paymentId: string }>) => list.map((p) => p.paymentId).sort();

  it("viewerCanSeePay: admin and payroll admin only; a manager, an employee, or nobody, no", () => {
    expect(["admin", "payroll_admin", "manager", "employee"].map((role) => viewerCanSeePay({ role } as never))).toEqual([true, true, false, false]);
    expect(viewerCanSeePay(null)).toBe(false);
    expect(viewerCanSeePay(undefined)).toBe(false);
  });

  it("rpcGetPaymentHistory: an admin and a payroll admin see everyone's; a manager and an employee only their own, whatever they ask for", async () => {
    for (const who of ["S_001", "S_004"]) expect(ids(await ok("rpcGetPaymentHistory", [T[who], 25])), who).toEqual(["P_A", "P_B", "P_C", "P_D"]);
    expect(ids(await ok("rpcGetPaymentHistory", [T["S_002"], 25]))).toEqual(["P_B"]);
    expect(ids(await ok("rpcGetPaymentHistory", [T["S_002"], 25, "S_003"]))).toEqual(["P_B"]);
    expect(ids(await ok("rpcGetPaymentHistory", [T["S_006"]]))).toEqual(["P_D"]);
    expect(ids(await ok("rpcGetPaymentHistory", [T["S_003"], 25, "S_002"]))).toEqual(["P_A"]);
    expect(await ok("rpcGetPaymentHistory", [T["S_002"], 25])).toEqual([expect.objectContaining({ staffId: "S_002", staffName: "Bram Hale", totalAmount: 655.5 })]);
  });

  it("the payroll calls stay admin and payroll admin only (a manager and an employee are refused)", async () => {
    for (const name of ["rpcGetPayrollOverview", "rpcGetOwedSummary"]) {
      for (const who of ["S_002", "S_003"]) expect((await rpc(name, [T[who], "S_003"])).error?.message, `${name} ${who}`).toMatch(/FORBIDDEN/);
      for (const who of ["S_001", "S_004"]) expect((await rpc(name, [T[who], "S_003"])).ok, `${name} ${who}`).toBe(true);
    }
    expect((await rpc("rpcGetAllStaff", [T["S_002"]])).error?.message).toMatch(/FORBIDDEN/);
    expect((await ok("rpcGetMyOwedSummary", [T["S_002"]])).staffId).toBe("S_002");
  });

  it("a schedule answer carries the day's rate only to an admin or payroll admin, or to the person whose day it is", async () => {
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status, scheduled_start, scheduled_end, rate_at_attendance, hours_worked) values ('A_20261125_S_003', 'S_003', '2026-11-25', 'scheduled', '09:00', '17:00', 21.75, 0)");
    const asManager = await ok("rpcScheduleShift", [T["S_002"], { staffId: "S_003", date: "2026-11-25", scheduledStart: "10:00", scheduledEnd: "18:00" }]);
    expect(asManager).not.toHaveProperty("rateAtAttendance");
    expect(asManager).toMatchObject({ staffId: "S_003", scheduledStart: "10:00" });
    const asAdmin = await ok("rpcScheduleShift", [T["S_001"], { staffId: "S_003", date: "2026-11-25", scheduledStart: "11:00", scheduledEnd: "18:00" }]);
    expect(asAdmin.rateAtAttendance).toBe(21.75);
    const own = await ok("rpcScheduleShift", [T["S_002"], { staffId: "S_002", date: "2026-11-26", scheduledStart: "09:00", scheduledEnd: "17:00" }]);
    expect(own).toHaveProperty("rateAtAttendance");
    const cancelled = await ok("rpcCancelScheduledShift", [T["S_002"], "A_20261125_S_003", "Sick"]);
    expect(cancelled).not.toHaveProperty("rateAtAttendance");
  });

  it("cash handovers are not pay: a manager who is the cash manager still sees everyone's", async () => {
    await closed("CS9", "S_003", "2026-11-18", 75);
    expect((await ok("rpcGetCashPosition", [T["S_002"]])).holders).toEqual([expect.objectContaining({ staffId: "S_003", total: 75 })]);
  });
});

// ── Part C: the report pages need the right link (A4 with A12) ──

describe("A4: the report pages answer only the link with the secret", () => {
  const ASSETS = { fetch: async () => new Response("<!doctype html><p>the app</p>", { headers: { "content-type": "text/html; charset=utf-8" } }) };
  const page = (path: string, method = "GET") => worker.fetch(new Request(`https://ops.example.test${path}`, { method }), { ASSETS, OPS_DB_APP_URL: testDb.appUrl });
  const CLOSED = "This report link is not valid any more. Ask the owner for the new one.";
  const makeLink = (who = "S_001", origin?: string) => rpc("rpcMakeReportLink", [T[who]], origin);
  const kOf = (link: string) => new URL(link).searchParams.get("k") as string;

  async function closedPage(res: Response): Promise<void> {
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toContain(CLOSED);
    expect(html).not.toMatch(/<script|__DATA__|Scarbro|YV Vape|cstore|Bram|Cleo|holders|\$\d/i);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  }

  it("with no secret set (closed by default): no k, any k, and the year of sales are all the same closed page", async () => {
    for (const path of ["/?v=recon", "/?v=sales&days=365", "/?v=sales&k=", "/?v=recon&k=anything", `/?v=sales&k=${"A".repeat(43)}`]) await closedPage(await page(path));
    expect((await page("/?v=recon", "HEAD")).status).toBe(404);
  });

  it("an admin makes the link: both links open their page; no k, a wrong k and the OLD k after a new link are closed", async () => {
    await closed("CS7", "S_003", "2026-11-19", 640);
    const first = await ok("rpcMakeReportLink", [T["S_001"]]);
    expect(first.sales).toMatch(/^https:\/\/ops\.example\.test\/\?v=sales&k=[A-Za-z0-9_-]{43}$/);
    expect(first.recon).toBe(first.sales.replace("v=sales", "v=recon"));
    for (const link of [first.recon, first.sales]) {
      const res = await page(new URL(link).pathname + new URL(link).search);
      expect(res.status, link).toBe(200);
      expect(await res.text()).toMatch(/StoreOps · (7-day report|sales)/);
    }
    expect((await page(`/?v=sales&days=365&k=${kOf(first.sales)}`)).status).toBe(200);
    await closedPage(await page("/?v=recon"));
    await closedPage(await page(`/?v=recon&k=${kOf(first.sales).slice(0, 42)}`));
    await closedPage(await page(`/?v=recon&k=${kOf(first.sales)}x`));
    const second = await ok("rpcMakeReportLink", [T["S_001"]]);
    expect(kOf(second.sales)).not.toBe(kOf(first.sales));
    await closedPage(await page(`/?v=recon&k=${kOf(first.sales)}`));
    await closedPage(await page(`/?v=sales&k=${kOf(first.sales)}`));
    expect((await page(`/?v=recon&k=${kOf(second.sales)}`)).status).toBe(200);
  });

  it("the secret is 32 random bytes in base64url, and each press makes a different one", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) seen.add(kOf((await ok("rpcMakeReportLink", [T["S_001"]])).sales));
    expect(seen.size).toBe(5);
    for (const k of seen) expect(Buffer.from(k, "base64url")).toHaveLength(32);
  });

  it("only an admin may make the link: a manager, a payroll admin and an employee are refused and nothing changes", async () => {
    for (const who of ["S_002", "S_004", "S_003"]) expect((await makeLink(who)).error?.message, who).toMatch(/FORBIDDEN/);
    expect(await owner.maybeOne("select value from ops.config where key = 'public_report_secret'")).toBeNull();
  });

  it("the link is made for this app's own address (the request's origin)", async () => {
    const made = await ok("rpcMakeReportLink", [T["S_001"]], "https://staging.ops.example.test");
    expect(made.sales.startsWith("https://staging.ops.example.test/?v=sales&k=")).toBe(true);
    expect((await owner.one<{ value: string }>("select value from ops.config where key = 'public_report_url'")).value).toBe(made.sales);
    // Plain http only on this machine or a private network (the Wi-Fi staging); never a public http address.
    expect((await ok("rpcMakeReportLink", [T["S_001"]], "http://192.168.1.23:8787")).recon.startsWith("http://192.168.1.23:8787/?v=recon&k=")).toBe(true);
    expect((await ok("rpcMakeReportLink", [T["S_001"]], "http://localhost:8843")).sales.startsWith("http://localhost:8843/?v=sales&k=")).toBe(true);
    const plain = await rpc("rpcMakeReportLink", [T["S_001"]], "http://ops.example.test");
    expect(plain.error?.message).toBe("A report link is made only for this app's own https address (or this computer or the local network), so no link was made.");
  });

  it("no call that lists or records settings returns the secret: the Settings list, a settings change, the audit log view, the backup line", async () => {
    await owner.query("insert into ops.config (key, value) values ('public_report_url', 'https://script.google.com/macros/s/EXAMPLE/exec')");
    const before = await ok("rpcGetSettings", [T["S_001"]]);
    expect(before.reportLink).toEqual({ secretSet: false, inMessages: false, warning: "The report link in messages is not set for this app: press Make a new report link." });
    const made = await ok("rpcMakeReportLink", [T["S_001"]]);
    const k = kOf(made.sales);
    const answers = [
      await ok("rpcGetSettings", [T["S_001"]]),
      await ok("rpcGetAuditLog", [T["S_001"], {}]),
      await rpc("rpcUpdateSetting", [T["S_001"], { key: "public_report_secret", value: "mine" }]),
      await rpc("rpcUpdateSetting", [T["S_001"], { key: "public_report_url", value: made.sales }]),
      await rpc("rpcUpdateSetting", [T["S_001"], { key: "public_report_url", value: "https://script.google.com/macros/s/EXAMPLE/exec?k=" + k }]),
    ];
    for (const a of answers) expect(JSON.stringify(a)).not.toContain(k);
    const settings = answers[0];
    expect(settings.reportLink).toEqual({ secretSet: true, inMessages: true, warning: null });
    expect(settings.settings.find((s: any) => s.key === "public_report_url").value).toBe("https://ops.example.test/?v=sales&k=•••");
    expect(JSON.stringify(settings)).not.toContain("public_report_secret");
    expect(answers[2].error?.message).toBe("public_report_secret is made by Make a new report link, never typed");
    expect(answers[3].error?.message).toMatch(/made by Make a new report link, not typed/);
    // The audit rows: who and when, never the secret.
    const rows = await owner.query<any>("select actor_id, action, target_id, \"before\", \"after\", details from ops.audit_log where action like 'config.%' order by seq");
    expect(JSON.stringify(rows)).not.toContain(k);
    const made1 = rows.find((r: any) => r.action === "config.report_link");
    expect(made1).toMatchObject({ actor_id: "S_001", target_id: "public_report_url" });
    expect(JSON.parse(made1.after)).toEqual({ value: "https://ops.example.test/?v=sales&k=•••", secretSet: true });
    // Changing the URL by hand afterwards (to blank) records the old value masked.
    await ok("rpcUpdateSetting", [T["S_001"], { key: "public_report_url", value: "" }]);
    const last = (await owner.query<any>("select \"before\" from ops.audit_log where action = 'config.update' order by seq desc limit 1"))[0];
    expect(JSON.parse(last.before)).toEqual({ value: "https://ops.example.test/?v=sales&k=•••" });
    expect((await ok("rpcGetSettings", [T["S_001"]])).reportLink.inMessages).toBe(false);
  });

  it("sameSecret: equal only for the same text; a blank secret matches nothing; not text matches nothing", () => {
    const s = reportLink.newSecret();
    expect(reportLink.sameSecret(s, s)).toBe(true);
    for (const g of ["", s.slice(1), s + "x", s.toUpperCase() === s ? s.toLowerCase() : s.toUpperCase(), null, undefined, 42, "x".repeat(10_000)]) expect(reportLink.sameSecret(g, s)).toBe(false);
    expect(reportLink.sameSecret("", "")).toBe(false);
    expect(reportLink.sameSecret(s, null)).toBe(false);
  });

  it("the page compares k with sameSecret, never with === (the constant-time path is the only one)", () => {
    const src = readFileSync(new URL("../src/public/pages.ts", import.meta.url), "utf8");
    expect(src).toMatch(/reportLink\.sameSecret\(given, reportLink\.currentSecret\(config\)\)/);
    // The only other comparisons of `given` are with null and "" (no k at all): never with a secret.
    expect(src.match(/given\s*[!=]==?\s*[^\s|&)]+|[^\s|&(]+\s*[!=]==?\s*given\b/g)).toEqual(["given === null", 'given === ""']);
    const mod = readFileSync(new URL("../src/modules/report-link.ts", import.meta.url), "utf8");
    // sameSecret walks every byte of the secret and never returns inside the loop.
    const body = /export function sameSecret[\s\S]*?\n}\n/.exec(mod)?.[0] ?? "";
    expect(body).toMatch(/for \(let i = 0; i < b\.length; i\+\+\)/);
    const loop = /for \(let i = 0; i < b\.length; i\+\+\)[^\n]*/.exec(body)?.[0] ?? "";
    expect(loop).toMatch(/diff \|=/);
    expect(loop).not.toMatch(/return|break/);
    expect(body.match(/return/g)).toHaveLength(2); // the guard before the loop, and diff === 0 after it
  });
});
