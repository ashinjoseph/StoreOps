// Single-use download tickets (card S2; ADR-0043). A ticket is made by a signed-in call (rpcStartExport) and
// spent by the browser's POST to /files/export/<file> (route.ts), once.
//
// A ticket is 32 random bytes from crypto, as base64url (43 characters), answered once to the page that asked.
// Nothing stores the ticket: the audit log keeps its SHA-256 (hex) as the target of two rows, and those two
// rows ARE the ticket's state, so no table, grant or migration was added for it:
//   export.ticket    written by the call that makes it: who asked (actor_id), when (timestamp), and the exact
//                    export (after: file, range, business, kind, with voided, the rows it had then)
//   export.download  written when the file is sent: who, the exact export and the number of rows sent
// A ticket is good while: its export.ticket row exists; no export.download row names it (single use); it is
// younger than TICKET_SECONDS; the person presenting it is signed in as the person who asked; the route's file
// is the ticket's file; and that person may still make that file (their role now, from the session).
// Spending takes an advisory lock on the ticket's hash first, so two presentations of one ticket at the same
// moment are taken one after the other and the second finds the first's export.download row.
// The audit log is append-only for the app's role (0001's grants): a ticket's rows can never be changed.
import type { Db } from "../db/client";
import type { Tx } from "../db/tx";
import * as audit from "../lib/audit";
import { auditOf, isFileKind, type ExportSpec } from "./files";

export const TICKET_SECONDS = 120;
export const TICKET_ACTION = "export.ticket";
export const DOWNLOAD_ACTION = "export.download";
export const TARGET_TYPE = "export";
const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** The SHA-256 of a ticket, as hex: what the audit log keeps. */
export async function ticketHash(ticket: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticket))));
}

export const isTicketShape = (v: unknown): v is string => typeof v === "string" && TICKET_RE.test(v);

/** Make a ticket for `staffId` and this export, inside the call's transaction. The ticket is in this answer only. */
export async function make(tx: Tx, spec: ExportSpec, rows: number, staffId: string, now: Date): Promise<{ ticket: string; expiresAt: Date }> {
  const ticket = base64url(crypto.getRandomValues(new Uint8Array(32)));
  await audit.write(tx, { actorId: staffId, action: TICKET_ACTION, targetType: TARGET_TYPE, targetId: await ticketHash(ticket), after: auditOf(spec, rows) }, { now });
  return { ticket, expiresAt: new Date(now.getTime() + TICKET_SECONDS * 1000) };
}

export interface FoundTicket {
  hash: string;
  staffId: string;
  madeAt: Date;
  spec: ExportSpec;
  used: boolean;
}

interface TicketRow {
  actor_id: string | null;
  timestamp: Date;
  after: string | null;
  used: boolean;
}

/** The ticket's own row and whether it was used, in one statement; null when no ticket has this hash. */
export async function find(db: Db, hash: string): Promise<FoundTicket | null> {
  const row = await db.maybeOne<TicketRow>(
    `select t.actor_id, t."timestamp", t."after",
            exists (select 1 from ops.audit_log d where d.target_type = $2 and d.target_id = $1 and d.action = $4) as used
       from ops.audit_log t
      where t.target_type = $2 and t.target_id = $1 and t.action = $3
      order by t.seq
      limit 1`,
    [hash, TARGET_TYPE, TICKET_ACTION, DOWNLOAD_ACTION],
  );
  if (row === null || row.actor_id === null || row.after === null) return null;
  let spec: ExportSpec;
  try {
    const a = JSON.parse(row.after) as Record<string, unknown>;
    if (!isFileKind(a["file"]) || typeof a["from"] !== "string" || typeof a["to"] !== "string") return null;
    spec = {
      file: a["file"],
      from: a["from"],
      to: a["to"],
      business: (a["business"] as ExportSpec["business"]) ?? null,
      kind: typeof a["kind"] === "string" ? a["kind"] : null,
      withVoided: a["withVoided"] === true,
    };
  } catch {
    return null;
  }
  return { hash, staffId: row.actor_id.trim(), madeAt: row.timestamp, spec, used: row.used };
}

/** Still good at `now`: not used and younger than TICKET_SECONDS. */
export const isFresh = (t: FoundTicket, now: Date): boolean => !t.used && now.getTime() - t.madeAt.getTime() < TICKET_SECONDS * 1000 && now.getTime() >= t.madeAt.getTime() - 60_000;

/**
 * Spend the ticket and record the download, in its own transaction: the lock on its hash, the check that no
 * download names it (another presentation may have spent it since it was read), then the export.download row.
 * False when it was spent already: nothing is written, and the file must not be sent.
 */
export async function spend(tx: Tx, t: FoundTicket, rows: number, now: Date): Promise<boolean> {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`${DOWNLOAD_ACTION}:${t.hash}`]);
  const already = await tx.maybeOne<{ n: number }>("select 1 as n from ops.audit_log where target_type = $1 and target_id = $2 and action = $3 limit 1", [TARGET_TYPE, t.hash, DOWNLOAD_ACTION]);
  if (already !== null) return false;
  await audit.write(tx, { actorId: t.staffId, action: DOWNLOAD_ACTION, targetType: TARGET_TYPE, targetId: t.hash, after: auditOf(t.spec, rows) }, { now });
  return true;
}
