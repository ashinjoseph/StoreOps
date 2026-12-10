// A TLS "database elsewhere" for the owner's tools' tests (card K5; the same machinery as card K4's
// test/owner-tools-tls.test.ts, which keeps its own copy).
//
// A name that is not local cannot be made to resolve here without editing the hosts file, so a tool is told "this
// host is not local" (its `isLocal` dependency) and reaches the front as `localhost`, the name in its certificate.
// The front answers the Postgres SSL request, completes the handshake with the tool, and passes the decrypted
// bytes on to the local Postgres. It counts every connection and every completed handshake, so "nothing was
// sent" is a count of 0. The certificates are made by openssl from a throwaway CA, in a temporary folder.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket } from "node:tls";

export interface FrontCounts {
  /** TCP connections made to it. */
  tcp: number;
  /** TLS handshakes completed (the tool checked the certificate and went on). */
  tls: number;
  /** Connections that spoke plain Postgres (no SSL request). */
  plain: number;
}

export interface TlsFront {
  port: number;
  counts: FrontCounts;
  /** The CA that signed the front's certificate, as a file and as text. */
  caFile: string;
  caText: string;
  /** Another CA's file: the front's certificate does not check against it. */
  otherCaFile: string;
  /** The same URL with host `localhost` and the front's port. */
  via(url: string): string;
  close(): Promise<void>;
}

const SSL_REQUEST = 80877103;

/** Start a TLS front for the Postgres at `upstreamUrl` (host and port only are used). */
export async function startTlsFront(upstreamUrl: string): Promise<TlsFront> {
  const root = mkdtempSync(join(tmpdir(), "tls-front-"));
  const openssl = (args: string[]): void => void execFileSync("openssl", args, { cwd: root, stdio: "pipe" });
  const makeCa = (name: string): string => {
    openssl(["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", `${name}.key`, "-out", `${name}.crt`, "-days", "2", "-subj", `/CN=${name} test CA`]);
    return join(root, `${name}.crt`);
  };
  const caFile = makeCa("ca");
  const otherCaFile = makeCa("other");
  writeFileSync(join(root, "ext.cnf"), "subjectAltName=DNS:localhost\n");
  openssl(["req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", "srv.key", "-out", "srv.csr", "-subj", "/CN=localhost"]);
  openssl(["x509", "-req", "-in", "srv.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "srv.crt", "-days", "2", "-extfile", "ext.cnf"]);
  const key = readFileSync(join(root, "srv.key"));
  const cert = readFileSync(join(root, "srv.crt"));

  const up = new URL(upstreamUrl);
  const upstream = (): Socket => createConnection({ host: up.hostname, port: Number(up.port || 5432) });
  const counts: FrontCounts = { tcp: 0, tls: 0, plain: 0 };
  const server: Server = createServer((socket) => {
    counts.tcp++;
    socket.on("error", () => undefined);
    socket.once("data", (first: Buffer) => {
      if (first.length >= 8 && first.readInt32BE(4) === SSL_REQUEST) {
        socket.write("S");
        const secure = new TLSSocket(socket, { isServer: true, key, cert });
        secure.on("error", () => undefined);
        secure.on("secure", () => {
          counts.tls++;
          const u = upstream();
          u.on("error", () => secure.destroy());
          secure.on("close", () => u.destroy());
          u.on("close", () => secure.destroy());
          secure.pipe(u);
          u.pipe(secure);
        });
      } else {
        counts.plain++;
        const u = upstream();
        u.on("error", () => socket.destroy());
        u.write(first);
        socket.pipe(u);
        u.pipe(socket);
      }
    });
  });
  const port = await new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
  return {
    port,
    counts,
    caFile,
    caText: readFileSync(caFile, "utf8"),
    otherCaFile,
    via(url: string): string {
      const u = new URL(url);
      u.hostname = "localhost";
      u.port = String(port);
      return u.toString();
    },
    async close(): Promise<void> {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    },
  };
}
