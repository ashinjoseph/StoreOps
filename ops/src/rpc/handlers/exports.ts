// rpcStartExport (card S2; ADR-0043): the Operations app's own call (ADR-0023; listed in ops/contracts/rpc-ops.json)
// that makes a single-use ticket for one download. The contract lets admin, manager and payroll admin call;
// which file each may make is decided here, from the session only (the pay file: viewerCanSeePay). The file
// itself is sent by POST /files/export/<file> (exports/route.ts).
//
// `{ file: "books" | "purchases" | "pay" | "sales", from, to, business?, kind?, withVoided? }`. In this call's transaction:
// the request checked (a range of real days, at most 370; a business for the books), the rows counted (one
// statement; more than 20,000 refused with words), and the ticket made (one export.ticket audit row).
// Answers `{ action, ticket, fileName, rows, expiresAt }`: the address to POST the ticket to, the ticket
// (in this answer only), the name the file will have, how many rows it has now, and when the ticket lapses.
import { countRows, fileName, MAX_ROWS, parseSpec, requireMayMake, TOO_MANY_ROWS } from "../../exports/files";
import { EXPORT_PREFIX } from "../../exports/route";
import * as tickets from "../../exports/tickets";
import type { RpcHandler } from "../types";

export const rpcStartExport: RpcHandler = async (ctx, input) => {
  if (!ctx.session) throw new Error("NOT_LOGGED_IN");
  const asked = typeof input === "object" && input !== null ? (input as Record<string, unknown>)["file"] : undefined;
  // Who may make the file is checked before anything about the request is said.
  if (asked === "pay" || asked === "books" || asked === "purchases" || asked === "sales") requireMayMake(ctx.session, asked);
  const parsed = parseSpec(input);
  if (!parsed.ok) throw new Error(parsed.error);
  const spec = parsed.spec;
  const session = requireMayMake(ctx.session, spec.file);
  const rows = await countRows(ctx.db, spec);
  if (rows > MAX_ROWS) throw new Error(TOO_MANY_ROWS);
  const made = await tickets.make(ctx.db, spec, rows, session.staffId, ctx.now);
  return { action: EXPORT_PREFIX + spec.file, ticket: made.ticket, fileName: fileName(spec), rows, expiresAt: made.expiresAt.toISOString() };
};
