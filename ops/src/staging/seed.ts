// The staging seed (card P2-10b): load the fictional store into the hosted staging database, once, when the owner
// asks for it, so the hosted app can be tried on a phone before any real data goes near it.
//
// Run by ops/tools/seed-staging.ts, from ONE step of .github/workflows/ops-staging-deploy.yml and nothing else.
// What it does, in order, and stops at the first refusal:
//
//   1. OPS_SEED_TARGET must be "staging" (only that workflow step sets it).
//   2. The repository variable OPS_STAGING_SEED: empty or absent, "not asked for", nothing is done (no
//      connection, no secret needed); "fictional", go on; anything else, refused. No value loads real data.
//   3. Every setting it needs is there and good, all checked before connecting, each problem named (never its
//      value): OPS_DB_OWNER_URL (+ OPS_DB_CA_CERT, the migrations' TLS rule: migrationClientConfig),
//      OPS_STAGING_PIN_PEPPER (16 characters or more, as the import requires), OPS_STAGING_SEED_PIN (6 to 8
//      digits, not an easy one).
//   4. The database holds nothing: checkEmpty, the import's own test, over every table the import loads. A
//      database that holds anything is never touched: the fictional load already there (its marker, below) is
//      "nothing was loaded" and exit 0; anything else is refused.
//   5. The load: the fixture's tabs (scripts/docs/fixtures.js, booted exactly as the tests boot it) through
//      importTabs, the import tool's own path, in ONE transaction that checks the database again, loads, checks
//      the counts and commits only with zero rejects. Three changes are made to the tabs first, and only these:
//        - every person's login code becomes the owner's OPS_STAGING_SEED_PIN, so the import's rule hashes THAT
//          with OPS_STAGING_PIN_PEPPER: no fixture PIN (1111 ...) reaches the hosted database;
//        - the settings that would make the app call out or that name a phone number are switched off
//          (OUTWARD_OVERRIDES), and the wrong-PIN lockout is a day (SETTING_OVERRIDES, card R5);
//        - one audit_log row, the marker: action staging.seeded.
//
// THE MARKER is that audit row (MARKER_ACTION, actor SYSTEM, fixed id MARKER_LOG_ID), not a setting: the app
// can add audit rows but never change or remove one (the grants), it shows on the Audit screen, it needs no
// migration, no contract change and no new config key, and audit_log is one of the tables the real import
// refuses to load into when it holds a row, so fictional and real data can never be mixed.
//
// Prints counts only: never a name, the PIN, the pepper or the connection string.
import pg from "pg";
import { checkEmpty } from "../import/database-checks";
import { ImportRefused } from "../import/errors";
import { readContract } from "../import/load";
import { MIN_PEPPER_LENGTH } from "../import/rules";
import { importTabs, sheetTables } from "../import/run";
import type { SheetTab } from "../import/sheet-to-db";
import { ownerReadMark } from "../db/environment-owner";
import { describeConnectFailure, migrationClientConfig, TlsSettingError } from "../db/tls";
import { FIXTURE_FILE, type BootedFixture } from "./fictional-store";

export const GUIDE_SECTION = `docs/guides/hosted-deploy.md, "Try it with the fictional store"`;
/** The one value of OPS_STAGING_SEED that loads anything. */
export const FICTIONAL = "fictional";
export const MARKER_ACTION = "staging.seeded";
export const MARKER_LOG_ID = "LOG_STAGING_SEEDED_FICTIONAL";
export const ALREADY = "the staging database already holds data: nothing was loaded";

/**
 * Settings of the fixture that would let the staging app call someone, or that name a phone number: written
 * with these values instead. (whatsapp_api_token is a secret: the import never stores it. clover_enabled is
 * already "false" in the fixture; till_enabled and assistants_enabled are not in it, so they read their
 * default, false. Tests check all of them.)
 */
export const OUTWARD_OVERRIDES: Readonly<Record<string, string>> = {
  notifier_enabled: "false", // the fixture has TRUE: WhatsApp messages on shift open and close
  whatsapp_target_number: "", // the fixture names two (fictional, 555) phone numbers
  whatsapp_api_url: "", // the fixture's Meta Cloud API address, with a phone-number id in it
};

/**
 * Settings of the fixture written with these values for another reason than calling out (card R5). Written
 * whether or not the fixture's config tab has the row.
 */
