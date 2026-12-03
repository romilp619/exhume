/**
 * Preservation property test for the unknown-verdict fix, certificate level.
 *
 * Property 10 (Preservation): when the npm lookup returned data (`ok`), `runScan`
 * builds the same certificates, summary counts and data gaps as before the fix,
 * whatever OSV, GitHub and the downloads API returned, and whether or not a
 * published version matches the specifier.
 *
 * Observation first: on the unfixed code the verdict and reason of such a
 * certificate are the ones `classify` gave, which the frozen copy
 * `classify.legacy.fixture.ts` reproduces. The expectation is built from the
 * generator's own inputs through the pure signal and score functions plus the
 * frozen classifier. Nothing is read back from the certificate under test.
 *
 * An npm `not_found` is excluded: a 404 now gives `unknown`, so it is bug input
 * (task 3.6 covers it).
 *
 * Fully offline: injected client bundles, no transport, no network.
 *
 * Validates: Requirements 3.1, 3.2, 3.3, 3.5, 3.7
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { ClientBundle } from "@/lib/clients/bundle";
import { matchRevival, parseRegistryResult, resolveGraveState } from "@/lib/revived/registry";
import type { RevivedRegistry } from "@/lib/revived/types";
import { runScan } from "@/lib/scan";
import { classifyLegacy } from "@/lib/scoring/classify.legacy.fixture";
import { computeDeadScore, listUnknownSignals } from "@/lib/scoring/score";
import { extractSignals } from "@/lib/scoring/signals";
import { sortCertificates } from "@/lib/summary";
import type {
  CollectedData,
  DataGap,
  DeathCertificate,
  DependencyManifest,
  Fetched,
  GithubRepo,
  NpmMetadata,
  RepoRef,
  SourceName,
  SourceStatus,
  Verdict,
  VulnerabilityRecord,
} from "@/lib/types";

const SCAN_TIME = new Date("2026-01-01T00:00:00.000Z");
const MIN_MS = Date.UTC(2015, 0, 1);
const MAX_MS = Date.UTC(2025, 11, 15);

// ---------------------------------------------------------------------------
// Generators

type Failure = "not_found" | "rate_limited" | "timeout" | "error";
const FAILURES: readonly Failure[] = ["not_found", "rate_limited", "timeout", "error"];

/** An `ok` result from `arb` three times in four, otherwise a typed failure. */
function arbFetched<T>(arb: fc.Arbitrary<T>): fc.Arbitrary<Fetched<T>> {
  return fc.oneof(
    { weight: 3, arbitrary: arb.map((data): Fetched<T> => ({ status: "ok", data })) },
    {
      weight: 1,
      arbitrary: fc.constantFrom(...FAILURES).map((status): Fetched<T> => ({ status })),
    },
  );
}

const arbVulnerability: fc.Arbitrary<VulnerabilityRecord> = fc.record({
  id: fc.stringMatching(/^GHSA-[a-z0-9]{4}$/),
  severity: fc.constantFrom("critical", "high", "moderate", "low", "unknown"),
  summary: fc.constant("An advisory"),
  fixedVersion: fc.option(fc.constantFrom("1.0.1", "2.3.4"), { nil: null }),
});

const arbIso: fc.Arbitrary<string> = fc
  .integer({ min: MIN_MS, max: MAX_MS })
  .map((ms) => new Date(ms).toISOString());

type PackageScenario = {
  versions: string[];
  publishMs: number[];
  deprecation: Array<string | null>;
  latestIndex: number;
  /** An exact published version, or null for a range that matches none. */
  specifierIndex: number | null;
  maintainerCount: number | null;
  hasRepo: boolean;
  downloads: Fetched<number>;
  osv: Fetched<VulnerabilityRecord[]>;
  github: Fetched<GithubRepo>;
};

const arbVersions = fc
  .uniqueArray(
    fc
      .tuple(fc.nat({ max: 20 }), fc.nat({ max: 20 }), fc.nat({ max: 20 }))
      .map(([major, minor, patch]) => `${major + 1}.${minor}.${patch}`),
    { minLength: 1, maxLength: 5 },
  );

