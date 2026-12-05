// /health refuses to look healthy when the database link signs in as anything but the app's own role
// (card P2-10). The hosted Hyperdrive config was first made with the project's superuser; a Worker that
// served happily over that link would hide it. The rule comes from ops/contracts/roles.sql: the app role
// has no superuser, createdb or createrole attribute (nor bypassrls), is not (a member of) the owner of
// schema ops, and can write the sessions table. The answer says which, in words, and never says where
// the database is or how it was signed in to.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import worker from "../src/index";
import { createTestDb, superuserUrl, TEST_PASSWORDS, type TestDb } from "./helpers/db";

let db: TestDb;
const SUPERISH = `ops_admin_like_${process.pid}`;
const SUPERISH_PW = "superish-pw-MARKER";

const urlAs = (user: string, password: string): string => {
  const u = new URL(superuserUrl());
  u.pathname = `/${db.name}`;
  u.username = user;
  u.password = password;
  return u.toString();
};
const asSuperuser = (): string => {
  const u = new URL(superuserUrl());
  u.pathname = `/${db.name}`;
  return u.toString();
};

async function admin(sql: string): Promise<void> {
  const c = new pg.Client({ connectionString: asSuperuser() });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

const assets = { fetch: async () => new Response("<!doctype html><title>StoreOps</title>", { headers: { "content-type": "text/html" } }) };
const health = (url: string, method = "GET") => worker.fetch(new Request("https://ops.test/health", { method }), { ASSETS: assets, OPS_DB_APP_URL: url });

beforeAll(async () => {
  db = await createTestDb();
  // Like Supabase's own "postgres": not a true superuser, but able to create roles and databases.
  await admin(`drop role if exists ${SUPERISH}`);
  await admin(`create role ${SUPERISH} login createrole createdb password '${SUPERISH_PW}'`);
});
afterAll(async () => {
  await db?.drop();
  await admin(`drop role if exists ${SUPERISH}`).catch(() => undefined);
});

/** Nothing in the answer says where the database is or how it was signed in to. */
function revealsNothing(text: string, url: string): void {
  const u = new URL(url);
  for (const s of [url, u.password, u.hostname, String(u.port), db.name, "tester", SUPERISH, TEST_PASSWORDS.owner, TEST_PASSWORDS.read, "postgres://"]) {
    if (s !== "") expect(text).not.toContain(s);
  }
}

describe("/health and the role the database link signs in as", () => {
  it("the app role (ops_app): 200 and healthy, exactly as before", async () => {
    const res = await health(db.appUrl);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "storeops-ops", db: "ok" });
  });

  it("a superuser: 503, with the words, and nothing about the connection", async () => {
    const url = asSuperuser();
    const res = await health(url);
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: false, service: "storeops-ops", db: "wrong_role", reason: "the database link signs in as a superuser: it must be ops_app" });
    revealsNothing(text, url);
  });

  it("a role that can create roles or databases (Supabase's own administrator is one): the same words", async () => {
    const url = urlAs(SUPERISH, SUPERISH_PW);
    const res = await health(url);
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ db: "wrong_role", reason: "the database link signs in as a superuser: it must be ops_app" });
    revealsNothing(text, url);
  });

  it("the owner of schema ops (the migration role): 503, it must be ops_app", async () => {
    const res = await health(db.ownerUrl);
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: false, service: "storeops-ops", db: "wrong_role", reason: "the database link signs in as the owner of schema ops: it must be ops_app" });
    revealsNothing(text, db.ownerUrl);
  });

  it("the read-only role: 503, it cannot write, it must be ops_app", async () => {
    const res = await health(db.readUrl);
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: false, service: "storeops-ops", db: "wrong_role", reason: "the database link signs in as a role that cannot write: it must be ops_app" });
    revealsNothing(text, db.readUrl);
  });

  it("HEAD /health as a superuser is 503 too; and only /health refuses: the page is still served", async () => {
    expect((await health(asSuperuser(), "HEAD")).status).toBe(503);
    const page = await worker.fetch(new Request("https://ops.test/"), { ASSETS: assets, OPS_DB_APP_URL: asSuperuser() });
    expect(page.status).toBe(200);
  });
});
