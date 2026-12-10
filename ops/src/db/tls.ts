// TLS for the migration runner's connection (card P2-10). Node only; the Worker never imports this file (its
// connection is Hyperdrive's, and Hyperdrive makes its own TLS connection to the database).
//
// The rule:
//   - A database on this machine (127.0.0.1, localhost, ::1) with no CA given: the connection string alone,
//     exactly as before. The Docker database and the test databases have no TLS.
//   - Anything else, or any connection given a CA: TLS on and the server's certificate VERIFIED, host name
//     included. With a CA (PEM text, from OPS_DB_CA_CERT: Supabase's own CA, which Node does not trust by
//     default), against that CA; with none, against Node's own list of trusted authorities.
//   - A connection string that asks for TLS without checking, or for no TLS (sslmode disable, allow, prefer or
//     the driver's own unchecked mode), is refused for such a connection: the string would otherwise win over
//     the setting made here, because the driver lets the string's parameters override its options. Any other
//     ssl parameter in the string is removed for the same reason, so the setting made here is the one used.
//
// Nothing here ever quotes the connection string (it carries the owner's password). This file imports nothing
// local, so Node can run it directly.
//
// Card K4: the owner's own tools (the Sheet import, the check, set-pin, the old purchase list, the restore) go
// through the same rule with toolClientConfig, which adds one thing: a database that is not on this computer
// needs the CA given (Supabase's CA is not one Node trusts, so without it the connection could only fail later,
// on the morning it must work). The CA comes from OPS_DB_CA_CERT (the text, as GitHub holds it) or
// OPS_DB_CA_CERT_FILE (a path to the downloaded file: Windows Command Prompt cannot hold a multi-line value in
// `set`); readCaCert reads both, and refuses two that differ.
import { readFileSync } from "node:fs";
import type pg from "pg";

/** A TLS setting that cannot be used. Its message never contains the connection string. */
export class TlsSettingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TlsSettingError";
  }
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
/** sslmode values that do not verify the server (or do not use TLS at all). */
const UNCHECKED_MODES = new Set(["disable", "allow", "prefer", "no-verify"]);
/** Connection-string parameters that change the driver's TLS: removed, so the setting made here stands. */
const SSL_PARAMS = ["ssl", "sslmode", "sslrootcert", "sslcert", "sslkey", "sslcrl", "uselibpqcompat"];

const PEM_CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/;

export function isLocalHost(host: string): boolean {
  return LOCAL_HOSTS.has(host.toLowerCase());
}

/** The pg client settings for the migration runner. Throws TlsSettingError (in words) for a setting it will not use. */
export function migrationClientConfig(connectionString: string, opts: { caCert?: string | undefined }): pg.ClientConfig {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new TlsSettingError("the database connection string is not a postgres:// address");
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new TlsSettingError("the database connection string is not a postgres:// address");

  const ca = opts.caCert !== undefined && opts.caCert.trim() !== "" ? opts.caCert : undefined;
  if (ca !== undefined && !PEM_CERT.test(ca)) {
    throw new TlsSettingError("OPS_DB_CA_CERT is not a certificate in PEM text: paste the whole contents of the downloaded file, from -----BEGIN CERTIFICATE----- to -----END CERTIFICATE-----");
  }

  const local = isLocalHost(url.hostname);
  if (local && ca === undefined) return { connectionString };

  const mode = url.searchParams.get("sslmode");
  if (mode !== null && UNCHECKED_MODES.has(mode.toLowerCase())) {
    throw new TlsSettingError(`the database connection string asks for sslmode ${mode}, which would not check the server's certificate: remove that part of it`);
  }
  for (const p of SSL_PARAMS) url.searchParams.delete(p);
  return { connectionString: url.toString(), ssl: ca === undefined ? { rejectUnauthorized: true } : { ca, rejectUnauthorized: true } };
}

type Env = Readonly<Record<string, string | undefined>>;
const given = (v: string | undefined): v is string => typeof v === "string" && v.trim() !== "";
/** A certificate's text as compared and used: no byte-order mark, LF line ends, no blank edges. */
const normalPem = (text: string): string => text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim() + "\n";

/**
 * The database's CA certificate as PEM text, from OPS_DB_CA_CERT (the text) or OPS_DB_CA_CERT_FILE (a path to the
 * file downloaded from Supabase); undefined when neither is set. Both set and different is refused, and so is a
 * file that cannot be read or is not a PEM certificate: each in one sentence naming the variable, never the
 * file's contents or its path.
 */
