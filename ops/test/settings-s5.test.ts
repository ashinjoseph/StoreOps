// Card S5 (the review of Dec 5, items B6 and B10): the Settings screen says what each setting does and warns when
// settings disagree. Through the real router, the real handlers and a real database, with invented people.
//
//   - keys nothing reads are not listed (and are still stored; the old app keeps using its own);
//   - each label is written from the code that reads the key (the card-split switches, the ePOS date, the cash manager
//     shown by name), and the stored row's old wording no longer wins;
//   - warnings, each at its edge: the card layout against the ePOS date, the minor limit below the OK limit (already
//     wrong in what was imported), messages on with no token or no number, no template, Clover on without what it needs,
//     the till link on without its address or key, the cash manager no longer active, the archive days against the
//     storage rule, and none of them when the pair agrees;
//   - the one refusal at save: the minor limit below the OK limit, in both directions, with the audit rows untouched.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setPin } from "../src/auth/pin";
import { connect, type Db } from "../src/db/client";
import { mergeOpsContract, parseRpcContract } from "../src/rpc/contract";
import { ERROR_PREFIXED, handlers, resolveSession } from "../src/rpc/registry";
import { createRpcRouter } from "../src/rpc/router";
import { NOT_SHOWN } from "../src/modules/settings";
import { createTestDb, type TestDb } from "./helpers/db";

const PEPPER = "test-pepper-not-a-secret";
// Friday 20 November 2026, 09:00 Toronto.
const NOW = new Date("2026-11-20T14:00:00Z");
const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const contract = parseRpcContract(mergeOpsContract(read("../contracts/rpc.json"), read("../contracts/rpc-ops.json")));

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
  await owner.query("delete from ops.audit_log");
  await owner.query("delete from ops.config");
  await owner.query("update ops.staff set active = true");
});

const TOKENS = { WHATSAPP_API_TOKEN: "WA-SECRET-aaaa1111", CLOVER_CSTORE_TOKEN: "CLV-C-bbbb2222", CLOVER_VAPE_TOKEN: "CLV-V-cccc3333", TILL_API_KEY: "TILL-dddd4444" };
let env: Record<string, unknown> = { PIN_PEPPER: PEPPER, ...TOKENS };
const router = () =>
  createRpcRouter({ contract, handlers, openDb: () => connect(testDb.appUrl), resolveSession, errorPrefixed: ERROR_PREFIXED, env, now: () => NOW, log: () => undefined });
