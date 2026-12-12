// Settings: what an admin may read and change in `ops.config` from the Settings screen (card P4-09).
// It exists only in the Operations app (ADR-0023): until now an admin changed a setting by editing a
// cell of the Sheet's config tab; with no Sheet there has to be a screen, and the screen has to refuse
// what a cell would have let through.
//
// What is kept apart:
//   - A SECRET (the credentials: the WhatsApp token, the two Clover tokens and the till key) lives in a Worker binding and never in this table. It is listed
//     by binding name and whether it holds a value, and nothing else (not the value, not its length).
//     It cannot be edited here. An unknown key whose name looks like a credential is treated the same
//     way: neither shown nor edited.
//   - A SETTING of the registry (lib/config-keys.ts) is listed with its default and how it is read, and
//     is checked against the rule of the code that reads it, so a value is refused here exactly where a
//     reader would misread it (a zero read as the default, a number that is not a number, an address the
//     token would not be sent to).
//   - OTHER rows (a key the registry does not know, e.g. the shopping-list template) can be edited as
//     plain text, but never invented.
//   - Card R2 (ADR-0035): the report pages' secret (public_report_secret, kind "stored") is never listed,
//     typed or returned; `reportLink` says only whether it is set and whether messages carry the link.
//     public_report_url is listed, and audited, with its `k` hidden (•••); a value with a `k` cannot be typed.
//
//   - Card S5 (review B6, B11): a key nothing in this app reads is not listed (NOT_SHOWN; it stays in the table
//     and in the old app). Every label says what the code that reads the key does. Pairs of settings that
//     must agree are checked as WARNINGS on the screen (`warnings`), never as a refusal, except one: the
//     "minor" limit below the "OK" limit is refused at save, since a variance's status would be nonsense.
//
// A blank value (empty, null, missing, only spaces) is stored as NULL: "use the default". Never ''. The
// database role cannot delete a config row, and none is ever deleted: blank is how a setting goes back
// to its default.
//
// A write locks the row first (inserting it, empty, when there is none), so two edits of one key cannot
// interleave and the audit rows chain: the second's `before` is the first's `after`. The audit row holds
// the old and new value, except for the recipients list: phone numbers are personal data, so there each
// number is masked to its last four digits and the count is kept.
//
// The time is the caller's `now`; no clock, no environment and no randomness is read here, and SQL
// takes values as parameters only.
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import { CONFIG_KEYS, SECRET_KEYS, configKeySpec, type ConfigKey } from "../lib/config-keys";
import { formatDate } from "../lib/dates";
import { archiveAfterDays } from "../receipts/archive";
import { Config, maybeSecret } from "../lib/config";
import { isCloverUrl } from "./clover";
import { isMetaUrl } from "./notifier";
import { cardSplitFor } from "./sales";
import { tillBaseUrl } from "../till/address";
import { keyExpiryWarning, type KeyExpiry } from "./till-link";
import * as reportLink from "./report-link";

export const GROUPS = ["Tills and cash", "Sign-in", "WhatsApp", "Clover", "Till", "Commissions", "Public report", "Other", "Deliveries", "Assistants"] as const;
export type Group = (typeof GROUPS)[number];

/** The order the screen shows: group by group, the keys of each in this order. */
const LAYOUT: ReadonlyArray<readonly [Group, readonly string[]]> = [
  ["Tills and cash", ["cstore_default_opening_float", "vape_default_opening_float", "lotto_reserve_default", "variance_ok_threshold", "variance_minor_threshold", "card_variance_threshold", "cstore_card_split", "vape_card_split", "cstore_epos_from", "cash_manager_staff_id", "cash_handover_stale_days"]],
  ["Sign-in", ["session_hours", "login_max_fails", "login_lockout_mins"]],
  ["WhatsApp", ["notifier_enabled", "whatsapp_target_number", "whatsapp_api_url", "whatsapp_template_name", "whatsapp_template_lang", "whatsapp_template_shift_open", "whatsapp_template_shift_close", "whatsapp_template_shift_close_cstore", "whatsapp_template_shift_close_vape"]],
  ["Clover", ["clover_enabled", "clover_base_url", "clover_cstore_merchant_id", "clover_vape_merchant_id"]],
  ["Till", ["till_enabled", "till_api_url", "till_key_expires_on"]],
  ["Commissions", ["commission_run_paused"]],
  ["Public report", ["public_report_url"]],
  ["Other", ["cstore_business_name", "vape_business_name", "receipt_max_mb", "receipt_archive_after_days", "hst_rate_percent", "price_rise_flag_percent", "buy_verdict_percent", "buy_stale_days", "buy_old_days"]],
  ["Deliveries", ["whatsapp_template_delivery_eta", "delivery_start_address"]],
  ["Assistants", ["assistants_enabled", "assistant_calls_per_minute", "assistant_proposals_per_day", "assistant_show_max_mb"]],
];

