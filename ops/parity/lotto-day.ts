// The one deliberate difference in the no-login 7-day report's lotto section. Stated once, here;
// printed with every run, with how many answers it was applied to.
//
// The old PublicReport filed each lotto count by reading the session's date cell as an instant and
// formatting it in Toronto. That is the right day for a date stored at Toronto midnight (what the old
// app writes when a till is opened) and the day BEFORE for one stored at UTC midnight (every row the
// fixture seeds, and anything pasted in): so one answer mixes the two, and with several counts on one
// day it showed the earliest close's balance. The Operations app holds the day as text and files each
// count under its own Toronto day, showing the day's latest count (review item A5;
// ops/src/modules/public-report.ts says the same). The two cannot be lined up day by day.
//
// So, for `PublicReport.build` only, and only for `reserve.rows`, `reserve.movedIn` and
// `reserve.currentDate`, the DAYS are not compared: each row is compared by its keys (the window must
// have the same number of rows, each with the same fields), movedIn by being a number, currentDate by
// being a day or blank. Everything else in the answer is compared as before, including the lotto
// section's expected, current and shortfall, and the cash and reconcile sections. The per-day filing
// and the latest-of-several rule are pinned by ops/test/public-report.test.ts and
// ops/test/public-pages.test.ts (through the Worker), which are the specification of the new side.
export const LOTTO_DAY_RULE =
  "PublicReport.build, reserve section: which day each lotto count is filed under (and, with several counts on a day, which one shows) is not compared: the old answer files a count by its date cell read as an instant (the day before for a date stored at UTC midnight, as every fixture row is; the right day for Toronto midnight), the new one files it under its own day and shows the day's latest. reserve.rows, movedIn and currentDate are compared by shape only; the rest of the answer is compared as before";

export const LOTTO_DAY_CALL = "PublicReport.build";

/** How many answers the rule was applied to in this run (printed by the summary). */
let applied = 0;
export const lottoDayApplied = (): number => applied;

type Row = Record<string, unknown>;

/** `outcome` for the step `rpc`, with the lotto days rewritten to their shape (a copy; anything else comes back as it was). */
export function lottoDay<T>(outcome: T, rpc: string): T {
  if (rpc !== LOTTO_DAY_CALL) return outcome;
  const o = outcome as unknown as { kind?: string; value?: { reserve?: { rows?: Row[]; movedIn?: unknown; currentDate?: unknown } } };
  const reserve = o && o.kind === "ok" && o.value ? o.value.reserve : undefined;
  if (!reserve || !Array.isArray(reserve.rows)) return outcome;
  const next = {
    ...reserve,
    rows: reserve.rows.map((r) => Object.keys(r).sort()),
    movedIn: typeof reserve.movedIn === "number" ? "<number>" : reserve.movedIn,
    currentDate: reserve.currentDate === "" ? "" : /^\d{4}-\d{2}-\d{2}$/.test(String(reserve.currentDate)) ? "<day>" : reserve.currentDate,
  };
  applied++;
  return { ...o, value: { ...o.value, reserve: next } } as unknown as T;
}