export const SETTING_OVERRIDES: Readonly<Record<string, string>> = {
  login_lockout_mins: "1440", // the fixture's (the old app's) 60: a day, as the owner chose (ADR-0034); a known phone is never locked out
};

export type SeedOutcome = "seeded" | "already" | "not-asked";

type Env = Readonly<Record<string, string | undefined>>;

const present = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";
const error = (text: string): string => `::error::${text}`;

// ---- the PIN ---------------------------------------------------------------------------------------------

const TOO_COMMON = new Set(["000000", "111111", "123456", "654321"]);

/** Why the PIN cannot be used, in words that never show it; null when it can. */
export function pinProblem(pin: string): string | null {
  if (!/^[0-9]{6,8}$/.test(pin)) return "OPS_STAGING_SEED_PIN must be 6 to 8 digits and nothing else (no spaces)";
  if (TOO_COMMON.has(pin)) return "OPS_STAGING_SEED_PIN is one of the first PINs anyone would try: choose another";
  if (/^(\d)\1+$/.test(pin)) return "OPS_STAGING_SEED_PIN is one digit repeated: choose another";
  const steps = [...pin].slice(1).map((d, i) => Number(d) - Number(pin[i]));
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return "OPS_STAGING_SEED_PIN is a straight run of digits (up or down): choose another";
  return null;
}

// ---- the settings ----------------------------------------------------------------------------------------

export interface SeedSettings {
  ownerUrl: string;
  caCert: string | undefined;
  pepper: string;
  pin: string;
  commit: string;
}

export type Decision = { kind: "not-asked"; lines: string[] } | { kind: "refused"; lines: string[] } | { kind: "go"; settings: SeedSettings };

/** Everything decided from the environment alone, before any connection. */
export function decide(env: Env): Decision {
  if (env["OPS_SEED_TARGET"] !== "staging") {
    return {
      kind: "refused",
      lines: [error(`the seed runs only from the staging workflow's own step (OPS_SEED_TARGET=staging is not set): nothing was loaded (${GUIDE_SECTION}).`)],
    };
  }
  const asked = (env["OPS_STAGING_SEED"] ?? "").trim();
  if (asked === "") {
    return { kind: "not-asked", lines: ["seed: not asked for (the repository variable OPS_STAGING_SEED is empty): nothing was done."] };
  }
  if (asked !== FICTIONAL) {
    return {
      kind: "refused",
      lines: [
        error(
          `the repository variable OPS_STAGING_SEED holds a value this step does not know. The only value is ${FICTIONAL} (load the fictional store); empty means nothing is loaded. No value loads real data. Nothing was loaded (${GUIDE_SECTION}).`,
        ),
      ],
    };
  }
  const lines: string[] = [];
  const ownerUrl = env["OPS_DB_OWNER_URL"];
  if (!present(ownerUrl)) lines.push(error(`the GitHub secret OPS_DB_OWNER_URL is missing or empty (docs/guides/hosted-deploy.md, "Step 2").`));
  const pepper = env["OPS_STAGING_PIN_PEPPER"];
  if (pepper === undefined || pepper === "") {
    lines.push(error(`the GitHub secret OPS_STAGING_PIN_PEPPER is missing or empty: add it, with the same value as the Worker's PIN_PEPPER (${GUIDE_SECTION}, item 1).`));
  } else if (pepper.length < MIN_PEPPER_LENGTH) {
    lines.push(error(`the GitHub secret OPS_STAGING_PIN_PEPPER is shorter than ${MIN_PEPPER_LENGTH} characters: it must be the same value as the Worker's PIN_PEPPER (${GUIDE_SECTION}, item 1).`));
  }
  const pin = env["OPS_STAGING_SEED_PIN"];
  if (pin === undefined || pin === "") {
    lines.push(error(`the GitHub secret OPS_STAGING_SEED_PIN is missing or empty: add the PIN of 6 to 8 digits the fictional people will sign in with (${GUIDE_SECTION}, item 2).`));
  } else {
    const problem = pinProblem(pin);
    if (problem !== null) lines.push(error(`${problem} (${GUIDE_SECTION}, item 2).`));
  }
  const caCert = present(env["OPS_DB_CA_CERT"]) ? env["OPS_DB_CA_CERT"] : undefined;
  if (present(ownerUrl)) {
    try {
      migrationClientConfig(ownerUrl.trim(), { caCert });
    } catch (e) {
      lines.push(error(`${e instanceof TlsSettingError ? e.message : "OPS_DB_OWNER_URL cannot be used"} (docs/guides/hosted-deploy.md, "Step 2").`));
    }
  }
  if (lines.length > 0) return { kind: "refused", lines: [...lines, error("nothing was loaded.")] };
  const sha = env["GITHUB_SHA"];
  return {
    kind: "go",
    settings: {
      ownerUrl: (ownerUrl as string).trim(),
      caCert,
      pepper: pepper as string,
      pin: pin as string,
      commit: typeof sha === "string" && /^[0-9a-f]{7,40}$/.test(sha) ? sha : "unknown (not run by the workflow)",
    },
  };
}

