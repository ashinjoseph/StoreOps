// Card K1 (ADR-0044): the OLD app, frozen by `app_read_only` in its config tab, changes nothing.
//
// The whole old app (src/*.gs) is booted in Node over the fictional fixture (the parity harness's
// OldWorld: the same runtime, the same frozen clock). It is frozen, every tab is snapshotted, and then
// EVERY rpc* function it has is called, as each role that may call it and with no sign-in at all:
//   - with every argument list the parity cases give it (ops/parity/cases: 1,020 cases, their steps
//     run in order, so a step that uses an earlier step's answer gets it), and
//   - with plausible arguments written here for the RPCs no parity case covers (the product master,
//     the shopping list, the supplier list, the order catalogue: the areas not being moved);
// plus the weekly commission trigger, onOpen, and doGet for the app page and both public pages.
// Then every tab must equal its snapshot, cell for cell, and nothing may have been sent out (the
// WhatsApp messages and Clover go through UrlFetchApp: its stand-in records every call).
//
// A refused write must answer the one plain sentence (not a stack, not "rpcX: ..."), and unfreezing
// (the cell back to false) must let a write through again with nothing to repair.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { allCases } from "../parity/cases";
import { type Side, resolveRefs } from "../parity/case";
import { CASE_START_AT, FIXTURE_BOOT_AT, FrozenClock } from "../parity/clock";
import type { Outbound } from "../parity/http";
import { takeNetworkLeaks } from "../parity/network";
import { OldWorld, type Outcome } from "../parity/old-world";
import { parseRpcContract } from "../src/rpc/contract";

const contract = parseRpcContract(JSON.parse(readFileSync(new URL("../contracts/rpc.json", import.meta.url), "utf8")));
const ROLES = ["admin", "manager", "employee", "payroll_admin"] as const;
const MOVED_TO = "https://ops.example.test/";
const SENTENCE = `StoreOps has moved to ${MOVED_TO} This copy is read-only now, so nothing was saved.`;
const SENTENCE_NO_ADDRESS = "StoreOps has moved to its new app. This copy is read-only now, so nothing was saved.";

type Api = Record<string, any>;

/** Every tab, cell for cell (a Date as its instant), and the list of tabs itself. */
function snapshot(w: OldWorld): Map<string, string> {
  const out = new Map<string, string>();
  out.set("(tabs)", JSON.stringify(w.tabNames()));
  for (const name of w.tabNames()) {
    const t = w.tab(name);
    out.set(name, JSON.stringify([t.header, t.rows]));
  }
  return out;
}

/** The tabs that differ, each with its first differing row. */
function differences(before: Map<string, string>, after: Map<string, string>): string[] {
  const out: string[] = [];
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(k);
    const b = after.get(k);
    if (a === b) continue;
    if (a === undefined || b === undefined) {
      out.push(`${k}: ${a === undefined ? "appeared" : "disappeared"}`);
      continue;
    }
    const [ha, ra] = JSON.parse(a) as [unknown[], unknown[][]];
    const [hb, rb] = JSON.parse(b) as [unknown[], unknown[][]];
    if (JSON.stringify(ha) !== JSON.stringify(hb)) {
      out.push(`${k}: the header changed`);
      continue;
    }
    const n = Math.max(ra.length, rb.length);
    for (let i = 0; i < n; i++) {
      if (JSON.stringify(ra[i]) !== JSON.stringify(rb[i])) {
        out.push(`${k}: row ${i + 3} ${ra[i] === undefined ? "added" : rb[i] === undefined ? "removed" : "changed"}: ${JSON.stringify(rb[i] ?? ra[i]).slice(0, 200)}`);
        break;
      }
    }
  }
  return out;
}

/** A frozen old app, everybody able to call, and a record of every outbound request. */
class Frozen {
  readonly w: OldWorld;
  readonly api: Api;
  readonly fetched: string[] = [];
  readonly outbound: Outbound;
  private minted = 0;