/**
 * Keys the Settings screen does not list because nothing in this app reads them (card S5, review B6; checked by
 * test/settings-readers.test.ts, which searches every reader, the crons included). They stay in the table and
 * in the old app; a value here changes nothing. The reason is for a person reading the code.
 */
export const NOT_SHOWN: Readonly<Record<string, string>> = {
  commission_run_day: "the Monday run's day is the constant RUN_DAY in src/cron.ts (the cron has no weekday; src/schedule.ts decides), not read from the table",
  commission_run_hour: "the run's hour is the constant RUN_HOUR in src/cron.ts, not read from the table",
  timezone: "every date is worked out in America/Toronto by src/lib/dates.ts; no code reads this key",
};

/**
 * The old app's own freeze settings (card K1, ADR-0044). The import leaves them out, but a row typed into the
 * table by hand must still never be offered here: this app never reads either, and a "read-only" switch that
 * did nothing would mislead. Not listed (not even under Other), and a save is refused.
 */
export const OLD_APP_ONLY: Readonly<Record<string, string>> = {
  app_read_only: "freezes the old Apps Script app after the move; the Operations app never reads it",
  app_moved_to_url: "the old app's link to this one; the Operations app never reads it",
};
const isOldAppOnly = (key: string): boolean => Object.prototype.hasOwnProperty.call(OLD_APP_ONLY, key.trim().toLowerCase());

/**
 * What the screen says about each key (card S5, review B6 and B11): written from the code that reads it, in the owner's
 * words (short, no key names in the sentence). It is the text shown whatever the table row holds: a row imported from the
 * Sheet carries the developer's old wording. The same text is stored in a row made by the first edit of a key.
 */
