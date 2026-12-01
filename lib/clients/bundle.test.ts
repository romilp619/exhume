import { beforeEach, describe, expect, it } from "vitest";

import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";

const REPO_URL = "https://api.github.com/repos/acme/widget";
const REPO_BODY = { archived: false, pushed_at: "2024-01-01T00:00:00Z", full_name: "acme/widget" };
const REF = { owner: "acme", repo: "widget" };

beforeEach(() => {
  clearCache();
});

describe("createClientBundle", () => {
  it("returns npm, osv, and github clients", () => {
    const bundle = createClientBundle();
    expect(typeof bundle.npm.fetchNpmMetadata).toBe("function");
    expect(typeof bundle.osv.fetchVulnerabilities).toBe("function");
    expect(typeof bundle.github.lookupRepo).toBe("function");
  });

  it("gives each bundle its own GitHub client and lookup memo", async () => {
    const counting = createCountingTransport({ [REPO_URL]: { status: 200, body: REPO_BODY } });
    const a = createClientBundle({ transport: counting.transport });
    const b = createClientBundle({ transport: counting.transport });
    expect(a.github).not.toBe(b.github);

    await a.github.lookupRepo(REF);
    await a.github.lookupRepo(REF);
    expect(counting.count(REPO_URL)).toBe(1);

    // Clear the shared TTL cache so only the per-client memo could answer.
    clearCache();
    await b.github.lookupRepo(REF);
    expect(counting.count(REPO_URL)).toBe(2);
  });

  it("forwards the token to GitHub only", async () => {
    const counting = createCountingTransport({
      [REPO_URL]: { status: 200, body: REPO_BODY },
      "POST https://api.osv.dev/v1/query": { status: 200, body: {} },
      "https://registry.npmjs.org/widget": { status: 200, body: {} },
    });
    const withToken = createClientBundle({ transport: counting.transport, token: "t0ken" });
    await withToken.github.lookupRepo(REF);
    await withToken.osv.fetchVulnerabilities("widget", "1.0.0");
    await withToken.npm.fetchNpmMetadata("widget");
    expect(counting.requests.map((r) => [new URL(r.url).host, r.hasAuthorization])).toEqual([
      ["api.github.com", true],
      ["api.osv.dev", false],
      ["registry.npmjs.org", false],
    ]);

    counting.reset();
    clearCache();
    const anonymous = createClientBundle({ transport: counting.transport });
    await anonymous.github.lookupRepo(REF);
    expect(counting.requests.map((r) => r.hasAuthorization)).toEqual([false]);
  });

  it("passes the deadline signal to every client", async () => {
    const counting = createCountingTransport({});
    const controller = new AbortController();
    controller.abort();
    const bundle = createClientBundle({ transport: counting.transport, signal: controller.signal });

    expect(await bundle.npm.fetchNpmMetadata("widget")).toEqual({ status: "timeout" });
    expect(await bundle.osv.fetchVulnerabilities("widget", "1.0.0")).toEqual({ status: "timeout" });
    expect(await bundle.github.lookupRepo(REF)).toEqual({ status: "timeout" });
    expect(counting.requests).toHaveLength(0);
  });
});