  constructor(settings: Record<string, string>) {
    this.w = OldWorld.boot(new FrozenClock(CASE_START_AT), FIXTURE_BOOT_AT);
    this.api = this.w.api as Api;
    // A WhatsApp setup that WOULD send (the fixture's own: enabled, a URL, a token, two numbers,
    // templates), and Clover switched on, so a message or a Clover call would be seen if one left.
    this.w.setConfig("clover_enabled", "TRUE");
    this.w.setConfig("clover_cstore_merchant_id", "FICTIONALMID1");
    this.w.setConfig("clover_cstore_token", "fictional-clover-token");
    for (const [k, v] of Object.entries(settings)) this.w.setConfig(k, v);
    this.outbound = {
      oldFetch: (url: string) => {
        this.fetched.push(String(url));
        return { getResponseCode: () => 200, getContentText: () => "{}", getHeaders: () => ({}) };
      },
    } as unknown as Outbound;
  }

  /** A session for a staff id, put where the old app keeps them (script properties), without a sign-in. */
  token(staffId: string): string {
    return this.w.run(() => {
      const s = this.api["Staff"].getById(staffId);
      if (!s) return "no-such-person";
      const token = `frozen${String(++this.minted).padStart(26, "0")}`;
      const g = globalThis as unknown as { PropertiesService: { getScriptProperties(): { setProperty(k: string, v: string): void } } };
      g.PropertiesService.getScriptProperties().setProperty(
        `session:${token}`,
        JSON.stringify({ staffId: s.staffId, name: s.name, role: s.role, companiesAuthorized: s.companiesAuthorized, expiresAt: Date.now() + 86_400_000 }),
      );
      return token;
    });
  }

  call(rpc: string, args: readonly unknown[]): Outcome {
    return this.w.call(rpc, JSON.parse(JSON.stringify(args)) as unknown[], [], this.outbound);
  }

  /** The first data row's first cell of a tab (an id), or "". */
  firstId(tab: string): string {
    const r = this.w.rows(tab)[0];
    return r ? String(r[0]) : "";
  }
}

/** Every parity case's steps, in order, against the frozen app. Returns how many calls were made. */
function runParityCases(f: Frozen): number {
  let calls = 0;
  for (const c of allCases) {
    f.w.clock.set(CASE_START_AT);
    const results: unknown[] = [];
    const side: Side = {
      side: "old",
      results,
      person: (who) => f.w.person(who),
      token: (who) => f.token(f.w.person(who).staffId),
    };
    for (const s of c.steps) {
      if (s.direct) continue; // a module function with no RPC: not an entry point of the app
      if (s.at !== undefined) f.w.clock.set(s.at);
      if (s.advance !== undefined) f.w.clock.advance(s.advance);
      let args: unknown[];
      try {
        const rest = resolveRefs(s.args ?? [], side) as unknown[];
        if (contract.get(s.rpc)?.needs_session === true) {
          const token = s.as === null || s.as === undefined ? null : typeof s.as === "string" ? side.token(s.as) : resolveRefs(s.as.token, side);
          args = [token, ...rest];
        } else args = rest;
      } catch {
        results.push(null);
        continue;
      }
      const o = f.call(s.rpc, args);
      calls++;
      results.push(o.kind === "ok" ? o.value : null);
    }
  }
  return calls;
}