const DESCRIPTIONS: Readonly<Record<string, string>> = {
  cstore_default_opening_float: "Cash the cstore till should hold when a shift opens, and what is left in it at close (dollars).",
  vape_default_opening_float: "Cash the vape till should hold when a shift opens, and what is left in it at close (dollars).",
  lotto_reserve_default: "Lotto reserve the cstore should hold at close (dollars). A smaller count is shown as short.",
  variance_ok_threshold: "A till's cash can be off by this much or less (dollars) and still count as OK.",
  variance_minor_threshold: "Off by more than the OK amount, up to this (dollars), counts as minor. More than this needs looking into. Never below the OK amount.",
  cstore_business_name: "The cstore's name as the Receipts and Businesses screens show it.",
  vape_business_name: "The vape shop's name as the Receipts and Businesses screens show it.",
  session_hours: "How long a sign-in lasts before the person must sign in again (hours).",
  login_max_fails: "How many wrong PINs a phone that has not signed in before may try before it is locked out. A phone that has signed in before is never locked out.",
  login_lockout_mins: "How long a new phone stays locked out after too many wrong PINs (minutes). A day (1440) is recommended.",
  commission_run_paused: "Yes: Monday's commission run does nothing and proposes no bonuses; Run engine on the Commissions screen still works. No: the run happens by itself on Monday morning.",
  notifier_enabled: "Send the WhatsApp messages (shift open and close). No: nothing is sent.",
  whatsapp_target_number: "Who gets the messages: phone numbers with the country code, no +, such as 14165551234. Separate several with commas.",
  whatsapp_api_url: "Where the messages are sent, from Meta's WhatsApp setup. It must be an address on graph.facebook.com.",
  whatsapp_template_name: "The approved template for a message that has none of its own. Blank: it goes as plain text, which WhatsApp delivers only to someone who wrote to the number in the last 24 hours.",
  whatsapp_template_lang: "Language code of the message templates, such as en.",
  whatsapp_template_shift_open: "The approved template for the shift-opened message. It takes three values: name, till and time.",
  whatsapp_template_shift_close: "The approved template for the close message when the till has none of its own. It takes thirteen values.",
  clover_enabled: "Check the day's card sales against Clover when the day is reconciled. No: cards are not checked.",
  clover_base_url: "Clover's address. Leave it as it is for the live Clover; the sandbox is https://sandbox.dev.clover.com.",
  clover_cstore_merchant_id: "The cstore's Clover merchant ID.",
  clover_vape_merchant_id: "The vape shop's Clover merchant ID. The same as the cstore's when they share one Clover account.",
  card_variance_threshold: "How far a day's card total may be from what Clover shows (dollars) before the day is flagged. Only checked while Clover is on.",
  cstore_card_split: "Yes: the cstore till reports credit and debit separately. No: it reports one card total. Blank counts as yes.",
  vape_card_split: "Yes: the vape till reports credit and debit separately. No: it reports one card total. Blank counts as yes.",
  cstore_epos_from: "The day the cstore moved to the new card machine, which reports one card total (yyyy-mm-dd). From that day a correction offers one card total; before it, credit and debit. The close sheet follows the card layout above, so keep the two in step.",
  whatsapp_template_shift_close_cstore: "The approved template for the cstore's close message. It takes eleven values. Blank: the shared close message is used.",
  whatsapp_template_shift_close_vape: "The approved template for the vape shop's close message. It takes twelve values. Blank: the shared close message is used.",
  cash_manager_staff_id: "The person who holds the business cash; shifts' takings are handed to them. Nobody: cash handling is off.",
  cash_handover_stale_days: "Flag cash that has stayed with a cashier for this many days or more.",
  public_report_url: "The address of the report page the close message links to. Made by Make a new report link, with its key hidden here. Blank: no link is sent.",
  commission_run_day: "Not used by this app: the Monday run's day is fixed.",
  commission_run_hour: "Not used by this app: the run's hour is fixed.",
  timezone: "Not used by this app: every date is worked out in Toronto.",
  till_enabled: "Read the day's sales, people and shifts from the till's own system. No: the link is off. It stays off until the address and the key are set.",
  till_api_url: "The till's address, such as https://office.scarbromart.ca/ops/v1 (staging: https://staging--scarbromart-office.netlify.app/ops/v1). Blank: the link is off.",
  till_key_expires_on: "The day the till key in use expires (yyyy-mm-dd). Type it in when a key is installed. Blank: not recorded.",
  assistants_enabled: "Let AI assistants connect with their keys. No: nothing answers an assistant, key or no key.",
  assistant_calls_per_minute: "How many requests one assistant key may make in a minute.",
  assistant_proposals_per_day: "How many proposals one assistant key may make in a day.",
  assistant_show_max_mb: "The largest receipt file an assistant is shown at once (MB, 1 to 25). A larger one is not shown.",
  receipt_max_mb: "The largest receipt photo or PDF the Receipts screen accepts (MB, 1 to 25).",
  receipt_archive_after_days: "Off unless a number is stored: no receipt file is held back. A number from 1 to 3649 makes a file count as archived after that many days, and the Receipts screen then does not open it unasked. That is only right with a storage rule that moves old files to cheaper storage, which is not advised at this size: it costs more than it saves. 3650 also means off. Clear it to switch it off.",
  hst_rate_percent: "The HST rate (percent) a receipt's tax is checked against: 0 to 30, up to three decimals. Ontario is 13.",
  price_rise_flag_percent: "A cost more than this many percent above the supplier's previous one is flagged on the Costs screen (0.1 to 500). It applies to receipts confirmed after the change.",
  buy_verdict_percent: "Check a price: GOOD BUY when the shelf price per unit is this many percent or more below the last price paid, SKIP when it is more than this above it (0.1 to 100).",
  whatsapp_template_delivery_eta: "Deliveries: the approved WhatsApp template that tells a customer the driver's ETA, with three parameters: first name, order number, time. Blank: no message is sent.",
  delivery_start_address: "Deliveries: where the driver starts from, given to an assistant planning the route. Blank: not said.",
  buy_stale_days: "Check a price: the last price paid is said to be getting stale after this many days (1 to 3650).",
  buy_old_days: "Check a price: after this many days the last price paid is stale and the verdict is low confidence (1 to 3650).",
};

/** What a blank is actually read as, where that differs from the registry default. */
const BLANK_READS: Readonly<Record<string, string>> = { cstore_card_split: "true", vape_card_split: "true" };

// ── Number rules ───────────────────────────────────────────

interface NumberRule {
  min: number;
  max: number;
  /** A whole number only. */
  integer?: boolean;
  /** Zero is refused because the reader turns it into this default. */
  zeroReadsAs?: string;
  /** At most this many decimals (hst_rate_percent: 3). */
  decimals?: number;
}

