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
    return `the database's certificate could not be verified (${code}): check that OPS_DB_CA_CERT holds the CA certificate downloaded from Supabase (Database settings, SSL configuration)`;
  }
  if (err instanceof TlsSettingError) return err.message;
  const message = typeof e.message === "string" ? e.message : String(err);
  return code ? `${message} (${code})` : message;
}
