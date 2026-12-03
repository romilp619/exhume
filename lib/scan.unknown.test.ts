/**
 * Bug condition exploration, part 2: an npm lookup without data reads as healthy.
 *
 * Property 2 (Bug Condition): when the npm packument request ends as
 * `not_found`, `timeout`, `rate_limited` or `error`, no version is resolved and
 * nothing else fires, so `runScan` must report the verdict `unknown` with a
 * reason that names the npm registry and the cause. It must never report
 * `healthy`.
 *
 * These tests encode the EXPECTED behavior. They fail on the unfixed code, where
 * `classify` falls through to `healthy` with "No abandonment signals". Everything
 * is offline: injected client bundles and a scripted counting transport.
 *
 * `Verdict` does not include `unknown` yet, so the verdict is compared as a
 * string.
 *
 * Validates: Requirements 1.2, 2.2, 2.3
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";
import { matchRevival, parseRegistryResult, resolveGraveState } from "@/lib/revived/registry";
import type { RevivedRegistry } from "@/lib/revived/types";
import { runScan } from "@/lib/scan";
import { describeDataGap } from "@/lib/scoring/data-gap-notice";
import { collectDataGaps } from "@/lib/summary";
import type {
  DataGap,
  Dependency,
  DependencyManifest,
  Fetched,
  GithubRepo,
  NpmMetadata,
  RepoRef,
  SourceName,
  SourceStatus,
  VulnerabilityRecord,
} from "@/lib/types";

const SCAN_TIME = new Date("2026-01-01T00:00:00.000Z");
const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";

const dep = (name: string, specifiers: Dependency["specifiers"]): Dependency => ({
  name,
  specifiers,
});

const manifestOf = (...dependencies: Dependency[]): DependencyManifest => ({
  dependencies,
  rejected: [],
});

const NEVER = <T>(): Promise<T> => new Promise<T>(() => undefined);

type NpmFailure = Exclude<SourceStatus, "ok" | "not_applicable">;

/** Client bundle whose npm calls fail with `npm`; the other clients are spies that would answer `ok`. */
function failingNpmClients(npm: () => Promise<Fetched<NpmMetadata>>) {
  const fetchNpmMetadata = vi.fn(npm);
  const fetchWeeklyDownloads = vi.fn(
    async (): Promise<Fetched<number>> => ({ status: "ok", data: 5_000 }),
  );
  const fetchVulnerabilities = vi.fn(
    async (): Promise<Fetched<VulnerabilityRecord[]>> => ({ status: "ok", data: [] }),
  );
  const lookupRepo = vi.fn(
    async (_ref: RepoRef): Promise<Fetched<GithubRepo>> => ({
      status: "ok",
      data: { archived: false, pushedAt: "2025-12-01T00:00:00Z", fullName: "acme/pkg" },
    }),
  );

  const clients: ClientBundle = {
    npm: { fetchNpmMetadata, fetchWeeklyDownloads },
    osv: { fetchVulnerabilities },
    github: { lookupRepo, fetchRootManifest: async () => ({ status: "not_found" }) },
  };
  return { clients, fetchNpmMetadata, fetchWeeklyDownloads, fetchVulnerabilities, lookupRepo };
}

