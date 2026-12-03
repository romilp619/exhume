/**
 * Preservation examples for the npm packument timeout fix.
 *
 * These observe the UNFIXED code on inputs outside the bug condition (small
 * documents, no packument over 5 s, scans under 10 s, small requests that are
 * not queued behind packuments) and must keep passing after the fix:
 *
 * 1. A 6 s OSV, GitHub or downloads response is a `timeout`, and the
 *    `AbortSignal.timeout` spy sees 5000 for those calls (Req 3.1, 3.2).
 * 2. With a small `deadlineMs`, in-flight requests abort, queued ones are
 *    skipped, and the result is assembled with the rest as `timeout` (Req 3.3).
 * 3. A package listed as runtime and dev, or twice, causes one packument
 *    request, and a second scan inside the TTL causes none (Req 3.5).
 * 4. 404, 429, a network error and malformed JSON map to `not_found`,
 *    `rate_limited`, `error` and `error` (Req 3.6).
 * 5. A scan without `GITHUB_TOKEN` works and reports incomplete GitHub data
 *    (Req 3.8).
 *
 * The property tests are in `scan.packument-preservation.prop.test.ts`. There
 * is no live network: the slow transport and the counting transport answer.
 *
 * Validates: Requirements 3.1, 3.2, 3.3, 3.5, 3.6, 3.8
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CACHE_TTL_MS, clearCache, setCacheClock } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";
import { downloadsUrl, packumentUrl } from "@/lib/clients/npm-registry";
import { OSV_QUERY_URL } from "@/lib/clients/osv";
import {
  PRESERVATION_DEADLINE_MS,
  PRESERVATION_SCAN_TIME,
  SCENARIOS,
  scanEntries,
  scenarioPackument,
  scenarioRepo,
  type Scenario,
} from "@/lib/clients/preservation-scenarios.fixture";
import {
  createSlowTransport,
  type SlowRequestRecord,
  type SlowRoute,
  type SlowTransport,
} from "@/lib/clients/slow-transport.fixture";
import { useVirtualClock } from "@/lib/clients/virtual-clock.fixture";
import { runScan } from "@/lib/scan";
import type { DependencyManifest, ScanResult, SourceName, SourceStatus } from "@/lib/types";

const scenarioById = (id: string): Scenario => {
  const found = SCENARIOS.find((s) => s.id === id);
  if (found === undefined) throw new Error(`unknown scenario ${id}`);
  return found;
};

const manifestOf = (...names: string[]): DependencyManifest => ({
  dependencies: names.map((name) => ({ name, specifiers: { runtime: "^2.0.0" } })),
  rejected: [],
});

const githubUrl = (name: string): string => {
  const { owner, repo } = scenarioRepo(name);
  return `https://api.github.com/repos/${owner}/${repo}`;
};

/** Small, fast routes for one package. `latencyMs` overrides the answer time of one source. */
function routesFor(
  name: string,
  latencyMs: Partial<Record<Exclude<SourceName, "npm">, number>> = {},
): Record<string, SlowRoute> {
  const { owner, repo } = scenarioRepo(name);
  return {
    [packumentUrl(name)]: { latencyMs: 50, body: scenarioPackument(name, "ok") },
    [downloadsUrl(name)]: { latencyMs: latencyMs.downloads ?? 300, body: { downloads: 10 } },
    [`POST ${OSV_QUERY_URL}`]: { latencyMs: latencyMs.osv ?? 300, body: {} },
    [githubUrl(name)]: {
      latencyMs: latencyMs.github ?? 300,
      body: { archived: false, pushed_at: "2025-06-15T00:00:00Z", full_name: `${owner}/${repo}` },
    },
  };
}

const sourcesOf = (result: ScanResult, name: string): Record<SourceName, SourceStatus> => {
  const cert = result.certificates.find((c) => c.name === name);
  if (cert === undefined) throw new Error(`no certificate for ${name}`);
  return cert.sources;
};

const requestTo = (slow: SlowTransport, url: string): SlowRequestRecord => {
  const record = slow.requests.find((r) => r.url === url);
  if (record === undefined) throw new Error(`no request to ${url}`);
  return record;
};