// ---- the tabs --------------------------------------------------------------------------------------------

const col = (tab: SheetTab, name: string): number => {
  const at = tab.header.findIndex((h) => String(h ?? "").trim() === name);
  if (at < 0) throw new Error(`the fixture's ${tab.tab} tab has no ${name} column`);
  return at;
};

/** The marker row's details: what was loaded, by what, from which commit. No secret, no name. */
export const markerDetails = (commit: string): string =>
  `the fictional store of ${FIXTURE_FILE}, loaded by ops/tools/seed-staging.ts at commit ${commit}. Not real data. Switched off so it calls nobody: ${Object.keys(OUTWARD_OVERRIDES).join(", ")}.`;

/**
 * The fixture's tabs as the seed loads them: a copy (the booted fixture is not changed), with every login code
 * replaced by `pin`, the outward settings overridden, and the marker row added to audit_log.
 */
export function fictionalTabs(boot: BootedFixture, pin: string, commit: string, now: Date): SheetTab[] {
  const tabs = structuredClone(boot.tabs);
  const tab = (name: string): SheetTab => {
    const t = tabs.find((x) => x.tab === name);
    if (!t) throw new Error(`the fixture has no ${name} tab`);
    return t;
  };
  const staff = tab("staff");
  const code = col(staff, "login_code");
  for (const row of staff.rows) row[code] = pin;

  const config = tab("config");
  const key = col(config, "key");
  const value = col(config, "value");
  const set = new Set<string>();
  for (const row of config.rows) {
    const k = String(row[key] ?? "").trim();
    if (Object.hasOwn(OUTWARD_OVERRIDES, k)) row[value] = OUTWARD_OVERRIDES[k] as string;
    if (Object.hasOwn(SETTING_OVERRIDES, k)) {
      row[value] = SETTING_OVERRIDES[k] as string;
      set.add(k);
    }
  }
  for (const [k, v] of Object.entries(SETTING_OVERRIDES)) {
    if (set.has(k)) continue;
    const row: unknown[] = config.header.map(() => "");
    row[key] = k;
    row[value] = v;
    config.rows.push(row);
  }

  const log = tab("audit_log");
  const cells: Record<string, unknown> = {
    log_id: MARKER_LOG_ID,
    timestamp: now,
    actor_id: "SYSTEM",
    action: MARKER_ACTION,
    target_type: "database",
    target_id: "ops",
    before: "",
    after: "",
    details: markerDetails(commit),
  };
  log.rows.push(log.header.map((h) => cells[String(h ?? "").trim()] ?? ""));
  return tabs;
}

// ---- the run ---------------------------------------------------------------------------------------------

export interface SeedDeps {
  env: Env;
  print: (line: string) => void;
  /** The fixture, booted (the tool boots it; tests pass one booted once). */
  boot: () => BootedFixture;
  now?: () => Date;
}

export interface SeedRun {
  code: number;
  outcome: SeedOutcome | "refused";
}

/** Does the database carry the marker of the fictional load? */
async function isFictional(client: pg.Client): Promise<boolean> {
  const r = await client.query<{ yes: boolean }>("select exists (select 1 from ops.audit_log where action = $1 and log_id = $2) as yes", [MARKER_ACTION, MARKER_LOG_ID]);
  return r.rows[0]?.yes === true;
}