beforeEach(() => {
  clearCache();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Property 2: a failed npm lookup is classified unknown, never healthy", () => {
  const CASES: ReadonlyArray<{ status: Exclude<NpmFailure, "not_found">; cause: string }> = [
    { status: "timeout", cause: "timed out" },
    { status: "rate_limited", cause: "rate limit" },
    { status: "error", cause: "failed" },
  ];

  it.each(CASES)(
    "npm `$status` with no resolved version gives verdict unknown and a reason naming the npm registry",
    async ({ status, cause }) => {
      const { clients } = failingNpmClients(async () => ({ status }));

      const result = await runScan(manifestOf(dep("next", { runtime: "^15.0.0" })), {
        deadlineMs: 10_000,
        scanTime: SCAN_TIME,
        clients,
      });

      const certificate = result.certificates[0];
      if (certificate === undefined) throw new Error("no certificate");
      expect(certificate.sources.npm).toBe(status);
      expect(certificate.resolvedVersion).toBeNull();
      expect<string>(certificate.verdict).toBe("unknown");
      expect(certificate.verdictReason).toContain("npm registry");
      expect(certificate.verdictReason).toContain(cause);
      expect(certificate.verdictReason).not.toBe("No abandonment signals");
    },
  );

  it("a registry 404 gives verdict unknown with the exact not_found reason and sources", async () => {
    const { clients, fetchWeeklyDownloads, fetchVulnerabilities, lookupRepo } = failingNpmClients(
      async () => ({ status: "not_found" }),
    );

    const result = await runScan(manifestOf(dep("ghost-pkg", { runtime: "^1.0.0" })), {
      deadlineMs: 10_000,
      scanTime: SCAN_TIME,
      clients,
    });

    const certificate = result.certificates[0];
    if (certificate === undefined) throw new Error("no certificate");
    expect<string>(certificate.verdict).toBe("unknown");
    expect(certificate.verdictReason).toBe(NOT_FOUND_REASON);
    expect(certificate.sources).toEqual({
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    } satisfies Record<SourceName, SourceStatus>);

    // Nothing is requested after the 404.
    expect(fetchWeeklyDownloads).not.toHaveBeenCalled();
    expect(fetchVulnerabilities).not.toHaveBeenCalled();
    expect(lookupRepo).not.toHaveBeenCalled();
  });

  it("a registry 404 through the real clients makes no downloads, OSV or GitHub request", async () => {
    const counting = createCountingTransport({
      "https://registry.npmjs.org/ghost-pkg": { status: 404, body: { error: "Not found" } },
    });

    const result = await runScan(manifestOf(dep("ghost-pkg", { runtime: "^1.0.0" })), {
      deadlineMs: 10_000,
      scanTime: SCAN_TIME,
      transport: counting.transport,
    });

    expect(counting.requests.map((request) => request.url)).toEqual([
      "https://registry.npmjs.org/ghost-pkg",
    ]);
    expect(counting.count("https://api.npmjs.org/downloads/point/last-week/ghost-pkg")).toBe(0);
    expect(counting.count("https://api.osv.dev/v1/query", "POST")).toBe(0);
    expect(counting.requests.filter((request) => request.url.includes("api.github.com"))).toHaveLength(0);

    const certificate = result.certificates[0];
    if (certificate === undefined) throw new Error("no certificate");
    expect(certificate.sources).toEqual({
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    } satisfies Record<SourceName, SourceStatus>);
    expect<string>(certificate.verdict).toBe("unknown");
    expect(certificate.verdictReason).toBe(NOT_FOUND_REASON);
  });

  it("a never-settling npm request and a short deadline give verdict unknown", async () => {
    vi.useFakeTimers();
    const { clients } = failingNpmClients(() => NEVER());

    const pending = runScan(manifestOf(dep("slow-pkg", { runtime: "^1.0.0" })), {
      deadlineMs: 500,
      scanTime: SCAN_TIME,
      clients,
    });
    await vi.advanceTimersByTimeAsync(500);
    const result = await pending;

    const certificate = result.certificates[0];
    if (certificate === undefined) throw new Error("no certificate");
    expect(certificate.sources.npm).toBe("timeout");
    expect<string>(certificate.verdict).toBe("unknown");
    expect(certificate.verdictReason).toContain("npm registry");
  });
});

/**
 * Preservation (task 2): the Data_Gap list and its notices for a failed npm
 * lookup. Recorded from the unfixed code and unchanged by the fix (Req 3.7).
 * The verdict is deliberately not asserted here; the exploration cases above
 * cover it.
 *
 * With npm `timeout`, `rate_limited` or `error`, OSV and GitHub are never
 * queried and are recorded as a failure derived from the npm status (`timeout`
 * stays `timeout`, anything else becomes `error`), while the downloads request
 * still runs and is `ok` here. With npm `not_found` the three other sources are
 * `not_applicable` and add no gap.
 */