const arbScenario: fc.Arbitrary<PackageScenario> = arbVersions.chain((versions) =>
  fc.record({
    versions: fc.constant(versions),
    publishMs: fc.array(fc.integer({ min: MIN_MS, max: MAX_MS }), {
      minLength: versions.length,
      maxLength: versions.length,
    }),
    deprecation: fc.array(fc.option(fc.constantFrom("Use something else", "Old"), { nil: null }), {
      minLength: versions.length,
      maxLength: versions.length,
    }),
    latestIndex: fc.nat({ max: versions.length - 1 }),
    specifierIndex: fc.option(fc.nat({ max: versions.length - 1 }), { nil: null }),
    maintainerCount: fc.option(fc.integer({ min: 0, max: 5 }), { nil: null }),
    hasRepo: fc.boolean(),
    downloads: arbFetched(
      fc.oneof(fc.integer({ min: 0, max: 150 }), fc.integer({ min: 0, max: 5_000_000 })),
    ),
    osv: arbFetched(fc.array(arbVulnerability, { maxLength: 3 })),
    github: arbFetched(
      fc.record({
        archived: fc.boolean(),
        pushedAt: arbIso,
        fullName: fc.constant("owner/repo"),
      }),
    ),
  }),
);

const arbScenarios = fc.array(arbScenario, { minLength: 1, maxLength: 4 });

// ---------------------------------------------------------------------------
// Scenario -> injected clients, and scenario -> expected certificate

const nameOf = (index: number): string => `pkg-${index}`;
const repoOf = (index: number): RepoRef => ({ owner: `owner-${index}`, repo: "repo" });

function metadataOf(scenario: PackageScenario, index: number): NpmMetadata {
  const publishTimes: Record<string, string> = {};
  const deprecationByVersion: NpmMetadata["deprecationByVersion"] = {};
  let lastMs = Number.NEGATIVE_INFINITY;
  let lastPublish: string | null = null;
  scenario.versions.forEach((version, position) => {
    const ms = scenario.publishMs[position] ?? MIN_MS;
    const iso = new Date(ms).toISOString();
    publishTimes[version] = iso;
    const message = scenario.deprecation[position] ?? null;
    deprecationByVersion[version] =
      message === null ? { deprecated: false, message: null } : { deprecated: true, message };
    if (ms > lastMs) {
      lastMs = ms;
      lastPublish = iso;
    }
  });
  const latest = scenario.versions[scenario.latestIndex] ?? null;
  return {
    lastPublish,
    publishTimes,
    versions: [...scenario.versions],
    distTags: latest === null ? {} : { latest },
    latestVersion: latest,
    maintainerCount: scenario.maintainerCount,
    deprecationByVersion,
    repoRef: scenario.hasRepo ? repoOf(index) : null,
  };
}

function specifierOf(scenario: PackageScenario): string {
  return scenario.specifierIndex === null
    ? "^99.0.0"
    : (scenario.versions[scenario.specifierIndex] ?? "^99.0.0");
}

function clientsFor(scenarios: readonly PackageScenario[]): ClientBundle {
  const byName = (name: string): { scenario: PackageScenario; index: number } | undefined => {
    const index = scenarios.findIndex((_, position) => nameOf(position) === name);
    const scenario = scenarios[index];
    return scenario === undefined ? undefined : { scenario, index };
  };

  return {
    npm: {
      fetchNpmMetadata: async (name): Promise<Fetched<NpmMetadata>> => {
        const found = byName(name);
        return found === undefined
          ? { status: "not_found" }
          : { status: "ok", data: metadataOf(found.scenario, found.index) };
      },
      fetchWeeklyDownloads: async (name): Promise<Fetched<number>> =>
        byName(name)?.scenario.downloads ?? { status: "not_found" },
    },
    osv: {
      fetchVulnerabilities: async (name): Promise<Fetched<VulnerabilityRecord[]>> =>
        byName(name)?.scenario.osv ?? { status: "not_found" },
    },
    github: {
      lookupRepo: async (ref): Promise<Fetched<GithubRepo>> => {
        const index = scenarios.findIndex((_, position) => repoOf(position).owner === ref.owner);
        return scenarios[index]?.github ?? { status: "not_found" };
      },
      fetchRootManifest: async () => ({ status: "not_found" }),
    },
  };
}

type Expected = {
  name: string;
  resolvedVersion: string | null;
  verdict: Exclude<Verdict, "unknown">;
  reason: string;
  deadScore: number;
  scoreReasons: string[];
  unknownSignals: string[];
  sources: Record<SourceName, SourceStatus>;
};