/** The most receipt_archive_after_days takes, and its "archiving off" value (ten years: no file is that old). */
const ARCHIVE_OFF_DAYS = 3650;
const MONEY_MAX = 1_000_000;
const money = (): NumberRule => ({ min: 0, max: MONEY_MAX });
const threshold = (def: string): NumberRule => ({ min: 0, max: MONEY_MAX, zeroReadsAs: def });

const NUMBER_RULES: Readonly<Record<string, NumberRule>> = {
  cstore_default_opening_float: money(),
  vape_default_opening_float: money(),
  lotto_reserve_default: money(),
  variance_ok_threshold: threshold("1"),
  variance_minor_threshold: threshold("30"),
  card_variance_threshold: threshold("1"),
  session_hours: { min: 1, max: 720, integer: true },
  login_max_fails: { min: 1, max: 100, integer: true },
  login_lockout_mins: { min: 1, max: 10080, integer: true },
  commission_run_day: { min: 0, max: 6, integer: true },
  commission_run_hour: { min: 0, max: 23, integer: true },
  cash_handover_stale_days: { min: 1, max: 365, integer: true },
  assistant_calls_per_minute: { min: 1, max: 600, integer: true },
  assistant_proposals_per_day: { min: 1, max: 5000, integer: true },
  assistant_show_max_mb: { min: 1, max: 25, integer: true },
  receipt_max_mb: { min: 1, max: 25, integer: true },
  receipt_archive_after_days: { min: 1, max: ARCHIVE_OFF_DAYS, integer: true },
  hst_rate_percent: { min: 0, max: 30, decimals: 3 },
  price_rise_flag_percent: { min: 0.1, max: 500, decimals: 2 },
  buy_verdict_percent: { min: 0.1, max: 100, decimals: 2 },
  buy_stale_days: { min: 1, max: 3650, integer: true },
  buy_old_days: { min: 1, max: 3650, integer: true },
};

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

function checkNumber(key: string, text: string): string {
  const rule = NUMBER_RULES[key];
  if (!PLAIN_NUMBER.test(text) || !Number.isFinite(Number(text))) throw new Error(`${key} must be a plain number such as 250 or 250.50`);
  const n = Number(text);
  if (rule === undefined) return text;
  if (rule.decimals !== undefined && (text.split(".")[1] ?? "").length > rule.decimals) throw new Error(`${key} can have at most ${rule.decimals} decimals`);
  if (rule.integer) {
    if (!Number.isInteger(n) || n < rule.min || n > rule.max) throw new Error(`${key} must be a whole number from ${rule.min} to ${rule.max}`);
    return text;
  }
  if (rule.zeroReadsAs !== undefined) {
    if (n <= 0) throw new Error(`${key} must be more than 0 (a zero is read as the default, ${rule.zeroReadsAs})`);
  } else if (n < rule.min) {
    throw new Error(`${key} cannot be less than ${rule.min}`);
  }
  if (n > rule.max) throw new Error(`${key} cannot be more than ${rule.max}`);
  return text;
}

// ── Other rules ────────────────────────────────────────────

/** A control character (a line break, tab, escape, NUL…) or a Unicode line/paragraph separator. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const MAX_TEXT = 500;
const MAX_NUMBERS = 20;

/** The text rules every text value shares: trimmed (the caller has), 500 characters, no control characters. */
function checkText(key: string, text: string): string {
  if (CONTROL.test(text)) throw new Error(`${key} cannot contain a line break or other control character`);
  if ([...text].length > MAX_TEXT) throw new Error(`${key} must be ${MAX_TEXT} characters or fewer`);
  return text;
}

function checkBoolean(key: string, text: string): string {
  const v = text.toLowerCase();
  if (v !== "true" && v !== "false") throw new Error(`${key} must be true or false`);
  return v;
}

/** Digits only per entry, 8 to 15 of them, at most 20 entries, each kept once. */
function checkNumbers(key: string, text: string): string | null {
  const entries = text.split(/[,;\n]+/).map((e) => e.trim()).filter((e) => e !== "");
  const digits: string[] = [];
  entries.forEach((entry, i) => {
    const d = entry.replace(/[\s+\-()]/g, "");
    if (!/^\d{8,15}$/.test(d)) throw new Error(`${key}: number ${i + 1} must be 8 to 15 digits (spaces, +, - and brackets are fine)`);
    if (!digits.includes(d)) digits.push(d);
  });
  if (entries.length > MAX_NUMBERS) throw new Error(`${key}: at most ${MAX_NUMBERS} numbers`);
  return digits.length === 0 ? null : digits.join(",");
}

