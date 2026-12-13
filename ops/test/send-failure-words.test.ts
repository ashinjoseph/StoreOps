// Card S5, Part B (review: functional finding 5): a message that was not sent is told in words fit for the person.
//
// Hard rule 7 (ADR-0007) says a send failure is reported, never swallowed. It was reported in a developer's line
// ("WhatsApp NOT sent — cstore → shift_close_cstore(11) FAILED not_configured"). Now, in the Operations app:
//   - a cashier and a manager: "The close message could not be sent. The close itself is saved. Tell a manager."
//   - an admin: the same sentences, then the cause in plain words from the setup check's own findings;
//   - the audit row keeps the whole technical line, as before; the server's answers are unchanged.
//
// The server's answer is read through the REAL router (rpcNotifyShiftOpen, rpcReconcileDay, rpcCheckWhatsApp) for each
// way a send fails (token missing, number missing, a failing answer from Meta, the setup check refusing the token), and
// the page's own functions, lifted from the Worker's built page, turn it into the sentence for each role.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { connect, type Db } from "../src/db/client";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

const PEPPER = "test-pepper-not-a-secret";
const NOW = new Date("2026-11-21T03:05:00Z"); // Friday 20 November 2026, 22:05 Toronto
const META = "https://graph.facebook.com/v21.0/100000000000001/messages";
const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const contract = parseRpcContract(mergeOpsContract(read("../contracts/rpc.json"), read("../contracts/rpc-ops.json")));

// ── The page's own functions, from the built page ──────────
const PAGE = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
function fnSource(name: string): string {
  const i = PAGE.indexOf(`function ${name}(`);
  if (i === -1) throw new Error(`no function ${name} in the built page`);
  let depth = 0;
  for (let j = i; j < PAGE.length; j++) {
    if (PAGE[j] === "{") depth++;
    else if (PAGE[j] === "}" && --depth === 0) return PAGE.slice(i, j + 1);
  }
  throw new Error("unbalanced");
}
const constSource = /const SEND_FAILED_ = \{[\s\S]*?\n  \};/.exec(PAGE)?.[0] ?? "";
const words = vm.runInNewContext(`${constSource}\n${["sendFailedCause_", "sendFailedDetail_", "sendFailedWords_"].map(fnSource).join("\n")}\n({ sendFailedWords_, sendFailedDetail_ })`) as {
  sendFailedWords_: (what: string, role: string, d: unknown, detail: string) => string;
  sendFailedDetail_: (r: unknown) => string;
};

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };
beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  owner = await connect(testDb.ownerUrl);
  for (const [id, name, role, pin] of [
    ["S_001", "Ada Quill", "admin", "1111"],
    ["S_002", "Bram Hale", "manager", "2222"],
    ["S_003", "Cleo Marsh", "employee", "3333"],
  ]) {
    await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, $2, true, $3, 'cstore,vape')", [id, name, role]);
    await setPin(db, id as string, pin as string, PEPPER);
  }
});
afterAll(async () => {
  await db?.close();
  await owner?.close();
  await testDb?.drop();
});
beforeEach(async () => {
  for (const t of ["audit_log", "validation_results", "sales", "till_sessions", "attendance", "config", "sessions"]) await owner.query(`delete from ops.${t}`);
});