const durationOf = (record: SlowRequestRecord): number =>
  record.endMs === null ? Number.POSITIVE_INFINITY : record.endMs - record.startMs;

beforeEach(() => {
  clearCache();
});

// ---------------------------------------------------------------------------

describe("5 s limit of OSV, GitHub and downloads requests (Req 3.1, 3.2)", () => {
  const clock = useVirtualClock();

  const SOURCES = [
    { source: "downloads", url: (n: string) => downloadsUrl(n) },
    { source: "osv", url: () => OSV_QUERY_URL },
    { source: "github", url: (n: string) => githubUrl(n) },
  ] as const;

  async function scanOne(name: string, latencyMs: Partial<Record<Exclude<SourceName, "npm">, number>>) {
    const slow = createSlowTransport({ routes: routesFor(name, latencyMs), clock });
    const pending = runScan(manifestOf(name), {
      deadlineMs: PRESERVATION_DEADLINE_MS,
      scanTime: PRESERVATION_SCAN_TIME,
      transport: slow.transport,
    });
    const result = await clock.runUntilSettled(pending);
    return { result, slow };
  }

  it.each(SOURCES)(
    "a 6 s $source response is `timeout` after 5 s and AbortSignal.timeout sees 5000",
    async ({ source, url }) => {
      const name = "six-seconds";
      const { result, slow } = await scanOne(name, { [source]: 6000 });

      const expected: Record<SourceName, SourceStatus> = {
        npm: "ok",
        downloads: "ok",
        osv: "ok",
        github: "ok",
      };
      expected[source] = "timeout";
      expect(sourcesOf(result, name)).toEqual(expected);
      expect(result.dataGaps).toEqual([{ source, cause: "timeout", affectedCount: 1 }]);

      const slowRequest = requestTo(slow, url(name));
      expect(slowRequest.outcome).toBe("aborted");
      expect(durationOf(slowRequest)).toBeGreaterThanOrEqual(5000);
      expect(durationOf(slowRequest)).toBeLessThan(5100);

      // Downloads, OSV and GitHub each asked for the 5 s limit.
      expect(clock.timeoutCalls.filter((ms) => ms === 5000).length).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(SOURCES)("a 4.9 s $source response is still ok", async ({ source }) => {
    const name = "just-in-time";
    const { result, slow } = await scanOne(name, { [source]: 4900 });

    expect(sourcesOf(result, name)).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "ok" });
    expect(slow.requests.every((r) => r.outcome === "completed")).toBe(true);
    expect(result.dataGaps).toEqual([]);
  });
});

// ---------------------------------------------------------------------------

