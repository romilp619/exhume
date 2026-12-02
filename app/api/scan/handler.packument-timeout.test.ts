/**
 * Route test: the Scan_API handler returns real data for large npm packuments
 * that take longer than the old 5 s limit to arrive.
 *
 * The handler runs unchanged (real parsers, clients and orchestrator) over a
 * slow injected transport on a virtual clock, so nothing touches the network
 * and an 8 s transfer costs milliseconds.
 *
 * Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.9
 */

import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { buildLargePackument, fixtureRepoRef } from "@/lib/clients/large-packument.fixture";
import { downloadsUrl, packumentUrl } from "@/lib/clients/npm-registry";
import { OSV_QUERY_URL } from "@/lib/clients/osv";
import { createSlowTransport, type SlowRoute } from "@/lib/clients/slow-transport.fixture";
import { useVirtualClock } from "@/lib/clients/virtual-clock.fixture";
import { createRateLimiter } from "@/lib/rate-limit";
import { PACKUMENT_CONCURRENCY } from "@/lib/scan";
import type { DeathCertificate, ScanResult } from "@/lib/types";

import { createScanHandler, SCAN_DEADLINE_MS } from "./handler";

const MB = 1_000_000;
const SCAN_TIME = new Date("2026-03-01T12:00:00.000Z");

const clock = useVirtualClock();

beforeEach(() => {
  clearCache();
});

type Dep = { name: string; bytes: number; transferSeconds?: number };

/** Large packuments that each take longer than the old 5 s limit, and two small ones. */
const DEPS: readonly Dep[] = [
  { name: "next", bytes: 6 * MB, transferSeconds: 8 },
  { name: "typescript", bytes: 5 * MB, transferSeconds: 6 },
  { name: "react", bytes: 3 * MB, transferSeconds: 6.5 },
  { name: "@types/node", bytes: 3 * MB, transferSeconds: 7 },
  { name: "semver", bytes: 20_000 },
  { name: "tiny-dep", bytes: 20_000 },
];
const LARGE = DEPS.filter((dep) => dep.transferSeconds !== undefined).map((dep) => dep.name);

function routesOf(deps: readonly Dep[]): Record<string, SlowRoute> {
  const routes: Record<string, SlowRoute> = {
    [`POST ${OSV_QUERY_URL}`]: { latencyMs: 300, body: {} },
  };
  for (const dep of deps) {
    const repo = fixtureRepoRef(dep.name);
    routes[packumentUrl(dep.name)] = {
      latencyMs: 100,
      ...(dep.transferSeconds !== undefined ? { bytesPerSecond: dep.bytes / dep.transferSeconds } : {}),
      body: () => buildLargePackument({ name: dep.name, versions: 10, bytesApprox: dep.bytes }),
    };
    routes[downloadsUrl(dep.name)] = { latencyMs: 300, body: { downloads: 500_000 } };
    routes[`https://api.github.com/repos/${repo.owner}/${repo.repo}`] = {
      latencyMs: 300,
      body: {
        archived: false,
        pushed_at: "2026-02-15T00:00:00Z",
        full_name: `${repo.owner}/${repo.repo}`,
      },
    };
  }
  return routes;
}

function uploadRequest(manifest: unknown): Request {
  const form = new FormData();
  form.append(
    "file",
    new File([JSON.stringify(manifest)], "package.json", { type: "application/json" }),
  );
  return new Request("http://localhost/api/scan", { method: "POST", body: form });
}

function certOf(result: ScanResult, name: string): DeathCertificate {
  const cert = result.certificates.find((c) => c.name === name);
  if (cert === undefined) throw new Error(`no certificate for ${name}`);
  return cert;
}

describe("Scan_API handler with large packuments over a slow transport", () => {
  it("answers 200 with npm, OSV and GitHub data for every large package, inside the route limit", async () => {
    const slow = createSlowTransport({ routes: routesOf(DEPS), clock });
    const handler = createScanHandler({
      rateLimiter: createRateLimiter(() => 0),
      transport: slow.transport,
      getToken: () => undefined,
      now: () => SCAN_TIME,
    });
    const manifest = {
      dependencies: Object.fromEntries(DEPS.map((dep) => [dep.name, "^1.0.0"])),
    };

    const response = await clock.runUntilSettled(handler(uploadRequest(manifest)));
    const finishedAtMs = clock.now();

    expect(response.status).toBe(200);
    const result = (await response.json()) as ScanResult;
    expect(result.certificates).toHaveLength(DEPS.length);

    for (const name of LARGE) {
      const cert = certOf(result, name);
      expect(cert.sources, name).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "ok" });
      expect(cert.latestVersion, name).toBe("1.0.9");
      expect(cert.lastPublish, name).not.toBeNull();
      expect(cert.lastPushDate, name).not.toBeNull();
      expect(cert.weeklyDownloads, name).toBe(500_000);
      expect(cert.unknownSignals, name).not.toContain("daysSincePublish");
    }
    expect(result.dataGaps).toEqual([]);
    expect(result.summary.totalDependencies).toBe(DEPS.length);

    // Each large packument took over the old 5 s limit, and the scan finished well inside the deadline.
    const nextRequest = slow.requests.find((r) => r.url === packumentUrl("next"));
    expect((nextRequest?.endMs ?? 0) - (nextRequest?.startMs ?? 0)).toBeGreaterThan(5_000);
    expect(finishedAtMs).toBeLessThan(SCAN_DEADLINE_MS);
    expect(slow.maxPackumentsInFlight).toBeLessThanOrEqual(PACKUMENT_CONCURRENCY);
  });

  it("reports a packument slower than the 30 s limit as a timeout, with no data behind the package", async () => {
    const routes = routesOf([{ name: "glacial", bytes: 3 * MB, transferSeconds: 60 }]);
    const slow = createSlowTransport({ routes, clock });
    const handler = createScanHandler({
      rateLimiter: createRateLimiter(() => 0),
      transport: slow.transport,
      getToken: () => undefined,
      now: () => SCAN_TIME,
    });

    const response = await clock.runUntilSettled(
      handler(uploadRequest({ dependencies: { glacial: "^1.0.0" } })),
    );

    expect(response.status).toBe(200);
    const result = (await response.json()) as ScanResult;
    const cert = certOf(result, "glacial");
    expect(cert.sources.npm).toBe("timeout");
    expect(cert.sources.osv).toBe("timeout");
    expect(cert.sources.github).toBe("timeout");
    expect(cert.lastPublish).toBeNull();
    expect(result.dataGaps).toContainEqual({ source: "npm", cause: "timeout", affectedCount: 1 });
  });
});