async function call(name: string, args: unknown[]) {
  const res = await router()(new Request(`https://ops.test/rpc/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ args }) }));
  return (await res.json()) as { ok: boolean; result?: any; error?: { message: string } };
}
async function adminToken(): Promise<string> {
  return (await call("rpcLogin", ["Ada Quill", "1111"])).result.token as string;
}
async function config(values: Record<string, string | null>): Promise<void> {
  await owner.query("delete from ops.config");
  for (const [k, v] of Object.entries(values)) await owner.query("insert into ops.config (key, value) values ($1, $2)", [k, v]);
}
interface Listed {
  settings: Array<{ key: string; value: string | null; description: string; group: string; shown?: string; isDefault: boolean }>;
  warnings: Array<{ group: string; text: string }>;
}
async function listed(): Promise<Listed> {
  const r = await call("rpcGetSettings", [await adminToken()]);
  expect(r.ok).toBe(true);
  return r.result as Listed;
}
const warned = async (): Promise<string[]> => (await listed()).warnings.map((w) => w.text);
const audits = () => owner.query<{ action: string }>("select action from ops.audit_log where action = 'config.update'");
const stored = async (key: string) => (await owner.maybeOne<{ value: string | null }>("select value from ops.config where key = $1", [key]))?.value;

describe("keys nothing reads are not listed", () => {
  it("the three are absent from the answer the page gets, in every group, and the others are all there", async () => {
    await config({ commission_run_day: "3", commission_run_hour: "7", timezone: "America/Halifax", session_hours: "12" });
    const got = await listed();
    const keys = got.settings.map((s) => s.key);
    for (const k of Object.keys(NOT_SHOWN)) expect(keys, k).not.toContain(k);
    expect(Object.keys(NOT_SHOWN).sort()).toEqual(["commission_run_day", "commission_run_hour", "timezone"]);
    expect(keys).toContain("commission_run_paused");
    expect(keys).toContain("session_hours");
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("they stay stored: listing changes nothing, and the old app's values are still in the table", async () => {
    await config({ commission_run_day: "3", commission_run_hour: "7", timezone: "America/Halifax" });
    await listed();
    expect(await stored("commission_run_day")).toBe("3");
    expect(await stored("commission_run_hour")).toBe("7");
    expect(await stored("timezone")).toBe("America/Halifax");
    // A stored row of a hidden key is not listed as an "other saved value" either.
    const r = await call("rpcGetSettings", [await adminToken()]);
    expect(r.result.other.map((o: { key: string }) => o.key)).not.toContain("timezone");
  });
});

describe("labels say what the setting does", () => {
  it("the card-split switches say yes means credit and debit apart, and what a blank counts as", async () => {
    const d = Object.fromEntries((await listed()).settings.map((s) => [s.key, s.description]));
    expect(d["cstore_card_split"]).toMatch(/Yes: .*credit and debit separately/);
    expect(d["cstore_card_split"]).toMatch(/No: .*one card total/);
    expect(d["cstore_card_split"]).toMatch(/Blank counts as yes/);
    expect(d["cstore_card_split"]).not.toMatch(/no credit\/debit split/);
    expect(d["vape_card_split"]).toMatch(/Yes: .*credit and debit separately/);
  });

  it("the ePOS date is not 'reporting only': it decides the layout a correction offers", async () => {
    const d = (await listed()).settings.find((s) => s.key === "cstore_epos_from")?.description ?? "";
    expect(d).not.toMatch(/reporting only/i);
    expect(d).toMatch(/correction offers one card total/);
  });

  it("the card difference is checked whether or not the till splits cards, and needs Clover", async () => {
    const d = (await listed()).settings.find((s) => s.key === "card_variance_threshold")?.description ?? "";
    expect(d).not.toMatch(/card_split/);
    expect(d).toMatch(/Clover/);
  });

  it("no label names a setting or uses a developer's word", async () => {
    for (const s of (await listed()).settings) {
      expect(s.description, s.key).not.toMatch(/\b[a-z]+_[a-z_]+\b/); // no key name in a sentence
      expect(s.description, s.key).not.toMatch(/\b(card P\d|audit row|config tab|\/exec|E\.164)\b/i);
      expect(s.description.length, s.key).toBeGreaterThan(10);
    }
  });

  it("the words come from the code, not from what the Sheet's row said", async () => {
    await owner.query("insert into ops.config (key, value, description) values ('cstore_card_split', null, 'cstore till reports ONE card total (ePOS) — no credit/debit split')");
    const d = (await listed()).settings.find((s) => s.key === "cstore_card_split")?.description ?? "";
    expect(d).not.toMatch(/ONE card total \(ePOS\)/);
  });

  it("the cash manager is shown by name, the stored value stays the staff id", async () => {
    await config({ cash_manager_staff_id: "S_002" });
    const row = (await listed()).settings.find((s) => s.key === "cash_manager_staff_id");
    expect(row).toMatchObject({ value: "S_002", shown: "Bram Hale", isDefault: false });
    await owner.query("update ops.staff set active = false where staff_id = 'S_002'");
    expect((await listed()).settings.find((s) => s.key === "cash_manager_staff_id")?.shown).toBe("Bram Hale (no longer active)");
    await config({ cash_manager_staff_id: "S_999" });
    expect((await listed()).settings.find((s) => s.key === "cash_manager_staff_id")?.shown).toBe("not on the staff list");
    await config({});
    expect((await listed()).settings.find((s) => s.key === "cash_manager_staff_id")).not.toHaveProperty("shown");
  });
});

describe("warnings, each at its edge, none when the pair agrees", () => {
  it("nothing is warned on a fresh database", async () => {
    expect(await warned()).toEqual([]);
  });

  it("the cstore's card layout against the ePOS date (today is 2026-11-20 in Toronto)", async () => {
    // From today on: one card total. The close sheet follows the card layout: blank counts as yes (credit and debit).
    await config({ cstore_epos_from: "2026-11-20" });
    expect(await warned()).toEqual([expect.stringMatching(/report one card total from 2026-11-20, but its close sheet still asks for credit and debit/)]);
    await config({ cstore_epos_from: "2026-11-20", cstore_card_split: "false" });
    expect(await warned()).toEqual([]);
    // The day before: still the same disagreement (it has begun).
    await config({ cstore_epos_from: "2026-11-19", cstore_card_split: "true" });
    expect((await warned()).length).toBe(1);
    // A day still ahead: one card total on the close sheet, but corrections of earlier days offer credit and debit.
    await config({ cstore_epos_from: "2026-11-21", cstore_card_split: "false" });
    expect(await warned()).toEqual([expect.stringMatching(/2026-11-21, still ahead/)]);
    await config({ cstore_epos_from: "2026-11-21", cstore_card_split: "true" });
    expect(await warned()).toEqual([]);
    // No date: nothing to compare.
    await config({ cstore_card_split: "false" });
    expect(await warned()).toEqual([]);
    // A text that is not a day is left to the save's own check.
    await config({ cstore_epos_from: "soon" });
    expect(await warned()).toEqual([]);
  });

  it("the minor limit below the OK limit, as imported (a save would refuse it); equal is allowed", async () => {
    await config({ variance_ok_threshold: "10", variance_minor_threshold: "5" });
    expect(await warned()).toEqual([expect.stringMatching(/minor variance \(\$5\.00\) is below .* OK \(\$10\.00\)/)]);
    await config({ variance_ok_threshold: "10", variance_minor_threshold: "10" });
    expect(await warned()).toEqual([]);
    // Blank minor reads as 30: an OK limit of 40 is then above it.
    await config({ variance_ok_threshold: "40" });
    expect((await warned()).length).toBe(1);
  });

  it("messages on, with no token, no number, no address, or not Meta's address", async () => {
    const on = { notifier_enabled: "true", whatsapp_template_shift_close: "t" };
    const good = { ...on, whatsapp_api_url: "https://graph.facebook.com/v21.0/100000000000001/messages", whatsapp_target_number: "14165550100" };
    await config(good);
    expect(await warned()).toEqual([]);
    // Off: nothing to warn about, whatever is missing.
    await config({ ...good, notifier_enabled: "false", whatsapp_target_number: null });
    expect(await warned()).toEqual([]);
    await config({ ...good, whatsapp_target_number: null });
    expect(await warned()).toEqual(["Messages are on but cannot be sent: no phone number to send to is set."]);
    await config({ ...good, whatsapp_api_url: "https://example.com/x" });
    expect(await warned()).toEqual(["Messages are on but cannot be sent: the WhatsApp address is not one on graph.facebook.com."]);
    await config({ ...good, whatsapp_api_url: null });
    expect(await warned()).toEqual(["Messages are on but cannot be sent: the WhatsApp address is not set."]);
    env = { PIN_PEPPER: PEPPER, ...TOKENS, WHATSAPP_API_TOKEN: "" };
    try {
      await config(good);
      expect(await warned()).toEqual(["Messages are on but cannot be sent: the access token is not set."]);
      await config({ ...good, whatsapp_target_number: null });
      expect(await warned()).toEqual(["Messages are on but cannot be sent: the access token is not set; no phone number to send to is set."]);
    } finally {
      env = { PIN_PEPPER: PEPPER, ...TOKENS };
    }
  });

  it("messages on with no template at all: plain text reaches only a recent chat", async () => {
    const base = { notifier_enabled: "true", whatsapp_api_url: "https://graph.facebook.com/v21.0/100000000000001/messages", whatsapp_target_number: "14165550100" };
    await config(base);
    expect(await warned()).toEqual([expect.stringMatching(/no message template is set/)]);
    await config({ ...base, whatsapp_template_name: "generic" });
    expect(await warned()).toEqual([]);
  });

  it("Clover on without a merchant ID or a token for each till", async () => {
    await config({ clover_enabled: "true", clover_cstore_merchant_id: "C1", clover_vape_merchant_id: "V1" });
    expect(await warned()).toEqual([]);
    await config({ clover_enabled: "true", clover_cstore_merchant_id: "C1" });
    expect(await warned()).toEqual(["Clover is on but cards cannot be checked: the vape has no merchant ID."]);
    env = { PIN_PEPPER: PEPPER, ...TOKENS, CLOVER_CSTORE_TOKEN: "" };
    try {
      await config({ clover_enabled: "true", clover_cstore_merchant_id: "C1", clover_vape_merchant_id: "V1" });
      expect(await warned()).toEqual(["Clover is on but cards cannot be checked: the cstore's access token is not set."]);
    } finally {
      env = { PIN_PEPPER: PEPPER, ...TOKENS };
    }
    await config({ clover_enabled: "false" });
    expect(await warned()).toEqual([]);
  });

  it("the till link on without its address or key", async () => {
    await config({ till_enabled: "true", till_api_url: "https://office.scarbromart.ca/ops/v1", till_key_expires_on: "2027-03-01" });
    expect(await warned()).toEqual([]);
    await config({ till_enabled: "true", till_key_expires_on: "2027-03-01" });
    expect(await warned()).toEqual(["The till link is on but cannot be used: its address is not set, or is not one of the till's own."]);
    env = { PIN_PEPPER: PEPPER, ...TOKENS, TILL_API_KEY: "" };
    try {
      await config({ till_enabled: "true", till_api_url: "https://office.scarbromart.ca/ops/v1", till_key_expires_on: "2027-03-01" });
      expect(await warned()).toEqual(["The till link is on but cannot be used: its key is not set."]);
    } finally {
      env = { PIN_PEPPER: PEPPER, ...TOKENS };
    }
  });

  it("a cash manager who is gone or no longer active", async () => {
    await config({ cash_manager_staff_id: "S_002" });
    expect(await warned()).toEqual([]);
    await owner.query("update ops.staff set active = false where staff_id = 'S_002'");
    expect(await warned()).toEqual([expect.stringMatching(/^Bram Hale is set to hold the cash but is no longer active/)]);
    await config({ cash_manager_staff_id: "S_999" });
    expect(await warned()).toEqual([expect.stringMatching(/not on the staff list/)]);
  });

  it("the archive days against the storage rule's 30: below, equal, above, blank", async () => {
    await config({ receipt_archive_after_days: "30" });
    expect(await warned()).toEqual([]);
    await config({});
    expect(await warned()).toEqual([]);
    await config({ receipt_archive_after_days: "31" });
    expect(await warned()).toEqual([expect.stringMatching(/after 31 days.*open archived files unasked/)]);
    await config({ receipt_archive_after_days: "29" });
    expect(await warned()).toEqual([expect.stringMatching(/after 29 days.*hold back previews/)]);
  });

  it("archiving switched off (3650, the most the setting takes) is not warned about: it is what the setup guide asks for", async () => {
    // Dec 6: the storage rule that moved files to the cheaper class cost more than it saved, so the guide now says
    // no rule and 3650 here. A warning about differing from a rule's 30 days would then be telling the owner off
    // for following it.
    await config({ receipt_archive_after_days: "3650" });
    expect(await warned()).toEqual([]);
    await config({ receipt_archive_after_days: "3649" });
    expect(await warned()).toEqual([expect.stringMatching(/after 3649 days/)]);
  });

  it("each warning shows in its own group", async () => {
    await config({ cstore_epos_from: "2026-11-20", till_enabled: "true", receipt_archive_after_days: "31" });
    const w = (await listed()).warnings;
    expect(w.map((x) => x.group).sort()).toEqual(["Other", "Till", "Tills and cash"]);
  });
});

describe("the one refusal: the minor limit below the OK limit", () => {
  async function update(key: string, value: unknown) {
    return call("rpcUpdateSetting", [await adminToken(), { key, value }]);
  }
  async function refused(key: string, value: unknown, message: RegExp): Promise<void> {
    const before = await owner.query("select key, value from ops.config order by key");
    const n = (await audits()).length;
    const r = await update(key, value);
    expect(r.ok).toBe(false);
    expect(r.error?.message).toMatch(message);
    expect(r.error?.message).not.toMatch(/variance_|_threshold/); // in words, no key names
    expect(await owner.query("select key, value from ops.config order by key")).toEqual(before);
    expect(await audits()).toHaveLength(n);
  }

  it("a minor limit below the OK limit is refused, at its edge: equal is accepted", async () => {
    await config({ variance_ok_threshold: "10" });
    await refused("variance_minor_threshold", "9.99", /minor variance cannot be less than .* OK \(\$10\.00 now\)/);
    expect((await update("variance_minor_threshold", "10")).ok).toBe(true);
    expect(await stored("variance_minor_threshold")).toBe("10");
    expect((await update("variance_minor_threshold", "10.01")).ok).toBe(true);
  });

  it("an OK limit above the minor limit is refused too, and the default counts as what it reads as", async () => {
    await config({ variance_minor_threshold: "20" });
    await refused("variance_ok_threshold", "20.01", /OK cannot be more than .* minor \(\$20\.00 now\)/);
    expect((await update("variance_ok_threshold", "20")).ok).toBe(true);
    // Minor not set reads as 30: an OK of 31 is refused, 30 is not.
    await config({});
    await refused("variance_ok_threshold", "31", /\$30\.00 now/);
    expect((await update("variance_ok_threshold", "30")).ok).toBe(true);
  });

  it("back to the default is checked as the value it reads as", async () => {
    await config({ variance_ok_threshold: "40", variance_minor_threshold: "50" });
    await refused("variance_minor_threshold", "", /\$40\.00 now/); // blank minor reads as 30, below the OK limit of 40
    await config({ variance_ok_threshold: "10", variance_minor_threshold: "50" });
    expect((await update("variance_minor_threshold", "")).ok).toBe(true); // 30 is not below 10
    expect(await stored("variance_minor_threshold")).toBeNull();
  });

  it("a refusal needs no key name and the screen's text is the server's", async () => {
    await config({ variance_ok_threshold: "10" });
    const r = await update("variance_minor_threshold", "1");
    expect(r.error?.message).toBe("The most that counts as a minor variance cannot be less than the most that counts as OK ($10.00 now): choose $10.00 or more, or lower the OK amount first.");
  });
});