function checkDate(key: string, text: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) {
    throw new Error(`${key} must be a date written yyyy-mm-dd`);
  }
  return text;
}

function checkZone(key: string, text: string): string {
  try {
    new Intl.DateTimeFormat("en", { timeZone: text });
  } catch {
    throw new Error(`${key}: ${text} is not a time zone name such as America/Toronto`);
  }
  return text;
}

function checkHttps(key: string, text: string): string {
  let ok = false;
  try {
    const u = new URL(text);
    ok = u.protocol === "https:" && u.hostname !== "" && u.username === "" && u.password === "";
  } catch {
    ok = false;
  }
  if (!ok) throw new Error(`${key} must be an https:// address`);
  return text;
}

/** An unknown key shaped like a credential (the registry's own rule for what a secret is called). */
function looksLikeCredential(key: string): boolean {
  return /(_token|_key|_secret)$/i.test(key) || /password/i.test(key);
}

const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

/** The text of an input value: a string, number or boolean as typed; anything else is refused. Null for blank. */
function asText(key: string, v: unknown): string | null {
  if (blank(v)) return null;
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  throw new Error(`${key} must be text, a number, or blank`);
}

// ── Reading ────────────────────────────────────────────────

export interface SettingRow {
  key: string;
  value: string | null;
  default: string;
  /** What a blank is read as, when that is not the default (the card-split switches). */
  blankReads: string;
  read: string;
  description: string;
  isDefault: boolean;
  group: Group;
  /** Card S5: how the value reads on screen when it is not the stored text (the cash manager: the person's name, the stored value stays their id). */
  shown?: string;
}
export interface OtherRow {
  key: string;
  value: string | null;
  description: string;
}
export interface SecretRow {
  key: string;
  binding: string;
  isSet: boolean;
}
export interface SettingsList {
  settings: SettingRow[];
  other: OtherRow[];
  secrets: SecretRow[];
  /** The till key's expiry warning (card P5-02b), so the Settings screen shows it without a second call. Absent when the caller gave no time. */
  tillKeyExpiry?: KeyExpiry;
  /** Card R2: whether the report pages' secret is set and the messages carry the link, never the secret. */
  reportLink: reportLink.LinkStatus;
  /** Card S5: settings that disagree with each other or with what they need, in words; the screen shows each in its group. */
  warnings: SettingWarning[];
}
/** One line of warning: the group it shows in and the sentence (no key names). */
export interface SettingWarning {
  group: Group;
  text: string;
}

interface Row {
  key: string;
  value: string | null;
  description: string | null;
}

const present = (v: string | null | undefined): string | null => (v === null || v === undefined || v === "" ? null : v);

/** What a listed value shows: public_report_url with its secret hidden (card R2); every other value as stored. */
const shownValue = (key: string, v: string | null): string | null => (key === reportLink.URL_KEY ? reportLink.masked(v) : v);

/** A registry key says what this app does with it (DESCRIPTIONS), whatever the row holds; any other row keeps its own text. */
function describe(key: string, rowDescription: string | null | undefined): string {
  return DESCRIPTIONS[key] ?? ((rowDescription ?? "").trim() || key);
}

const usd = (n: number): string => "$" + n.toFixed(2);

/**
 * Settings that disagree with each other or with what they need (card S5, review B6), in words, none of them a
 * refusal. Pure: the config, the Worker's bindings, the clock (the card-layout check needs the day) and whether
 * the cash manager is an active person. A warning shows in the group of its first setting.
 */
