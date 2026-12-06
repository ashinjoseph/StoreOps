// Card S4 (review item B5): every pay, undo and void asks first in the app's own sheet, with a reason; one reason rule.
//
// The server half, against a real database, through the REAL router (the merged contract, real sessions), with
// invented people and figures. For each call the page now sends a reason with (undo a payment, void a handover,
// cancel a proposed commission, a forced re-run, turning a commission rule off):
//   - with a reason: accepted, and the reason is in the audit row of the change;
//   - without one: accepted exactly as before (the old app and the frozen contract send none, and the parity
//     cases must pass untouched): the page always sends one, the API accepts none until the old app is retired;
//   - with a bad one (2 characters, 301, a line break, an emoji at the edge): refused by the ONE shared checker,
//     in its words, and nothing is written.
// Then the shared checker itself (code points, 3 to 300, no control characters, trimmed), and that every module
// that had its own copy of the rule now calls it, with the words it gave before.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config } from "../src/lib/config";
import * as payments from "../src/modules/payments";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

// Tuesday 15 September 2026, 15:00 in Toronto (UTC-4). Last week is Monday 7 to Sunday 13 September.
const NOW = new Date("2026-09-15T15:00:00-04:00");
const STAFF: Array<[string, string, number, string]> = [
  ["S_001", "Ada Quill", 25, "admin"],
  ["S_003", "Cleo Marsh", 20, "employee"],
  ["S_006", "Fay Ruiz", 22, "payroll_admin"],
];
const LENGTH = "A reason is required: 3 to 300 characters.";
const CONTROL = "The reason cannot contain control characters (such as a line break).";
const EMOJI = "\u{1F600}"; // one code point, two UTF-16 units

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
  for (const t of ["audit_log", "payment_items", "payments", "bonuses", "commission_runs", "commission_rules", "cash_handover_items", "cash_handovers", "attendance", "sessions", "staff", "config"]) {
    await owner.query(`delete from ops.${t}`);
  }
  for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,'cstore,vape')", s);
  await owner.query(
    `insert into ops.attendance (attendance_id, staff_id, date, actual_start, actual_end, hours_worked, rate_at_attendance, status, created_by, created_at)
     values ('A_20260910_S_003','S_003','2026-09-10','2026-09-10T13:00:00Z','2026-09-10T19:00:00Z',6,20,'worked','S_001','2026-09-10T20:00:00Z')`,
  );
  await owner.query("insert into ops.cash_handovers (handover_id, from_staff_id, to_staff_id, amount, handed_on, recorded_by, method, status) values ('H_S4', 'S_003', 'S_001', 300, '2026-09-14', 'S_003', 'cash', 'recorded')");
  await owner.query("insert into ops.bonuses (bonus_id, staff_id, date, type, amount, reason, status, company) values ('B_S4', 'S_003', '2026-09-14', 'commission', 52.32, 'Vape weekly', 'proposed', 'vape')");
  await owner.query("insert into ops.commission_rules (rule_id, name, applies_to, company, threshold, percentage, active, effective_from) values ('CR_S4', 'Vape weekly', 'all_staff', 'vape', 1000, 5, true, '2026-01-01')");
});

const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
const router = () => createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => NOW, log: () => undefined, fetch: noNetwork });
async function as(staffId: string, name: string, ...args: unknown[]): Promise<any> {
  const token = (await createSession(db, staffId, Config.fromRows([]), NOW)).token;
  const res = await router()(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args: [token, ...args] }) }));
  const r = (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
  return r.ok ? r.result : { refused: String(r.error?.message).replace(new RegExp("^" + name + ": "), "") };
}
const audit = async (action: string) =>
  (await db.query<any>(`select actor_id, target_id, "before", "after", details from ops.audit_log where action = $1 order by seq`, [action])).map((r) => ({ ...r, after: r.after === null ? null : JSON.parse(r.after) }));
