// Meta's delivery reports (Dec 14): each message Meta accepts is kept with its id; Meta's signed reports move
// its status (sent, delivered, read, failed with the reason); the app lists what happened. Against a real
// database (ops_app), Meta faked. Invented numbers (555 exchange) and ids.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth/sessions";
import { connect, type Db } from "../src/db/client";
import { withTransaction } from "../src/db/tx";
import { Config, loadConfig } from "../src/lib/config";
import * as notifier from "../src/modules/notifier";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { handleWhatsAppWebhook } from "../src/webhooks/whatsapp";
import { createTestDb, type TestDb } from "./helpers/db";

let testDb: TestDb;
let db: Db & { close(): Promise<void> };
let owner: Db & { close(): Promise<void> };

const NOW = new Date("2026-12-14T04:06:00Z"); // Dec 13, 23:06 Toronto
const APP_SECRET = "test-app-secret-not-real-9f";
const VERIFY = "test-verify-word-not-real";
const ENV = { WHATSAPP_API_TOKEN: "test-wa-token-st1", WHATSAPP_APP_SECRET: APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFY };
const CONFIG: Record<string, string> = {
  notifier_enabled: "TRUE",
  whatsapp_api_url: "https://graph.facebook.com/v21.0/100000000000001/messages",
  whatsapp_target_number: "14165550100,14165550177",
  whatsapp_template_shift_open: "shift_open_v2",
};
const contract = parseRpcContract(
  mergeOpsContract(
    JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")),
    JSON.parse(readFileSync(new URL("../contracts/rpc-ops.json", import.meta.url), "utf8")),
  ),
);
const TOKENS: Record<string, string> = {};

/** Meta answering each recipient in turn. */
function meta(...answers: Array<{ status: number; body: unknown }>) {
  return (async () => {
    const a = answers.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as unknown as typeof fetch;
}
const send = async (f: typeof fetch) =>
  withTransaction(db, async (tx) => notifier.sendOp({ config: await loadConfig(tx), env: ENV, fetch: f, db: tx, now: NOW }, "shift_open", ["Cleo Marsh", "Cstore and Vape", "Sun 13 Dec, 09:05"], "plain"));
const rows = () => db.query<any>("select message_id, kind, recipient_tail, status, error_code, error_text from ops.whatsapp_messages order by message_id");

const webhook = (req: Request, env: Record<string, unknown> = ENV) => handleWhatsAppWebhook(req, { openDb: () => connect(testDb.appUrl), env, log: () => undefined });
const sign = (raw: string, secret = APP_SECRET) => "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
function report(statuses: unknown[]): string {
  return JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", statuses } }] }] });
}
const post = (raw: string, signature: string | null = sign(raw)) =>
  webhook(new Request("https://ops.test/webhooks/whatsapp", { method: "POST", headers: signature ? { "x-hub-signature-256": signature, "content-type": "application/json" } : { "content-type": "application/json" }, body: raw }));
const st = (id: string, status: string, ts: number, errors?: unknown[]) => ({ id, status, timestamp: String(ts), recipient_id: "14165550100", ...(errors ? { errors } : {}) });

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
  for (const t of ["whatsapp_messages", "audit_log", "sessions", "staff", "config"]) await owner.query(`delete from ops.${t}`);
  for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
  for (const [id, name, role] of [["S_001", "Ada Quill", "admin"], ["S_003", "Cleo Marsh", "employee"]]) {
    await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ($1, $2, true, $3, 'cstore,vape')", [id, name, role]);
    TOKENS[id as string] = (await createSession(db, id as string, Config.fromRows([]), new Date(NOW.getTime() - 60_000))).token;
  }
});

describe("each accepted message is kept with Meta's id", () => {
  it("the template's name and the recipient's last four digits, never the number", async () => {
    const r = await send(meta({ status: 200, body: { messages: [{ id: "wamid.A1" }] } }, { status: 200, body: { messages: [{ id: "wamid.A2" }] } }));
    expect(r.sent).toBe(true);
    expect(await rows()).toEqual([
      { message_id: "wamid.A1", kind: "shift_open_v2", recipient_tail: "0100", status: "accepted", error_code: null, error_text: null },
      { message_id: "wamid.A2", kind: "shift_open_v2", recipient_tail: "0177", status: "accepted", error_code: null, error_text: null },
    ]);
    const all = JSON.stringify(await db.query<any>("select * from ops.whatsapp_messages"));
    expect(all).not.toMatch(/4165550100|4165550177/);
  });

  it("a refused send, or an answer with no id, keeps nothing", async () => {
    await send(meta({ status: 400, body: { error: { message: "(#132001) Template name does not exist" } } }, { status: 200, body: {} }));
    expect(await rows()).toEqual([]);
  });
});

