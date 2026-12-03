/**
 * Route test: the Scan_Handler reports a dependency whose npm lookup returned no
 * data as `unknown`, never `healthy`.
 *
 * The handler runs unchanged (real parsers, clients and orchestrator) over a
 * scripted counting transport, so nothing touches the network. One dependency
 * is fine, the other has a failing registry (500) or a registry 404.
 *
 * Validates: Requirements 2.2, 2.3, 2.4, 2.5, 3.1
 */

import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport, type TransportScript } from "@/lib/clients/counting-transport";
import { downloadsUrl, packumentUrl } from "@/lib/clients/npm-registry";
import { OSV_QUERY_URL } from "@/lib/clients/osv";
import { isScanResult } from "@/lib/parsers/scan-result";
import { createRateLimiter } from "@/lib/rate-limit";
import type { DeathCertificate } from "@/lib/types";

import { createScanHandler } from "./handler";

const SCAN_TIME = new Date("2026-03-01T12:00:00.000Z");
const RECENT = "2026-02-01T00:00:00.000Z";
const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";

const GOOD = "good-dep";
const BAD = "bad-dep";

beforeEach(() => {
  clearCache();
});

const GOOD_ROUTES: TransportScript = {
  [packumentUrl(GOOD)]: {
    status: 200,
    body: {
      "dist-tags": { latest: "1.0.0" },
      versions: { "1.0.0": {} },
      time: { created: "2020-01-01T00:00:00.000Z", modified: RECENT, "1.0.0": RECENT },
      maintainers: [{ name: "a" }, { name: "b" }],
    },
  },
  [downloadsUrl(GOOD)]: { status: 200, body: { downloads: 5000 } },
  [`POST ${OSV_QUERY_URL}`]: { status: 200, body: {} },
};

function uploadRequest(manifest: unknown): Request {
  const form = new FormData();
  form.append(
    "file",
    new File([JSON.stringify(manifest)], "package.json", { type: "application/json" }),
  );
  return new Request("http://localhost/api/scan", { method: "POST", body: form });
}

/** Runs the handler over a script and returns the status, the parsed body and the recorded URLs. */
async function scanWith(script: TransportScript) {
  const counting = createCountingTransport(script);
  const handler = createScanHandler({
    rateLimiter: createRateLimiter(() => 0),
    transport: counting.transport,
    getToken: () => undefined,
    now: () => SCAN_TIME,
  });
  const response = await handler(
    uploadRequest({ dependencies: { [GOOD]: "^1.0.0", [BAD]: "^1.0.0" } }),
  );
  const body: unknown = await response.json();
  return { response, body, counting };
}

type Body = {
  certificates: DeathCertificate[];
  summary: { totalDependencies: number; unknown: number; healthy: number };
};

function asBody(body: unknown): Body {
  return body as Body;
}

function certOf(body: Body, name: string): DeathCertificate {
  const certificate = body.certificates.find((c) => c.name === name);
  if (certificate === undefined) throw new Error(`no certificate for ${name}`);
  return certificate;
}

describe("Scan_Handler: an npm lookup without data is reported as unknown", () => {
  it("a failing registry (HTTP 500) gives 200 with an unknown certificate and summary.unknown 1", async () => {
    const { response, body } = await scanWith({
      ...GOOD_ROUTES,
      [packumentUrl(BAD)]: { status: 500, body: "Internal Server Error" },
      [downloadsUrl(BAD)]: { status: 200, body: { downloads: 10 } },
    });

    expect(response.status).toBe(200);
    const parsed = asBody(body);
    const bad = certOf(parsed, BAD);
    expect<string>(bad.verdict).toBe("unknown");
    expect(bad.sources.npm).toBe("error");
    expect(bad.verdictReason).toContain("npm registry");
    expect(bad.verdictReason).not.toBe("No abandonment signals");
    expect<string>(certOf(parsed, GOOD).verdict).not.toBe("unknown");
    expect(parsed.summary.totalDependencies).toBe(2);
    expect(parsed.summary.unknown).toBe(1);
    expect(isScanResult(body)).toBe(true);
  });

  it("a registry 404 gives the exact not_found reason and no downloads, OSV or GitHub request for it", async () => {
    const { response, body, counting } = await scanWith({
      ...GOOD_ROUTES,
      [packumentUrl(BAD)]: { status: 404, body: { error: "Not found" } },
    });

    expect(response.status).toBe(200);
    const parsed = asBody(body);
    const bad = certOf(parsed, BAD);
    expect<string>(bad.verdict).toBe("unknown");
    expect(bad.verdictReason).toBe(NOT_FOUND_REASON);
    expect(bad.sources).toEqual({
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    });
    expect(parsed.summary.unknown).toBe(1);

    expect(counting.count(packumentUrl(BAD))).toBe(1);
    expect(counting.count(downloadsUrl(BAD))).toBe(0);
    // The only OSV request is the one for the good dependency.
    expect(counting.count(OSV_QUERY_URL, "POST")).toBe(1);
    expect(counting.requests.filter((r) => r.url.includes("api.github.com"))).toHaveLength(0);
    expect(isScanResult(body)).toBe(true);
  });
});
