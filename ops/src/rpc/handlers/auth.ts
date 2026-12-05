// rpcLogin and rpcLogout, the two calls that run without a session, and rpcGetMe.
import { login, loginOptions, logout } from "../../auth/login";
import { MissingSecretError } from "../../lib/config";
import type { RpcHandler } from "../types";

/**
 * The Worker secret PINs are hashed with. A missing one is a deployment fault,
 * not something to tell the person signing in: MissingSecretError is not a
 * plain Error, so the router answers SERVER_ERROR and logs the binding's name.
 */
export function pinPepper(env: Readonly<Record<string, unknown>>): string {
  const v = env["PIN_PEPPER"];
  if (typeof v !== "string" || v === "") throw new MissingSecretError("PIN_PEPPER");
  return v;
}

/**
 * rpcLogin(name, code[, options]). `options` is sent only by the Operations page ({ deviceToken }: the phone's
 * device token for that name, or null); with it the success answer carries `deviceToken` as well. The page
 * inside Apps Script sends two arguments, as it always has, and gets the old answer (card R1, ADR-0034).
 */
export const rpcLogin: RpcHandler = async (ctx, name, code, options) =>
  login(
    { db: ctx.db, config: await ctx.config(), pepper: pinPepper(ctx.env), now: ctx.now, address: ctx.clientAddress ?? null },
    name as string,
    code as string,
    loginOptions(options),
  );

export const rpcLogout: RpcHandler = (ctx, token) => logout({ db: ctx.db, now: ctx.now }, token as string);

/** Any signed-in person: who they are, from the session and nothing else. */
export const rpcGetMe: RpcHandler = (ctx) => {
  const s = ctx.session;
  if (s === null) throw new Error("NOT_LOGGED_IN");
  return { staffId: s.staffId, name: s.name, role: s.role, companiesAuthorized: s.companiesAuthorized };
};