export function warningsFor(config: Config, env: Readonly<Record<string, unknown>>, now: Date | undefined, cashManager: { name: string; active: boolean } | "missing" | null): SettingWarning[] {
  const out: SettingWarning[] = [];

  // cstore: the close sheet follows cstore_card_split; a correction of a day follows cstore_epos_from first.
  const from = config.value("cstore_epos_from", "").trim();
  if (now !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
    const split = cardSplitFor(config, "cstore");
    const today = formatDate(now);
    const singleToday = today >= from;
    if (singleToday && split) {
      out.push({ group: "Tills and cash", text: `The cstore is set to report one card total from ${from}, but its close sheet still asks for credit and debit. Set the cstore card layout to one card total, so the two agree.` });
    } else if (!singleToday && !split) {
      out.push({ group: "Tills and cash", text: `The cstore's close sheet asks for one card total, but the day it moves to one card total is ${from}, still ahead: corrections of earlier days will offer credit and debit. Set the cstore card layout to credit and debit until then, or clear the date.` });
    }
  }

  // The close's verdict: OK up to the first limit, minor up to the second, otherwise look into it.
  const ok = config.number("variance_ok_threshold", 1);
  const minor = config.number("variance_minor_threshold", 30);
  if (minor < ok) {
    out.push({ group: "Tills and cash", text: `The most that counts as a minor variance (${usd(minor)}) is below the most that counts as OK (${usd(ok)}), so no day can be minor. Raise the minor limit.` });
  }

  const cm = config.value("cash_manager_staff_id", "").trim();
  if (cm !== "" && (cashManager === "missing" || (cashManager !== null && !cashManager.active))) {
    out.push({ group: "Tills and cash", text: cashManager === "missing" ? "The person set to hold the cash is not on the staff list, so a cash handover has nobody to go to. Choose someone." : `${cashManager.name} is set to hold the cash but is no longer active, so a cash handover has nobody to go to. Choose someone.` });
  }

  // Messages on, but a send would answer "not configured" (notifier.ts dispatch) or go as plain text.
  if (config.boolean("notifier_enabled", "false")) {
    const missing: string[] = [];
    if (maybeSecret(env, "whatsapp_api_token") === null) missing.push("the access token is not set");
    if (config.list("whatsapp_target_number").length === 0) missing.push("no phone number to send to is set");
    const url = config.value("whatsapp_api_url", "").trim();
    if (url === "") missing.push("the WhatsApp address is not set");
    else if (!isMetaUrl(url)) missing.push("the WhatsApp address is not one on graph.facebook.com");
    if (missing.length > 0) out.push({ group: "WhatsApp", text: `Messages are on but cannot be sent: ${missing.join("; ")}.` });
    const hasTemplate = ["whatsapp_template_name", "whatsapp_template_shift_open", "whatsapp_template_shift_close", "whatsapp_template_shift_close_cstore", "whatsapp_template_shift_close_vape"].some((k) => config.value(k as ConfigKey, "").trim() !== "");
    if (!hasTemplate) out.push({ group: "WhatsApp", text: "Messages are on but no message template is set: plain text reaches only someone who wrote to the number in the last 24 hours." });
  }

  // Clover on, but a till's merchant or token is missing (clover.merchantFor).
  if (config.boolean("clover_enabled", "false")) {
    const gaps: string[] = [];
    for (const company of ["cstore", "vape"] as const) {
      if (config.value(`clover_${company}_merchant_id`, "").trim() === "") gaps.push(`the ${company} has no merchant ID`);
      if (maybeSecret(env, `clover_${company}_token`) === null) gaps.push(`the ${company}'s access token is not set`);
    }
    if (gaps.length > 0) out.push({ group: "Clover", text: `Clover is on but cards cannot be checked: ${gaps.join("; ")}.` });
  }

  // The till link on, but missing its address or key (the rule the till link itself applies).
  if (config.boolean("till_enabled")) {
    const gaps: string[] = [];
    if (tillBaseUrl(config.value("till_api_url")) === null) gaps.push("its address is not set, or is not one of the till's own");
    if (maybeSecret(env, "till_api_key") === null) gaps.push("its key is not set");
    if (gaps.length > 0) out.push({ group: "Till", text: `The till link is on but cannot be used: ${gaps.join("; ")}.` });
  }

  // Archiving is off unless a number below 3650 is stored (Dec 7: the storage rule it matches costs more than it
  // saves). Blank and 3650 are off and never warned about; any other number gets the one warning. The app cannot
  // see the storage's rule, so it says what that number is only right with.
  const days = archiveAfterDays(config);
  if (days < ARCHIVE_OFF_DAYS) {
    out.push({ group: "Other", text: `Receipt files count as archived after ${days} days. That is only right if the receipt storage has a rule that moves files to cheaper storage after ${days} days, which costs more than it saves at this size. Clear this to switch it off.` });
  }
  return out;
}

