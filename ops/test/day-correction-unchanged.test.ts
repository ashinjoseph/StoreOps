// Opening a day's correction and saving it with no edit changes nothing (card S1; the review of Dec 5,
// item 7 of B1/B9's card). The sheet shows the day's times to the minute and sends them back to the minute,
// so a day whose till opened at 08:00:12 and closed at 16:00:37 came back as 08:00 to 16:00 and its hours
// moved by 0.01. The server now compares before writing: a time that is the stored one without its seconds
// is the stored one, and the day keeps its times and hours.
//
// Against a real database, through the REAL router, with invented people.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { Config } from "../src/lib/config";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const DAY = "2026-09-10"; // Thursday; Toronto is UTC-4
const at = (hhmmss: string, day = DAY) => new Date(`${day}T${hhmmss}-04:00`);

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
  for (const t of ["audit_log", "payment_items", "payments", "cash_handover_items", "cash_handovers", "validation_results", "sales", "till_sessions", "attendance", "sessions", "staff", "config"])
    await owner.query(`delete from ops.${t}`);
  for (const s of [
    ["S_001", "Ada Quill", "admin"],
    ["S_003", "Cleo Marsh", "employee"],
  ])
    await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,18,true,$3,'cstore,vape')", s);
  for (const [k, v] of Object.entries({ cstore_default_opening_float: "250", vape_default_opening_float: "100", lotto_reserve_default: "500" }))
    await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
});

let clock = at("08:00:12");
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const noNetwork = (() => Promise.reject(new Error("no network in this test"))) as unknown as typeof fetch;
const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: {}, now: () => clock, log: () => undefined, fetch: noNetwork });
async function ok(name: string, args: unknown[], when?: Date): Promise<any> {
  if (when) clock = when;
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  const r = (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
  if (!r.ok) throw new Error(`${name} refused: ${r.error?.message}`);
  return r.result;
}
const tokenOf = async (staffId: string) => (await createSession(db, staffId, Config.fromRows([]), clock)).token;

/** What the page sends for a time it shows: the Toronto wall clock to the minute, with the zone (torontoInstant_). */
const toMinute = (iso: string): string => {
  const d = new Date(iso);
  const wall = new Date(d.getTime() - 4 * 3_600_000).toISOString(); // September: UTC-4
  return `${wall.slice(0, 16)}:00-04:00`;
};

async function workedDay(): Promise<any> {
  clock = at("08:00:12");
  const opened = await ok("rpcOpenShift", [await tokenOf("S_003"), { company: "cstore", openingCount: 250 }]);
  const sessionId = opened.sessionId ?? opened.session?.sessionId;
  clock = at("16:00:37");
  await ok("rpcCloseShift", [await tokenOf("S_003"), { sessionId, cashSales: 100, cardTotalSales: 50, miscCashSales: 0, physicalCount: 350, lottoCounted: 500 }]);
  clock = at("10:00:00", "2026-09-12");
  const day = await ok("rpcGetAttendanceDay", [await tokenOf("S_001"), "S_003", DAY]);
  return day.record;
}

describe("a day's correction saved with no edit", () => {
  it("keeps the day's times to the second and its hours", async () => {
    const before = await workedDay();
    expect(before.actualStart).toBe(at("08:00:12").toISOString());
    expect(before.actualEnd).toBe(at("16:00:37").toISOString());
    const hoursBefore = before.hoursWorked;
    const out = await ok("rpcCorrectAttendance", [
      await tokenOf("S_001"),
      { staffId: "S_003", date: DAY, status: "worked", scheduledStart: before.scheduledStart, scheduledEnd: before.scheduledEnd, actualStart: toMinute(before.actualStart), actualEnd: toMinute(before.actualEnd), reason: "Looked at it, no change" },
    ]);
    expect(out.record.actualStart).toBe(before.actualStart);
    expect(out.record.actualEnd).toBe(before.actualEnd);
    expect(out.record.hoursWorked).toBe(hoursBefore);
    expect(out.owedAfter).toBe(out.owedBefore);
  });

  it("a real edit still changes the times and the hours (to the minute given)", async () => {
    const before = await workedDay();
    const out = await ok("rpcCorrectAttendance", [
      await tokenOf("S_001"),
      { staffId: "S_003", date: DAY, status: "worked", scheduledStart: null, scheduledEnd: null, actualStart: toMinute(before.actualStart), actualEnd: `${DAY}T15:30:00-04:00`, reason: "Left at half past three" },
    ]);
    expect(out.record.actualStart).toBe(at("08:00:00").toISOString());
    expect(out.record.actualEnd).toBe(at("15:30:00").toISOString());
    expect(out.record.hoursWorked).toBe(7.5);
  });
});
