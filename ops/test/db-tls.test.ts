// TLS for the migration runner (card P2-10): the owner's connection to the hosted database must be encrypted
// AND the server's certificate verified, with Supabase's own CA given as PEM text (OPS_DB_CA_CERT), while a
// local database on this machine with no TLS works exactly as before.
//
// The verification is tried for real: a small server that speaks the start of the Postgres protocol (the
// SSL request) and then TLS, with certificates made here by openssl from a throwaway CA. The right CA gets
// through the handshake; another CA, or the right CA for the wrong host name, is refused by Node.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate";
import { describeConnectFailure, migrationClientConfig, TlsSettingError } from "../src/db/tls";

const LOCAL = "postgres://ops_owner:local-only-owner@127.0.0.1:54329/ops";
const REMOTE = "postgresql://ops_owner.abcdefghijklmnopqrst:pw-MARKER@aws-0-ca-central-1.pooler.example.test:5432/postgres";
const PEM = "-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----\n";

/** What pg itself will do with a config: its parsed ssl setting. */
const sslOf = (config: pg.ClientConfig): unknown => (new pg.Client(config) as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl;

describe("which TLS settings the runner uses", () => {
  it("a local database with no CA: exactly as before (the connection string alone, no TLS)", () => {
    for (const url of [LOCAL, LOCAL.replace("127.0.0.1", "localhost"), "postgres://u:p@[::1]:5432/ops"]) {
      expect(migrationClientConfig(url, {})).toEqual({ connectionString: url });
      expect(sslOf(migrationClientConfig(url, {}))).toBe(false);
    }
  });

  it("a CA given: TLS on, that CA, verification on (whatever the host)", () => {
    for (const url of [LOCAL, REMOTE]) {
      const config = migrationClientConfig(url, { caCert: PEM });
      expect(config.ssl).toEqual({ ca: PEM, rejectUnauthorized: true });
      expect(sslOf(config)).toMatchObject({ ca: PEM, rejectUnauthorized: true });
    }
  });

  it("a remote database with no CA: TLS on and verified against Node's own trusted list (never unverified)", () => {
    const config = migrationClientConfig(REMOTE, {});
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
  });

  it("sslmode=require or verify-full in a remote string: removed, and our verified setting is what pg uses", () => {
    for (const mode of ["require", "verify-ca", "verify-full"]) {
      const config = migrationClientConfig(`${REMOTE}?sslmode=${mode}`, { caCert: PEM });
      expect(config.connectionString).not.toMatch(/sslmode/);
      expect(sslOf(config)).toMatchObject({ ca: PEM, rejectUnauthorized: true });
    }
  });

  it("a string that would turn checking off (or skip TLS) is refused in words, never quoting the string", () => {
    for (const mode of ["disable", "allow", "prefer", "no-verify"]) {
      for (const [url, ca] of [[REMOTE, undefined], [LOCAL, PEM]] as const) {
        let err: unknown;
        try {
          migrationClientConfig(`${url}?sslmode=${mode}`, ca === undefined ? {} : { caCert: ca });
        } catch (e) {
          err = e;
        }
        expect(err, mode).toBeInstanceOf(TlsSettingError);
        expect(String((err as Error).message)).toMatch(/certificate/);
        expect(String((err as Error).message)).not.toContain("pw-MARKER");
      }
    }
  });

  it("a CA that is not PEM text is refused before anything is sent", () => {
    expect(() => migrationClientConfig(REMOTE, { caCert: "/path/to/prod-ca-2021.crt" })).toThrow(TlsSettingError);
    expect(() => migrationClientConfig(REMOTE, { caCert: "   " })).not.toThrow(); // blank means none given
  });

  it("not a connection string at all: refused without echoing it", () => {
    expect(() => migrationClientConfig("pw-MARKER not a url", {})).toThrow(/not a postgres/);
    try {
      migrationClientConfig("pw-MARKER not a url", {});
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("pw-MARKER");
    }
  });
});

// ---- a real handshake --------------------------------------------------------------------------------------

let dir: string;
let caPem: string;
let otherCaPem: string;
let server: Server;
const sockets = new Set<Socket>();
let port: number;
let handshakes = 0;

function openssl(args: string[]): void {
  execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
}

function makeCa(name: string): void {
  openssl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.crt`, "-days", "2", "-subj", `/CN=${name} test CA`]);
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ops-tls-"));
  makeCa("ca");
  makeCa("other");
  // The server's certificate names localhost only (no IP address), signed by "ca".
  writeFileSync(join(dir, "ext.cnf"), "subjectAltName=DNS:localhost\n");
  openssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=localhost"]);
  openssl(["x509", "-req", "-in", "srv.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.crt", "-days", "2", "-extfile", "ext.cnf"]);
  caPem = readFileSync(join(dir, "ca.crt"), "utf8");
  otherCaPem = readFileSync(join(dir, "other.crt"), "utf8");
  const key = readFileSync(join(dir, "srv.key"));
  const cert = readFileSync(join(dir, "srv.crt"));
  server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    socket.once("data", () => {
      // The client's SSLRequest: say yes, then speak TLS. After the handshake, hang up (no real Postgres here).
      socket.write("S");
      const secure = new TLSSocket(socket, { isServer: true, key, cert });
      secure.on("error", () => undefined);
      secure.on("secure", () => {
        handshakes++;
        secure.end();
      });
    });
  });
  return new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      port = (server.address() as AddressInfo).port;
      resolve();
    });
  });
});
// A refused handshake can leave a socket half open, and close() waits for every socket: destroy them first,
// or the teardown hangs until the hook times out (CI, Dec 19).
afterAll(
  () =>
    new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    }),
);

/** The error the migration runner meets against the TLS server, as `host`, with `caCert`. */
async function migrateAgainst(host: string, caCert: string | undefined): Promise<Error & { code?: string }> {
  const url = `postgres://ops_owner:pw-MARKER@${host}:${port}/postgres`;
  try {
    await migrate(url, caCert === undefined ? {} : { caCert });
  } catch (err) {
    return err as Error & { code?: string };
  }
  throw new Error("expected the runner to fail against the fake server");
}

describe("the runner against a TLS server (certificates made here)", () => {
  it("the right CA and the right name: the handshake completes (the failure after it is the fake server hanging up)", async () => {
    const before = handshakes;
    const err = await migrateAgainst("localhost", caPem);
    expect(handshakes).toBe(before + 1);
    expect(describeConnectFailure(err)).not.toMatch(/certificate/);
  });

  it("another CA: Node refuses the certificate, and the runner's words say what to fix", async () => {
    const before = handshakes;
    const err = await migrateAgainst("localhost", otherCaPem);
    expect(handshakes).toBe(before);
    expect(err.code).toMatch(/SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/);
    expect(describeConnectFailure(err)).toMatch(/certificate could not be verified.*OPS_DB_CA_CERT/s);
  });

  it("the right CA but another name (127.0.0.1 is not in the certificate): refused, so the host name is checked too", async () => {
    const err = await migrateAgainst("127.0.0.1", caPem);
    expect(err.code).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    expect(describeConnectFailure(err)).toMatch(/certificate.*host/s);
  });
});

describe("nothing in the app or its tools turns certificate checking off", () => {
  const FORBIDDEN = [/rejectUnauthorized\s*:\s*false/, /NODE_TLS_REJECT_UNAUTHORIZED/, /sslmode=no-verify/, /checkServerIdentity/];
  const files = (root: string): string[] =>
    readdirSync(root).flatMap((name) => {
      const p = join(root, name);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|mjs|js|json|toml|ya?ml)$/.test(name) ? [p] : [];
    });

  it("a scan of ops/src, ops/tools, wrangler.toml and the staging workflow", () => {
    const ops = new URL("../", import.meta.url).pathname;
    const scanned = [...files(join(ops, "src")), ...files(join(ops, "tools")), join(ops, "wrangler.toml"), new URL("../../.github/workflows/ops-staging-deploy.yml", import.meta.url).pathname];
    expect(scanned.length).toBeGreaterThan(50);
    for (const file of scanned) {
      const text = readFileSync(file, "utf8");
      for (const re of FORBIDDEN) expect(re.test(text), `${file}: ${re}`).toBe(false);
    }
  });
});