/** What the unfixed pipeline produces for one scenario, from the pure functions and the frozen classifier. */
function expectedFor(scenario: PackageScenario, index: number): Expected {
  const metadata = metadataOf(scenario, index);
  const resolvedVersion = scenario.specifierIndex === null ? null : specifierOf(scenario);
  const github: Fetched<GithubRepo> = scenario.hasRepo
    ? scenario.github
    : { status: "not_applicable" };
  const data: CollectedData = {
    resolvedVersion,
    npm: { status: "ok", data: metadata },
    downloads: scenario.downloads,
    osv: scenario.osv,
    github,
  };
  const signals = extractSignals(data, SCAN_TIME);
  const { score, reasons } = computeDeadScore(signals);
  const classification = classifyLegacy(signals, score, metadata.latestVersion);
  return {
    name: nameOf(index),
    resolvedVersion,
    verdict: classification.verdict,
    reason: classification.reason,
    deadScore: score,
    scoreReasons: reasons,
    unknownSignals: listUnknownSignals(signals),
    sources: {
      npm: "ok",
      downloads: data.downloads.status,
      osv: data.osv.status,
      github: github.status,
    },
  };
}

function dataGapsOf(expected: readonly Expected[]): DataGap[] {
  const order: readonly SourceName[] = ["npm", "downloads", "osv", "github"];
  const counts = new Map<string, DataGap>();
  for (const entry of expected) {
    for (const source of order) {
      const status = entry.sources[source];
      if (status === "ok" || status === "not_applicable") continue;
      const key = `${source}:${status}`;
      const existing = counts.get(key);
      if (existing === undefined) counts.set(key, { source, cause: status, affectedCount: 1 });
      else existing.affectedCount += 1;
    }
  }
  return [...counts.values()].sort((a, b) =>
    a.source !== b.source
      ? order.indexOf(a.source) - order.indexOf(b.source)
      : a.cause.localeCompare(b.cause),
  );
}

const pickFields = (certificate: DeathCertificate): Expected => ({
  name: certificate.name,
  resolvedVersion: certificate.resolvedVersion,
  verdict: certificate.verdict as Expected["verdict"],
  reason: certificate.verdictReason,
  deadScore: certificate.deadScore,
  scoreReasons: certificate.scoreReasons,
  unknownSignals: certificate.unknownSignals,
  sources: certificate.sources,
});

async function scanScenarios(scenarios: readonly PackageScenario[]) {
  const manifest: DependencyManifest = {
    dependencies: scenarios.map((scenario, index) => ({
      name: nameOf(index),
      specifiers: { runtime: specifierOf(scenario) },
    })),
    rejected: [],
  };
  return runScan(manifest, {
    deadlineMs: 10_000,
    scanTime: SCAN_TIME,
    clients: clientsFor(scenarios),
  });
}

// ---------------------------------------------------------------------------
// Properties

describe("Property 10: a dependency whose npm lookup returned data is classified exactly as before", () => {
  it("keeps verdict, reason, Dead_Score, score reasons, unknown signals and sources", async () => {
    await fc.assert(
      fc.asyncProperty(arbScenarios, async (scenarios) => {
        const result = await scanScenarios(scenarios);
        const expected = scenarios.map(expectedFor);

        const byName = (a: Expected, b: Expected): number => a.name.localeCompare(b.name);
        expect(result.certificates.map(pickFields).sort(byName)).toEqual([...expected].sort(byName));
        expect(result.unscanned).toEqual([]);
      }),
      { numRuns: 150 },
    );
  });

  it("keeps the summary counts and the data gaps", async () => {
    await fc.assert(
      fc.asyncProperty(arbScenarios, async (scenarios) => {
        const result = await scanScenarios(scenarios);
        const expected = scenarios.map(expectedFor);
        const count = (verdict: Expected["verdict"]): number =>
          expected.filter((entry) => entry.verdict === verdict).length;

        expect(result.summary).toMatchObject({
          totalDependencies: scenarios.length,
          dead: count("dead"),
          atRisk: count("at-risk"),
          healthy: count("healthy"),
          unscanned: 0,
        });
        expect(result.dataGaps).toEqual(dataGapsOf(expected));
      }),
      { numRuns: 150 },
    );
  });

  it("never reports unknown for a dependency whose npm lookup returned data", async () => {
    await fc.assert(
      fc.asyncProperty(arbScenarios, async (scenarios) => {
        const result = await scanScenarios(scenarios);
        for (const certificate of result.certificates) {
          expect(certificate.sources.npm).toBe("ok");
          expect<string>(certificate.verdict).not.toBe("unknown");
        }
      }),
      { numRuns: 100 },
    );
  });

  it("returns the certificates in the display order of sortCertificates", async () => {
    await fc.assert(
      fc.asyncProperty(arbScenarios, async (scenarios) => {
        const result = await scanScenarios(scenarios);
        expect(result.certificates).toEqual(sortCertificates(result.certificates));
      }),
      { numRuns: 60 },
    );
  });
});

