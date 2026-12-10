// One schedule per Worker (card K3): when the Worker is woken, and what each firing is.
//
// WHEN. ONE cron expression (ops/wrangler.toml [triggers] and [env.staging.triggers], equal to SCHEDULE here; tests
// pin all three): minute 0 of the four UTC hours that can be 03:00 or 09:00 in Toronto, every day. A cron has no
// time zone, only UTC, and Toronto's hours move with daylight saving: 03:00 there is 07:00Z in summer time and
// 08:00Z in winter time; 09:00 is 13:00Z or 14:00Z. No weekday field: Cloudflare counts weekdays from 1 = Sunday,
// and "0 14 * * 1" once fired on Sundays and the Monday run never happened (Dec 7); with `*` nothing about
// weekday numbering can go wrong. ONE expression, not four, because the Workers Free plan allows 5 cron triggers
// per ACCOUNT, shared by every Worker on it (staging, production and another project's).
//
// WHAT. The handler (index.ts `scheduled`) decides from the firing's scheduled time alone, on the Toronto wall
// clock (jobAt), never from the cron string the host hands it (one more thing only the host could prove; it is
// read once, for the environment guard's log line, and never branched on):
//   03:00 in Toronto, any day            the nightly copy (backup/nightly.ts)
//   09:00 in Toronto on a Monday         the commission run (cron.ts: paused setting, audit, a failure thrown)
//   anything else                        the keep-awake read (db/keep-awake.ts: one trivial statement)
// Of a day's four firings exactly one is 03:00 there (on the clock-change nights too: 03:00 is never skipped or
// repeated, the change happens at 02:00), and on a Monday exactly one is 09:00. The two can never both be true
// of one firing (an hour is not both 3 and 9); if they ever were, jobAt answers the copy, which never throws, and
// the run would wait for the next Monday (a test walks every firing of 2026 and 2027 and finds no such firing).
// The jobs keep their own hour checks (runScheduledBackup, runWeeklyCommissions) as a second line.
import { BACKUP_HOUR } from "./backup/nightly";
import { RUN_DAY, RUN_HOUR } from "./cron";
import { wallClock } from "./lib/dates";

/** The four UTC hours the Worker fires at, every day: 03:00 Toronto (summer, winter), then 09:00 (summer, winter). */
export const SCHEDULE_UTC_HOURS: readonly number[] = [7, 8, 13, 14];
/** The Worker's one cron expression. Must equal wrangler.toml's, in both sections (tests check it). */
export const SCHEDULE = "0 7,8,13,14 * * *";

export type ScheduledJob = "nightly_copy" | "commission_run" | "keep_awake";

/** 03:00 in Toronto, any day. */
export const isNightlyCopyTime = (at: Date): boolean => wallClock(at).hour === BACKUP_HOUR;

/** 09:00 in Toronto on a Monday. */
export function isCommissionRunTime(at: Date): boolean {
  const w = wallClock(at);
  return w.dow === RUN_DAY && w.hour === RUN_HOUR;
}

/** What a firing at `at` (its scheduled time) is: the one decision the scheduled handler makes. */
export function jobAt(at: Date): ScheduledJob {
  if (isNightlyCopyTime(at)) return "nightly_copy";
  if (isCommissionRunTime(at)) return "commission_run";
  return "keep_awake";
}
