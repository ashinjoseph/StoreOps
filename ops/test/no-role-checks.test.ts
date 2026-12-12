// Card B2 of per-person access (docs/plans/2026-12-access-per-person.md): what a person may do is decided by their
// ticks (can, requireAbility, holdsMoreThan in src/auth/abilities.ts), never by reading their role. A role check
// left behind would let someone whose tick was taken away through (or keep out someone given it), so this test
// reads every source file outside src/auth/ and fails on any role comparison not listed here with its reason.
// A listed one that disappears fails too, so the list stays true.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = new URL("../src/", import.meta.url).pathname;
const PATTERN = /\.role ===|\.role !==|role === "|role !== "|includes\([a-zA-Z.]*\.role\)|requireRole\(|_ROLES\b/;

/** Each role check that stays, by file and the text of its line, with why. */
const ALLOWED: ReadonlyArray<{ file: string; has: string; why: string }> = [
  { file: "rpc/router.ts", has: "const roleSays = entry.roles.includes(session.role);", why: "a call the map does not name (never moved from the old app) keeps its role list; and today's refusal words" },
  { file: "rpc/contract.ts", has: "const KNOWN_ROLES: readonly string[] = ROLES;", why: "checks the contract file names real roles" },
  { file: "rpc/contract.ts", has: "if (!KNOWN_ROLES.includes(r))", why: "checks the contract file names real roles" },
  { file: "mcp/tools.ts", has: "const CONTRACT_ROLES: ReadonlyMap", why: "the contract's role lists, for a tool whose screen the map does not name" },
  { file: "mcp/tools.ts", has: "const roles = CONTRACT_ROLES.get(tool.screen);", why: "the same fallback, for a screen the map does not name" },
  { file: "mcp/tools.ts", has: "if (need === undefined) return roles === null || roles.includes(person.role);", why: "the same fallback, for a screen the map does not name" },
  { file: "modules/staff-admin.ts", has: 'const losesAdmin = before.role === "admin"', why: "the Staff screen keeps an active person labelled Admin; who may do what is the Access screen's rails (somebody always holds Access, Settings and Staff)" },
  { file: "rpc/handlers/shifts.ts", has: 'session.role !== "admin") throw new Error("FORBIDDEN: can only open your own shift")', why: "opening a till for someone else is the old app's admin rule; no screen offers it (the comparison with the old app pins it)" },
  { file: "receipts/legacy.ts", has: 'row.role !== "admin") throw new LegacyRefused("--as must be the staff id of an active admin.', why: "a command-line tool the owner runs (the old purchase list import), not a person's request" },
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });
}

describe("no role decides what a person may do, outside src/auth/", () => {
  const found = files(SRC)
    .filter((p) => !relative(SRC, p).startsWith("auth/") && !p.endsWith(".generated.ts"))
    .flatMap((p) => readFileSync(p, "utf8").split("\n").map((line, i) => ({ file: relative(SRC, p), line: i + 1, text: line })))
    .filter((l) => PATTERN.test(l.text) && !/^\s*(\/\/|\*)/.test(l.text));

  it("every role check outside src/auth/ is one of the listed ones", () => {
    const stray = found.filter((l) => !ALLOWED.some((a) => a.file === l.file && l.text.includes(a.has))).map((l) => `${l.file}:${l.line}: ${l.text.trim()}`);
    expect(stray).toEqual([]);
  });

  it("every listed one is still there, and says why", () => {
    for (const a of ALLOWED) {
      expect(found.some((l) => l.file === a.file && l.text.includes(a.has)), `${a.file}: ${a.has}`).toBe(true);
      expect(a.why.length).toBeGreaterThan(20);
    }
  });
});
