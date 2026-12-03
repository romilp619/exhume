/**
 * Preservation property tests for the npm packument timeout fix.
 *
 * Property 2 (Preservation): for inputs where the bug condition does not hold
 * (small documents, no packument over 5 s, a scan under 10 s, small requests
 * not queued behind packuments), `runScan` and the clients return exactly what
 * they returned before the fix.
 *
 * Observation first. The expected values below were recorded from the UNFIXED
 * code (commit f73b781, no change to lib/ or app/) with one scan per scenario
 * and one repeat scan inside the cache TTL. They are stored in
 * `lib/__fixtures__/packument-preservation.recorded.json`: the certificate of
 * each scenario (package name replaced by `<name>`) and the number of
 * requests to each source on the first scan and on the repeat scan. Nothing is
 * computed from the code under test.
 *
 * The file records unfixed-code output EXCEPT five hand-edited entries:
 * `npm-404`, `npm-429`, `npm-500`, `npm-malformed-json` and `npm-network-error`.
 * On unfixed code these were recorded as `healthy` with "No abandonment
 * signals", which was the bug (an npm lookup without data read as healthy).
 * They are no longer observations of unfixed code: they were edited by hand to
 * encode the new `unknown` verdict and its reason sentences (the exact
 * not_found sentence for `npm-404`, the rate-limit sentence for `npm-429`, the
 * "request failed" sentence for the other three). Their sources, request
 * counts and data gaps are still as recorded. Every other scenario is as
 * recorded.
 *
 * `deadlineMs` is fixed to 10_000 and every transport answers at once, so no
 * request comes near its 5 s limit. There is no live network.
 *
 * Validates: Requirements 3.1, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";
import { createGithubClient } from "@/lib/clients/github";
import { fetchJson, type Transport } from "@/lib/clients/http";
import { createNpmClient, downloadsUrl, packumentUrl } from "@/lib/clients/npm-registry";
import { fetchVulnerabilities, OSV_QUERY_URL } from "@/lib/clients/osv";
import {
  PRESERVATION_DEADLINE_MS,
  PRESERVATION_SCAN_TIME,
  SCENARIOS,
  scanEntries,
  type ManifestEntry,
  type Scenario,
  type SourceCounts,
} from "@/lib/clients/preservation-scenarios.fixture";
import { runScan } from "@/lib/scan";
import { buildSummary, collectDataGaps, sortCertificates } from "@/lib/summary";
import type {
  DeathCertificate,
  DependencyManifest,
  Fetched,
  NpmMetadata,
  RepoRef,
  VersionDeprecation,
} from "@/lib/types";

// ---------------------------------------------------------------------------
// Recorded outputs of the unfixed code

type RecordedScenario = {
  certificate: DeathCertificate;
  requests: { first: SourceCounts; second: SourceCounts };
};

const RECORDED: Readonly<Record<string, RecordedScenario>> = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("./__fixtures__/packument-preservation.recorded.json", import.meta.url)),
    "utf8",
  ),
) as Record<string, RecordedScenario>;

function recordedFor(scenario: Scenario): RecordedScenario {
  const recorded = RECORDED[scenario.id];
  if (recorded === undefined) throw new Error(`no recorded output for scenario ${scenario.id}`);
  return recorded;
}

/** The certificate the unfixed code produced for `scenario`, for a package called `name`. */
function expectedCertificate(name: string, scenario: Scenario): DeathCertificate {
  const text = JSON.stringify(recordedFor(scenario).certificate).replaceAll("<name>", name);
  return JSON.parse(text) as DeathCertificate;
}

const NO_REQUESTS: SourceCounts = { packument: 0, downloads: 0, osv: 0, github: 0 };

function sumCounts(counts: readonly SourceCounts[]): SourceCounts {
  return counts.reduce(
    (total, c) => ({
      packument: total.packument + c.packument,
      downloads: total.downloads + c.downloads,
      osv: total.osv + c.osv,
      github: total.github + c.github,
    }),
    NO_REQUESTS,
  );
}

beforeEach(() => {
  clearCache();
});

// ---------------------------------------------------------------------------
// Property 2a: arbitrary manifests equal the recorded outputs