describe("Observed on the unfixed code: npm ok, nothing fires, or no version matches", () => {
  const CLEAN: PackageScenario = {
    versions: ["1.0.0", "1.1.0"],
    publishMs: [Date.UTC(2025, 5, 1), Date.UTC(2025, 10, 1)],
    deprecation: [null, null],
    latestIndex: 1,
    specifierIndex: 1,
    maintainerCount: 3,
    hasRepo: true,
    downloads: { status: "ok", data: 1_000_000 },
    osv: { status: "ok", data: [] },
    github: {
      status: "ok",
      data: { archived: false, pushedAt: "2025-12-01T00:00:00.000Z", fullName: "owner/repo" },
    },
  };

  it("is healthy with 'No abandonment signals' when every source is clean", async () => {
    const result = await scanScenarios([CLEAN]);
    const certificate = result.certificates[0];
    expect(certificate).toMatchObject({
      verdict: "healthy",
      verdictReason: "No abandonment signals",
      resolvedVersion: "1.1.0",
      sources: { npm: "ok", downloads: "ok", osv: "ok", github: "ok" },
    });
    expect(result.dataGaps).toEqual([]);
  });

  it("is healthy when npm succeeded but no version matches the specifier", async () => {
    const result = await scanScenarios([{ ...CLEAN, specifierIndex: null }]);
    expect(result.certificates[0]).toMatchObject({
      verdict: "healthy",
      verdictReason: "No abandonment signals",
      resolvedVersion: null,
      sources: { npm: "ok", downloads: "ok", osv: "ok", github: "ok" },
    });
  });

  it("is healthy when npm succeeded and OSV, GitHub and downloads all failed", async () => {
    const result = await scanScenarios([
      {
        ...CLEAN,
        downloads: { status: "timeout" },
        osv: { status: "rate_limited" },
        github: { status: "error" },
      },
    ]);
    expect(result.certificates[0]).toMatchObject({
      verdict: "healthy",
      verdictReason: "No abandonment signals",
    });
    expect(result.dataGaps).toEqual([
      { source: "downloads", cause: "timeout", affectedCount: 1 },
      { source: "osv", cause: "rate_limited", affectedCount: 1 },
      { source: "github", cause: "error", affectedCount: 1 },
    ]);
  });

  it("is dead when the latest version is deprecated", async () => {
    const result = await scanScenarios([{ ...CLEAN, deprecation: [null, "Use something else"] }]);
    expect(result.certificates[0]).toMatchObject({
      verdict: "dead",
      verdictReason: "Package is deprecated on npm",
    });
  });

  it("is dead when the repository is archived", async () => {
    const result = await scanScenarios([
      {
        ...CLEAN,
        github: {
          status: "ok",
          data: { archived: true, pushedAt: "2025-12-01T00:00:00.000Z", fullName: "owner/repo" },
        },
      },
    ]);
    expect(result.certificates[0]).toMatchObject({
      verdict: "dead",
      verdictReason: "Source repository is archived",
    });
  });

  it("is at-risk with a vulnerability that has a fix", async () => {
    const result = await scanScenarios([
      {
        ...CLEAN,
        osv: {
          status: "ok",
          data: [{ id: "GHSA-aaaa", severity: "low", summary: "x", fixedVersion: "1.2.0" }],
        },
      },
    ]);
    expect(result.certificates[0]).toMatchObject({
      verdict: "at-risk",
      verdictReason: "Has 1 known vulnerability",
    });
  });
});

// ---------------------------------------------------------------------------
// Task 3.6: certificate level, the bug condition (Design Property 4)

/**
 * Property 4 (Bug Condition): whatever the other sources would have answered, a
 * dependency whose npm lookup ended as `not_found`, `timeout`, `rate_limited` or
 * `error` has no resolved version, and `runScan` must not report it as healthy.
 *
 * Validates: Requirements 2.2, 2.3, 2.4, 2.5
 */