type Reply = { status: number; body?: unknown };
interface Way {
  name: string;
  config: Record<string, string>;
  env: Record<string, unknown>;
  /** What Meta answers a send, and the setup check's GET. */
  send?: Reply;
  check?: Reply;
  /** What the admin is told (a regex on the sentence after the common part). */
  cause: RegExp;
  /** What the audit row of a shift open carries. */
  open: RegExp;
}
const CONFIG = { notifier_enabled: "true", whatsapp_api_url: META, whatsapp_target_number: "14165550100", whatsapp_template_shift_open: "shift_open_v1", whatsapp_template_shift_close: "shift_close_v2" };
const TOKEN = { WHATSAPP_API_TOKEN: "WA-SECRET-aaaa1111" };
const OK_CHECK: Reply = { status: 200, body: { verified_name: "Scarbro Mart", display_phone_number: "+1 416 555 0100" } };
const WAYS: Way[] = [
  { name: "the token is missing", config: CONFIG, env: {}, cause: /^WhatsApp is switched on but its access token is not set\.$/, open: /NOT sent — not_configured$/ },
  { name: "the number is missing", config: { ...CONFIG, whatsapp_target_number: "" }, env: TOKEN, check: OK_CHECK, cause: /^WhatsApp is switched on but no phone number to send to is set\.$/, open: /NOT sent — not_configured$/ },
  {
    name: "Meta refuses the send",
    config: CONFIG,
    env: TOKEN,
    send: { status: 400, body: { error: { message: "(#132000) Number of parameters does not match the expected number of params" } } },
    check: OK_CHECK,
    cause: /^WhatsApp is set up, but Meta turned the message down: \(#132000\) Number of parameters does not match/,
    open: /NOT sent — 14165550100 http_400: \(#132000\) Number of parameters/,
  },
  {
    name: "Meta does not accept the token",
    config: CONFIG,
    env: TOKEN,
    send: { status: 401, body: { error: { message: "Invalid OAuth access token" } } },
    check: { status: 401, body: { error: { message: "Invalid OAuth access token" } } },
    cause: /^Meta did not accept the access token or phone number: Invalid OAuth access token\.$/,
    open: /NOT sent — 14165550100 http_401: Invalid OAuth access token/,
  },
];

function routerFor(way: Way) {
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const r = method === "POST" ? (way.send ?? { status: 200, body: {} }) : (way.check ?? { status: 200, body: {} });
    return new Response(JSON.stringify(r.body ?? null), { status: r.status });
  }) as typeof fetch;
  return createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: { PIN_PEPPER: PEPPER, ...way.env }, fetch: fetchStub, now: () => NOW, log: () => undefined });
}
async function call(way: Way, name: string, args: unknown[]) {
  const res = await routerFor(way)(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
}
async function token(way: Way, name: string, pin: string): Promise<string> {
  return (await call(way, "rpcLogin", [name, pin])).result.token as string;
}
async function setConfig(c: Record<string, string>): Promise<void> {
  await owner.query("delete from ops.config");
  for (const [k, v] of Object.entries(c)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
}
const ROLES: Array<[string, string, string, string]> = [
  ["admin", "Ada Quill", "1111", "admin"],
  ["manager", "Bram Hale", "2222", "manager"],
  ["employee", "Cleo Marsh", "3333", "employee"],
];
const TECHNICAL = /shift_open|shift_close|not_configured|http_\d|\bFAILED\b|\(\d+\)|\bperGroup\b|14165550100|WA-SECRET|template/i;

async function bothTillsOpen(): Promise<void> {
  for (const [sid, aid, staff, company] of [["CST-O", "A_O1", "S_003", "cstore"], ["VAP-O", "A_O2", "S_002", "vape"]]) {
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ($1, $2, '2026-11-20', 'in_progress')", [aid, staff]);
    await owner.query(
      "insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, expected_opening, opening_float) values ($1, $2, $3, $4, '2026-11-20', 'open', '2026-11-20T14:00:00Z', 100, 100)",
      [sid, aid, staff, company],
    );
  }
}

describe("the shift-open message that was not sent", () => {
  for (const way of WAYS) {
    describe(way.name, () => {
      for (const [role, person, pin, sessionRole] of ROLES) {
        it(`${role}: told in plain words`, async () => {
          await setConfig(way.config);
          // The owner (Dec 13): the open message goes once both tills are open today, so both are.
          await bothTillsOpen();
          const t = await token(way, person, pin);
          const sent = await call(way, "rpcNotifyShiftOpen", [t, "cstore"]);
          expect(sent.ok).toBe(true);
          expect(sent.result.sent).toBe(false);
          const diagnosis = sessionRole === "admin" ? (await call(way, "rpcCheckWhatsApp", [t])).result : null;
          const said = words.sendFailedWords_("open", sessionRole, diagnosis, words.sendFailedDetail_(sent.result));
          const first = "The open message could not be sent. The shift is open. Tell a manager.";
          if (role === "admin") {
            expect(said.startsWith(first + " ")).toBe(true);
            expect(said.slice(first.length + 1)).toMatch(way.cause);
          } else {
            expect(said).toBe(first);
          }
          if (role !== "admin") expect(said).not.toMatch(TECHNICAL);
          // The admin's cause has no template name, code or number either (Meta's own sentence aside).
          expect(said.slice(first.length)).not.toMatch(/shift_open|not_configured|http_\d|14165550100|WA-SECRET/);
          // The audit row keeps the whole technical line.
          const rows = await owner.query<{ details: string; actor_id: string }>("select details, actor_id from ops.audit_log where action = 'notify.shift_open_failed'");
          expect(rows).toHaveLength(1);
          expect(rows[0]?.details).toMatch(/^WhatsApp shift-open NOT sent — /);
          expect(rows[0]?.details).toMatch(way.open);
        });
      }
    });
  }
});

describe("the day's close message that was not sent", () => {
  async function aClosedDay(): Promise<void> {
    await owner.query("insert into ops.attendance (attendance_id, staff_id, date, status) values ('A_1', 'S_003', '2026-11-20', 'worked')");
    await owner.query(
      `insert into ops.till_sessions (session_id, attendance_id, staff_id, company, date, status, start_time, end_time, expected_opening, opening_float,
         closing_cash_counted, cash_left_in_till, cash_removed_at_close, expected_cash, closing_variance, variance_status, lotto_reserve_counted, lotto_topup_from_till)
       values ('CST-1','A_1','S_003','cstore','2026-11-20','closed','2026-11-20T14:00:00Z','2026-11-21T02:20:00Z',250,250,850,250,600,850,0,'OK',500,0)`,
    );
    await owner.query("insert into ops.sales (sales_id, session_id, staff_id, company, date, cash_sales, credit_card_sales, debit_card_sales, misc_cash_sales, card_total_sales) values ('CST-1','CST-1','S_003','cstore','2026-11-20',600,null,null,0,1240)");
  }
  for (const way of WAYS) {
    it(`${way.name}: each role, and the audit row keeps the technical line`, async () => {
      await setConfig({ ...way.config, cstore_card_split: "false", whatsapp_template_shift_close_cstore: "shift_close_cstore" });
      await aClosedDay();
      const t = await token(way, "Ada Quill", "1111");
      const run = await call(way, "rpcReconcileDay", [t, true]);
      expect(run.ok).toBe(true);
      expect(run.result.whatsapp.sent).toBe(false);
      // The server's answer is as it was: the developer's line is still in it (it is the audit's, and the old app's).
      expect(run.result.whatsappSummary).toMatch(/^cstore → shift_close_cstore\(11\) FAILED /);
      const audit = await owner.query<{ details: string }>("select details from ops.audit_log where action = 'reconcile.day'");
      expect(audit[0]?.details).toContain("whatsapp=" + run.result.whatsappSummary);
      const detail = words.sendFailedDetail_(run.result);
      const diagnosis = (await call(way, "rpcCheckWhatsApp", [t])).result;
      const first = "The close message could not be sent. The close itself is saved. Tell a manager.";
      expect(words.sendFailedWords_("close", "employee", null, detail)).toBe(first);
      expect(words.sendFailedWords_("close", "manager", null, detail)).toBe(first);
      const admin = words.sendFailedWords_("close", "admin", diagnosis, detail);
      expect(admin.startsWith(first + " ")).toBe(true);
      expect(admin.slice(first.length + 1)).toMatch(way.cause);
      expect(words.sendFailedWords_("day", "employee", null, detail)).toBe("The close message could not be sent. The day is reconciled and saved. Tell a manager.");
    });
  }
});

describe("the words themselves", () => {
  it("an admin with a setup check that finds nothing and no detail is told the sentence alone", () => {
    expect(words.sendFailedWords_("close", "admin", { ok: true, checks: [] }, "")).toBe("The close message could not be sent. The close itself is saved. Tell a manager.");
    expect(words.sendFailedWords_("close", "admin", null, "")).toBe("The close message could not be sent. The close itself is saved. Tell a manager.");
  });
  it("switched off, a bad address and a failed request each have a sentence", () => {
    const d = (name: string, detail = "") => ({ ok: false, checks: [{ name, ok: false, detail }] });
    expect(words.sendFailedWords_("close", "admin", d("enabled"), "")).toMatch(/WhatsApp messages are switched off\.$/);
    expect(words.sendFailedWords_("close", "admin", d("url"), "")).toMatch(/its address is not set, or is not a Meta address\.$/);
    expect(words.sendFailedWords_("close", "admin", d("meta", "request failed: timed out after 10 seconds"), "")).toMatch(/Meta did not accept the access token or phone number: timed out after 10 seconds\.$/);
  });
  it("the missing-template finding alone is not a cause: messages still go as plain text", () => {
    expect(words.sendFailedWords_("close", "admin", { ok: false, checks: [{ name: "templates", ok: false, detail: "none set" }] }, "")).toBe("The close message could not be sent. The close itself is saved. Tell a manager.");
  });
});
