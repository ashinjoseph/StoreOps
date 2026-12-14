// Send a day's close message again (the owner, Dec 14). Against a real database with invented people and
// figures, Clover and Meta faked. What must hold: the message sent again is the one the day's own reconcile
// sent (same template, same fields, field for field); nothing is written but one audit row (no result rows,
// no till touched); the refusals; who may call, through the real router.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config, loadConfig } from "../src/lib/config";
import * as reconcile from "../src/modules/reconcile";
import * as resend from "../src/modules/resend-close";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const NOW = new Date("2026-11-27T20:00:00Z"); // Friday 27 November, 15:00 Toronto
const DAY = "2026-11-20";
const DAY_NOW = new Date("2026-11-21T03:05:00Z"); // 22:05 that evening: the day's own reconcile
const META_URL = "https://graph.facebook.com/v21.0/100000000000001/messages";
const ENV = { WHATSAPP_API_TOKEN: "test-wa-token-rs1", CLOVER_VAPE_TOKEN: "test-clover-rs1" };
const CONFIG: Record<string, string> = {
  cstore_default_opening_float: "250",
  vape_default_opening_float: "60",
  lotto_reserve_default: "500",
  variance_ok_threshold: "1",
  variance_minor_threshold: "30",
  card_variance_threshold: "1",
  whatsapp_template_shift_close: "shift_close_v2",
  whatsapp_template_shift_close_cstore: "shift_close_cstore",
  whatsapp_template_shift_close_vape: "shift_close_vape",
  notifier_enabled: "TRUE",
  whatsapp_api_url: META_URL,
  whatsapp_target_number: "14165550100",
  cstore_card_split: "false",
  vape_card_split: "true",
  clover_enabled: "true",
  clover_vape_merchant_id: "VAPE1",
};
const STAFF: Array<[string, string, string]> = [
  ["S_001", "Ada Quill", "admin"],
  ["S_002", "Bram Hale", "manager"],
  ["S_004", "Ashin Vale", "employee"],
  ["S_005", "Meera Stone", "employee"],
];
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const TOKENS: Record<string, string> = {};

const card = (cents: number, kind: "credit" | "debit") => ({ amount: cents, result: "SUCCESS", cardTransaction: { type: kind.toUpperCase() }, tender: { label: kind } });
/** Meta and Clover, faked; every Meta body kept. */
function net(meta: { status: number; body: unknown } = { status: 200, body: { messages: [{ id: "wamid.T" }] } }) {
  const bodies: any[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (new URL(url).hostname === "graph.facebook.com") {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(meta.body), { status: meta.status });
    }
    return new Response(JSON.stringify({ elements: [card(100, "credit"), card(5000, "debit")] }), { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, bodies };
}
async function call(name: string, who: string, input: unknown, n = net()): Promise<{ ok: boolean; result?: any; message?: string }> {
  const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, fetch: n.fetch, now: () => NOW, log: () => undefined });
  const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args: [TOKENS[who], input] }) }));
  const body = (await res.json()) as any;
  return body.ok ? { ok: true, result: body.result } : { ok: false, message: body.error.message };
}

async function seedDay(): Promise<void> {
  for (const [id, company, staff, float, counted, expected] of [["CST-1", "cstore", "S_004", 250, 850, 850], ["VAP-1", "vape", "S_005", 60, 105, 111]] as const) {
    const att = `A_${DAY.replace(/-/g, "")}_${staff}`;
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ($1, $2, $3, 'worked') on conflict do nothing", [att, staff, DAY]);
    await owner.query(
      `insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time, expected_opening, opening_float,
         closing_cash_counted, cash_left_in_till, cash_removed_at_close, expected_cash, closing_variance, variance_status, lotto_reserve_counted, lotto_topup_from_till)
       values ($1,$2,$3,$4,$5,'closed',$6,$7,$8,$8,$9,$8,$10,$11,$12,'OK',$13,$14)`,
      [id, att, staff, company, DAY, `${DAY}T14:00:00Z`, "2026-11-21T02:20:00Z", float, counted, counted - float, expected, counted - expected, company === "cstore" ? 500 : null, company === "cstore" ? 0 : null],
    );
  }
  await owner.query(`insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, card_total_sales, misc_cash_sales, misc_card_sales) values ('CST-1','CST-1','S_004','cstore',$1,600,1240,0,0)`, [DAY]);
  await owner.query(`insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales, misc_cash_sales, misc_credit_sales, misc_debit_sales) values ('VAP-1','VAP-1','S_005','vape',$1,51,1,50,0,0,0)`, [DAY]);
}
const count = async (sql: string) => (await db.one<{ n: number }>(sql)).n;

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
  for (const t of ["audit_log", "validation_results", "cash_handover_items", "cash_handovers", "sales", "till_sessions", "attendance", "sessions", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const [id, name, role] of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,17,true,$3,'cstore,vape')", [id, name, role]);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  for (const [id] of STAFF) TOKENS[id] = (await createSession(db, id, Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
  await seedDay();
});

