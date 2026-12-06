// Card S5 (review B6): a setting the screen lists must have a reader in ops/src, so the screen never offers a switch that
// does nothing. The three the old Sheet had and nothing here reads (commission_run_day, commission_run_hour, timezone) are
// NOT_SHOWN: they stay in the table and in the old app, and the screen does not list them.
//
// A reader is a quoted use of the key's name ("key") in a source file other than the registry (lib/config-keys.ts) and
// the Settings module itself (modules/settings.ts), which only list and check keys. Two kinds of key have no such
// quoted use, and are named here with where their reader is:
//   - DYNAMIC: read through a name built at run time (the templates: `whatsapp_template_${op}`);
//   - PAGE_ONLY: read only by the page (src/Index.html), never by the server. None today.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIG_KEYS } from "../src/lib/config-keys";
import { GROUPS, NOT_SHOWN } from "../src/modules/settings";
import { OP_KEYS } from "../src/modules/notifier";

const SRC = new URL("../src/", import.meta.url).pathname;
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });
const SOURCES = files(SRC)
  .filter((p) => !p.endsWith("lib/config-keys.ts") && !p.endsWith("modules/settings.ts"))
  .map((p) => ({ p, text: readFileSync(p, "utf8") }));

/** Keys read through a name made at run time, with the place that makes it. */
const DYNAMIC: Readonly<Record<string, string>> = Object.fromEntries(
  OP_KEYS.filter((op) => op === "shift_open" || op === "shift_close").map((op) => [`whatsapp_template_${op}`, "modules/notifier.ts templateKey(): `whatsapp_template_${op}`"]),
);
/** Keys only the page reads (src/Index.html). */
const PAGE_ONLY: Readonly<Record<string, string>> = {};

const quoted = (key: string): string[] => SOURCES.filter((s) => new RegExp(`["'\`]${key}["'\`]`).test(s.text)).map((s) => s.p.replace(SRC, ""));

/** The keys the Settings screen lists: the registry's settings that are not NOT_SHOWN (settings.list shows exactly these). */
const LISTED = Object.entries(CONFIG_KEYS)
  .filter(([key, spec]) => spec.kind === "setting" && !Object.prototype.hasOwnProperty.call(NOT_SHOWN, key))
  .map(([key]) => key);

describe("every listed setting has a reader", () => {
  it.each(LISTED)("%s", (key) => {
    const readers = quoted(key);
    const exempt = key in DYNAMIC || key in PAGE_ONLY;
    expect(readers.length > 0 || exempt, `${key}: no reader found in ops/src (list it in NOT_SHOWN, or name where it is read)`).toBe(true);
  });

  it("the named exceptions are real: the dynamic reader exists, and no exception hides a key that has a plain reader", () => {
    const notifier = SOURCES.find((s) => s.p.endsWith("modules/notifier.ts"))?.text ?? "";
    expect(notifier).toContain("`whatsapp_template_${op}`");
    for (const key of [...Object.keys(DYNAMIC), ...Object.keys(PAGE_ONLY)]) {
      expect(quoted(key), `${key} has a plain reader now: take it off the exception list`).toEqual([]);
      expect(Object.keys(CONFIG_KEYS), key).toContain(key);
    }
  });

  it("the keys NOT_SHOWN really have no reader, and say why", () => {
    for (const [key, why] of Object.entries(NOT_SHOWN)) {
      expect(quoted(key), `${key} is read after all: show it again`).toEqual([]);
      expect(why.length, key).toBeGreaterThan(10);
      expect(Object.keys(CONFIG_KEYS), key).toContain(key);
    }
  });

  it("the check can fail: a key nobody reads is found", () => {
    expect(quoted("a_setting_nothing_reads")).toEqual([]);
    expect(quoted("session_hours").length).toBeGreaterThan(0);
  });

  it("the Settings groups still exist", () => {
    expect(GROUPS.length).toBeGreaterThan(5);
  });
});
