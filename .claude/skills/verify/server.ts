// Scratch: run the Operations app's own Worker entry (ops/src/index.ts) over HTTP on 127.0.0.1:8791, against a
// throwaway local database and the fake till. Only Cloudflare's runtime is replaced: requests reach worker.fetch,
// static files come from ops/public, outbound fetches to the till go to the fake till, and to Meta are captured
// (nothing leaves this machine). Invented people and figures only. /__ctl/* is this harness's own control door.
import http from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import worker from "/home/user/StoreOps/ops/src/index.ts";
import { connect } from "/home/user/StoreOps/ops/src/db/client.ts";
import { setPin } from "/home/user/StoreOps/ops/src/auth/pin.ts";
import { createTestDb } from "/home/user/StoreOps/ops/test/helpers/db.ts";
import { FAKE_BASE_URL, FAKE_PEOPLE, FAKE_STORE_ID, createFakeClock, createFakeTill } from "/home/user/StoreOps/ops/src/till/fake.ts";

const PEPPER = "local-only-pepper-not-a-secret";
const KEY = "local-till-key-NOT-REAL";
const PUBLIC = "/home/user/StoreOps/ops/public";

const testDb = await createTestDb();
const owner = await connect(testDb.ownerUrl);
const STAFF: Array<[string, string, number, string, string]> = [
  ["S_001", "Ada Quill", 25, "admin", "cstore,vape"],
  ["S_002", "Bram Hale", 21, "manager", "cstore,vape"],
  ["S_003", "Cleo Marsh", 18.25, "employee", "cstore,vape"],
  ["S_004", "Dara Vance", 17.5, "employee", "vape"],
];
for (const s of STAFF) await owner.query("insert into ops.staff (staff_id, name, hourly_rate, active, role, companies_authorized) values ($1,$2,$3,true,$4,$5)", s);
const CONFIG: Record<string, string> = {
  cstore_default_opening_float: "250",
  vape_default_opening_float: "60",
  lotto_reserve_default: "500",
  variance_ok_threshold: "1",
  variance_minor_threshold: "30",
  till_enabled: "true",
  till_api_url: FAKE_BASE_URL,
  till_key_expires_on: "2027-03-01",
  assistants_enabled: "true",
  whatsapp_api_url: "https://graph.facebook.com/v21.0/109876543210987/messages",
  whatsapp_template_delivery_eta: "delivery_eta",
  delivery_start_address: "100 Example Rd, Toronto ON",
};
for (const [k, v] of Object.entries(CONFIG)) await owner.query("insert into ops.config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [k, v]);
await owner.query("insert into ops.till_stores (store_id, till_store_id, till_name, matched_by, matched_at) values ('store_main', $1, 'Fictional Vape', 'S_001', now() - interval '1 day')", [FAKE_STORE_ID]);
await owner.query(
  "insert into ops.till_staff_links (staff_id, till_store_id, till_staff_id, till_name, till_role, matched_by, matched_at) values ('S_004', $1, $2, 'Maya Chen', 'cashier', 'S_001', now() - interval '1 day')",
  [FAKE_STORE_ID, FAKE_PEOPLE.maya.staff_id],
);
const app = await connect(testDb.appUrl);
for (const [id, code] of [["S_001", "1111"], ["S_002", "2222"], ["S_003", "3333"], ["S_004", "4444"]]) await setPin(app, id as string, code as string, PEPPER);
await app.close();

const clock = createFakeClock(new Date());
const till = createFakeTill({ key: KEY, clock });
const meta: Array<{ url: string; body: unknown }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith(FAKE_BASE_URL)) { return till.fetch(input as any, init); }
  if (url.startsWith("https://graph.facebook.com/")) {
    meta.push({ url, body: JSON.parse(String(init?.body ?? "null")) });
    return new Response(JSON.stringify({ messages: [{ id: "wamid.LOCAL" + meta.length }] }), { status: 200, headers: { "content-type": "application/json" } });
  }
  throw new Error("harness: no network for " + new URL(url).host);
}) as typeof fetch;
void realFetch;

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".json": "application/json" };
const ASSETS = {
  async fetch(req: Request): Promise<Response> {
    let p = decodeURIComponent(new URL(req.url).pathname);
    if (p === "/" || p === "") p = "/index.html";
    const f = join(PUBLIC, p);
    if (!f.startsWith(PUBLIC) || !existsSync(f) || statSync(f).isDirectory()) return new Response("not found", { status: 404 });
    return new Response(readFileSync(f), { status: 200, headers: { "content-type": TYPES[extname(f)] ?? "application/octet-stream" } });
  },
};
const env: Record<string, unknown> = { OPS_DB_APP_URL: testDb.appUrl, PIN_PEPPER: PEPPER, OPS_ENVIRONMENT: "local", TILL_API_KEY: KEY, WHATSAPP_API_TOKEN: "local-wa-token-NOT-REAL", ASSETS };

async function body(req: http.IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of req) parts.push(c as Buffer);
  return Buffer.concat(parts);
}
http.createServer(async (req, res) => {
  try {
    const raw = await body(req);
    const url = new URL(req.url ?? "/", "http://127.0.0.1:8791");
    if (url.pathname.startsWith("/__ctl/")) {
      const j = raw.length ? JSON.parse(raw.toString()) : {};
      let out: unknown = { ok: true };
      if (url.pathname === "/__ctl/sql") out = await owner.query(j.sql, j.params ?? []);
      else if (url.pathname === "/__ctl/till") { if (j.shifts) Object.assign(till.state.data.shifts, j.shifts); if (j.deliveries) till.state.data.deliveries = j.deliveries; if (j.reset) till.reset(); }
      else if (url.pathname === "/__ctl/tilldata") out = { deliveries: till.state.data.deliveries, people: FAKE_PEOPLE, store: FAKE_STORE_ID };
      else if (url.pathname === "/__ctl/meta") out = meta;
      else if (url.pathname === "/__ctl/cron") { await (worker as any).scheduled({ scheduledTime: j.scheduledTime, cron: j.cron }, env); out = { ok: true }; }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(out));
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(url.href, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : raw });
    const r = await (worker as any).fetch(request, env, {});
    const h: Record<string, string> = {};
    r.headers.forEach((v: string, k: string) => { h[k] = v; });
    res.writeHead(r.status, h);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.writeHead(500, { "content-type": "text/plain" });
    res.end("harness error: " + (e instanceof Error ? e.stack : String(e)));
  }
}).listen(8791, "127.0.0.1", () => console.log("listening 8791"));