const paid = () => withTransaction(db, (tx) => payments.payShifts(tx, { staffId: "S_003", amount: 120, actorId: "S_006" }, { config: Config.fromRows([]), env: {}, fetch: noNetwork, now: NOW }));
const BAD: Array<[string, unknown, string]> = [
  ["two characters", "ab", LENGTH],
  ["301 characters", "y".repeat(301), LENGTH],
  ["only spaces", "     ", LENGTH],
  ["a line break", "Paid\ntwice", CONTROL],
  ["an emoji at the edge: 2 code points, 3 UTF-16 units", "a" + EMOJI, LENGTH],
  ["not text", 42, LENGTH],
];

describe("undo a payment: the reason after the id (rpcUndoPayment already took one; it is now checked and audited)", () => {
  it("with a reason: undone, the reason on the payment and in the audit row, trimmed", async () => {
    const p = await paid();
    const r = await as("S_006", "rpcUndoPayment", p.paymentId, "  Paid the wrong week  ");
    expect(r).toEqual({ success: true, removedPaymentId: p.paymentId, removedItemCount: 1 });
    expect((await db.one<any>("select void_reason from ops.payments where payment_id = $1", [p.paymentId])).void_reason).toBe("Paid the wrong week");
    expect(await audit("payment.undo")).toEqual([{ actor_id: "S_006", target_id: p.paymentId, before: JSON.stringify({ staffId: "S_003", amount: 120, itemCount: 1 }), after: { reason: "Paid the wrong week" }, details: null }]);
  });
  it("without one: accepted as before (no reason, the audit row as it was)", async () => {
    const p = await paid();
    expect((await as("S_006", "rpcUndoPayment", p.paymentId)).success).toBe(true);
    expect((await db.one<any>("select void_reason from ops.payments where payment_id = $1", [p.paymentId])).void_reason).toBeNull();
    expect((await audit("payment.undo"))[0].after).toBeNull();
  });
  for (const [what, reason, words] of BAD) {
    it(`a bad reason (${what}) is refused by the shared checker and nothing is undone`, async () => {
      const p = await paid();
      expect(await as("S_006", "rpcUndoPayment", p.paymentId, reason)).toEqual({ refused: words });
      expect((await db.one<any>("select voided_at from ops.payments where payment_id = $1", [p.paymentId])).voided_at).toBeNull();
      expect(await audit("payment.undo")).toEqual([]);
    });
  }
  it("an emoji reason of exactly 300 code points (600 UTF-16 units) is accepted: code points are counted", async () => {
    const p = await paid();
    expect((await as("S_006", "rpcUndoPayment", p.paymentId, EMOJI.repeat(300))).success).toBe(true);
    expect((await audit("payment.undo"))[0].after).toEqual({ reason: EMOJI.repeat(300) });
  });
});

describe("void a handover: the reason after the id", () => {
  it("with a reason: voided, the reason in the audit row", async () => {
    const r = await as("S_001", "rpcVoidCashHandover", "H_S4", "Counted twice by mistake");
    expect(r).toEqual({ handoverId: "H_S4", status: "voided", amount: 300 });
    const rows = await audit("cash.handover.void");
    expect(rows).toHaveLength(1);
    expect(rows[0].after).toEqual({ reason: "Counted twice by mistake" });
    expect(rows[0].details).toBe("Voided $300.00 handover recorded by S_003");
  });
  it("without one: accepted as before", async () => {
    expect((await as("S_001", "rpcVoidCashHandover", "H_S4")).status).toBe("voided");
    expect((await audit("cash.handover.void"))[0].after).toBeNull();
  });
  for (const [what, reason, words] of BAD) {
    it(`a bad reason (${what}) is refused and the handover stands`, async () => {
      expect(await as("S_001", "rpcVoidCashHandover", "H_S4", reason)).toEqual({ refused: words });
      expect((await db.one<any>("select status from ops.cash_handovers where handover_id = 'H_S4'")).status).toBe("recorded");
    });
  }
});