export async function list(db: Db, env: Readonly<Record<string, unknown>>, now?: Date): Promise<SettingsList> {
  const rows = await db.query<Row>("select key, value, description from ops.config order by key");
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const config = Config.fromRows(rows);
  const settings: SettingRow[] = [];
  const add = (key: string, spec: NonNullable<ReturnType<typeof configKeySpec>>, group: Group): void => {
    const row = byKey.get(key);
    const value = shownValue(key, present(row?.value));
    settings.push({ key, value, default: spec.default, blankReads: BLANK_READS[key] ?? spec.default, read: spec.read, description: describe(key, row?.description), isDefault: value === null, group });
  };
  for (const [group, keys] of LAYOUT) {
    for (const key of keys) {
      const spec = configKeySpec(key);
      if (!spec || spec.kind !== "setting") continue;
      add(key, spec, group);
    }
  }
  // A registry setting the layout forgot would vanish from the screen: show it under Other instead (but not one NOT_SHOWN).
  for (const [key, spec] of Object.entries(CONFIG_KEYS)) {
    if (spec.kind !== "setting" || settings.some((s) => s.key === key) || Object.prototype.hasOwnProperty.call(NOT_SHOWN, key)) continue;
    add(key, spec, "Other");
  }
  // The cash manager is shown by name, not by staff id; the stored value stays the id.
  const cmId = present(byKey.get("cash_manager_staff_id")?.value)?.trim() ?? "";
  let cashManager: { name: string; active: boolean } | "missing" | null = null;
  if (cmId !== "") {
    const person = await db.maybeOne<{ name: string; active: boolean }>("select name, active from ops.staff where staff_id = $1", [cmId]);
    cashManager = person ?? "missing";
    const row = settings.find((s) => s.key === "cash_manager_staff_id");
    if (row) row.shown = person ? (person.active ? person.name : `${person.name} (no longer active)`) : "not on the staff list";
  }
  const other: OtherRow[] = rows
    .filter((r) => configKeySpec(r.key) === undefined && !looksLikeCredential(r.key) && !isOldAppOnly(r.key))
    .map((r) => ({ key: r.key, value: present(r.value), description: (r.description ?? "").trim() }));
  const secrets: SecretRow[] = SECRET_KEYS.map((key) => ({ key, binding: key.toUpperCase(), isSet: maybeSecret(env, key) !== null }));
  const link = reportLink.status(config);
  const warnings = warningsFor(config, env, now, cashManager);
  return now === undefined ? { settings, other, secrets, reportLink: link, warnings } : { settings, other, secrets, tillKeyExpiry: keyExpiryWarning(config, now), reportLink: link, warnings };
}

// ── Writing ────────────────────────────────────────────────

export interface UpdateInput {
  key: unknown;
  value: unknown;
  actorId: string;
}
export interface UpdateResult {
  key: string;
  value: string | null;
  isDefault: boolean;
  changed: boolean;
}

/** `•••••••1234`: every digit but the last four hidden. */
function mask(number: string): string {
  return "•".repeat(Math.max(number.length - 4, 0)) + number.slice(-4);
}
function maskedList(value: string | null): { value: string | null; count: number } {
  const numbers = (value ?? "").split(/[,;\s]+/).filter(Boolean);
  return { value: numbers.length === 0 ? null : numbers.map(mask).join(","), count: numbers.length };
}

/**
 * The one pair refused at save (card S5): the "minor" limit below the "OK" limit. The close reads a variance as OK up
 * to the first, minor up to the second, so with minor below ok the minor band is backwards and statuses mean nothing.
 * `next` is the new text (null: back to the default); the other limit is what is stored, or its default, as the close
 * reads it (`Number(x) || default`). Equal limits are allowed: there is then no minor band, which is a choice.
 */
async function checkVariancePair(db: Tx, key: "variance_ok_threshold" | "variance_minor_threshold", next: string | null): Promise<string | null> {
  const isOk = key === "variance_ok_threshold";
  const defaults = { ok: 1, minor: 30 };
  const stored = await db.maybeOne<{ value: string | null }>("select value from ops.config where key = $1", [isOk ? "variance_minor_threshold" : "variance_ok_threshold"]);
  const otherDefault = isOk ? defaults.minor : defaults.ok;
  const other = Number(present(stored?.value)) || otherDefault;
  const mine = Number(next) || (isOk ? defaults.ok : defaults.minor);
  if (isOk && mine > other) {
    throw new Error(`The most that counts as OK cannot be more than the most that counts as minor (${usd(other)} now): raise the minor limit first, or choose a smaller OK amount.`);
  }
  if (!isOk && mine < other) {
    throw new Error(`The most that counts as a minor variance cannot be less than the most that counts as OK (${usd(other)} now): choose ${usd(other)} or more, or lower the OK amount first.`);
  }
  return next;
}

