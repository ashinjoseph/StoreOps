// Card R7 (ADR-0039): every write RPC still works AS ops_app once migration 0022 has narrowed its UPDATE.
//
// The router is the real one (createRpcRouter with the registry's handlers and both contracts), its
// connection is ops_app's (db.appUrl), the data is the fictional store (the fixture the parity harness
// loads), and people sign in with the real rpcLogin. One accepting call per write RPC, in an order that
// walks a store's week: schedule, open, close, correct, pay, undo, commission, handovers, settings, staff.
//
// The list of RPCs comes from the contracts (ops/contracts/rpc.json, the ported ones, and rpc-ops.json):
// every one with a handler must be named below as a WRITE (a call in this run), a READ (it writes no ops
// table a person changes), or COVERED (a write that touches only tables whose grants migration 0022 did
// not change, with the suite that calls it as ops_app). A new RPC that is none of these fails the test
// with its name, so a new write cannot be forgotten.
//
// Each call is watched: a statement trigger (installed as the owner, in this test's own database only)
// records every table a statement inserted into, updated or deleted from. A WRITE step must write
// something, and at the end every table 0022 narrowed that the code updates must have been UPDATEd.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { connect, type Db } from "../src/db/client";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";
import { loadFixture } from "./helpers/fixture";

const PEPPER = "r7-test-pepper-not-a-secret";
const ENV = { PIN_PEPPER: PEPPER };

const rpcJson = JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")) as { rpcs: Array<{ name: string; migrate?: boolean }> };
const opsJson = JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")) as { rpcs: Array<{ name: string }> };
const contract = parseRpcContract(mergeOpsContract(rpcJson, opsJson));

/** Writes no table a person changes (a read may renew the caller's own session: that is the router's, not the RPC's). */
const READ = new Set([
  "rpcGetActiveStaffForLogin", "rpcGetMe", "rpcGetBootstrap", "rpcGetStaffDirectory", "rpcGetMyOwedSummary", "rpcGetMyShiftState",
  "rpcCheckWhatsApp", "rpcGetWeekSchedule", "rpcGetPayrollOverview", "rpcGetOwedSummary", "rpcGetProposedBonuses", "rpcGetSalesDashboard",
  "rpcGetReconciliation", "rpcGetCashPosition", "rpcGetCashOutstandingFor", "rpcGetCashHandoverHistory", "rpcGetPaymentHistory",
  "rpcGetCommissionRuns", "rpcGetCommissionRules", "rpcPreviewCommissionRecalc", "rpcGetCommissionWeekMarks", "rpcGetAllStaff", "rpcGetSettings", "rpcGetAttendanceDay", "rpcGetStaffAdmin",
  "rpcPreviewRateChange", "rpcGetTillCorrection", "rpcGetOpenTillsToClose", "rpcGetAssistantKeys", "rpcPreviewMissedShift", "rpcGetAuditLog", "rpcGetStaffChangeLog",
  "rpcGetCommissionRunPaused", "rpcGetReceiptInbox", "rpcGetBusinesses", "rpcGetSalesByChannel", "rpcGetReceiptDraft", "rpcGetReceiptReview",
  "rpcGetReceiptSuppliers", "rpcGetReceiptBooks", "rpcGetLegacyPurchases", "rpcGetPurchaseSummary", "rpcGetLegacySpellings", "rpcGetPriceFlags", "rpcGetItemCosts",
  // the Shopping Helper
  "rpcSearchBuyProducts", "rpcGetBuyProduct", "rpcGetBuyProductItems",
  "rpcFindItems", "rpcGetReceiptEmails",
  // rpcGetTillLink stamps till_staff_links.last_seen_at (a table 0022 did not change); its suite runs it as ops_app.
  "rpcGetTillLink",
  // card P5-03: the till's own figures for an open vape till, nothing written
  "rpcGetTillClose",
  // the one-tap vape open: the till's open shift, nothing written
  "rpcGetTillOpen",
  // card P5-07: deliveries, read
  "rpcGetDeliveries",
  // per-person access (card B3), read
  "rpcGetAccess", "rpcGetMyAccess",
  // the corrections notice: reads the audit log
  "rpcGetCorrectionNotices",
  // Meta's delivery reports: what became of recent messages
  "rpcGetWhatsAppMessages",
]);