describe("sending a day's close message again", () => {
  it("sends what the day's own reconcile sent, template for template and field for field", async () => {
    const first = net();
    await withTransaction(db, async (tx) => reconcile.reconcileDay(tx, { config: await loadConfig(tx), env: ENV, fetch: first.fetch, now: DAY_NOW }, "S_004", "manual"));
    expect(first.bodies.map((b) => b.template.name).sort()).toEqual(["shift_close_cstore", "shift_close_vape"]);
    const again = net();
    const r = await call("rpcResendDayMessage", "S_001", { date: DAY, reason: "The message did not arrive" }, again);
    expect(r.ok, r.message).toBe(true);
    expect(r.result.sent).toBe(true);
    expect(r.result.whatsappSummary).toMatch(/shift_close_cstore\(11\) sent/);
    const byName = (bs: any[]) => Object.fromEntries(bs.map((b) => [b.template.name, b.template.components[0].parameters.map((p: any) => p.text)]));
    // Built from the figures as they stand NOW: a week on, the cash still held is flagged as held over the limit.
    // Every other field is the day's own, word for word.
    const sameDay = (m: Record<string, string[]>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.map((x) => x.replace(/ · ⚠️ \d+ shifts? held over the limit$/, ""))]));
    expect(sameDay(byName(again.bodies))).toEqual(byName(first.bodies));
  });

  it("writes nothing but one audit row: no result rows, no till touched", async () => {
    const tills = await db.query<any>("select * from ops.till_sessions order by session_id");
    const r = await call("rpcResendDayMessage", "S_002", { date: DAY, reason: "Resending for the owner" });
    expect(r.ok, r.message).toBe(true);
    expect(await count("select count(*)::int as n from ops.validation_results")).toBe(0);
    expect(await db.query<any>("select * from ops.till_sessions order by session_id")).toEqual(tills);
    const rows = await db.query<any>(`select actor_id, action, target_id, "after", details from ops.audit_log where action like 'reconcile.%'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_id: "S_002", action: "reconcile.resend", target_id: DAY });
    expect(JSON.parse(rows[0].after)).toEqual({ date: DAY, reason: "Resending for the owner", sent: true });
    expect(rows[0].details).toMatch(/^Resending for the owner · /);
  });

  it("a refusal from Meta is said, and audited as not sent", async () => {
    const r = await call("rpcResendDayMessage", "S_001", { date: DAY, reason: "Try again" }, net({ status: 400, body: { error: { message: "(#132001) Template name does not exist" } } }));
    expect(r.ok).toBe(true);
    expect(r.result.sent).toBe(false);
    expect(r.result.whatsappSummary).toMatch(/shift_close_cstore\(11\) FAILED not sent — \(#132001\) Template name does not exist/);
  });

  it("refuses: no reason, a day not yet come, a day with no closed till, a till still open; sends nothing", async () => {
    const n = net();
    expect((await call("rpcResendDayMessage", "S_001", { date: DAY, reason: "" }, n)).ok).toBe(false);
    expect((await call("rpcResendDayMessage", "S_001", { date: "2026-11-28", reason: "Future" }, n)).message).toMatch(/That day has not happened yet\./);
    expect((await call("rpcResendDayMessage", "S_001", { date: "2026-11-19", reason: "Nothing then" }, n)).message).toMatch(/No closed till on 2026-11-19\./);
    await owner.query("update ops.till_sessions set status = 'open' where session_id = 'VAP-1'");
    expect((await call("rpcResendDayMessage", "S_001", { date: DAY, reason: "Open till" }, n)).message).toMatch(/Meera Stone's vape till from that day is still open: close it first\./);
    expect(n.bodies).toEqual([]);
  });

  it("an employee may not send it", async () => {
    const r = await call("rpcResendDayMessage", "S_004", { date: DAY, reason: "Not mine to send" });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/FORBIDDEN/);
  });

  it("the module refuses a malformed date in words", async () => {
    await expect(withTransaction(db, async (tx) => resend.resendDayMessage(tx, { config: await loadConfig(tx), env: ENV, fetch: net().fetch, now: NOW }, "S_001", { date: "2026-02-30", reason: "Bad date" }))).rejects.toThrow("Enter the date as YYYY-MM-DD.");
  });
});
