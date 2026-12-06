// Reconcile tells each cashier's result, by the close's own thresholds (card S1; the review of Dec 5, item B1;
// ADR-0041). Two cashiers on one till were added together (a $12.40 shortage and a $15.00 overage read
// "+$2.60"); the same variance was "minor" at the close and "investigate" in reconcile; the no-login page
// listed every re-run of a day; Clover off described vape's credit and debit as "single total".
//
// Against a real database, through the REAL router (the merged contract, real sign-ins), with invented people
// and figures, a clock the test moves and a fake Meta that records what was sent (no network). The old app
// answers differently on purpose: the parity run declares it once (ops/parity/reconcile-cashiers.ts).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config, loadConfig } from "../src/lib/config";
import * as pr from "../src/modules/public-report";
import * as reconcile from "../src/modules/reconcile";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

// Saturday 12 September 2026; Toronto is UTC-4.
const DAY = "2026-09-12";
const NEXT = "2026-09-13";
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00-04:00`);
const META_URL = "https://graph.facebook.com/v21.0/100000000000001/messages";

const STAFF: Array<[string, string, string]> = [
  ["S_001", "Ada Quill", "admin"],
  ["S_002", "Bram Hale", "manager"],
  ["S_003", "Cleo Marsh", "employee"],
  ["S_004", "Dara Vance", "employee"],
];
const CONFIG: Record<string, string> = {
  cstore_default_opening_float: "250",
  vape_default_opening_float: "100",
  lotto_reserve_default: "500",
  variance_ok_threshold: "1",
  variance_minor_threshold: "30",
  card_variance_threshold: "1",
  cash_handling_enabled: "true",
  notifier_enabled: "TRUE",
  whatsapp_api_url: META_URL,
  whatsapp_target_number: "14165550100",
  whatsapp_template_shift_close_cstore: "shift_close_cstore_v1",
  whatsapp_template_shift_close_vape: "shift_close_vape_v1",
};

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

async function reset(): Promise<void> {
  for (const t of ["audit_log", "payment_items", "payments", "cash_handover_items", "cash_handovers", "validation_results", "sales", "till_sessions", "attendance", "sessions", "staff", "config"])
    await owner.query(`delete from ops.${t}`);
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,18,true,$3,'cstore,vape')", s);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  sent.length = 0;
  clock = at("08:00");
}
beforeEach(reset);

// ── The real router, a clock, a fake Meta ──────────────────
let clock = at("08:00");
const sent: { at: Date; body: any }[] = [];
const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url !== META_URL) throw new Error("no network in this test: " + url);
  sent.push({ at: clock, body: JSON.parse(String(init?.body)) });
  return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: "wamid.TEST" }] }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const router = () =>
  createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: { WHATSAPP_API_TOKEN: "test-wa-token" }, now: () => clock, log: () => undefined, fetch: fakeFetch });
async function call(name: string, args: unknown[], when?: Date): Promise<{ ok: boolean; result?: any; error?: { message: string } }> {
  if (when) clock = when;
  const res = await router()(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
}
async function ok(name: string, args: unknown[], when?: Date): Promise<any> {
  const r = await call(name, args, when);
  if (!r.ok) throw new Error(`${name} refused: ${r.error?.message}`);
  return r.result;
}
const tokenOf = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), clock)).token;

const FLOAT: Record<string, number> = { cstore: 250, vape: 100 };
/** One cashier's till: open, then close with `variance` off what was expected; the page's automatic reconcile after the close. */
async function shift(staffId: string, company: "cstore" | "vape", open: string, close: string, variance: number, day = DAY): Promise<{ sessionId: string; varianceStatus: string }> {
  const opened = await ok("rpcOpenShift", [await tokenOf(staffId), { company, openingCount: FLOAT[company] }], at(open, day));
  const sessionId = opened.sessionId ?? opened.session?.sessionId;
  const cash = 300;
  const figures =
    company === "cstore"
      ? { cashSales: cash, cardTotalSales: 200, miscCashSales: 0, physicalCount: Math.round((FLOAT.cstore! + cash + variance) * 100) / 100, lottoCounted: 500 }
      : { cashSales: cash, creditCardSales: 60, debitCardSales: 40, physicalCount: Math.round((FLOAT.vape! + cash + variance) * 100) / 100 };
  const closed = await ok("rpcCloseShift", [await tokenOf(staffId), { sessionId, ...figures }], at(close, day));
  // The page reconciles after every close (fire and forget): an automatic run.
  await ok("rpcReconcileDay", [await tokenOf(staffId), false], at(close.replace(/:(\d\d)$/, (_m, mm) => ":" + String(Number(mm) + 1).padStart(2, "0")), day));
  return { sessionId, varianceStatus: closed.varianceStatus };
}

const reconcileMessages = () => sent.filter((s) => s.body.type === "text" ? /Shift Reconciliation/.test(s.body.text.body) : /^shift_close/.test(s.body.template?.name ?? ""));
const params = (s: { body: any }): string[] => s.body.template.components[0].parameters.map((p: { text: string }) => p.text);
const auditText = async (action: string) => (await db.query<{ details: string }>("select details from ops.audit_log where action = $1 order by seq", [action])).map((r) => r.details);

describe("two cashiers on one till: one short $12.40, one over $15.00", () => {
  async function theDay() {
    const cleo = await shift("S_003", "cstore", "08:00", "13:00", -12.4);
    const dara = await shift("S_004", "cstore", "13:05", "20:00", 15);
    // An admin presses "Reconcile today".
    const answer = await ok("rpcReconcileDay", [await tokenOf("S_001"), true], at("20:10"));
    return { cleo, dara, answer };
  }

  it("the close calls each minor; reconcile's answer names both, each minor, and the till is minor (never a +$2.60 that hides the shortage)", async () => {
    const { cleo, dara, answer } = await theDay();
    expect([cleo.varianceStatus, dara.varianceStatus]).toEqual(["minor", "minor"]);
    expect(answer.merchants).toHaveLength(1);
    const m = answer.merchants[0];
    expect(m.cashVariance).toBe(2.6); // the net is still there, and said to be the net
    expect(m.status).toBe("minor");
    expect(m.cashiers.map((c: any) => [c.name, c.company, c.cashVariance, c.status])).toEqual([
      ["Cleo Marsh", "cstore", -12.4, "minor"],
      ["Dara Vance", "cstore", 15, "minor"],
    ]);
  });

  it("the stored result: one row for the till with the net and the worst status; the Reconcile screen's answer carries each cashier", async () => {
    await theDay();
    const rows = await db.query<{ status: string; cash_variance: string; mode: string; session_ids: string }>("select status, cash_variance::text, mode, session_ids from ops.validation_results order by seq");
    // Each close's automatic run, then the manual run of the whole day.
    expect(rows.map((r) => [r.mode, r.status, r.cash_variance])).toEqual([
      ["auto", "minor", "-12.40"],
      ["auto", "minor", "15.00"],
      ["manual", "minor", "2.60"],
    ]);
    const screen = await ok("rpcGetReconciliation", [await tokenOf("S_001"), 10], at("20:15"));
    expect(screen[0].status).toBe("minor");
    expect(screen[0].cashVariance).toBe(2.6);
    expect(screen[0].cashiers.map((c: any) => [c.name, c.cashVariance, c.status])).toEqual([
      ["Cleo Marsh", -12.4, "minor"],
      ["Dara Vance", 15, "minor"],
    ]);
    // A manager sees the screen too (the roles are as before).
    expect((await call("rpcGetReconciliation", [await tokenOf("S_002"), 10])).ok).toBe(true);
  });

  it("the WhatsApp message: the cstore template keeps its 11 parameters; the cash one names each cashier; the verdict says minor", async () => {
    await theDay();
    const msgs = reconcileMessages();
    expect(msgs).toHaveLength(3); // two automatic runs, one manual
    for (const s of msgs) {
      expect(s.body.template.name).toBe("shift_close_cstore_v1");
      expect(params(s)).toHaveLength(11);
    }
    const p = params(msgs[2]!);
    if (process.env["S1_PRINT"]) console.log("NEW {{6}}: " + p[5] + "\nNEW {{11}}: " + p[10]);
    expect(p[5]).toBe("$1100.00 / $1102.60 (net var +$2.60 of 2 cashiers) ⚠️ · Cleo Marsh -$12.40 minor · Dara Vance +$15.00 minor");
    expect(p[10]).toBe("⚠️ cash off for 2 of 2 cashiers (minor)");
    // Each automatic run had one cashier: the line as before, and its verdict says minor.
    expect(params(msgs[0]!)[5]).toBe("$550.00 / $537.60 (var -$12.40) ⚠️");
    expect(params(msgs[0]!)[10]).toBe("⚠️ cash short $12.40 (minor)");
    // The plain text (the fallback body, and the audit row) lists each cashier under the net.
    const text = (await auditText("reconcile.day"))[2]!;
    if (process.env["S1_PRINT"]) console.log("NEW TEXT: " + text);
    expect(text).toContain("$1100.00 / $1102.60   net var +$2.60 of 2 cashiers | ↳ Cleo Marsh   var -$12.40   minor | ↳ Dara Vance   var +$15.00   minor");
    expect(text).toContain("*⚠️ cash off for 2 of 2 cashiers (minor)*");
  });

  it("the no-login 7-day page: the day's latest result once, minor, the net of 2 cashiers with each one's figure, run again at 20:10", async () => {
    await theDay();
    const config = await loadConfig(db);
    const page = (await pr.build(db, 7, { config, now: at("21:00") })) as any;
    const rows = page.reconcile.rows.filter((r: any) => r.dateStr === DAY);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ companies: "cstore", status: "minor", cashVar: 2.6, cashierCount: 2, cashierVars: [-12.4, 15], rerunAt: "20:10" });
    expect(page.reconcile.flagged).toBe(1);
    // No names on the no-login page's reconcile rows.
    expect(JSON.stringify(page.reconcile)).not.toMatch(/Cleo|Dara/);
    // The earlier results stay in the database.
    expect(Number((await db.one<{ n: string }>("select count(*) as n from ops.validation_results where business_date = $1", [DAY])).n)).toBe(3);
  });
});

describe("the worst cashier decides, never the net", () => {
  it("$40.00 short and $38.00 over: a net of -$2.00 (minor) is investigate, because one cashier is", async () => {
    await shift("S_003", "cstore", "08:00", "13:00", -40);
    await shift("S_004", "cstore", "13:05", "20:00", 38);
    const answer = await ok("rpcReconcileDay", [await tokenOf("S_001"), true], at("20:10"));
    expect(answer.merchants[0].cashVariance).toBe(-2);
    expect(answer.merchants[0].status).toBe("investigate");
    expect(params(reconcileMessages()[2]!)[10]).toBe("⚠️ cash off for 2 of 2 cashiers");
  });
});

describe("one threshold rule: the close and reconcile agree at every edge", () => {
  // Expected 400 (float 100 + cash 300); variance_ok_threshold 1, variance_minor_threshold 30.
  const EDGES: Array<[number, string]> = [
    [0, "OK"],
    [1, "OK"],
    [-1, "OK"],
    [1.01, "minor"],
    [-2, "minor"],
    [30, "minor"],
    [-30, "minor"],
    [30.01, "investigate"],
    [-40, "investigate"],
  ];
  for (const [v, want] of EDGES) {
    it(`a variance of ${v}: ${want} at the close, in the stored result, the answer and the message`, async () => {
      const { varianceStatus } = await shift("S_004", "vape", "09:00", "17:00", v);
      expect(varianceStatus).toBe(want);
      const row = await db.one<{ status: string }>("select status from ops.validation_results");
      expect(row.status).toBe(want);
      const msg = reconcileMessages()[0]!;
      expect(params(msg)).toHaveLength(12); // the vape template's count, unchanged
      const verdict = params(msg)[11]!;
      if (want === "OK") expect(verdict).toBe("✅ Cash matched");
      else expect(verdict).toBe("⚠️ cash " + (v < 0 ? "short" : "over") + " $" + Math.abs(v).toFixed(2) + (want === "minor" ? " (minor)" : ""));
      const answer = await ok("rpcReconcileDay", [await tokenOf("S_001"), true], at("17:30"));
      expect(answer.merchants[0].status).toBe(want);
      expect(answer.merchants[0].cashiers.map((c: any) => c.status)).toEqual([want]);
    });
  }
  it("a different minor threshold moves both together", async () => {
    await owner.query("update ops.config set value = '10' where key = 'variance_minor_threshold'");
    const { varianceStatus } = await shift("S_004", "vape", "09:00", "17:00", -12.4);
    expect(varianceStatus).toBe("investigate");
    expect((await db.one<{ status: string }>("select status from ops.validation_results")).status).toBe("investigate");
  });
});

describe("a day run again: the no-login page shows its latest result once", () => {
  it("two re-runs of a past day: three rows kept, one shown, 'run again at' its day and time", async () => {
    await shift("S_003", "cstore", "08:00", "16:00", -12.4);
    const admin = await tokenOf("S_001");
    await ok("rpcReconcilePastDay", [admin, { date: DAY, reason: "Till count corrected" }], at("09:00", NEXT));
    await ok("rpcReconcilePastDay", [admin, { date: DAY, reason: "Checked again" }], at("09:30", NEXT));
    expect(Number((await db.one<{ n: string }>("select count(*) as n from ops.validation_results where business_date = $1", [DAY])).n)).toBe(3);
    const config = await loadConfig(db);
    const page = (await pr.build(db, 7, { config, now: at("10:00", NEXT) })) as any;
    const rows = page.reconcile.rows.filter((r: any) => r.dateStr === DAY);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "minor", cashVar: -12.4, cashierCount: 1, rerunAt: "2026-09-13 09:30" });
    expect(rows[0].cashierVars).toBeUndefined();
    // The Reconcile screen still has every result (it shows the newest with how many it replaced).
    expect((await ok("rpcGetReconciliation", [admin, 10])).filter((r: any) => r.businessDate === DAY)).toHaveLength(3);
  });

  it("two tills on one day are two results, neither replacing the other", async () => {
    await shift("S_003", "cstore", "08:00", "16:00", 0);
    await shift("S_004", "vape", "09:00", "17:00", 0);
    const config = await loadConfig(db);
    const page = (await pr.build(db, 7, { config, now: at("18:00") })) as any;
    const rows = page.reconcile.rows.filter((r: any) => r.dateStr === DAY);
    // (Rows of one day keep the order the old sort gives them; only which rows are shown is the point here.)
    expect(rows.map((r: any) => [r.companies, r.rerunAt]).sort()).toEqual([
      ["cstore", null],
      ["vape", null],
    ]);
  });
});

describe("vape with Clover off is described as it was entered", () => {
  it("credit and debit, not verified (the split day's own shape); cstore's single total stays 'single total'", async () => {
    await shift("S_004", "vape", "09:00", "17:00", 0);
    await shift("S_003", "cstore", "08:00", "18:00", 0);
    const [vapeText, cstoreText] = await auditText("reconcile.day");
    expect(vapeText).toContain("💳 *Cards*  $100.00   (credit $60.00 · debit $40.00, not verified)");
    expect(vapeText).not.toContain("single total");
    expect(cstoreText).toContain("💳 *Cards*  $200.00   (single total, not verified)");
    // The cstore template's card parameter says the same of a split cstore day (the shape is the day's).
    const m = reconcile.reconParams(Config.fromRows([]), at("12:00"), { companies: ["cstore"], cardSplit: true, cashierCredit: 120, cashierDebit: 80, cashierCard: 200, cashSales: 300, cashCounted: 550, cashVariance: 0 }, "cards_unverified");
    expect(m).toHaveLength(11);
    expect(m[9]).toBe("$200.00 — credit $120.00 · debit $80.00, not independently verified");
  });
});

describe("the cash parameter keeps within its length by rule, never cutting a figure", () => {
  const line = (n: number, name: (i: number) => string, v: (i: number) => number) =>
    reconcile.cashParam(Config.fromRows([{ key: "variance_ok_threshold", value: "1" }, { key: "variance_minor_threshold", value: "30" }]), {
      cashCounted: 1000,
      cashVariance: 0,
      cashiers: Array.from({ length: n }, (_, i) => ({ sessionId: "S" + i, staffId: "S_" + i, name: name(i), company: "cstore", cashCounted: 100, cashVariance: v(i), status: Math.abs(v(i)) <= 1 ? ("OK" as const) : Math.abs(v(i)) <= 30 ? ("minor" as const) : ("investigate" as const) })),
    });
  it("short enough: every full name", () => {
    expect(line(2, (i) => ["Cleo Marsh", "Dara Vance"][i]!, (i) => [-12.4, 15][i]!)).toBe("$1000.00 / $1000.00 (net var +$0.00 of 2 cashiers) ⚠️ · Cleo Marsh -$12.40 minor · Dara Vance +$15.00 minor");
  });
  it("too long: first names, then the ones off listed worst first and the rest counted; every figure whole", () => {
    const long = line(9, (i) => "Alexandria-Rose Pemberton-Whitfield " + i, (i) => (i === 4 ? -45.5 : i % 2 ? 2.25 : 0));
    expect(long.length).toBeLessThanOrEqual(reconcile.CASH_PARAM_MAX);
    expect(long.startsWith("$1000.00 / $1000.00 (net var +$0.00 of 9 cashiers) ⚠️ · Alexandria-Rose -$45.50 investigate")).toBe(true);
    expect(long).toMatch(/ OK$/);
    for (const part of long.split(" · ").slice(1)) expect(part).toMatch(/^(\S+ [+-]\$\d[\d,]*\.\d\d (OK|minor|investigate)|\+\d+ more off|\d+ OK)$/);
  });
});