export function readCaCert(env: Env, read: (path: string) => string = (p) => readFileSync(p, "utf8")): string | undefined {
  const text = given(env["OPS_DB_CA_CERT"]) ? normalPem(env["OPS_DB_CA_CERT"]) : undefined;
  const rawPath = env["OPS_DB_CA_CERT_FILE"];
  if (!given(rawPath)) return text;
  // Command Prompt keeps quotes in a `set` value; one pair around the whole path is taken off.
  const path = rawPath.trim().replace(/^"(.*)"$/, "$1");
  let fromFile: string;
  try {
    fromFile = read(path);
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    throw new TlsSettingError(
      `OPS_DB_CA_CERT_FILE names a file that cannot be read${typeof code === "string" ? ` (${code})` : ""}: give the full path of the CA certificate file downloaded from Supabase (Database settings, SSL configuration)`,
    );
  }
  if (!PEM_CERT.test(fromFile)) {
    throw new TlsSettingError("OPS_DB_CA_CERT_FILE is not a certificate file in PEM text: it must be the CA certificate file downloaded from Supabase (Database settings, SSL configuration), unchanged");
  }
  const file = normalPem(fromFile);
  if (text !== undefined && text !== file) {
    throw new TlsSettingError("OPS_DB_CA_CERT and OPS_DB_CA_CERT_FILE are both set and hold different certificates: set only one of them");
  }
  return file;
}

/** True for a postgres:// address on this computer (by `isLocal`, which tests replace). False for anything else. */
export function isLocalAddress(connectionString: string, isLocal: (host: string) => boolean = isLocalHost): boolean {
  try {
    return isLocal(new URL(connectionString).hostname);
  } catch {
    return false;
  }
}

/** Supabase's transaction pooler: one connection there is not one session, and the import is one session. */
const TRANSACTION_POOLER = (url: URL): boolean => url.port === "6543" && url.hostname.toLowerCase().endsWith(".pooler.supabase.com");

export interface ToolConnectionOptions {
  caCert?: string | undefined;
  /** Is this host this computer? Tests replace it to reach a TLS server by a name that is not local. */
  isLocal?: (host: string) => boolean;
}

/**
 * The pg client settings for a tool the owner runs (card K4): the migration runner's rule (migrationClientConfig),
 * and for a database that is not on this computer the CA must be given. A local database with no CA: the
 * connection string alone, exactly as before. Throws TlsSettingError, in words, before anything is sent.
 */
export function toolClientConfig(connectionString: string, opts: ToolConnectionOptions): pg.ClientConfig {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new TlsSettingError("the database connection string is not a postgres:// address");
  }
  const local = (opts.isLocal ?? isLocalHost)(url.hostname);
  const ca = given(opts.caCert) ? opts.caCert : undefined;
  if (!local) {
    if (TRANSACTION_POOLER(url)) {
      throw new TlsSettingError(
        "the database address is Supabase's Transaction pooler (port 6543), where one connection is not one session: copy the Session pooler address (port 5432) instead",
      );
    }
    if (ca === undefined) {
      throw new TlsSettingError(
        "the database is on another computer and no CA certificate was given, so its certificate cannot be checked: set OPS_DB_CA_CERT_FILE to the CA certificate file downloaded from Supabase (Database settings, SSL configuration)",
      );
    }
  }
  // The migrations' own rule: given a CA (always, here, for a host that is not local), TLS with the certificate
  // checked against it; a local host with none, the connection string alone.
  return migrationClientConfig(connectionString, { caCert: ca });
}

/**
 * A failure to connect, for the owner's tools (card K4): a certificate failure in describeConnectFailure's words;
 * anything else by its code only, never the driver's message (it can name the host, the port and the database,
 * and the tools print none of those).
 */
export function describeToolConnectFailure(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID" || (typeof code === "string" && CERT_CODES.has(code))) {
    return `could not connect to the database: ${describeConnectFailure(err)}`;
  }
  if (code === "28P01" || code === "28000") {
    return `could not use the database connection (${code}): the database refused the user name or password; copy the address again exactly as Supabase shows it and put that role's own password in it`;
  }
  return `could not use the database connection (${typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code) ? code : "no code"})`;
}

const CERT_CODES = new Set([
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_UNTRUSTED",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_SIGNATURE_FAILURE",
]);

/**
 * A connection failure in words a person can act on. Certificate failures say what to fix; anything else is
 * the error's own message (the driver's and Node's messages name codes, hosts and users, never the password).
 */
export function describeConnectFailure(err: unknown): string {
  const e = (typeof err === "object" && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID") {
    return "the database's certificate could not be verified: it does not name the host in the connection string (use the Session pooler string exactly as Supabase shows it)";
  }
  if (CERT_CODES.has(code)) {
    return `the database's certificate could not be verified (${code}): check that OPS_DB_CA_CERT (or the file OPS_DB_CA_CERT_FILE names) holds the CA certificate downloaded from Supabase (Database settings, SSL configuration)`;
  }
  if (err instanceof TlsSettingError) return err.message;
  const message = typeof e.message === "string" ? e.message : String(err);
  return code ? `${message} (${code})` : message;
}
