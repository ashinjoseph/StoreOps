// The repo's fictional store (scripts/docs/fixtures.js), booted in the old server and read out as Sheet tabs.
//
// Node only: it runs the old server (scripts/docs/runtime.js) over its in-memory spreadsheet. The Worker never
// imports this file. Used by the tests and the parity harness (through test/helpers/fixture.ts, which re-exports
// it) and by the staging seed (src/staging/seed.ts, card P2-10b), so the staging database gets exactly the rows
// the tests load. Moved here unchanged from test/helpers/fixture.ts.
import { createRequire } from "node:module";
import type { SheetTab } from "../import/sheet-to-db";

export interface BootedFixture {
  /** The old server's globals: modules and rpc* functions. */
  api: Record<string, unknown>;
  tabs: SheetTab[];
}

interface Range {
  getValues(): unknown[][];
}
interface OldSheet {
  getName(): string;
  getLastRow(): number;
  getLastColumn(): number;
  getRange(row: number, col: number, rows: number, cols: number): Range;
}
interface OldRuntime {
  boot(): { api: Record<string, unknown>; ss: { getSheets(): OldSheet[] } };
}
interface OldFixtures {
  seed(api: Record<string, unknown>, ss: unknown): void;
}

/** The fixture's own file, as the docs and the guide name it. */
export const FIXTURE_FILE = "scripts/docs/fixtures.js";

/** The fictional people as the fixture defines them (id, name, role; their fixture PINs are never used by the seed). */
export interface FictionalPerson {
  id: string;
  name: string;
  role: string;
}
export function fictionalPeople(): FictionalPerson[] {
  const req = createRequire(import.meta.url);
  const { STAFF } = req("../../../scripts/docs/fixtures") as { STAFF: Array<{ id: string; name: string; role: string }> };
  return STAFF.map((s) => ({ id: s.id, name: s.name, role: s.role }));
}

/**
 * Boot the old server in Node over its in-memory spreadsheet and seed the
 * fictional data. The old server ran in America/Toronto (its manifest says
 * so), and its Date cells are Toronto midnights; so the process time zone is
 * set to Toronto, and stays that way, for the old code to behave as it did.
 */
export function bootFixture(): BootedFixture {
  process.env["TZ"] = "America/Toronto";
  if (new Date(2026, 0, 15).getTimezoneOffset() !== 300) {
    throw new Error("could not switch this process to America/Toronto; run with TZ=America/Toronto");
  }
  const req = createRequire(import.meta.url);
  const runtime = req("../../../scripts/docs/runtime") as OldRuntime;
  const fixtures = req("../../../scripts/docs/fixtures") as OldFixtures;
  // Util.newId_ is a second-resolution stamp plus three random base-36 characters,
  // and the fixture creates hundreds of payment and handover items inside one
  // second, so two of them share an id in most runs (a finding: see the
  // report of card P2-09a). Draw the characters from a sequence that never
  // repeats instead, so the fixture is the same every run.
  const realRandom = Math.random;
  let draw = 0;
  Math.random = () => (((draw++ * 7919) % 46656) + 0.5) / 46656;
  let booted: ReturnType<OldRuntime["boot"]>;
  try {
    booted = runtime.boot();
    fixtures.seed(booted.api, booted.ss);
  } finally {
    Math.random = realRandom;
  }
  const { api, ss } = booted;

  const tabs: SheetTab[] = ss.getSheets().map((s) => {
    const lastRow = s.getLastRow();
    const lastCol = Math.max(s.getLastColumn(), 1);
    const header = s.getRange(2, 1, 1, lastCol).getValues()[0] ?? [];
    const rows = lastRow >= 3 ? s.getRange(3, 1, lastRow - 2, lastCol).getValues() : [];
    return { tab: s.getName(), header, rows };
  });
  return { api, tabs };
}