/** A failure in words: the import's refusals as they are; a database error by its code and names only. */
function describe(e: unknown): string {
  if (e instanceof ImportRefused || e instanceof TlsSettingError) return e.message;
  const o = (typeof e === "object" && e !== null ? e : {}) as Record<string, unknown>;
  if (typeof o["code"] === "string" && /^[0-9A-Z]{5}$/.test(o["code"])) {
    const table = typeof o["table"] === "string" && o["table"] !== "" ? o["table"] : o["importTable"];
    return `${o["code"] === "42501" ? "permission denied" : "the database refused a statement"} (${o["code"]}${typeof table === "string" ? `, table ${table}` : ""})`;
  }
  return describeConnectFailure(e);
}

export async function seedStaging(deps: SeedDeps): Promise<SeedRun> {
  const d = decide(deps.env);
  if (d.kind !== "go") {
    for (const l of d.lines) deps.print(l);
    return d.kind === "not-asked" ? { code: 0, outcome: "not-asked" } : { code: 1, outcome: "refused" };
  }
  const s = d.settings;
  const contract = readContract();
  const tables = sheetTables(contract);

  let client: pg.Client;
  try {
    client = new pg.Client(migrationClientConfig(s.ownerUrl, { caCert: s.caCert }));
    client.on("error", () => undefined);
    await client.connect();
  } catch (e) {
    deps.print(error(`could not connect to the staging database: ${describe(e)}. Nothing was loaded.`));
    return { code: 1, outcome: "refused" };
  }
  try {
    // Card K2 (ADR-0045): before anything else, the database must not say it is production (or a computer's own,
    // local): the fictional store is never loaded there, whatever else is true.
    const mark = await ownerReadMark(client);
    if (mark === "production" || mark === "local") {
      deps.print(error(`the database that the GitHub secret OPS_DB_OWNER_URL points at says it is ${mark}, not staging: nothing was loaded. Point OPS_DB_OWNER_URL at the staging database, or unset the variable OPS_STAGING_SEED (${GUIDE_SECTION}).`));
      return { code: 1, outcome: "refused" };
    }
    // The import's own test, before anything is booted or written. It runs again inside the load's transaction.
    try {
      await checkEmpty(client, tables);
    } catch (e) {
      if (!(e instanceof ImportRefused)) throw e;
      if (await isFictional(client)) {
        deps.print(`seed: ${ALREADY} (it is the fictional store, marked by the audit row ${MARKER_ACTION}).`);
        return { code: 0, outcome: "already" };
      }
      deps.print(
        error(
          `${ALREADY}, and it is NOT the fictional load (no ${MARKER_ACTION} mark): the seed never adds to, changes or deletes what is there. Unset the variable OPS_STAGING_SEED, and see ${GUIDE_SECTION}, item 7, before deciding anything. ${e.message}`,
        ),
      );
      return { code: 1, outcome: "refused" };
    }

    const boot = deps.boot();
    const load = fictionalTabs(boot, s.pin, s.commit, (deps.now ?? (() => new Date()))());
    const { result, rules, committed } = await importTabs(client, {
      load,
      dryRun: false,
      accepted: 0,
      openSessionsBlank: false,
      pepper: s.pepper,
      contract,
      storeId: "store_main",
      actor: "tool:seed-staging",
    });
    if (!committed) {
      deps.print(error(`the fictional store did not load cleanly (${result.rejects.length} row(s) refused by the database): nothing was kept. This is a fault in the code, not in a setting.`));
      return { code: 1, outcome: "refused" };
    }
    const loaded = tables.map((t) => [t, result.counts[t]?.inserted ?? 0] as const).filter(([, n]) => n > 0);
    const rows = loaded.reduce((a, [, n]) => a + n, 0);
    deps.print(`seed: loaded the fictional store (${FIXTURE_FILE}; nothing real): ${loaded.length} tables, ${rows} rows, in one transaction.`);
    for (const [t, n] of loaded) deps.print(`  ${t}: ${n}`);
    deps.print(`seed: ${rules.pins.hashed} people, every one with the PIN in OPS_STAGING_SEED_PIN, hashed with OPS_STAGING_PIN_PEPPER.`);
    deps.print(`seed: switched off so the staging app calls nobody: ${Object.keys(OUTWARD_OVERRIDES).join(", ")}.`);
    deps.print(`seed: marked as the fictional load: the audit row ${MARKER_ACTION}.`);
    return { code: 0, outcome: "seeded" };
  } catch (e) {
    deps.print(error(`the seed failed: ${describe(e)}. Nothing was kept.`));
    return { code: 1, outcome: "refused" };
  } finally {
    await client.end().catch(() => undefined);
  }
}
