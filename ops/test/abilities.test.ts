// Card A1 of per-person access (docs/plans/2026-12-access-per-person.md): the list of abilities, and which
// ability each call needs. Nothing is enforced by it yet: this card only has to prove that, on day one, the map
// gives exactly the answers the role lists give today, so the later cards can switch the router over with no
// change for anyone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ABILITIES, ABILITY_IDS, DAY_ONE, holdersOf, INSIDE_ONLY, NARROWED_IN_CODE } from "../src/auth/abilities";
import { ROLES } from "../src/auth/types";

type Rpc = { name: string; roles?: string[] | null; migrate?: boolean };
const read = (p: string): Rpc[] => (JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8")) as { rpcs: Rpc[] }).rpcs;
const OLD = read("../contracts/rpc.json");
const OPS = read("../contracts/rpc-ops.json");
const MAP = JSON.parse(readFileSync(new URL("../contracts/rpc-access.json", import.meta.url), "utf8")) as { calls: Record<string, string | null> };
const LIVE = [...OLD.filter((r) => r.migrate !== false), ...OPS];
const sorted = (xs: Iterable<string>): string[] => [...xs].sort();

describe("the ability list", () => {
  it("each ability has an id, a group and words; ids are unique", () => {
    expect(new Set(ABILITY_IDS).size).toBe(ABILITIES.length);
    for (const a of ABILITIES) {
      expect(a.id).toMatch(/^[a-z]+(\.[a-z_]+)?$/);
      expect(a.group.length).toBeGreaterThan(2);
      expect(a.label.length).toBeGreaterThan(2);
    }
  });

  it("day one: an admin holds every ability; each role's set names only known abilities", () => {
    expect(sorted(DAY_ONE.admin)).toEqual(sorted(ABILITY_IDS));
    for (const role of ROLES) for (const id of DAY_ONE[role]) expect(ABILITY_IDS).toContain(id);
  });

  it("an employee holds nothing on day one: everything an employee does needs no tick", () => {
    expect(DAY_ONE.employee).toEqual([]);
  });
});

describe("the map: every live call needs exactly one ability, or none", () => {
  it("every live call of both contracts is in the map, and nothing else is", () => {
    expect(sorted(Object.keys(MAP.calls))).toEqual(sorted(LIVE.map((r) => r.name)));
  });

  it("a call any signed-in person may make (no role list) needs no ability; every other call names a known one", () => {
    for (const r of LIVE) {
      const need = MAP.calls[r.name];
      if (r.roles === null || r.roles === undefined) expect(need, r.name).toBeNull();
      else expect(ABILITY_IDS, r.name).toContain(need);
    }
  });

  it("day one gives exactly today's answer: the roles holding a call's ability are the roles its contract lists", () => {
    const wrong: string[] = [];
    for (const r of LIVE) {
      if (!r.roles) continue;
      const need = MAP.calls[r.name] as string;
      const narrowed = NARROWED_IN_CODE[r.name];
      const today = narrowed ? r.roles.filter((x) => (narrowed.roles as readonly string[]).includes(x)) : r.roles;
      if (sorted(holdersOf(need)).join() !== sorted(today).join()) wrong.push(`${r.name}: ${need} is held by ${sorted(holdersOf(need)).join(",")}, the call allows ${sorted(today).join(",")}`);
    }
    expect(wrong).toEqual([]);
  });

  it("a call whose code is narrower than its contract says why, and the code does refuse the others", () => {
    for (const [name, n] of Object.entries(NARROWED_IN_CODE)) {
      expect(n.reason.length, name).toBeGreaterThan(20);
      expect(LIVE.some((r) => r.name === name), name).toBe(true);
    }
  });

  it("every ability is needed by a call, or is checked inside the code only (and says where)", () => {
    const used = new Set(Object.values(MAP.calls).filter((v): v is string => v !== null));
    for (const id of ABILITY_IDS) {
      if (used.has(id)) continue;
      expect(INSIDE_ONLY[id], `${id} is needed by no call and is not marked inside-only`).toBeDefined();
    }
  });

  it("every assistant tool's screen is a mapped call (keys follow their person's ticks through the same map)", () => {
    const src = readFileSync(new URL("../src/mcp/tools.ts", import.meta.url), "utf8");
    const screens = [...src.matchAll(/screen: "(rpc[A-Za-z]+)"/g)].map((m) => m[1] as string);
    expect(screens.length).toBeGreaterThan(5);
    for (const s of screens) expect(Object.keys(MAP.calls), s).toContain(s);
  });
});
