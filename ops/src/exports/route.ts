// POST /files/export/<books|pay|sales>: a download, made and sent once (card S2; ADR-0043), beside the receipt
// originals' routes in index.ts.
//
// The page asks rpcStartExport for a ticket (a signed-in call that checks who may make the file, the range and
// the row limit, and writes export.ticket to the audit log), then submits a hidden form here: the ticket and
// the page's session token in the BODY (application/x-www-form-urlencoded), never in the URL. A form, not a
// fetch: the answer is an attachment, so the browser downloads it (a phone's browser offers to save or share
// it) and the page stays where it was; nothing is built in the page.
//
// In this order: POST only (405); a request from another site refused (403: a page elsewhere cannot submit a
// form here; see fromOwnPage for why `Origin: null` is taken when the browser says same-origin); a known file in the path (404); the body read with a hard cap; the session resolved
// from the body's token exactly as the router does (401 when it is not one); then, in ONE read-only
// transaction, the ticket (its own row and whether it was used) and the file's rows (one statement); then, in
// a second transaction, the ticket spent and the download audited (who, which file, the range, the business,
// the number of rows; never the contents). Only then is the file sent. A ticket that does not exist, was used,
// has expired, was made for someone else, or for another file, is answered with the SAME 404; one the person
// may no longer make (their role changed) with the router's FORBIDDEN; more rows than a file holds with words
// (413), never a cut file.
//
// The file goes out as `text/csv; charset=utf-8`, `Content-Disposition: attachment` with a plain name,
// `Cache-Control: no-store`, nosniff, and (from index.ts) the headers every answer carries.
import { NOT_LOGGED_IN, type Session } from "../auth/types";
import type { Db } from "../db/client";
import { withTransaction } from "../db/tx";
import { loadConfig } from "../lib/config";
import { readCapped, sameOrigin } from "../receipts/routes";
import { buildCsv } from "./csv";
import { fileName, isFileKind, mayMake, MAX_ROWS, readRows, TOO_MANY_ROWS, type FileKind, type FileRows } from "./files";
import * as tickets from "./tickets";

export const EXPORT_PREFIX = "/files/export/";
/** The most bytes of form body read: a ticket and a token are well under it. */
const BODY_CAP = 2048;

export interface ExportRouteDeps {
  openDb: () => Promise<Db & { close(): Promise<void> }>;
  /** The router's own: throws Error(NOT_LOGGED_IN). */
  resolveSession: (db: import("../db/tx").Tx, token: unknown, now: Date) => Promise<Session>;
  now: () => Date;
  log: (entry: object) => void;
}

const TEXT = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } as const;
const say = (status: number, words: string, extra: Record<string, string> = {}): Response => new Response(words, { status, headers: { ...TEXT, ...extra } });

/** The one answer to every refused ticket, word for word. */
export const NO_TICKET_WORDS = "This download has been used or has expired. Go back to the app and tap Download again.";
const noTicket = (): Response => say(404, NO_TICKET_WORDS);

function fault(deps: { log: (entry: object) => void }, where: string, err: unknown): Response {
  const id = crypto.randomUUID();
  try {
    deps.log({ route: EXPORT_PREFIX, where, id, errorClass: err instanceof Error ? err.name : typeof err, message: err instanceof Error ? err.message : "" });
  } catch {
    // A failing logger must not turn a fault into a crash.
  }
  return say(500, `The file could not be made. Try again in a moment. (Reference ${id})`);
}

/** Run `fn` in one read-only transaction at one snapshot. */
async function readOnly<T>(db: Db, fn: (db: Db) => Promise<T>): Promise<T> {
  await db.query("begin transaction isolation level repeatable read read only");
  try {
    const out = await fn(db);
    await db.query("commit");
    return out;
  } catch (err) {
    await db.query("rollback").catch(() => undefined);
    throw err;
  }
}

/**
 * From the app's own page. The page is served with `Referrer-Policy: no-referrer`, and under that policy a browser
 * sends a form's POST with `Origin: null` (a fetch carries the real origin, so receipts/routes.ts's sameOrigin is
 * enough there). So: a browser's Fetch Metadata, when sent, must say `same-origin`; an Origin, when sent, must be
 * the app's own, or `null` vouched for by `Sec-Fetch-Site: same-origin` (a sandboxed frame elsewhere also sends
 * null, with `cross-site`). A request with neither header (not a browser) passes on to the ticket and session checks.
 */
export function fromOwnPage(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (origin === "null") return site === "same-origin";
  return sameOrigin(request);
}

/** POST /files/export/<file>. */
export async function handleExport(request: Request, deps: ExportRouteDeps): Promise<Response> {
  if (request.method !== "POST") return say(405, "METHOD_NOT_ALLOWED", { allow: "POST" });
  if (!fromOwnPage(request)) return say(403, "FORBIDDEN: files are made for the app's own page only.");
  const file = new URL(request.url).pathname.slice(EXPORT_PREFIX.length);
  if (!isFileKind(file)) return say(404, "No such file.");
  const raw = await readCapped(request.body, BODY_CAP);
  if (raw === null) return noTicket();
  const form = new URLSearchParams(new TextDecoder().decode(raw));
  const ticket = form.get("ticket");
  const token = form.get("token");
  if (token === null || token === "") return say(401, NOT_LOGGED_IN);
  let conn: Db & { close(): Promise<void> };
  try {
    conn = await deps.openDb();
  } catch (err) {
    return fault(deps, "open", err);
  }
  try {
    const now = deps.now();
    let session: Session;
    try {
      session = await withTransaction(conn, (tx) => deps.resolveSession(tx, token, now));
    } catch (err) {
      if (err instanceof Error && err.message === NOT_LOGGED_IN) return say(401, NOT_LOGGED_IN);
      throw err;
    }
    const hash = await tickets.ticketHash(tickets.isTicketShape(ticket) ? ticket : "-");
    const read = await readOnly(conn, async (db): Promise<{ found: tickets.FoundTicket; data: FileRows } | Response> => {
      const found = tickets.isTicketShape(ticket) ? await tickets.find(db, hash) : null;
      if (found === null || !tickets.isFresh(found, now) || found.staffId !== session.staffId || found.spec.file !== (file as FileKind)) return noTicket();
      if (!mayMake(session, found.spec.file)) return say(403, `FORBIDDEN: ${session.role} may not make this file.`);
      const config = await loadConfig(db);
      return { found, data: await readRows(db, found.spec, config) };
    });
    if (read instanceof Response) return read;
    const { found, data } = read;
    if (data.rows.length > MAX_ROWS) return say(413, TOO_MANY_ROWS);
    const body = buildCsv(data.columns, data.rows);
    const spent = await withTransaction(conn, (tx) => tickets.spend(tx, found, data.rows.length, deps.now()));
    if (!spent) return noTicket();
    const bytes = new TextEncoder().encode(body);
    return new Response(bytes, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-length": String(bytes.byteLength),
        "content-disposition": `attachment; filename="${fileName(found.spec)}"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    return fault(deps, "export", err);
  } finally {
    await conn.close().catch(() => undefined);
  }
}
