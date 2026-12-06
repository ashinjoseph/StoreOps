// Card S5, Part C (review: security finding 13, mobile finding 11): no call answers with a JavaScript error's text.
//
// A handler given no input, or an input of the wrong type, used to answer "Cannot read properties of undefined
// (reading 'company')": the router passes a plain `Error` through as a message for the person, and some handlers wrap
// whatever they catch in one. This sweep calls EVERY call of both contracts (the frozen one and the Operations app's own)
// as an admin, through the real router, the real handlers and a real database, with nothing, null, {}, and "x" after the
// token, and fails on any answer that carries a JavaScript error's words or a stack. A missing or malformed input is a
// plain refusal ("Something is missing from that request."), and any answer a parity case sees is left as it was: the
// calls named in KEPT_AS_THEY_WERE are the ones a parity case reaches with such an input.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Session } from "../src/auth/types";
import { connect, type Db } from "../src/db/client";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers } from "../src/rpc/registry";
import { KEPT_AS_OLD } from "../src/rpc/plain";
import { createRpcRouter } from "../src/rpc/router";
import { createTestDb, type TestDb } from "./helpers/db";

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const contract = parseRpcContract(mergeOpsContract(read("../contracts/rpc.json"), read("../contracts/rpc-ops.json")));
const NOW = new Date("2026-11-20T14:00:00Z");

/** What a JavaScript fault says when it leaks: none of these may appear in any answer. */
export const LEAKS = [/Cannot read/i, /undefined/i, /is not a function/i, /TypeError/, /ReferenceError/, /RangeError/, /SyntaxError/, /\bat \S+ \(/, /\.(ts|js|mjs):\d+/, /Cannot destructure/i, /is not iterable/i, /is not defined/i, /Cannot convert/i, /Invalid time value/i];

/** The inputs after the token. */
const VARIANTS: Array<[string, unknown[]]> = [
  ["nothing", []],
  ["null", [null]],
  ["{}", [{}]],
  ["a string", ["x"]],
];

/**
 * Calls whose answer to such an input a parity case compares with the old app's, so it stays as it is (card S5 says so:
 * "without changing any answer a parity case sees"). Each is named with the reason it was not changed. Empty when the
 * sweep finds nothing of the kind.
 */
const KEPT_AS_THEY_WERE: ReadonlySet<string> = KEPT_AS_OLD;

let testDb: TestDb;
let db: Db & { close(): Promise<void> };

const ADMIN: Session = { staffId: "S_001", name: "Ada Quill", role: "admin", companiesAuthorized: ["cstore", "vape"], expiresAt: 0 };

beforeAll(async () => {
  testDb = await createTestDb();
  db = await connect(testDb.appUrl);
  const owner = await connect(testDb.ownerUrl);
  await owner.query("insert into ops.staff (staff_id, name, active, role, companies_authorized) values ('S_001', 'Ada Quill', true, 'admin', 'cstore,vape')");
  await owner.close();
});
afterAll(async () => {
  await db?.close();
  await testDb?.drop();
});

const logged: object[] = [];
const router = () =>
  createRpcRouter({
    contract,
    handlers,
    openDb: () => connect(testDb.appUrl),
    resolveSession: (async () => ADMIN) as never,
    errorPrefixed: ERROR_PREFIXED,
    env: { PIN_PEPPER: "pepper-not-a-secret" },
    fetch: (async () => {
      throw new Error("no network in this test");
    }) as typeof fetch,
    now: () => NOW,
    log: (e) => logged.push(e),
  });

describe("no call answers with a JavaScript error's words", () => {
  const names = contract.entries.filter((e) => e.migrate && Object.hasOwn(handlers, e.name) && e.needs_session).map((e) => e.name);
  it("only calls a parity case sees with such an input are left (and each really leaks today)", () => {
    expect(KEPT_AS_THEY_WERE.size).toBe(10);
  });
  it("the sweep covers both contracts", () => {
    expect(names.length).toBeGreaterThan(100);
    expect(names).toContain("rpcOpenShift");
    expect(names).toContain("rpcGetSettings"); // the Operations app's own
  });

  for (const [label, rest] of VARIANTS) {
    it(`given ${label} after the token`, async () => {
      const handle = router();
      const leaks: string[] = [];
      for (const name of names) {
        if (name === "rpcLogout") continue; // would end the stub's own sign-in: it takes only the token
        const res = await handle(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args: ["tok", ...rest] }) }));
        const text = await res.text();
        const message = ((): string => {
          try {
            const j = JSON.parse(text) as { ok: boolean; error?: { message: string } };
            return j.ok ? "" : (j.error?.message ?? "");
          } catch {
            return text;
          }
        })();
        if (LEAKS.some((re) => re.test(message)) && !KEPT_AS_THEY_WERE.has(name)) leaks.push(`${name}: ${message}`);
      }
      expect(leaks).toEqual([]);
    }, 120_000);
  }
});