/**
 * Writes whose tables migration 0022 did not touch (receipts, assistants, the till link, the backup's own
 * audit row): each table's grants are its own migration's (0009 to 0021), and these suites call them through
 * the router or the handler on an ops_app connection.
 */
const COVERED: Record<string, string> = {
  // per-person access (card B3): its own tables (0031, 0032), called through the router as ops_app
  // the corrections notice: Seen is one audit row (insert only), through the router as ops_app
  rpcMarkCorrectionsSeen: "test/correction-notices.test.ts",
  rpcSetAccess: "test/access.test.ts", rpcSetAccessLabel: "test/access.test.ts", rpcSaveAccessLabel: "test/access.test.ts",
  rpcCreateAssistantKey: "test/mcp-keys.test.ts", rpcRevokeAssistantKey: "test/mcp-keys.test.ts",
  rpcSetReceiptAside: "test/receipt-inbox.test.ts", rpcSetReceiptBusiness: "test/receipt-inbox.test.ts",
  // Card UI-B1: the long path of a receipt (a reading, a correction, a confirm) in one call, through the router as ops_app.
  rpcQuickPurchase: "test/quick-purchase.test.ts",
  rpcConfirmReading: "test/confirm-reading.test.ts",
  // the Shopping Helper: its own tables only (0027), called as ops_app by test/products.test.ts
  rpcCreateBuyProduct: "test/products.test.ts",
  rpcUpdateBuyProduct: "test/products.test.ts",
  rpcAddBuyProductAlias: "test/products.test.ts",
  rpcRemoveBuyProductAlias: "test/products.test.ts",
  rpcLinkItem: "test/products.test.ts",
  rpcUnlinkItem: "test/products.test.ts",
  rpcDecideProductLink: "test/products.test.ts",
  rpcCheckPrice: "test/products.test.ts",
  rpcSetPriceCheckOutcome: "test/products.test.ts",
  rpcUpdateBusiness: "test/businesses.test.ts", rpcAddBusinessSign: "test/businesses.test.ts", rpcRemoveBusinessSign: "test/businesses.test.ts",
  rpcSetTillStore: "test/till-link.test.ts", rpcLinkTillStaff: "test/till-link.test.ts", rpcUnlinkTillStaff: "test/till-link.test.ts",
  rpcRunBackupNow: "test/backup-run.test.ts",
  // Card P5-03: the vape close from the till, through the router as ops_app (writes its own snapshot table, 0028, and the close's usual rows).
  rpcCloseFromTill: "test/till-close.test.ts",
  rpcOpenFromTill: "test/till-open.test.ts",
  // sending a day's close message again: one audit row, through the router as ops_app
  rpcResendDayMessage: "test/resend-close.test.ts",
  // Card P5-07: deliveries and the driver's run, their own tables (0029), through the router as ops_app.
  rpcRefreshDeliveries: "test/deliveries.test.ts", rpcSetDeliveryEta: "test/deliveries.test.ts", rpcMarkDeliveryOut: "test/deliveries.test.ts", rpcDecideDeliveryPlan: "test/delivery-planning.test.ts", rpcChangeDelivery: "test/deliveries.test.ts",
  rpcMarkDelivered: "test/deliveries.test.ts", rpcMarkDeliveryFailed: "test/deliveries.test.ts",
  // Card R6: cancels and proposes bonuses (bonuses.status and notes, inserts): no grant changed for it.
  rpcRecalculateCommissionWeek: "test/commission-recalc.test.ts",
  rpcEnterReceiptDraft: "test/receipt-drafts.test.ts", rpcSaveReceiptCorrection: "test/receipt-review.test.ts", rpcConfirmReceipt: "test/receipt-review.test.ts",
  rpcVoidReceipt: "test/receipt-review.test.ts", rpcCreateReceiptSupplier: "test/receipt-review.test.ts", rpcUpdateReceiptSupplier: "test/receipt-review.test.ts",
  rpcSetLegacyBusiness: "test/legacy-purchases.test.ts", rpcLinkLegacySupplier: "test/legacy-purchases.test.ts",
  rpcSetPriceFlag: "test/costs.test.ts", rpcJoinItems: "test/costs.test.ts", rpcObserveEarlierReceipts: "test/costs.test.ts",
  rpcAddReceiptCanadianAmount: "test/receipt-kinds.test.ts", rpcSettleReceiptEmail: "test/receipt-emails.test.ts",
  // Card S2: writes one audit_log row (its ticket), a table 0022 did not change; called as ops_app through the Worker.
  rpcStartExport: "test/exports.test.ts",
};