describe("Preservation: Data_Gaps and notices for a failed npm lookup", () => {
  const NPM_NOTICE_FIELDS = "publish dates, deprecation status, and maintainer count";

  const CASES: ReadonlyArray<{
    status: Exclude<NpmFailure, "not_found">;
    sources: Record<SourceName, SourceStatus>;
    gaps: DataGap[];
    notices: string[];
  }> = [
    {
      status: "timeout",
      sources: { npm: "timeout", downloads: "ok", osv: "timeout", github: "timeout" },
      gaps: [
        { source: "npm", cause: "timeout", affectedCount: 1 },
        { source: "osv", cause: "timeout", affectedCount: 1 },
        { source: "github", cause: "timeout", affectedCount: 1 },
      ],
      notices: [
        `npm registry did not respond in time, ${NPM_NOTICE_FIELDS} unknown for 1 package`,
        "OSV.dev did not respond in time, known vulnerabilities unknown for 1 package",
        "GitHub did not respond in time, archived status and last push date unknown for 1 package",
      ],
    },
    {
      status: "rate_limited",
      sources: { npm: "rate_limited", downloads: "ok", osv: "error", github: "error" },
      gaps: [
        { source: "npm", cause: "rate_limited", affectedCount: 1 },
        { source: "osv", cause: "error", affectedCount: 1 },
        { source: "github", cause: "error", affectedCount: 1 },
      ],
      notices: [
        `npm registry rate limit reached, ${NPM_NOTICE_FIELDS} unknown for 1 package`,
        "OSV.dev request failed, known vulnerabilities unknown for 1 package",
        "GitHub request failed, archived status and last push date unknown for 1 package",
      ],
    },
    {
      status: "error",
      sources: { npm: "error", downloads: "ok", osv: "error", github: "error" },
      gaps: [
        { source: "npm", cause: "error", affectedCount: 1 },
        { source: "osv", cause: "error", affectedCount: 1 },
        { source: "github", cause: "error", affectedCount: 1 },
      ],
      notices: [
        `npm registry request failed, ${NPM_NOTICE_FIELDS} unknown for 1 package`,
        "OSV.dev request failed, known vulnerabilities unknown for 1 package",
        "GitHub request failed, archived status and last push date unknown for 1 package",
      ],
    },
  ];

  it.each(CASES)(
    "npm `$status`: the sources, the gaps and the notices are the recorded ones",
    async ({ status, sources, gaps, notices }) => {
      const { clients } = failingNpmClients(async () => ({ status }));

      const result = await runScan(manifestOf(dep("next", { runtime: "^15.0.0" })), {
        deadlineMs: 10_000,
        scanTime: SCAN_TIME,
        clients,
      });

      const certificate = result.certificates[0];
      if (certificate === undefined) throw new Error("no certificate");
      expect(certificate.sources).toEqual(sources);
      expect(result.dataGaps).toEqual(gaps);
      expect(collectDataGaps(result.certificates)).toEqual(gaps);
      expect(result.dataGaps.map(describeDataGap)).toEqual(notices);
    },
  );

  it("a never-settling npm request and a short deadline record npm, OSV and GitHub as timeout", async () => {
    vi.useFakeTimers();
    const { clients } = failingNpmClients(() => NEVER());

    const pending = runScan(manifestOf(dep("slow-pkg", { runtime: "^1.0.0" })), {
      deadlineMs: 500,
      scanTime: SCAN_TIME,
      clients,
    });
    await vi.advanceTimersByTimeAsync(500);
    const result = await pending;

    expect(result.certificates[0]?.sources).toEqual({
      npm: "timeout",
      downloads: "timeout",
      osv: "timeout",
      github: "timeout",
    });
    expect(result.dataGaps).toEqual([
      { source: "npm", cause: "timeout", affectedCount: 1 },
      { source: "downloads", cause: "timeout", affectedCount: 1 },
      { source: "osv", cause: "timeout", affectedCount: 1 },
      { source: "github", cause: "timeout", affectedCount: 1 },
    ]);
  });

  it("npm `not_found`: one npm gap, none for the not_applicable sources, and the recorded notice", async () => {
    const { clients } = failingNpmClients(async () => ({ status: "not_found" }));

    const result = await runScan(manifestOf(dep("ghost-pkg", { runtime: "^1.0.0" })), {
      deadlineMs: 10_000,
      scanTime: SCAN_TIME,
      clients,
    });

    const gaps: DataGap[] = [{ source: "npm", cause: "not_found", affectedCount: 1 }];
    expect(result.certificates[0]?.sources).toEqual({
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    } satisfies Record<SourceName, SourceStatus>);
    expect(result.dataGaps).toEqual(gaps);
    expect(collectDataGaps(result.certificates)).toEqual(gaps);
    expect(result.dataGaps.map(describeDataGap)).toEqual([
      `npm registry package not found, ${NPM_NOTICE_FIELDS} unknown for 1 package`,
    ]);
  });

  it("two dependencies that failed the same way are counted in one gap per source", async () => {
    const { clients } = failingNpmClients(async () => ({ status: "timeout" }));

    const result = await runScan(
      manifestOf(dep("one", { runtime: "^1.0.0" }), dep("two", { dev: "^2.0.0" })),
      { deadlineMs: 10_000, scanTime: SCAN_TIME, clients },
    );

    expect(result.dataGaps).toEqual([
      { source: "npm", cause: "timeout", affectedCount: 2 },
      { source: "osv", cause: "timeout", affectedCount: 2 },
      { source: "github", cause: "timeout", affectedCount: 2 },
    ]);
    expect(result.dataGaps.map(describeDataGap)[0]).toBe(
      `npm registry did not respond in time, ${NPM_NOTICE_FIELDS} unknown for 2 packages`,
    );
  });
});