describe("scan deadline semantics with a small deadlineMs (Req 3.3)", () => {
  const clock = useVirtualClock();

  it("aborts in-flight requests, skips queued ones, and records the rest as timeout", async () => {
    const name = "one-slot";
    // Downloads never answers within the deadline and holds the only shared slot,
    // so the OSV and GitHub requests stay queued and are never sent.
    const slow = createSlowTransport({ routes: routesFor(name, { downloads: 60_000 }), clock });
    const pending = runScan(manifestOf(name), {
      deadlineMs: 500,
      scanTime: PRESERVATION_SCAN_TIME,
      transport: slow.transport,
      concurrency: 1,
    });
    const result = await clock.runUntilSettled(pending);

    expect(sourcesOf(result, name)).toEqual({
      npm: "ok",
      downloads: "timeout",
      osv: "timeout",
      github: "timeout",
    });
    expect(slow.requests.map((r) => r.url)).toEqual([packumentUrl(name), downloadsUrl(name)]);
    const downloads = requestTo(slow, downloadsUrl(name));
    expect(downloads.outcome).toBe("aborted");
    expect(downloads.endMs).not.toBeNull();
    expect(downloads.endMs as number).toBeGreaterThanOrEqual(500);
    expect(downloads.endMs as number).toBeLessThan(600);
    expect(clock.now()).toBeLessThan(600);
  });

  it("assembles a partial result: settled sources keep their data, the pending one is timeout", async () => {
    const stuck = "stuck-github";
    const fine = "fine-pkg";
    const slow = createSlowTransport({
      routes: { ...routesFor(fine), ...routesFor(stuck, { github: 60_000 }) },
      clock,
    });
    const startedAt = clock.now();
    const pending = runScan(manifestOf(fine, stuck), {
      deadlineMs: 2000,
      scanTime: PRESERVATION_SCAN_TIME,
      transport: slow.transport,
    });
    const result = await clock.runUntilSettled(pending);

    expect(sourcesOf(result, fine)).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "ok" });
    expect(sourcesOf(result, stuck)).toEqual({
      npm: "ok",
      downloads: "ok",
      osv: "ok",
      github: "timeout",
    });
    const stuckCert = result.certificates.find((c) => c.name === stuck);
    expect(stuckCert?.weeklyDownloads).toBe(10);
    expect(stuckCert?.archived).toBeNull();
    expect(stuckCert?.lastPushDate).toBeNull();
    expect(result.dataGaps).toEqual([{ source: "github", cause: "timeout", affectedCount: 1 }]);

    const github = requestTo(slow, githubUrl(stuck));
    expect(github.outcome).toBe("aborted");
    expect(github.endMs as number).toBeGreaterThanOrEqual(startedAt + 2000);
    expect(github.endMs as number).toBeLessThan(startedAt + 2100);
  });

  it("marks everything timeout when no request settles before the deadline", async () => {
    const name = "all-slow";
    const routes = routesFor(name);
    routes[packumentUrl(name)] = { latencyMs: 60_000, body: scenarioPackument(name, "ok") };
    const slow = createSlowTransport({ routes, clock });
    const pending = runScan(manifestOf(name), {
      deadlineMs: 1000,
      scanTime: PRESERVATION_SCAN_TIME,
      transport: slow.transport,
    });
    const result = await clock.runUntilSettled(pending);

    expect(sourcesOf(result, name)).toEqual({
      npm: "timeout",
      downloads: "timeout",
      osv: "timeout",
      github: "timeout",
    });
    expect(requestTo(slow, packumentUrl(name)).outcome).toBe("aborted");
    expect(slow.requests).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe("deduplication and caching (Req 3.5)", () => {
  afterEach(() => {
    setCacheClock();
  });

  it("a package listed as runtime and dev causes one request per source", async () => {
    const scan = await scanEntries([{ name: "both-kinds", scenario: scenarioById("runtime-and-dev") }]);

    expect(scan.result.certificates).toHaveLength(1);
    expect(scan.result.certificates[0]?.kinds).toEqual(["runtime", "dev"]);
    expect(scan.counts).toEqual({ packument: 1, downloads: 1, osv: 1, github: 1 });
  });

  it("a package listed twice in the manifest is still requested once", async () => {
    const entry = { name: "listed-twice", scenario: scenarioById("healthy") };
    const scan = await scanEntries([entry, entry]);

    expect(scan.result.certificates).toHaveLength(2);
    expect(scan.counts).toEqual({ packument: 1, downloads: 1, osv: 1, github: 1 });
  });

  it("a second scan inside the TTL causes no request, and one after the TTL asks again", async () => {
    let now = 1_000_000;
    setCacheClock(() => now);
    const entry = { name: "cached-pkg", scenario: scenarioById("healthy") };

    const first = await scanEntries([entry]);
    expect(first.counts).toEqual({ packument: 1, downloads: 1, osv: 1, github: 1 });

    now += CACHE_TTL_MS - 1;
    const second = await scanEntries([entry]);
    expect(second.counts).toEqual({ packument: 0, downloads: 0, osv: 0, github: 0 });
    expect(second.result.certificates).toEqual(first.result.certificates);

    now += 1;
    const third = await scanEntries([entry]);
    expect(third.counts).toEqual({ packument: 1, downloads: 1, osv: 1, github: 1 });
    expect(third.result.certificates).toEqual(first.result.certificates);
  });
});

// ---------------------------------------------------------------------------

describe("typed failures of packument and other requests (Req 3.6)", () => {
  const NOT_FOUND_CASCADE = {
    npm: "not_found",
    downloads: "not_applicable",
    osv: "not_applicable",
    github: "not_applicable",
  } as const;

  it.each([
    ["npm-404", { npm: "not_found", downloads: "not_applicable", osv: "not_applicable", github: "not_applicable" }],
    ["npm-429", { npm: "rate_limited", downloads: "ok", osv: "error", github: "error" }],
    ["npm-network-error", { npm: "error", downloads: "ok", osv: "error", github: "error" }],
    ["npm-malformed-json", { npm: "error", downloads: "ok", osv: "error", github: "error" }],
    ["downloads-404", { npm: "ok", downloads: "not_found", osv: "ok", github: "ok" }],
    ["osv-429", { npm: "ok", downloads: "ok", osv: "rate_limited", github: "ok" }],
    ["osv-malformed-json", { npm: "ok", downloads: "ok", osv: "error", github: "ok" }],
    ["github-404", { npm: "ok", downloads: "ok", osv: "ok", github: "not_found" }],
    ["github-500", { npm: "ok", downloads: "ok", osv: "ok", github: "error" }],
    ["github-malformed-json", { npm: "ok", downloads: "ok", osv: "ok", github: "error" }],
  ] as const)("%s gives the recorded source statuses and keeps rendering a result", async (id, sources) => {
    const scan = await scanEntries([{ name: "failing-pkg", scenario: scenarioById(id) }]);

    expect(scan.result.certificates).toHaveLength(1);
    expect(scan.result.certificates[0]?.sources).toEqual(sources);
    expect(scan.result.unscanned).toEqual([]);
    expect(scan.result.certificates[0]?.verdictReason).not.toBe("");
    // A failed or empty npm lookup is never healthy.
    if (sources.npm !== "ok") expect(scan.result.certificates[0]?.verdict).toBe("unknown");
  });

  it("a 404 for the packument leaves nothing else to request", async () => {
    const scan = await scanEntries([{ name: "gone-pkg", scenario: scenarioById("npm-404") }]);

    expect(scan.result.certificates[0]?.sources).toEqual(NOT_FOUND_CASCADE);
    expect(scan.result.certificates[0]?.verdict).toBe("unknown");
    expect(scan.result.certificates[0]?.verdictReason).toBe(
      "Not found on the npm registry (private, removed or misspelled package)",
    );
    expect(scan.counts).toEqual({ packument: 1, downloads: 0, osv: 0, github: 0 });
  });
});

// ---------------------------------------------------------------------------

describe("a scan without GITHUB_TOKEN (Req 3.8, 3.11)", () => {
  it("still works and reports incomplete GitHub data when GitHub is rate limited", async () => {
    const name = "no-token-pkg";
    const counting = createCountingTransport({
      [packumentUrl(name)]: { status: 200, body: scenarioPackument(name, "ok") },
      [downloadsUrl(name)]: { status: 200, body: { downloads: 77 } },
      [`POST ${OSV_QUERY_URL}`]: { status: 200, body: {} },
      [githubUrl(name)]: {
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
        body: { message: "API rate limit exceeded" },
      },
    });

    const result = await runScan(manifestOf(name), {
      deadlineMs: PRESERVATION_DEADLINE_MS,
      scanTime: PRESERVATION_SCAN_TIME,
      transport: counting.transport,
    });

    // No request carried an Authorization header.
    expect(counting.requests.length).toBeGreaterThan(0);
    expect(counting.requests.every((r) => !r.hasAuthorization)).toBe(true);

    // The scan degrades: npm, downloads and OSV data are present, GitHub is a gap.
    const cert = result.certificates[0];
    expect(cert?.sources).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "rate_limited" });
    expect(cert?.weeklyDownloads).toBe(77);
    expect(cert?.latestVersion).toBe("2.1.0");
    expect(cert?.archived).toBeNull();
    expect(cert?.lastPushDate).toBeNull();
    expect(cert?.unknownSignals).toEqual(expect.arrayContaining(["archived", "daysSincePush"]));
    expect(result.dataGaps).toEqual([{ source: "github", cause: "rate_limited", affectedCount: 1 }]);
  });

  it("returns complete data without a token when GitHub answers", async () => {
    const scan = await scanEntries([{ name: "anonymous-ok", scenario: scenarioById("healthy") }]);

    expect(scan.result.certificates[0]?.sources.github).toBe("ok");
    expect(scan.result.dataGaps).toEqual([]);
  });
});