/** Unique packages (names are `pkg-<n>`), plus repeated entries and a set of packages whose cache is warm. */
const manifestArbitrary = fc
  .record({
    scenarioIndexes: fc.array(fc.integer({ min: 0, max: SCENARIOS.length - 1 }), {
      minLength: 1,
      maxLength: 25,
    }),
    repeats: fc.array(fc.nat(), { maxLength: 5 }),
    warm: fc.array(fc.boolean(), { minLength: 25, maxLength: 25 }),
  })
  .map(({ scenarioIndexes, repeats, warm }) => {
    const unique: ManifestEntry[] = scenarioIndexes.map((index, position) => ({
      name: `pkg-${position}`,
      scenario: SCENARIOS[index] as Scenario,
    }));
    const duplicated = repeats.map((r) => unique[r % unique.length] as ManifestEntry);
    return {
      unique,
      entries: [...unique, ...duplicated],
      warm: unique.filter((_, position) => warm[position] === true),
    };
  });

describe("Property 2: manifests of 1 to 30 dependencies match the outputs recorded from the unfixed code", () => {
  it("returns the recorded certificates, summary and data gaps, and sends the recorded number of requests, with duplicates, mixed failures and cache hits", async () => {
    await fc.assert(
      fc.asyncProperty(manifestArbitrary, async ({ unique, entries, warm }) => {
        expect(entries.length).toBeGreaterThanOrEqual(1);
        expect(entries.length).toBeLessThanOrEqual(30);
        clearCache();

        const expectedCertificates = entries.map((e) => expectedCertificate(e.name, e.scenario));
        const firstCounts = (e: ManifestEntry): SourceCounts => recordedFor(e.scenario).requests.first;
        const secondCounts = (e: ManifestEntry): SourceCounts => recordedFor(e.scenario).requests.second;

        // Warm the cache for some packages with a scan of just those packages.
        if (warm.length > 0) {
          const warmup = await scanEntries(warm);
          expect(warmup.counts).toEqual(sumCounts(warm.map(firstCounts)));
        }

        // Each package is requested once however often it is listed, and a warm
        // package costs what a repeat scan cost.
        const warmNames = new Set(warm.map((e) => e.name));
        const expectedCounts = sumCounts(
          unique.map((e) => (warmNames.has(e.name) ? secondCounts(e) : firstCounts(e))),
        );

        const scan = await scanEntries(entries);
        expect(scan.result.certificates).toEqual(sortCertificates(expectedCertificates));
        expect(scan.result.summary).toEqual(buildSummary(expectedCertificates, []));
        expect(scan.result.dataGaps).toEqual(collectDataGaps(expectedCertificates));
        expect(scan.result.unscanned).toEqual([]);
        expect(scan.result.rejected).toEqual([]);
        expect(scan.result.scanTime).toBe(PRESERVATION_SCAN_TIME.toISOString());
        expect(scan.counts).toEqual(expectedCounts);

        // A repeat scan inside the TTL gives the same certificates and only
        // re-requests what is never cached (errors and rate limits).
        const repeat = await scanEntries(entries);
        expect(repeat.result.certificates).toEqual(sortCertificates(expectedCertificates));
        expect(repeat.counts).toEqual(sumCounts(unique.map(secondCounts)));
      }),
      { numRuns: 40 },
    );
  }, 30_000);

  it("matches the recorded full result for one fixed mixed manifest", async () => {
    const pick = (id: string): Scenario => {
      const found = SCENARIOS.find((s) => s.id === id);
      if (found === undefined) throw new Error(`unknown scenario ${id}`);
      return found;
    };
    const { result, counts } = await scanEntries([
      { name: "pkg-0", scenario: pick("healthy") },
      { name: "pkg-1", scenario: pick("vulnerable") },
      { name: "pkg-2", scenario: pick("npm-404") },
      { name: "pkg-3", scenario: pick("github-500") },
      { name: "pkg-4", scenario: pick("runtime-and-dev") },
      { name: "pkg-0", scenario: pick("healthy") },
    ]);

    expect(counts).toEqual({ packument: 5, downloads: 4, osv: 4, github: 4 });
    expect({
      scanTime: result.scanTime,
      summary: result.summary,
      dataGaps: result.dataGaps,
      order: result.certificates.map((c) => `${c.name}:${c.verdict}`),
    }).toMatchInlineSnapshot(`
      {
        "dataGaps": [
          {
            "affectedCount": 1,
            "cause": "not_found",
            "source": "npm",
          },
          {
            "affectedCount": 1,
            "cause": "error",
            "source": "github",
          },
        ],
        "order": [
          "pkg-1:at-risk",
          "pkg-2:unknown",
          "pkg-0:healthy",
          "pkg-0:healthy",
          "pkg-3:healthy",
          "pkg-4:healthy",
        ],
        "scanTime": "2025-07-01T00:00:00.000Z",
        "summary": {
          "atRisk": 1,
          "dead": 0,
          "healthy": 4,
          "totalDependencies": 6,
          "unknown": 1,
          "unscanned": 0,
          "vulnerabilityTotal": 1,
          "vulnerabilityTotalIsMinimum": true,
        },
      }
    `);
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Property 2b: arbitrary status codes and bodies give identical typed results

type BodyKind = "malformed" | "empty-object" | "array" | "null";

const BODY_TEXT: Readonly<Record<BodyKind, string>> = {
  malformed: "not json",
  "empty-object": "{}",
  array: "[1,2]",
  null: "null",
};

const statusArbitrary = fc.integer({ min: 200, max: 599 });
const rateLimitHeaderArbitrary = fc.constantFrom<string | undefined>(undefined, "0", " 0 ", "5", "");
const bodyKindArbitrary = fc.constantFrom<BodyKind>("malformed", "empty-object", "array", "null");

type Exchange = { status: number; rateLimit: string | undefined; body: BodyKind };
const exchangeArbitrary: fc.Arbitrary<Exchange> = fc.record({
  status: statusArbitrary,
  rateLimit: rateLimitHeaderArbitrary,
  body: bodyKindArbitrary,
});

/** Failure status recorded from the unfixed code for a non-2xx response. Written out, not imported. */
function expectedFailure(exchange: Exchange): "not_found" | "rate_limited" | "error" {
  if (exchange.status === 404) return "not_found";
  if (exchange.status === 429) return "rate_limited";
  if (exchange.status === 403 && exchange.rateLimit !== undefined && exchange.rateLimit.trim() === "0") {
    return "rate_limited";
  }
  return "error";
}

const isSuccess = (status: number): boolean => status >= 200 && status <= 299;
/** 204 and 205 carry no body, so reading JSON fails. */
const hasNoBody = (status: number): boolean => status === 204 || status === 205;

function transportFor(url: string, exchange: Exchange): Transport {
  return createCountingTransport({
    [url]: {
      status: exchange.status,
      ...(exchange.rateLimit === undefined ? {} : { headers: { "x-ratelimit-remaining": exchange.rateLimit } }),
      body: BODY_TEXT[exchange.body],
    },
  }).transport;
}

/** The value `JSON.parse` gives for a body that is valid JSON. */
const parsedBody = (kind: Exclude<BodyKind, "malformed">): unknown => JSON.parse(BODY_TEXT[kind]);

describe("Property 2: arbitrary status codes and bodies give identical typed results (Req 3.6)", () => {
  const RUNS = { numRuns: 150 };

  it("fetchJson maps every status and body to the recorded typed result", async () => {
    await fc.assert(
      fc.asyncProperty(exchangeArbitrary, async (exchange) => {
        clearCache();
        const url = "https://example.test/doc";
        const result = await fetchJson<unknown>("prop:doc", url, undefined, {
          transport: transportFor(url, exchange),
        });

        let expected: Fetched<unknown>;
        if (!isSuccess(exchange.status)) expected = { status: expectedFailure(exchange) };
        else if (hasNoBody(exchange.status) || exchange.body === "malformed") expected = { status: "error" };
        else expected = { status: "ok", data: parsedBody(exchange.body) };
        expect(result).toEqual(expected);
      }),
      RUNS,
    );
  }, 30_000);

  it("the packument request maps 404, 429, other statuses and bad bodies to not_found, rate_limited and error", async () => {
    await fc.assert(
      fc.asyncProperty(exchangeArbitrary, async (exchange) => {
        clearCache();
        const url = packumentUrl("some-pkg");
        const npm = createNpmClient({ transport: transportFor(url, exchange) });
        const result = await npm.fetchNpmMetadata("some-pkg");

        if (!isSuccess(exchange.status)) {
          expect(result).toEqual({ status: expectedFailure(exchange) });
        } else if (hasNoBody(exchange.status) || exchange.body !== "empty-object") {
          // Only a JSON object is a packument; arrays, null and bad JSON are errors.
          expect(result).toEqual({ status: "error" });
        } else {
          expect(result).toEqual({
            status: "ok",
            data: {
              lastPublish: null,
              publishTimes: {},
              versions: [],
              distTags: {},
              latestVersion: null,
              maintainerCount: null,
              deprecationByVersion: {},
              repoRef: null,
            } satisfies NpmMetadata,
          });
        }
      }),
      RUNS,
    );
  }, 30_000);

  it("the downloads request maps every status and body to the recorded typed result", async () => {
    await fc.assert(
      fc.asyncProperty(exchangeArbitrary, async (exchange) => {
        clearCache();
        const url = downloadsUrl("some-pkg");
        const npm = createNpmClient({ transport: transportFor(url, exchange) });
        const result = await npm.fetchWeeklyDownloads("some-pkg");

        // `{}` has no download count, so every 2xx body here is an error.
        const expected: Fetched<number> = isSuccess(exchange.status)
          ? { status: "error" }
          : { status: expectedFailure(exchange) };
        expect(result).toEqual(expected);
      }),
      RUNS,
    );
  }, 30_000);

  it("the OSV request maps every status and body to the recorded typed result", async () => {
    await fc.assert(
      fc.asyncProperty(exchangeArbitrary, async (exchange) => {
        clearCache();
        const counting = createCountingTransport({
          [`POST ${OSV_QUERY_URL}`]: {
            status: exchange.status,
            ...(exchange.rateLimit === undefined ? {} : { headers: { "x-ratelimit-remaining": exchange.rateLimit } }),
            body: BODY_TEXT[exchange.body],
          },
        });
        const result = await fetchVulnerabilities("some-pkg", "1.0.0", { transport: counting.transport });

        let expected: Fetched<unknown[]>;
        if (!isSuccess(exchange.status)) expected = { status: expectedFailure(exchange) };
        else if (hasNoBody(exchange.status)) expected = { status: "error" };
        else expected = exchange.body === "empty-object" ? { status: "ok", data: [] } : { status: "error" };
        expect(result).toEqual(expected);
      }),
      RUNS,
    );
  }, 30_000);

  it("the GitHub request maps every status and body to the recorded typed result", async () => {
    const ref: RepoRef = { owner: "acme", repo: "some-pkg" };
    await fc.assert(
      fc.asyncProperty(exchangeArbitrary, async (exchange) => {
        clearCache();
        const github = createGithubClient(undefined, {
          transport: transportFor("https://api.github.com/repos/acme/some-pkg", exchange),
        });
        const result = await github.lookupRepo(ref);

        // None of the bodies here has the repository fields, so every 2xx body is an error.
        const expected: Fetched<unknown> = isSuccess(exchange.status)
          ? { status: "error" }
          : { status: expectedFailure(exchange) };
        expect(result).toEqual(expected);
      }),
      RUNS,
    );
  }, 30_000);

  it("a network error is an error and an aborted request is a timeout, for every request kind", async () => {
    const failing = (error: unknown): Transport => () => Promise.reject(error);
    const abort = (): DOMException => new DOMException("The operation was aborted.", "AbortError");

    for (const [label, error, expected] of [
      ["network error", new TypeError("fetch failed"), "error"],
      ["abort", abort(), "timeout"],
    ] as const) {
      clearCache();
      const transport = failing(error);
      const npm = createNpmClient({ transport });
      expect([label, await npm.fetchNpmMetadata("some-pkg")]).toEqual([label, { status: expected }]);
      expect([label, await npm.fetchWeeklyDownloads("some-pkg")]).toEqual([label, { status: expected }]);
      expect([label, await fetchVulnerabilities("some-pkg", "1.0.0", { transport })]).toEqual([
        label,
        { status: expected },
      ]);
      const github = createGithubClient(undefined, { transport });
      expect([label, await github.lookupRepo({ owner: "acme", repo: "some-pkg" })]).toEqual([
        label,
        { status: expected },
      ]);
    }
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Property 2c: the certificate from a small packument is unchanged

type VersionSpec = {
  version: string;
  publishedAtMs: number;
  /** undefined: no `deprecated` field; "": present but empty (not deprecated). */
  deprecated: string | undefined;
};

type RepositoryForm = "object-git-https" | "string-github-prefix" | "string-https-git" | "none";

type SmallPackument = {
  versions: VersionSpec[];
  latestIndex: number;
  specifierIndex: number;
  maintainers: string[] | undefined;
  repository: { form: RepositoryForm; owner: string; repo: string };
};

const MIN_PUBLISH_MS = Date.UTC(2015, 0, 1);
const MAX_PUBLISH_MS = Date.UTC(2025, 5, 1);

const versionTripleArbitrary = fc
  .tuple(fc.nat({ max: 20 }), fc.nat({ max: 20 }), fc.nat({ max: 20 }))
  .map(([major, minor, patch]) => `${major + 1}.${minor}.${patch}`);

const smallPackumentArbitrary: fc.Arbitrary<SmallPackument> = fc
  .uniqueArray(versionTripleArbitrary, { minLength: 1, maxLength: 6 })
  .chain((versionNames) =>
    fc.record({
      versions: fc.tuple(
        ...versionNames.map((version) =>
          fc.record({
            version: fc.constant(version),
            publishedAtMs: fc.integer({ min: MIN_PUBLISH_MS, max: MAX_PUBLISH_MS }),
            deprecated: fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
          }),
        ),
      ),
      latestIndex: fc.nat({ max: versionNames.length - 1 }),
      specifierIndex: fc.nat({ max: versionNames.length - 1 }),
      maintainers: fc.option(fc.array(fc.stringMatching(/^[a-z]{1,8}$/), { maxLength: 5 }), { nil: undefined }),
      repository: fc.record({
        form: fc.constantFrom<RepositoryForm>(
          "object-git-https",
          "string-github-prefix",
          "string-https-git",
          "none",
        ),
        owner: fc.stringMatching(/^[a-z][a-z0-9]{1,8}$/),
        repo: fc.stringMatching(/^[a-z][a-z0-9]{1,8}$/),
      }),
    }),
  );

function packumentDocument(name: string, spec: SmallPackument): Record<string, unknown> {
  const versions: Record<string, unknown> = {};
  const time: Record<string, string> = {
    created: "2014-01-01T00:00:00.000Z",
    modified: "2025-06-02T00:00:00.000Z",
  };
  for (const v of spec.versions) {
    versions[v.version] = {
      name,
      version: v.version,
      ...(v.deprecated === undefined ? {} : { deprecated: v.deprecated }),
    };
    time[v.version] = new Date(v.publishedAtMs).toISOString();
  }
  const { form, owner, repo } = spec.repository;
  const repository: unknown =
    form === "object-git-https"
      ? { type: "git", url: `git+https://github.com/${owner}/${repo}.git` }
      : form === "string-github-prefix"
        ? `github:${owner}/${repo}`
        : form === "string-https-git"
          ? `https://github.com/${owner}/${repo}.git`
          : undefined;
  return {
    name,
    "dist-tags": { latest: (spec.versions[spec.latestIndex] as VersionSpec).version },
    versions,
    time,
    ...(spec.maintainers === undefined ? {} : { maintainers: spec.maintainers.map((m) => ({ name: m })) }),
    ...(repository === undefined ? {} : { repository }),
  };
}

const deprecationOf = (v: VersionSpec): VersionDeprecation =>
  v.deprecated !== undefined && v.deprecated.length > 0
    ? { deprecated: true, message: v.deprecated }
    : { deprecated: false, message: null };

/** The metadata a small packument must produce, written from the generator's inputs. */
function expectedMetadata(spec: SmallPackument): NpmMetadata {
  const publishTimes: Record<string, string> = {};
  const deprecationByVersion: Record<string, VersionDeprecation> = {};
  let lastPublish: string | null = null;
  let lastMs = Number.NEGATIVE_INFINITY;
  for (const v of spec.versions) {
    const iso = new Date(v.publishedAtMs).toISOString();
    publishTimes[v.version] = iso;
    deprecationByVersion[v.version] = deprecationOf(v);
    if (v.publishedAtMs > lastMs) {
      lastMs = v.publishedAtMs;
      lastPublish = iso;
    }
  }
  const latest = (spec.versions[spec.latestIndex] as VersionSpec).version;
  return {
    lastPublish,
    publishTimes,
    versions: spec.versions.map((v) => v.version),
    distTags: { latest },
    latestVersion: latest,
    maintainerCount: spec.maintainers === undefined ? null : spec.maintainers.length,
    deprecationByVersion,
    repoRef:
      spec.repository.form === "none"
        ? null
        : { owner: spec.repository.owner, repo: spec.repository.repo },
  };
}

describe("Property 2: the certificate built from a small packument is unchanged (Req 3.4, 3.5)", () => {
  const NAME = "small-pkg";

  function scriptFor(spec: SmallPackument) {
    const script: Record<string, { status: number; body: unknown }> = {
      [packumentUrl(NAME)]: { status: 200, body: packumentDocument(NAME, spec) },
      [downloadsUrl(NAME)]: { status: 200, body: { downloads: 1234 } },
      [`POST ${OSV_QUERY_URL}`]: { status: 200, body: {} },
    };
    if (spec.repository.form !== "none") {
      const { owner, repo } = spec.repository;
      script[`https://api.github.com/repos/${owner}/${repo}`] = {
        status: 200,
        body: { archived: false, pushed_at: "2025-06-15T00:00:00Z", full_name: `${owner}/${repo}` },
      };
    }
    return script;
  }

  it("returns the versions, publish dates, deprecation, maintainers and repository the document declares", async () => {
    await fc.assert(
      fc.asyncProperty(smallPackumentArbitrary, async (spec) => {
        clearCache();
        const counting = createCountingTransport(scriptFor(spec));
        const npm = createNpmClient({ transport: counting.transport });

        const result = await npm.fetchNpmMetadata(NAME);

        expect(result).toEqual({ status: "ok", data: expectedMetadata(spec) });
        expect(counting.count(packumentUrl(NAME))).toBe(1);

        // A second lookup inside the TTL is served from the cache with the same data.
        expect(await npm.fetchNpmMetadata(NAME)).toEqual({ status: "ok", data: expectedMetadata(spec) });
        expect(counting.count(packumentUrl(NAME))).toBe(1);
      }),
      { numRuns: 100 },
    );
  }, 30_000);

  it("builds the same certificate fields in a scan, and a repeat scan sends no packument request", async () => {
    await fc.assert(
      fc.asyncProperty(smallPackumentArbitrary, async (spec) => {
        clearCache();
        const counting = createCountingTransport(scriptFor(spec));
        const specifier = (spec.versions[spec.specifierIndex] as VersionSpec).version;
        const manifest: DependencyManifest = {
          dependencies: [{ name: NAME, specifiers: { runtime: specifier } }],
          rejected: [],
        };
        const scan = (): ReturnType<typeof runScan> =>
          runScan(manifest, {
            deadlineMs: PRESERVATION_DEADLINE_MS,
            scanTime: PRESERVATION_SCAN_TIME,
            transport: counting.transport,
          });

        const expected = expectedMetadata(spec);
        const latest = spec.versions[spec.latestIndex] as VersionSpec;
        const resolved = spec.versions[spec.specifierIndex] as VersionSpec;
        const hasRepo = spec.repository.form !== "none";

        const first = await scan();
        const cert = first.certificates[0] as DeathCertificate;
        expect(first.certificates).toHaveLength(1);
        expect(cert).toMatchObject({
          name: NAME,
          resolvedVersion: specifier,
          latestVersion: expected.latestVersion,
          lastPublish: expected.lastPublish,
          maintainerCount: expected.maintainerCount,
          packageDeprecated: deprecationOf(latest).deprecated,
          packageDeprecationMessage: deprecationOf(latest).message,
          versionDeprecated: deprecationOf(resolved).deprecated,
          versionDeprecationMessage: deprecationOf(resolved).message,
          weeklyDownloads: 1234,
          archived: hasRepo ? false : null,
          lastPushDate: hasRepo ? "2025-06-15T00:00:00Z" : null,
          sources: {
            npm: "ok",
            downloads: "ok",
            osv: "ok",
            github: hasRepo ? "ok" : "not_applicable",
          },
        });
        // The repository URL the document declares is the one GitHub is asked about.
        const githubRequests = counting.requests.filter((r) => r.url.startsWith("https://api.github.com/"));
        expect(githubRequests.map((r) => r.url)).toEqual(
          hasRepo ? [`https://api.github.com/repos/${spec.repository.owner}/${spec.repository.repo}`] : [],
        );

        const before = counting.count(packumentUrl(NAME));
        expect(before).toBe(1);
        const second = await scan();
        expect(second.certificates).toEqual(first.certificates);
        expect(counting.count(packumentUrl(NAME))).toBe(before);
      }),
      { numRuns: 60 },
    );
  }, 30_000);
});