/**
 * Task 3.6: the metadata gap is wired into `buildCertificate`. Examples through
 * `runScan`, all offline.
 *
 * Validates: Requirements 1.2, 2.2, 2.3, 2.4, 2.5, 3.1, 3.7
 */
describe("Task 3.6: runScan reports unknown for an npm lookup without data", () => {
  const REASONS = {
    timeout:
      "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed",
    rate_limited:
      "npm registry metadata is unavailable because the registry rate limit was reached, so this dependency could not be assessed",
    error:
      "npm registry metadata is unavailable because the request failed, so this dependency could not be assessed",
    not_found: NOT_FOUND_REASON,
  } as const satisfies Record<NpmFailure, string>;

  const scan = (
    manifest: DependencyManifest,
    clients: ClientBundle,
  ): ReturnType<typeof runScan> =>
    runScan(manifest, { deadlineMs: 10_000, scanTime: SCAN_TIME, clients });

  it.each(["timeout", "rate_limited", "error", "not_found"] as const)(
    "npm `%s` gives the fixed unknown reason and keeps the sources and unknown signals",
    async (status) => {
      const { clients } = failingNpmClients(async () => ({ status }));

      const result = await scan(manifestOf(dep("next", { runtime: "^15.0.0" })), clients);

      const certificate = result.certificates[0];
      if (certificate === undefined) throw new Error("no certificate");
      expect<string>(certificate.verdict).toBe("unknown");
      expect(certificate.verdictReason).toBe(REASONS[status]);
      expect(certificate.sources.npm).toBe(status);
      expect(certificate.resolvedVersion).toBeNull();
      // Nothing from npm, OSV or GitHub is known, so those signals stay listed as not checked.
      expect(certificate.unknownSignals).toEqual(
        expect.arrayContaining(["deprecated", "daysSincePublish", "archived", "daysSincePush"]),
      );
      expect(certificate.deadScore).toBe(0);
      expect(result.summary.totalDependencies).toBe(1);
      expect(result.summary.healthy).toBe(0);
    },
  );

  it("a registry 404 requests nothing else and keeps the four sources and the single npm gap", async () => {
    const { clients, fetchNpmMetadata, fetchWeeklyDownloads, fetchVulnerabilities, lookupRepo } =
      failingNpmClients(async () => ({ status: "not_found" }));

    const result = await scan(manifestOf(dep("ghost-pkg", { runtime: "^1.0.0" })), clients);

    expect(fetchNpmMetadata).toHaveBeenCalledTimes(1);
    expect(fetchWeeklyDownloads).not.toHaveBeenCalled();
    expect(fetchVulnerabilities).not.toHaveBeenCalled();
    expect(lookupRepo).not.toHaveBeenCalled();
    expect(result.certificates[0]?.sources).toEqual({
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    } satisfies Record<SourceName, SourceStatus>);
    expect(result.dataGaps).toEqual([{ source: "npm", cause: "not_found", affectedCount: 1 }]);
  });

  it("a 404 through the real clients gives the exact reason after exactly one request", async () => {
    const counting = createCountingTransport({
      "https://registry.npmjs.org/ghost-pkg": { status: 404, body: { error: "Not found" } },
    });

    const result = await runScan(manifestOf(dep("ghost-pkg", { runtime: "^1.0.0" })), {
      deadlineMs: 10_000,
      scanTime: SCAN_TIME,
      transport: counting.transport,
    });

    expect(counting.requests).toHaveLength(1);
    expect<string>(result.certificates[0]?.verdict ?? "").toBe("unknown");
    expect(result.certificates[0]?.verdictReason).toBe(NOT_FOUND_REASON);
    expect(result.summary).toMatchObject({ totalDependencies: 1, unknown: 1, healthy: 0 });
  });

  it("a deadline with npm pending gives unknown with the timeout reason", async () => {
    vi.useFakeTimers();
    const { clients } = failingNpmClients(() => NEVER());

    const pending = scan(manifestOf(dep("slow-pkg", { runtime: "^1.0.0" })), clients);
    await vi.advanceTimersByTimeAsync(10_000);
    const result = await pending;

    expect<string>(result.certificates[0]?.verdict ?? "").toBe("unknown");
    expect(result.certificates[0]?.verdictReason).toBe(REASONS.timeout);
  });

  it("downloads `ok` with npm failed still gives unknown, and the downloads figure is kept", async () => {
    const { clients, fetchWeeklyDownloads } = failingNpmClients(async () => ({ status: "error" }));

    const result = await scan(manifestOf(dep("next", { runtime: "^15.0.0" })), clients);

    const certificate = result.certificates[0];
    if (certificate === undefined) throw new Error("no certificate");
    expect(fetchWeeklyDownloads).toHaveBeenCalledTimes(1);
    expect(certificate.sources.downloads).toBe("ok");
    expect(certificate.weeklyDownloads).toBe(5_000);
    expect<string>(certificate.verdict).toBe("unknown");
    expect(certificate.unknownSignals).not.toContain("weeklyDownloads");
  });

  it("a dependency with a runtime and a dev specifier is one unknown certificate", async () => {
    const { clients, fetchNpmMetadata } = failingNpmClients(async () => ({ status: "timeout" }));

    const result = await scan(
      manifestOf(dep("next", { runtime: "^15.0.0", dev: "^14.0.0" })),
      clients,
    );

    expect(result.certificates).toHaveLength(1);
    expect(result.certificates[0]?.kinds).toEqual(["runtime", "dev"]);
    expect<string>(result.certificates[0]?.verdict ?? "").toBe("unknown");
    expect(fetchNpmMetadata).toHaveBeenCalledTimes(1);
  });

  it("a dependency listed twice is requested once and both certificates are unknown", async () => {
    const { clients, fetchNpmMetadata } = failingNpmClients(async () => ({ status: "rate_limited" }));

    const result = await scan(
      manifestOf(dep("next", { runtime: "^15.0.0" }), dep("next", { dev: "^15.0.0" })),
      clients,
    );

    expect(fetchNpmMetadata).toHaveBeenCalledTimes(1);
    expect(result.certificates.map((c) => c.verdict as string)).toEqual(["unknown", "unknown"]);
    expect(result.summary).toMatchObject({ totalDependencies: 2, unknown: 2, healthy: 0 });
  });

  it("known data does not turn a clean npm result into unknown (lookup succeeded, no version matches)", async () => {
    const { clients } = failingNpmClients(async () => ({
      status: "ok",
      data: {
        lastPublish: "2025-12-01T00:00:00.000Z",
        publishTimes: { "1.0.0": "2025-12-01T00:00:00.000Z" },
        versions: ["1.0.0"],
        distTags: { latest: "1.0.0" },
        latestVersion: "1.0.0",
        maintainerCount: 2,
        deprecationByVersion: { "1.0.0": { deprecated: false, message: null } },
        repoRef: null,
      },
    }));

    const result = await scan(manifestOf(dep("fine", { runtime: "^99.0.0" })), clients);

    expect(result.certificates[0]).toMatchObject({
      verdict: "healthy",
      verdictReason: "No abandonment signals",
      resolvedVersion: null,
    });
  });

  describe("Grave_State through the Revival_Matcher", () => {
    const registry = ((): RevivedRegistry => {
      const text = readFileSync(
        path.join(process.cwd(), "lib", "revived", "registry.generated.json"),
        "utf-8",
      );
      const parsed = parseRegistryResult(text);
      if (!parsed.ok) throw new Error("generated registry does not parse");
      return parsed.registry;
    })();

    it("a revived package whose npm lookup failed is unknown, not revived", async () => {
      const { clients } = failingNpmClients(async () => ({ status: "timeout" }));

      const result = await scan(manifestOf(dep("ip", { runtime: "2.0.1" })), clients);

      const certificate = result.certificates[0];
      if (certificate === undefined) throw new Error("no certificate");
      // The registry does hold ip@2.0.1, but the certificate has no resolved version to match.
      expect(matchRevival(registry, "ip", "2.0.1")).not.toBeNull();
      const match = matchRevival(registry, certificate.name, certificate.resolvedVersion);
      expect(match).toBeNull();
      expect(resolveGraveState(certificate.verdict, match)).toBe("unknown");
    });

    it.each(["timeout", "rate_limited", "error", "not_found"] as const)(
      "npm `%s` resolves to the Grave_State unknown, never healthy",
      async (status) => {
        const { clients } = failingNpmClients(async () => ({ status }));

        const result = await scan(manifestOf(dep("next", { runtime: "^15.0.0" })), clients);

        const certificate = result.certificates[0];
        if (certificate === undefined) throw new Error("no certificate");
        const state = resolveGraveState(
          certificate.verdict,
          matchRevival(registry, certificate.name, certificate.resolvedVersion),
        );
        expect(state).toBe("unknown");
      },
    );
  });
});
