// How the app page is cached (card R8). The page is one file of about 600 KB (140 KB compressed) that changes with
// every deploy. "no-store" made every open a full download. The static asset carries an ETag that changes with the
// file, so the page now says "no-cache": the browser keeps a copy but must ask before using it. A repeat open is a
// 304 of a few hundred bytes; a new deploy has a new ETag and is fetched whole, so a stale page cannot be shown.
// Anything with no ETag to ask about, and every page that carries data, stays "no-store".
import { describe, expect, it } from "vitest";
import worker from "../src/index";

const ETAG = '"b1747e3c3da66cb642a6402e5bcbb7c6"';

/** An ASSETS binding that behaves as Workers Assets does: the file with its ETag, and a 304 for the same ETag. */
const assets = (etag: string | null) => ({
  fetch: async (request: Request) => {
    const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" };
    if (etag !== null) headers["etag"] = etag;
    if (etag !== null && request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return new Response("<html>the page</html>", { headers });
  },
});

describe("the app page's cache header", () => {
  it("a page with an ETag is no-cache, not no-store: the browser may keep it, and must ask first", async () => {
    const res = await worker.fetch(new Request("https://ops.test/"), { ASSETS: assets(ETAG) });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("etag")).toBe(ETAG);
    expect(res.headers.get("x-frame-options")).toBe("DENY"); // still every security header
  });

  it("asked again with its ETag it answers 304 with no body, and the same headers", async () => {
    const res = await worker.fetch(new Request("https://ops.test/", { headers: { "if-none-match": ETAG } }), { ASSETS: assets(ETAG) });
    expect(res.status).toBe(304);
    expect(await res.text()).toBe("");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
  });

  it("after a deploy the ETag is another one: the old copy is not used, the new page is sent whole", async () => {
    const res = await worker.fetch(new Request("https://ops.test/", { headers: { "if-none-match": ETAG } }), { ASSETS: assets('"another-file"') });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("the page");
  });

  it("a page with no ETag to ask about stays no-store", async () => {
    const res = await worker.fetch(new Request("https://ops.test/"), { ASSETS: assets(null) });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("the public pages carry data: no-store, whatever", async () => {
    // (they take their own policy and no ETag; the page tests in public-pages.test.ts pin their whole header set)
    const res = await worker.fetch(new Request("https://ops.test/?v=sales"), { ASSETS: assets(ETAG) });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("an answer of /rpc is never cached", async () => {
    const res = await worker.fetch(new Request("https://ops.test/rpc/rpcNope", { method: "POST", body: '{"args":[]}' }), { ASSETS: assets(ETAG) });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