// ── The run ────────────────────────────────────────────────

type Who = "S_001" | "S_002" | "S_003" | "S_004" | "S_005" | null;
interface Step {
  rpc: string;
  as: Who;
  args: (r: Results) => unknown[];
  /** Read what the call needs (as the owner) into the results first. */
  prepare?: (r: Results) => Promise<void>;
  /** Why this call, when the reason is not obvious. */
  note?: string;
}
type Results = Record<string, any>;

let testDb: TestDb;
let owner: Db & { close(): Promise<void> };
const tokens = new Map<string, string>();
const NOW = new Date();
const day = (offset: number): string => new Date(NOW.getTime() + offset * 86400000).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const TODAY = day(0);

const router = createRpcRouter({
  contract,
  handlers,
  openDb: () => connect(testDb.appUrl),
  resolveSession,
  errorPrefixed: ERROR_PREFIXED,
  env: ENV,
  fetch: (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch,
  now: () => new Date(),
  log: () => undefined,
});

async function call(rpc: string, args: unknown[]): Promise<{ ok: boolean; result?: any; error?: { message?: string } }> {
  const res = await router(new Request(`https://r7.test/rpc/${rpc}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message?: string } };
}

const WRITES: Step[] = [
  { rpc: "rpcLogin", as: null, args: () => ["Sam Patel", "5555"] },
  { rpc: "rpcLogout", as: null, args: (r) => [r["rpcLogin"].token] },
  { rpc: "rpcScheduleShift", as: "S_001", args: () => [{ staffId: "S_005", date: day(1), scheduledStart: "09:00", scheduledEnd: "17:00" }] },
  { rpc: "rpcScheduleShift#again", as: "S_001", args: () => [{ staffId: "S_005", date: day(1), scheduledStart: "10:00", scheduledEnd: "18:00" }], note: "the same day again: an UPDATE of the times" },
  { rpc: "rpcCancelScheduledShift", as: "S_001", args: (r) => [r["rpcScheduleShift"].attendanceId, "Not needed"] },
  { rpc: "rpcOpenShift", as: "S_005", args: () => [{ company: "vape", openingCount: 100 }] },
  { rpc: "rpcNotifyShiftOpen", as: "S_005", args: () => ["vape"] },
  { rpc: "rpcCloseShift", as: "S_005", args: (r) => [{ sessionId: sessionOf(r["rpcOpenShift"]), cashSales: 200, creditCard: 50, debitCard: 30, physicalCount: 300 }] },
  { rpc: "rpcCorrectTillSession", as: "S_001", args: (r) => [{ sessionId: sessionOf(r["rpcOpenShift"]), openingFloat: 100, closingCashCounted: 302, cashSales: 201, creditCardSales: 50, debitCardSales: 30, miscCashSales: 0, miscCreditSales: 0, miscDebitSales: 0, notes: "recount", reason: "Recounted the drawer" }] },
  { rpc: "rpcOpenShift#manager", as: "S_002", args: () => [{ company: "vape", openingCount: 100 }] },
  { rpc: "rpcCloseTillFor", as: "S_001", args: (r) => [{ sessionId: sessionOf(r["rpcOpenShift#manager"]), cashSales: 100, creditCard: 40, debitCard: 40, physicalCount: 200, reason: "Closed for the manager" }] },
  { rpc: "rpcEditAttendanceTimes", as: "S_001", args: () => [{ attendanceId: `A_${day(-3).replace(/-/g, "")}_S_003`, actualStart: `${day(-3)}T09:00:00-05:00`, actualEnd: `${day(-3)}T15:00:00-05:00` }] },
  { rpc: "rpcCorrectAttendance", as: "S_001", args: () => [{ staffId: "S_004", date: day(-2), status: "worked", scheduledStart: "09:00", scheduledEnd: "15:00", actualStart: `${day(-2)}T09:00:00-05:00`, actualEnd: `${day(-2)}T14:00:00-05:00`, reason: "Forgot to close the shift" }] },
  { rpc: "rpcAdjustAttendanceHours", as: "S_001", args: () => [`A_${day(-2).replace(/-/g, "")}_S_004`, "scheduled"], note: "the day the correction above gave scheduled hours" },
  { rpc: "rpcPayShifts", as: "S_001", args: () => [{ staffId: "S_003", amount: 20, method: "cash" }] },
  { rpc: "rpcUndoPayment", as: "S_001", args: (r) => [r["rpcPayShifts"].paymentId ?? r["rpcPayShifts"].payment?.paymentId, "Paid the wrong person"] },
  { rpc: "rpcCreateCommissionRule", as: "S_001", args: () => [{ name: "Vape weekly R7", appliesTo: "all_staff", company: "vape", threshold: 10, percentage: 2, effectiveFrom: day(-60) }] },
  { rpc: "rpcUpdateCommissionRule", as: "S_001", args: (r) => [{ ruleId: r["rpcCreateCommissionRule"].ruleId, percentage: 3, notes: "raised" }] },
  { rpc: "rpcRunCommissionEngine", as: "S_001", args: () => [true] },
  { rpc: "rpcCreateBonus", as: "S_001", args: () => [{ staffId: "S_003", type: "bonus", amount: 25, reason: "Stocktake help", date: TODAY }] },
  { rpc: "rpcPayBonus", as: "S_001", args: (r) => [{ bonusId: r["rpcCreateBonus"].bonusId, method: "cash" }] },
  { rpc: "rpcUndoPayment#bonus", as: "S_001", args: (r) => [r["rpcPayBonus"].paymentId ?? r["rpcPayBonus"].payment?.paymentId, "Not yet"] },
  { rpc: "rpcCreateBonus#second", as: "S_001", args: () => [{ staffId: "S_004", type: "tip", amount: 5, reason: "Tip jar", date: TODAY }] },
  { rpc: "rpcCancelBonus", as: "S_001", args: (r) => [r["rpcCreateBonus#second"].bonusId, "Entered twice"] },
  {
    rpc: "rpcApproveBonus",
    as: "S_001",
    prepare: async (r) => {
      // A bonus the engine proposed (the fixture's run, or the run above).
      r["proposed"] = (await owner.one<{ id: string }>("select bonus_id as id from ops.bonuses where status = 'proposed' order by bonus_id limit 1")).id;
    },
    args: (r) => [r["proposed"]],
  },
  { rpc: "rpcRecordCashHandover", as: "S_002", args: () => [{ fromStaffId: "S_005", amount: 10, method: "cash", notes: "Part of the drawer; the rest tomorrow" }] },
  { rpc: "rpcVoidCashHandover", as: "S_002", args: (r) => [r["rpcRecordCashHandover"].handoverId ?? r["rpcRecordCashHandover"].handover?.handoverId ?? r["rpcRecordCashHandover"].handover?.id] },
  { rpc: "rpcReconcileDay", as: "S_001", args: () => [true] },
  { rpc: "rpcReconcilePastDay", as: "S_001", args: () => [{ date: day(-4), reason: "Checking an old day" }] },
  { rpc: "rpcUpdateSetting", as: "S_001", args: () => [{ key: "variance_minor_threshold", value: "25" }] },
  { rpc: "rpcMakeReportLink", as: "S_001", args: () => [] },
  { rpc: "rpcCreateStaff", as: "S_001", args: () => [{ name: "Rowan Vale", role: "employee", companies: ["vape"], pin: "8642" }] },
  {
    rpc: "rpcEnterMissedShift",
    as: "S_001",
    note: "the person just added has no day yet; early, before the fixture's tills open",
    args: (r) => [
      {
        staffId: r["rpcCreateStaff"].record?.staffId ?? r["rpcCreateStaff"].staffId,
        company: "vape",
        date: day(-5),
        startTime: `${day(-5)}T05:00:00-05:00`,
        endTime: `${day(-5)}T06:30:00-05:00`,
        openingFloat: 100,
        closingCashCounted: 200,
        cashSales: 100,
        creditCardSales: 10,
        debitCardSales: 5,
        reason: "Paper record of a lost day",
      },
    ],
  },
  { rpc: "rpcUpdateStaff", as: "S_001", prepare: async (r) => void (r["S_004"] = await staffInput("S_004")), args: (r) => [{ ...r["S_004"], hourlyRate: 18.1, applyRateFrom: day(-6), reason: "Annual raise" }] },
  {
    rpc: "rpcUpdateStaff#off",
    as: "S_001",
    prepare: async (r) => void (r["new"] = await staffInput(r["rpcCreateStaff"].record?.staffId ?? r["rpcCreateStaff"].staffId)),
    args: (r) => [{ ...r["new"], active: false, reason: "Did not start" }],
  },
  { rpc: "rpcSetStaffPin", as: "S_001", args: () => [{ staffId: "S_003", pin: "3434" }] },
  { rpc: "rpcAllowSignIn", as: "S_002", args: () => [{ staffId: "S_003" }] },
];

const sessionOf = (r: any): string => r?.sessionId ?? r?.session?.sessionId ?? r?.record?.sessionId;

/** A person's row as rpcUpdateStaff takes it (every field: the call replaces them all). */
async function staffInput(staffId: string): Promise<Record<string, unknown>> {
  const s = await owner.one<any>("select staff_id, name, hourly_rate, active, role, companies_authorized, email, start_date::text as start_date, notes from ops.staff where staff_id = $1", [staffId]);
  return {
    staffId: s.staff_id,
    name: s.name,
    role: s.role,
    companies: s.companies_authorized ? String(s.companies_authorized).split(",") : [],
    hourlyRate: s.hourly_rate,
    startDate: s.start_date,
    email: s.email,
    notes: s.notes,
    active: s.active,
  };
}

const baseName = (s: string) => s.split("#")[0] as string;
const ported = () => contract.entries.filter((r) => handlers[r.name] !== undefined).map((r) => r.name);

beforeAll(async () => {
  testDb = await createTestDb();
  const loaded = await loadFixture(testDb);
  const app = await connect(testDb.appUrl);
  try {
    for (const [id, code] of [["S_001", "1111"], ["S_002", "2222"], ["S_003", "3333"], ["S_004", "4444"], ["S_005", "5555"]] as const) await setPin(app, id, code, PEPPER);
  } finally {
    await app.close();
  }
  void loaded;
  owner = await connect(testDb.ownerUrl);
  // The watch: every statement's table, in this test's database only (the template is not touched).
  await owner.query(`create table ops.r7_writes (n bigserial, tbl text, op text)`);
  await owner.query(`create function ops.r7_note() returns trigger language plpgsql security definer set search_path = ops as $f$
    begin insert into ops.r7_writes (tbl, op) values (tg_table_name, tg_op); return null; end $f$`);
  await owner.query(`do $d$ declare t text; begin
    for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'ops' and c.relkind = 'r' and c.relname not in ('r7_writes', 'schema_migrations', 'sessions') loop
      execute format('create trigger r7_watch after insert or update or delete on ops.%I for each statement execute function ops.r7_note()', t);
    end loop; end $d$`);
});
afterAll(async () => {
  await owner?.close();
  await testDb?.drop();
});

async function signIn(who: Exclude<Who, null>): Promise<string> {
  const known = tokens.get(who);
  if (known) return known;
  const names: Record<string, [string, string]> = { S_001: ["Priya Nair", "1111"], S_002: ["Daniel Okafor", "2222"], S_003: ["Maya Chen", "3333"], S_004: ["Jordan Reyes", "4444"], S_005: ["Sam Patel", "5555"] };
  const [name, code] = names[who] as [string, string];
  const r = await call("rpcLogin", [name, code]);
  if (!r.ok) throw new Error(`could not sign in ${who}: ${JSON.stringify(r.error)}`);
  tokens.set(who, r.result.token);
  return r.result.token;
}

describe("every RPC of the contracts is accounted for", () => {
  it("each ported RPC is a WRITE called below, a READ, or COVERED by a named suite", () => {
    const writes = new Set(WRITES.map((s) => baseName(s.rpc)));
    const missing = ported().filter((n) => !writes.has(n) && !READ.has(n) && !(n in COVERED));
    expect(missing, "a new RPC: if it writes, add one accepting call to WRITES in test/app-role-writes.test.ts; else add it to READ").toEqual([]);
    const both = ported().filter((n) => [writes.has(n), READ.has(n), n in COVERED].filter(Boolean).length > 1);
    expect(both).toEqual([]);
    for (const n of [...READ, ...Object.keys(COVERED), ...writes]) expect(contract.entries.some((r) => r.name === n), `${n} is not in the contracts`).toBe(true);
  });
  it("each COVERED suite exists, calls the RPC and connects as ops_app", () => {
    for (const [rpc, file] of Object.entries(COVERED)) {
      const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
      expect(text, `${file} does not call ${rpc}`).toContain(rpc);
      expect(text, `${file} does not connect as ops_app`).toMatch(/appUrl/);
    }
  });
});

describe("the write calls, as ops_app, through the real router", () => {
  const results: Results = {};
  const updated = new Set<string>();

  it.each(WRITES.map((s) => [s.rpc, s] as const))("%s is accepted", async (_name, step) => {
    await step.prepare?.(results);
    const before = (await owner.one<{ n: string }>("select coalesce(max(n), 0)::text as n from ops.r7_writes")).n;
    const args = step.args(results);
    const token = step.as === null ? [] : [await signIn(step.as)];
    const r = await call(baseName(step.rpc), [...token, ...args]);
    expect(r.error?.message ?? null, `${step.rpc} answered an error`).toBeNull();
    expect(r.ok).toBe(true);
    results[step.rpc] = r.result;
    const wrote = await owner.query<{ tbl: string; op: string }>("select distinct tbl, op from ops.r7_writes where n > $1", [before]);
    for (const w of wrote) if (w.op === "UPDATE") updated.add(w.tbl);
    expect(wrote.length, `${step.rpc} wrote nothing: it is not a write, or the call did not do what this step means`).toBeGreaterThan(0);
  });

  it("the run updated every table 0022 narrowed that the code updates", () => {
    expect([...updated].sort()).toEqual(expect.arrayContaining(["attendance", "bonuses", "cash_handovers", "commission_rules", "config", "payments", "sales", "staff", "till_sessions"]));
  });
});