/** Plausible arguments (without the token) for the RPCs no parity case covers, from the fixture's own ids. */
function extraArgs(f: Frozen): Record<string, unknown[][]> {
  const product = f.firstId("product_master");
  const entry = f.firstId("shopping_list");
  return {
    rpcGetSuppliers: [[]],
    rpcGetOrderCatalog: [[]],
    rpcAddCatalogItem: [[{ name: "Frozen test item", category: "Other", unit: "each", unitPrice: 2.5, parLevel: 3 }]],
    rpcGetShoppingList: [[]],
    rpcSetShoppingItemBought: [[entry, true], [entry, false]],
    rpcClearShoppingList: [[]],
    rpcAddToShoppingList: [[{ productId: product, quantity: 2, note: "frozen" }]],
    rpcRemoveShoppingListEntry: [[entry]],
    rpcEditShoppingListEntry: [[entry, { quantity: 9, note: "frozen" }]],
    rpcGenerateShoppingList: [[]],
    rpcGetProductMaster: [[{}], [{ includeInactive: true }], [{ category: "vape" }]],
    rpcGetProductsForPicker: [[]],
    rpcSearchProducts: [["a"], ["", { includeInactive: true }]],
    rpcGetProduct: [[product], ["P_NOPE"]],
    rpcGetProductCategories: [[]],
    rpcGetProductTypeSchema: [["vape"], ["beer"], ["grocery"]],
    rpcCreateProduct: [[{ productName: "Frozen Cola", category: "grocery", costPrice: 1, sellPrice: 2 }]],
    rpcUpdateProduct: [[product, { notes: "frozen" }]],
    rpcDeactivateProduct: [[product]],
    rpcReactivateProduct: [[product]],
    rpcImportProductMasterFromStaging: [[{ type: "vape" }], [{ type: "beer" }]],
    rpcCheckWhatsApp: [[]],
    rpcNotifyShiftOpen: [["cstore"], ["vape"]],
    rpcReconcileDay: [[false], [true]],
    rpcRunCommissionEngine: [[false], [true]],
    rpcGetBootstrap: [[]],
    rpcGetMyShiftState: [[]],
    rpcGetWeekSchedule: [[""], ["2026-11-16"]],
    rpcGetCashPosition: [[]],
    rpcGetReconciliation: [[60]],
    rpcCloseShift: [[{ sessionId: f.firstId("till_sessions"), cashSales: 10, cardTotalSales: 5, physicalCount: 260 }]],
    rpcOpenShift: [[{ company: "vape", openingCount: 100 }], [{ company: "cstore", openingCount: 250 }]],
    rpcUndoPayment: [[f.firstId("payments")]],
    rpcVoidCashHandover: [[f.firstId("cash_handovers")]],
  };
}

/** Every rpc* the old app has, as each role and with no session, with the parity arguments and the ones above. */
function runEveryRpc(f: Frozen): { calls: number; rpcs: string[] } {
  const rpcs = Object.keys(f.api).filter((k) => /^rpc/.test(k) && typeof f.api[k] === "function");
  const extra = extraArgs(f);
  let calls = 0;
  for (const rpc of rpcs) {
    const needsSession = contract.get(rpc)?.needs_session === true;
    const argLists = extra[rpc] ?? [[]];
    const callers: (string | null)[] = needsSession ? [...ROLES, null] : [null];
    for (const who of callers) {
      for (const rest of argLists) {
        const args = needsSession ? [who === null ? null : f.token(f.w.person(who).staffId), ...rest] : rest;
        f.call(rpc, args);
        calls++;
      }
    }
  }
  return { calls, rpcs };
}

/** The entry points that are not RPCs: the trigger, the sheet's onOpen, and the three pages. */
function runEntryPoints(f: Frozen): void {
  f.call("commissionsTriggerHandler", []);
  f.call("onOpen", []);
  for (const parameter of [{}, { v: "recon" }, { v: "recon", days: "31" }, { v: "sales" }, { v: "sales", days: "365" }, { v: "nonsense" }]) {
    f.call("doGet", [{ parameter }]);
  }
}

