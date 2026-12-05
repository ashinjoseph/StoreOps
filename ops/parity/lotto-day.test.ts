// LOTTO_DAY_RULE (lotto-day.ts): the one deliberate difference in the public report's lotto section.
import { describe, expect, it } from "vitest";
import { LOTTO_DAY_CALL, lottoDay } from "./lotto-day";

const row = (dateStr: string, counted: number | null, topup = 0) => ({ dateStr, counted, topup, shortfall: 0, note: "", traded: counted !== null });
const answer = (rows: ReturnType<typeof row>[], currentDate: string, extra: Record<string, unknown> = {}) => ({
  kind: "ok",
  value: { days: 3, reserve: { expected: 500, current: 480, currentDate, shortfall: 20, movedIn: 15, rows, ...extra }, cash: { total: 1 } },
});

describe("lottoDay", () => {
  const old = answer([row("2026-11-17", 450, 10), row("2026-11-18", 480, 5), row("2026-11-19", null)], "2026-11-18");
  const neu = answer([row("2026-11-17", null), row("2026-11-18", 450, 10), row("2026-11-19", 480, 5)], "2026-11-19");

  it("the days a count is filed under are not compared", () => {
    expect(lottoDay(old, LOTTO_DAY_CALL)).toEqual(lottoDay(neu, LOTTO_DAY_CALL));
  });

  it("but the shape is: a different number of days, a missing field, a movedIn that is not a number, a current date that is not a day", () => {
    const base = lottoDay(neu, LOTTO_DAY_CALL);
    expect(lottoDay(answer([row("2026-11-18", 450)], "2026-11-19"), LOTTO_DAY_CALL)).not.toEqual(base);
    const noField = answer([row("2026-11-17", null), row("2026-11-18", 450, 10), { dateStr: "2026-11-19", counted: 1 } as never], "2026-11-19");
    expect(lottoDay(noField, LOTTO_DAY_CALL)).not.toEqual(base);
    expect(lottoDay(answer(neu.value.reserve.rows, "2026-11-19", { movedIn: null }), LOTTO_DAY_CALL)).not.toEqual(base);
    expect(lottoDay(answer(neu.value.reserve.rows, "soon"), LOTTO_DAY_CALL)).not.toEqual(base);
    expect(lottoDay(answer(neu.value.reserve.rows, ""), LOTTO_DAY_CALL)).not.toEqual(base);
  });

  it("nothing else is touched: expected, current and shortfall still differ; other calls, other sections, errors and an unavailable reserve come back as they were", () => {
    const o = lottoDay(answer(neu.value.reserve.rows, "2026-11-19", { current: 470 }), LOTTO_DAY_CALL);
    expect(o).not.toEqual(lottoDay(neu, LOTTO_DAY_CALL));
    expect(lottoDay(old, "PublicReport.buildSales")).toBe(old);
    expect((lottoDay(old, LOTTO_DAY_CALL) as any).value.cash).toEqual({ total: 1 });
    const err = { kind: "error", message: "boom" };
    expect(lottoDay(err, LOTTO_DAY_CALL)).toBe(err);
    const gone = { kind: "ok", value: { reserve: { unavailable: "not available" } } };
    expect(lottoDay(gone, LOTTO_DAY_CALL)).toBe(gone);
  });
});
