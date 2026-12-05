// Is the Worker signed in to the database as the app's own role? (card P2-10)
//
// The hosted database link (a Hyperdrive config) holds a user and a password of its own, set by a person in
// the Cloudflare dashboard. Set to the project's administrator, every request would still work, with every
// limit the database puts on the app (no delete of money records, an append-only audit log; ADR-0005 and
// ops/contracts/roles.sql) silently gone. So /health asks, and answers 503 with one of these reasons:
//
//   - a superuser, or a role that can create roles or databases or bypass row security: roles.sql gives the
//     app none of these (Supabase's own administrator, "postgres", is not a true superuser but has them);
//   - the owner of schema ops, or a member of it: that is the migration role, ops_owner;
//   - a role that cannot add a row to ops.sessions: the read-only role, or a role with no use of schema ops
//     (nobody could sign in). Skipped while schema ops or the table does not exist (an empty database).
//     The table is looked up only once the schema may be used: looking it up without that is an error.
//
// One statement, and nothing in the reason says where the database is or who signed in.
import type { Db } from "./client";

export const ROLE_CHECK_SQL = `select r.rolsuper as super,
       r.rolcreaterole as createrole,
       r.rolcreatedb as createdb,
       r.rolbypassrls as bypassrls,
       coalesce((select pg_has_role(current_user, n.nspowner, 'MEMBER') from pg_namespace n where n.nspname = 'ops'), false) as owns_ops,
       coalesce((select case when has_schema_privilege(current_user, n.oid, 'USAGE')
                             then coalesce(has_table_privilege(current_user, to_regclass('ops.sessions'), 'INSERT'), true)
                             else false end
                   from pg_namespace n where n.nspname = 'ops'), true) as can_write
  from pg_roles r
 where r.rolname = current_user`;

export interface RoleFacts {
  super: boolean;
  createrole: boolean;
  createdb: boolean;
  bypassrls: boolean;
  owns_ops: boolean;
  can_write: boolean;
}

export const REASON_SUPERUSER = "the database link signs in as a superuser: it must be ops_app";
export const REASON_OWNER = "the database link signs in as the owner of schema ops: it must be ops_app";
export const REASON_CANNOT_WRITE = "the database link signs in as a role that cannot write: it must be ops_app";

/** Null when the role is fit to be the app's; else the reason, in words. */
export function roleProblem(f: RoleFacts): string | null {
  if (f.super || f.createrole || f.createdb || f.bypassrls) return REASON_SUPERUSER;
  if (f.owns_ops) return REASON_OWNER;
  if (!f.can_write) return REASON_CANNOT_WRITE;
  return null;
}

export async function checkRole(db: Db): Promise<string | null> {
  return roleProblem(await db.one<RoleFacts>(ROLE_CHECK_SQL));
}