describe("cancel a proposed commission: the reason in the place the old page sent its fixed words", () => {
  it("with a reason: cancelled, the reason in the audit row and the note", async () => {
    const r = await as("S_006", "rpcCancelBonus", "B_S4", "Sales were entered twice");
    expect(r.status).toBe("cancelled");
    expect((await audit("bonus.cancelled"))[0].after).toEqual({ status: "cancelled", reason: "Sales were entered twice" });
  });
  it("without one, and with the old page's fixed words: accepted as before", async () => {
    expect((await as("S_006", "rpcCancelBonus", "B_S4")).status).toBe("cancelled");
    await owner.query("update ops.bonuses set status = 'proposed' where bonus_id = 'B_S4'");
    expect((await as("S_006", "rpcCancelBonus", "B_S4", "Cancelled from Commissions view")).status).toBe("cancelled");
    await owner.query("update ops.bonuses set status = 'proposed' where bonus_id = 'B_S4'");
    expect((await as("S_006", "rpcCancelBonus", "B_S4", "")).status).toBe("cancelled");
  });
  it("an unknown id is still 'not found' whatever the reason (the parity cases send 'x' with one)", async () => {
    expect(await as("S_006", "rpcCancelBonus", "B_NOPE", "x")).toEqual({ refused: "Bonus not found: B_NOPE" });
  });
  for (const [what, reason, words] of BAD.filter(([, r]) => typeof r === "string" && r.trim() !== "")) {
    it(`a bad reason (${what}) is refused and the commission stays proposed`, async () => {
      expect(await as("S_006", "rpcCancelBonus", "B_S4", reason)).toEqual({ refused: words });
      expect((await db.one<any>("select status from ops.bonuses where bonus_id = 'B_S4'")).status).toBe("proposed");
    });
  }
});

describe("a forced re-run: the reason after force", () => {
  it("with a reason: run, the reason in the run's audit row", async () => {
    const r = await as("S_006", "rpcRunCommissionEngine", true, "Sales of the 12th were corrected");
    expect(r.skipped).toBe(false);
    expect((await audit("commission.run"))[0].after).toMatchObject({ weekStart: "2026-09-07", reason: "Sales of the 12th were corrected" });
  });
  it("without one: accepted as before", async () => {
    expect((await as("S_006", "rpcRunCommissionEngine", true)).skipped).toBe(false);
    expect((await audit("commission.run"))[0].after).not.toHaveProperty("reason");
  });
  it("with no rule in force the run is still recorded with its reason", async () => {
    await owner.query("delete from ops.commission_rules");
    await as("S_006", "rpcRunCommissionEngine", true, "Checking the empty week");
    expect((await audit("commission.run")).map((a) => a.after)).toEqual([{ weekStart: "2026-09-07", weekEnd: "2026-09-13", bonusesCreated: 0, totalAmount: 0, staffCount: 0, reason: "Checking the empty week" }]);
  });
  for (const [what, reason, words] of BAD) {
    it(`a bad reason (${what}) is refused and nothing runs`, async () => {
      expect(await as("S_006", "rpcRunCommissionEngine", true, reason)).toEqual({ refused: words });
      expect((await db.one<any>("select count(*)::int as n from ops.commission_runs")).n).toBe(0);
    });
  }
});

describe("turning a commission rule off: reason in the input object", () => {
  it("with a reason: off, the reason in the audit row", async () => {
    const r = await as("S_006", "rpcUpdateCommissionRule", { ruleId: "CR_S4", active: false, reason: "Replaced by the fixed fee" });
    expect(r.active).toBe(false);
    expect((await audit("commission_rule.update"))[0].after).toEqual({ active: false, reason: "Replaced by the fixed fee" });
  });
  it("without one: accepted as before", async () => {
    expect((await as("S_006", "rpcUpdateCommissionRule", { ruleId: "CR_S4", active: false })).active).toBe(false);
    expect((await audit("commission_rule.update"))[0].after).toEqual({ active: false });
  });
  for (const [what, reason, words] of BAD) {
    it(`a bad reason (${what}) is refused and the rule stays on`, async () => {
      expect(await as("S_006", "rpcUpdateCommissionRule", { ruleId: "CR_S4", active: false, reason })).toEqual({ refused: words });
      expect((await db.one<any>("select active from ops.commission_rules where rule_id = 'CR_S4'")).active).toBe(true);
    });
  }
});