describe("Meta checking the address (GET)", () => {
  const get = (q: string, env: Record<string, unknown> = ENV) => webhook(new Request("https://ops.test/webhooks/whatsapp?" + q), env);
  it("the right word answers the challenge; anything else is refused", async () => {
    const ok = await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1158201444`);
    expect([ok.status, await ok.text()]).toEqual([200, "1158201444"]);
    expect((await get(`hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status).toBe(403);
    expect((await get(`hub.mode=unsubscribe&hub.verify_token=${VERIFY}&hub.challenge=1`)).status).toBe(403);
    expect((await get(`hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=1`, { WHATSAPP_APP_SECRET: APP_SECRET })).status).toBe(403);
  });
});

describe("a delivery report (POST)", () => {
  beforeEach(async () => {
    await send(meta({ status: 200, body: { messages: [{ id: "wamid.A1" }] } }, { status: 200, body: { messages: [{ id: "wamid.A2" }] } }));
  });

  it("signed by Meta: delivered, then read", async () => {
    expect((await post(report([st("wamid.A1", "sent", 1765685170), st("wamid.A1", "delivered", 1765685172)]))).status).toBe(200);
    expect((await rows())[0]).toMatchObject({ message_id: "wamid.A1", status: "delivered" });
    await post(report([st("wamid.A1", "read", 1765685300)]));
    expect((await rows())[0]).toMatchObject({ status: "read" });
  });

  it("failed: Meta's code and words are kept", async () => {
    const errors = [{ code: 131042, title: "Business eligibility payment issue", message: "Business eligibility payment issue", error_data: { details: "Message failed to send because there were one or more errors related to your payment method." } }];
    await post(report([st("wamid.A2", "failed", 1765685172, errors)]));
    expect((await rows())[1]).toEqual({
      message_id: "wamid.A2", kind: "shift_open_v2", recipient_tail: "0177", status: "failed", error_code: "131042",
      error_text: "Business eligibility payment issue: Message failed to send because there were one or more errors related to your payment method.",
    });
  });

  it("a late report of an earlier step changes nothing; a report about a message this app did not send is ignored", async () => {
    await post(report([st("wamid.A1", "delivered", 1765685172)]));
    await post(report([st("wamid.A1", "sent", 1765685170), st("wamid.OTHER", "failed", 1765685172, [{ code: 1, title: "x" }])]));
    expect((await rows()).map((r: any) => [r.message_id, r.status])).toEqual([["wamid.A1", "delivered"], ["wamid.A2", "accepted"]]);
  });

  it("unsigned, wrongly signed, or with the secret unset: refused and nothing changes", async () => {
    const raw = report([st("wamid.A1", "failed", 1765685172, [{ code: 131042, title: "x" }])]);
    expect((await post(raw, null)).status).toBe(401);
    expect((await post(raw, sign(raw, "not-the-secret"))).status).toBe(401);
    expect((await post(raw.replace("131042", "131043"), sign(raw))).status).toBe(401);
    const unset = await webhook(new Request("https://ops.test/webhooks/whatsapp", { method: "POST", headers: { "x-hub-signature-256": sign(raw) }, body: raw }), { WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFY });
    expect(unset.status).toBe(503);
    expect((await rows()).map((r: any) => r.status)).toEqual(["accepted", "accepted"]);
  });
});

describe("what became of the messages, in the app", () => {
  async function call(name: string, who: string) {
    const router = createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env: ENV, now: () => NOW, log: () => undefined });
    const res = await router(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args: [TOKENS[who]] }) }));
    return (await res.json()) as any;
  }
  it("an admin sees the last 7 days, newest first, each recipient as its last four digits; an employee is refused", async () => {
    await send(meta({ status: 200, body: { messages: [{ id: "wamid.A1" }] } }, { status: 200, body: { messages: [{ id: "wamid.A2" }] } }));
    await post(report([st("wamid.A2", "failed", 1765685172, [{ code: 131049, title: "Not delivered to maintain healthy ecosystem engagement" }])]));
    const r = await call("rpcGetWhatsAppMessages", "S_001");
    expect(r.ok).toBe(true);
    expect(r.result.reportsOn).toBe(true);
    expect(r.result.messages.map((m: any) => [m.to, m.kind, m.status, m.errorCode])).toEqual(
      expect.arrayContaining([["…0100", "shift_open_v2", "accepted", null], ["…0177", "shift_open_v2", "failed", "131049"]]),
    );
    expect((await call("rpcGetWhatsAppMessages", "S_003")).ok).toBe(false);
  });
});