describe("Property 4: a dependency whose npm lookup returned no data is never healthy", () => {
  const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";
  const REASON_BY_STATUS: Record<Failure, string> = {
    not_found: NOT_FOUND_REASON,
    timeout:
      "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed",
    rate_limited:
      "npm registry metadata is unavailable because the registry rate limit was reached, so this dependency could not be assessed",
    error:
      "npm registry metadata is unavailable because the request failed, so this dependency could not be assessed",
  };

  const registry = ((): RevivedRegistry => {
    const text = readFileSync(
      path.join(process.cwd(), "lib", "revived", "registry.generated.json"),
      "utf-8",
    );
    const parsed = parseRegistryResult(text);
    if (!parsed.ok) throw new Error("generated registry does not parse");
    return parsed.registry;
  })();

  type FailedScenario = {
    npm: Failure;
    downloads: Fetched<number>;
    osv: Fetched<VulnerabilityRecord[]>;
    github: Fetched<GithubRepo>;
  };

  const arbFailed: fc.Arbitrary<FailedScenario> = fc.record({
    npm: fc.constantFrom(...FAILURES),
    downloads: arbFetched(fc.integer({ min: 0, max: 5_000_000 })),
    osv: arbFetched(fc.array(arbVulnerability, { maxLength: 3 })),
    github: arbFetched(
      fc.record({ archived: fc.boolean(), pushedAt: arbIso, fullName: fc.constant("owner/repo") }),
    ),
  });

  function failedClients(scenarios: readonly FailedScenario[]): ClientBundle {
    const at = (name: string): FailedScenario | undefined =>
      scenarios.find((_, index) => nameOf(index) === name);
    return {
      npm: {
        fetchNpmMetadata: async (name): Promise<Fetched<NpmMetadata>> => ({
          status: at(name)?.npm ?? "not_found",
        }),
        fetchWeeklyDownloads: async (name): Promise<Fetched<number>> =>
          at(name)?.downloads ?? { status: "not_found" },
      },
      osv: {
        fetchVulnerabilities: async (name): Promise<Fetched<VulnerabilityRecord[]>> =>
          at(name)?.osv ?? { status: "not_found" },
      },
      github: {
        lookupRepo: async (ref): Promise<Fetched<GithubRepo>> =>
          scenarios[scenarios.findIndex((_, i) => repoOf(i).owner === ref.owner)]?.github ?? {
            status: "not_found",
          },
        fetchRootManifest: async () => ({ status: "not_found" }),
      },
    };
  }

  it("reports unknown with the fixed reason, and the Grave_State is never healthy", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbFailed, { minLength: 1, maxLength: 4 }),
        async (scenarios) => {
          const manifest: DependencyManifest = {
            dependencies: scenarios.map((_, index) => ({
              name: nameOf(index),
              specifiers: { runtime: "^1.0.0" },
            })),
            rejected: [],
          };
          const result = await runScan(manifest, {
            deadlineMs: 10_000,
            scanTime: SCAN_TIME,
            clients: failedClients(scenarios),
          });

          expect(result.certificates).toHaveLength(scenarios.length);
          for (const certificate of result.certificates) {
            const scenario = scenarios.find((_, index) => nameOf(index) === certificate.name);
            if (scenario === undefined) throw new Error("unexpected certificate");

            expect(certificate.sources.npm).toBe(scenario.npm);
            expect(certificate.resolvedVersion).toBeNull();
            expect<string>(certificate.verdict).toBe("unknown");
            expect<string>(certificate.verdict).not.toBe("healthy");
            expect(certificate.verdictReason).toBe(REASON_BY_STATUS[scenario.npm]);
            if (scenario.npm === "not_found") {
              expect(certificate.sources).toEqual({
                npm: "not_found",
                downloads: "not_applicable",
                osv: "not_applicable",
                github: "not_applicable",
              });
            }

            const state = resolveGraveState(
              certificate.verdict,
              matchRevival(registry, certificate.name, certificate.resolvedVersion),
            );
            expect<string>(state).not.toBe("healthy");
            expect<string>(state).toBe("unknown");
          }
          expect(result.summary.unknown).toBe(scenarios.length);
          expect(result.summary.healthy).toBe(0);
        },
      ),
      { numRuns: 60 },
    );
  });
});