describe("one reason checker (ops/src/lib/reason.ts)", () => {
  const lib = (): Promise<typeof import("../src/lib/reason")> => import("../src/lib/" + "reason");
  it("3 to 300 code points, trimmed, white space made single, no control characters", async () => {
    const { checkReason, REASON_MIN, REASON_MAX } = await lib();
    expect([REASON_MIN, REASON_MAX]).toEqual([3, 300]);
    expect(checkReason("  abc  ")).toBe("abc");
    expect(checkReason("a  b\u00a0 c")).toBe("a b c");
    expect(checkReason("y".repeat(300))).toBe("y".repeat(300));
    expect(() => checkReason("ab")).toThrow(LENGTH);
    expect(() => checkReason("y".repeat(301))).toThrow(LENGTH);
    expect(() => checkReason(undefined)).toThrow(LENGTH);
    for (const c of ["\n", "\t", "\u0007", "\u0085", "\u2028"]) expect(() => checkReason("one" + c + "two")).toThrow(CONTROL);
  });
  it("counts code points, not UTF-16 units: an emoji is one character", async () => {
    const { checkReason } = await lib();
    expect(() => checkReason("a" + EMOJI)).toThrow(LENGTH); // .length is 3
    expect(checkReason("ab" + EMOJI)).toBe("ab" + EMOJI);
    expect(checkReason(EMOJI.repeat(300))).toBe(EMOJI.repeat(300)); // .length is 600
    expect(() => checkReason(EMOJI.repeat(301))).toThrow(LENGTH);
  });
  it("a caller's own words are kept", async () => {
    const { checkReason } = await lib();
    expect(() => checkReason("ab", { length: "Say why." })).toThrow("Say why.");
    expect(() => checkReason("a\nb c", { control: "One line." })).toThrow("One line.");
    expect(() => checkReason("ab", { fail: (m) => new Error(m + " Nothing was done.") })).toThrow(LENGTH + " Nothing was done.");
  });

  // Each module that had its own copy of the rule (the six of the review, and two more found) calls the one checker
  // and keeps no comparison of its own.
  const COPIES = [
    "modules/till-corrections.ts",
    "modules/attendance-corrections.ts",
    "modules/reconcile-past.ts",
    "modules/staff-admin.ts",
    "modules/till-link.ts",
    "receipts/review.ts",
    "receipts/originals.ts",
    "mcp/keys.ts",
  ];
  for (const file of COPIES) {
    it(`${file} calls the shared checker and has no copy of its own`, () => {
      const src = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
      expect(src).toMatch(/from "(\.\.\/)+lib\/reason"/);
      expect(src).not.toMatch(/< REASON_MIN|> REASON_MAX|\.length < 3\b/);
    });
  }

  it("the words each caller gave at BASE, through the real code", async () => {
    const tc = await import("../src/modules/till-corrections");
    expect(() => tc.checkReason("ab")).toThrow(LENGTH);
    expect(() => tc.checkReason("two\nlines")).toThrow(CONTROL);
    const keys = await import("../src/mcp/keys");
    const revoke = (reason: unknown) => keys.revokeKey(undefined as never, { keyId: "k", reason, actorId: "S_001" }, { now: NOW });
    await expect(revoke("ab")).rejects.toThrow("reason must be 3 to 300 characters");
    await expect(revoke(7)).rejects.toThrow("reason must be 3 to 300 characters");
    await expect(revoke("a\nbcd")).rejects.toThrow("reason cannot contain a line break or other control character");
  });
});