describe("the old app, frozen (app_read_only = TRUE)", () => {
  it("changes no cell of any tab and sends nothing, whatever is called, by whoever", () => {
    const f = new Frozen({ app_read_only: "TRUE", app_moved_to_url: MOVED_TO });
    takeNetworkLeaks();
    const before = snapshot(f.w);
    const parityCalls = runParityCases(f);
    // The sweep and the entry points at three moments, so a write that only acts at some hours would act:
    // the cases' own morning; the evening before (that day's tills are closed, so a reconcile, forced or
    // not, has something to reconcile and a message to send); and a week later (last week has no
    // commission run yet, so the Monday trigger would make one).
    let swept = { calls: 0, rpcs: [] as string[] };
    for (const at of [CASE_START_AT, new Date("2026-11-20T02:00:00Z"), new Date("2026-11-30T14:00:00Z")]) {
      f.w.clock.set(at);
      swept = runEveryRpc(f);
      runEntryPoints(f);
    }
    const after = snapshot(f.w);

    expect(parityCalls).toBeGreaterThan(900);
    expect(swept.rpcs.length).toBe(contract.entries.length);
    expect(differences(before, after)).toEqual([]);
    expect(f.fetched).toEqual([]);
    expect(takeNetworkLeaks()).toEqual([]);
  }, 300_000);

  it("a checkbox TRUE (a real boolean in the cell) freezes it too", () => {
    const f = new Frozen({ app_moved_to_url: MOVED_TO });
    // The owner may tick a checkbox instead of typing TRUE: the cell then holds a boolean.
    f.w.run(() => {
      const sh = (globalThis as any).SpreadsheetApp.getActiveSpreadsheet().getSheetByName("config");
      const vals = sh.getRange(3, 1, sh.getLastRow() - 2, 2).getValues() as unknown[][];
      const at = vals.findIndex((r) => r[0] === "app_read_only");
      sh.getRange(3 + at, 2).setValue(true);
    });
    const before = snapshot(f.w);
    const out = f.call("rpcOpenShift", [f.token("S_003"), { company: "vape", openingCount: 100 }]);
    expect(out).toEqual({ kind: "error", message: SENTENCE });
    expect(differences(before, snapshot(f.w))).toEqual([]);
  });

  it("refuses every write with the one sentence, signed in or not, before anything else is checked", () => {
    const f = new Frozen({ app_read_only: "TRUE", app_moved_to_url: MOVED_TO });
    const writes = (f.api["RPC_ACCESS_"] as { write: string[] }).write;
    expect(writes.length).toBeGreaterThan(20);
    const extra = extraArgs(f);
    for (const rpc of writes) {
      for (const who of ["admin", null] as const) {
        const token = who === null ? null : f.token(f.w.person(who).staffId);
        const out = f.call(rpc, [token, ...((extra[rpc] ?? [[]])[0] ?? [])]);
        expect(out, `${rpc} as ${who ?? "nobody"}`).toEqual({ kind: "error", message: SENTENCE });
      }
    }
  });

  it("without a new address, the sentence says only that StoreOps has moved", () => {
    const f = new Frozen({ app_read_only: "TRUE" });
    const out = f.call("rpcPayShifts", [f.token("S_001"), { staffId: "S_003", amount: 10, method: "cash" }]);
    expect(out).toEqual({ kind: "error", message: SENTENCE_NO_ADDRESS });
  });

  it("anything but a true value is not frozen", () => {
    for (const v of ["", "FALSE", "false", "no", "0", "yes"]) {
      const f = new Frozen({ app_read_only: v });
      const before = snapshot(f.w);
      const out = f.call("rpcScheduleShift", [f.token("S_002"), { staffId: "S_004", date: "2026-11-25", scheduledStart: "09:00", scheduledEnd: "17:00" }]);
      expect(out.kind, `app_read_only=${JSON.stringify(v)}`).toBe("ok");
      expect(differences(before, snapshot(f.w)).length, `app_read_only=${JSON.stringify(v)}`).toBeGreaterThan(0);
    }
  });

  it("unfreezing is the cell back to false: a write goes through again, nothing to repair", () => {
    const f = new Frozen({ app_read_only: "TRUE", app_moved_to_url: MOVED_TO });
    const token = f.token("S_003");
    expect(f.call("rpcOpenShift", [token, { company: "vape", openingCount: 100 }])).toEqual({ kind: "error", message: SENTENCE });
    f.w.setConfig("app_read_only", "FALSE");
    const before = snapshot(f.w);
    const out = f.call("rpcOpenShift", [token, { company: "vape", openingCount: 100 }]);
    expect(out.kind).toBe("ok");
    expect(differences(before, snapshot(f.w)).some((d) => d.startsWith("till_sessions"))).toBe(true);
  });

  it("signing in and out still work while frozen, and write nothing to the Sheet", () => {
    const f = new Frozen({ app_read_only: "TRUE", app_moved_to_url: MOVED_TO });
    const before = snapshot(f.w);
    const p = f.w.person("S_003");
    const login = f.call("rpcLogin", [p.name, p.code]);
    expect(login.kind).toBe("ok");
    const t = (login as { value: { token: string; success: boolean } }).value;
    expect(t.success).toBe(true);
    expect(f.call("rpcGetMe", [t.token]).kind).toBe("ok");
    expect(f.call("rpcLogin", [p.name, "0000"]).kind).toBe("ok"); // a wrong code: refused as always, no audit row
    expect(f.call("rpcLogout", [t.token])).toEqual({ kind: "ok", value: { success: true } });
    expect(f.call("rpcGetMe", [t.token])).toEqual({ kind: "error", message: "NOT_LOGGED_IN" });
    expect(differences(before, snapshot(f.w))).toEqual([]);
  });
});