/** Check `key` and `value` and return the text to store (null = blank), or throw a message for the person. */
async function validate(db: Tx, key: string, raw: unknown): Promise<string | null> {
  const spec = configKeySpec(key);
  const text = asText(key, raw);
  if (key === "variance_ok_threshold" || key === "variance_minor_threshold") return checkVariancePair(db, key, text === null ? null : checkNumber(key, text));
  if (text === null) return null;
  if (spec === undefined) return checkText(key, text);
  switch (key) {
    case "whatsapp_target_number":
      return checkNumbers(key, text);
    case "whatsapp_api_url":
      if (!isMetaUrl(text)) throw new Error("whatsapp_api_url must be an https://graph.facebook.com address (the token is only ever sent there)");
      return checkText(key, text);
    case "clover_base_url":
      if (!isCloverUrl(text)) throw new Error("clover_base_url must be a Clover address (https://api.clover.com or https://sandbox.dev.clover.com); the token is only ever sent there");
      return checkText(key, text);
    case "till_api_url":
      if (tillBaseUrl(text) === null) throw new Error("till_api_url must be one of the till's own addresses (https://office.scarbromart.ca/ops/v1 or the staging one, with no port, user name or query); the key is only ever sent there");
      return checkText(key, text);
    case "till_key_expires_on":
      return checkDate(key, text);
    case "public_report_url":
      // Card R2: a link with a report secret comes from Make a new report link only, never typed.
      if (reportLink.hasKey(text)) throw new Error("public_report_url: a report link with its key is made by Make a new report link, not typed");
      return checkText(key, checkHttps(key, text));
    case "cash_manager_staff_id": {
      checkText(key, text);
      const found = await db.maybeOne("select 1 as found from ops.staff where staff_id = $1 and active = true", [text]);
      if (found === null) throw new Error(`${key}: ${text} is not an active person on the staff list`);
      return text;
    }
    case "cstore_epos_from":
      return checkDate(key, text);
    case "timezone":
      return checkZone(key, checkText(key, text));
  }
  switch (spec.read) {
    case "boolean":
      return checkBoolean(key, text);
    case "number":
      return checkNumber(key, text);
    case "list":
      return checkNumbers(key, text);
    default:
      return checkText(key, text);
  }
}

/**
 * Change one setting. Must run in the caller's transaction (the router's). Returns what is stored now;
 * `changed` is false (and nothing is written, audit included) when the new value is the one already there.
 */
export async function update(db: Tx, input: UpdateInput, deps: { now: Date }): Promise<UpdateResult> {
  const key = typeof input.key === "string" ? input.key : "";
  const spec = key === "" ? undefined : configKeySpec(key);
  if (spec !== undefined && spec.kind === "secret") throw new Error(`${key} is kept by Cloudflare, not in settings`);
  if (spec !== undefined && spec.kind === "stored") throw new Error(`${key} is made by Make a new report link, never typed`);
  if (key !== "" && spec === undefined && looksLikeCredential(key)) throw new Error(`${key} is kept by Cloudflare, not in settings`);
  if (key !== "" && spec === undefined && isOldAppOnly(key)) throw new Error(`${key} is a setting of the old app only: this app never reads it`);
  let known = spec !== undefined;
  if (!known && key !== "") known = (await db.maybeOne("select 1 as found from ops.config where key = $1", [key])) !== null;
  if (!known) throw new Error(`Unknown setting: ${typeof input.key === "string" ? input.key : String(input.key)}`);

  const next = await validate(db, key, input.value);

  // Nothing stored and nothing to store: the row is not created just to say so.
  if (next === null && (await db.maybeOne("select 1 as found from ops.config where key = $1", [key])) === null) {
    return { key, value: null, isDefault: true, changed: false };
  }

  // Lock: make sure the row exists (empty), then lock it. After a wait for another edit, the select
  // sees that edit's committed value, so `before` is always what the row held when this edit applied.
  await db.query("insert into ops.config (key, value, description) values ($1, null, $2) on conflict (key) do nothing", [key, DESCRIPTIONS[key] ?? null]);
  const current = await db.one<{ value: string | null }>("select value from ops.config where key = $1 for update", [key]);
  const before = present(current.value);
  if (before === next) return { key, value: next, isDefault: next === null, changed: false };

  await db.query("update ops.config set value = $2 where key = $1", [key, next]);

  const recipients = key === "whatsapp_target_number";
  const shown = (v: string | null) => (recipients ? maskedList(v) : { value: shownValue(key, v) });
  await audit.write(
    db,
    {
      actorId: input.actorId,
      action: "config.update",
      targetType: "config",
      targetId: key,
      before: shown(before),
      after: shown(next),
    },
    { now: deps.now },
  );
  return { key, value: next, isDefault: next === null, changed: true };
}
