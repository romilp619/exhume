import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport, type ScriptedResponse } from "@/lib/clients/counting-transport";
import type { Transport } from "@/lib/clients/http";
import { runScan } from "@/lib/scan";
import type { Dependency, DependencyKind, DependencyManifest, ScanResult } from "@/lib/types";

// Shared helpers and arbitraries for the orchestrator property tests.
// Properties 27 and 44 are added to this file by later tasks and reuse them.

const NUM_RUNS = 100;
const SCAN_TIME = new Date("2026-01-01T00:00:00.000Z");
const DEADLINE_MS = 5000;
const OSV_ENDPOINT = "https://api.osv.dev/v1/query";
const OSV_URL = `POST ${OSV_ENDPOINT}`;

/** Name of the one registry package used as a control next to generated dependencies. */
const CONTROL_NAME = "control-pkg";
const CONTROL_VERSIONS = ["1.0.0", "1.2.0", "2.0.0"];

beforeEach(() => {
  clearCache();
});

// ---------------------------------------------------------------------------
// Arbitraries

const arbSegment: fc.Arbitrary<string> = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);

/** Valid, unique package names that can never collide with CONTROL_NAME. */
const arbDependencyNames = (maxLength: number): fc.Arbitrary<string[]> =>
  fc.uniqueArray(
    arbSegment.map((s) => `dep-${s}`),
    { minLength: 1, maxLength },
  );

type NonRegistrySpecifier = {
  specifier: string;
  /** Plain-text type the Unscanned_Dependency reason must name. */
  label: string;
};

const arbNonRegistrySpecifier: fc.Arbitrary<NonRegistrySpecifier> = fc
  .tuple(arbSegment, arbSegment, arbSegment)
  .chain(([owner, repo, ref]) =>
    fc.oneof(
      fc.constantFrom(
        `git+https://github.com/${owner}/${repo}.git`,
        `git+ssh://git@github.com/${owner}/${repo}.git`,
        `git://github.com/${owner}/${repo}.git`,
        `git@github.com:${owner}/${repo}.git`,
        `git+https://example.com/${owner}/${repo}.git#${ref}`,
      ).map((specifier) => ({ specifier, label: "git URL" })),
      fc.constantFrom(
        `https://example.com/${repo}-${ref}.tgz`,
        `http://example.com/${owner}/${repo}.tgz`,
      ).map((specifier) => ({ specifier, label: "URL" })),
      fc.constantFrom(
        `file:../${repo}`,
        `file:./vendor/${repo}.tgz`,
      ).map((specifier) => ({ specifier, label: "file path" })),
      fc.constantFrom(`link:../${repo}`, `link:${repo}`).map((specifier) => ({
        specifier,
        label: "linked path",
      })),
      fc.constantFrom("workspace:*", "workspace:^", `workspace:^1.0.0`, `workspace:../${repo}`).map(
        (specifier) => ({ specifier, label: "workspace reference" }),
      ),
      fc.constantFrom(`npm:${repo}@^1.0.0`, `npm:@${owner}/${repo}@1.2.3`).map((specifier) => ({
        specifier,
        label: "npm alias",
      })),
      fc.constantFrom(
        `github:${owner}/${repo}`,
        `${owner}/${repo}`,
        `${owner}/${repo}#${ref}`,
      ).map((specifier) => ({ specifier, label: "GitHub shorthand" })),
    ),
  );

/** One or two non-registry specifiers, declared under runtime, dev, or both. */
const arbNonRegistrySpecifiers: fc.Arbitrary<{
  specifiers: Dependency["specifiers"];
  kinds: DependencyKind[];
  labels: string[];
}> = fc.oneof(
  arbNonRegistrySpecifier.map((s) => ({
    specifiers: { runtime: s.specifier },
    kinds: ["runtime"] as DependencyKind[],
    labels: [s.label],
  })),
  arbNonRegistrySpecifier.map((s) => ({
    specifiers: { dev: s.specifier },
    kinds: ["dev"] as DependencyKind[],
    labels: [s.label],
  })),
  fc.tuple(arbNonRegistrySpecifier, arbNonRegistrySpecifier).map(([r, d]) => ({
    specifiers: { runtime: r.specifier, dev: d.specifier },
    kinds: ["runtime", "dev"] as DependencyKind[],
    labels: [r.label, d.label],
  })),
);

// ---------------------------------------------------------------------------
// Scan helpers

const packument = (versions: string[], latest: string) => ({
  name: CONTROL_NAME,
  "dist-tags": { latest },
  versions: Object.fromEntries(versions.map((v) => [v, { version: v }])),
  time: {
    created: "2019-01-01T00:00:00.000Z",
    modified: "2025-06-01T00:00:00.000Z",
    ...Object.fromEntries(versions.map((v, i) => [v, `${2020 + i}-01-01T00:00:00.000Z`])),
  },
  maintainers: [{ name: "a" }, { name: "b" }],
});

/** Scripted responses for the control package only. Any other URL throws in the transport. */
function controlScript() {
  return {
    [`https://registry.npmjs.org/${CONTROL_NAME}`]: {
      status: 200,
      body: packument(CONTROL_VERSIONS, "2.0.0"),
    },
    [`https://api.npmjs.org/downloads/point/last-week/${CONTROL_NAME}`]: {
      status: 200,
      body: { downloads: 5000 },
    },
    [OSV_URL]: { status: 200, body: {} },
  };
}

type OsvQuery = { name: string; version: string };

type ScanOutcome = {
  result: ScanResult;
  requestUrls: string[];
  /** Package and version carried by each POST to the OSV endpoint, in request order. */
  osvQueries: OsvQuery[];
};

/** Reads the package and version out of an OSV query body; null for anything else. */
function readOsvQuery(body: unknown): OsvQuery | null {
  if (typeof body !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null) return null;
    const { version, package: pkg } = parsed as { version?: unknown; package?: { name?: unknown } };
    const name = pkg?.name;
    return typeof version === "string" && typeof name === "string" ? { name, version } : null;
  } catch {
    return null;
  }
}

/** Runs a scan over a fresh cache and a counting transport scripted with `script`. */
async function scanWith(
  dependencies: Dependency[],
  script: Parameters<typeof createCountingTransport>[0],
): Promise<ScanOutcome> {
  clearCache();
  const counting = createCountingTransport(script);
  const osvQueries: OsvQuery[] = [];
  const transport: Transport = (input, init) => {
    if (String(input) === OSV_ENDPOINT) {
      const query = readOsvQuery(init?.body);
      if (query !== null) osvQueries.push(query);
    }
    return counting.transport(input, init);
  };
  const manifest: DependencyManifest = { dependencies, rejected: [] };
  const result = await runScan(manifest, {
    deadlineMs: DEADLINE_MS,
    scanTime: SCAN_TIME,
    transport,
  });
  return { result, requestUrls: counting.requests.map((r) => r.url), osvQueries };
}

// ---------------------------------------------------------------------------
// Property 27 model: packages that repeat across kinds and share GitHub repositories

const GITHUB_API = "https://api.github.com";
const GITHUB_REPOS_PREFIX = `${GITHUB_API}/repos/`;
const GITHUB_REPOSITORIES_PREFIX = `${GITHUB_API}/repositories/`;

/** Registry specifiers with the version each resolves to against CONTROL_VERSIONS. */
const REGISTRY_SPECIFIERS = [
  { specifier: "^1.0.0", resolved: "1.2.0" },
  { specifier: "~1.0.0", resolved: "1.0.0" },
  { specifier: "1.x", resolved: "1.2.0" },
  { specifier: "2.0.0", resolved: "2.0.0" },
  { specifier: "latest", resolved: "2.0.0" },
] as const;

const arbRegistrySpecifier = fc.constantFrom(...REGISTRY_SPECIFIERS);

/** One Dependency declaration: runtime only, dev only, or both kinds with independent specifiers. */
const arbSpecifierSet: fc.Arbitrary<Dependency["specifiers"]> = fc.oneof(
  arbRegistrySpecifier.map((r) => ({ runtime: r.specifier })),
  arbRegistrySpecifier.map((r) => ({ dev: r.specifier })),
  fc.tuple(arbRegistrySpecifier, arbRegistrySpecifier).map(([r, d]) => ({
    runtime: r.specifier,
    dev: d.specifier,
  })),
);

type RepoModel = {
  owner: string;
  repo: string;
  /** Redirect hops the GitHub chain follows before the final response (0 or 1). */
  hops: 0 | 1;
};

type PackageShape = {
  /** Index into the repo pool, or -1 when the packument has no repository. */
  repoIndex: number;
  upperOwner: boolean;
  upperRepo: boolean;
  /** Which `repository` field form the packument uses. */
  form: number;
  /** One or more Dependency entries for this name, so the same package can repeat. */
  entries: Dependency["specifiers"][];
};

type Manifest27 = {
  repos: RepoModel[];
  packages: Array<PackageShape & { name: string }>;
};

const arbPackageShape = (repoCount: number): fc.Arbitrary<PackageShape> =>
  fc.record({
    repoIndex: fc.integer({ min: -1, max: repoCount - 1 }),
    upperOwner: fc.boolean(),
    upperRepo: fc.boolean(),
    form: fc.integer({ min: 0, max: 3 }),
    entries: fc.array(arbSpecifierSet, { minLength: 1, maxLength: 3 }),
  });

const arbManifest27: fc.Arbitrary<Manifest27> = fc
  .tuple(
    fc.uniqueArray(
      fc.record({
        owner: arbSegment,
        repo: arbSegment,
        hops: fc.constantFrom<0 | 1>(0, 1),
      }),
      { minLength: 1, maxLength: 3, selector: (r) => `${r.owner}/${r.repo}` },
    ),
    arbDependencyNames(8),
  )
  .chain(([repos, names]) =>
    fc
      .array(arbPackageShape(repos.length), { minLength: names.length, maxLength: names.length })
      .map((shapes) => ({
        repos,
        packages: names.map((name, i) => ({ name, ...shapes[i]! })),
      })),
  );

const withCase = (text: string, upper: boolean): string => (upper ? text.toUpperCase() : text);

function repositoryField(pkg: PackageShape, repo: RepoModel): { type: string; url: string } {
  const slug = `${withCase(repo.owner, pkg.upperOwner)}/${withCase(repo.repo, pkg.upperRepo)}`;
  const forms = [
    `https://github.com/${slug}`,
    `git+https://github.com/${slug}.git`,
    `github:${slug}`,
    slug,
  ];
  return { type: "git", url: forms[pkg.form % forms.length]! };
}

/** Scripts every casing of every repo, so whichever casing a scan requests first is answered. */
function manifest27Script(model: Manifest27) {
  const script: Record<string, { status: number; headers?: Record<string, string>; body?: unknown }> =
    {
      [OSV_URL]: { status: 200, body: {} },
    };

  model.repos.forEach((repo, index) => {
    const redirectTarget = `${GITHUB_REPOSITORIES_PREFIX}${1000 + index}`;
    const finalResponse = {
      status: 200,
      body: {
        archived: false,
        pushed_at: "2025-12-01T00:00:00.000Z",
        full_name: `${repo.owner}/${repo.repo}`,
      },
    };
    for (const upperOwner of [false, true]) {
      for (const upperRepo of [false, true]) {
        const url = `${GITHUB_REPOS_PREFIX}${withCase(repo.owner, upperOwner)}/${withCase(repo.repo, upperRepo)}`;
        script[url] =
          repo.hops === 1
            ? { status: 301, headers: { location: redirectTarget } }
            : finalResponse;
      }
    }
    if (repo.hops === 1) script[redirectTarget] = finalResponse;
  });

  for (const pkg of model.packages) {
    const repo = pkg.repoIndex >= 0 ? model.repos[pkg.repoIndex]! : undefined;
    script[`https://registry.npmjs.org/${pkg.name}`] = {
      status: 200,
      body: {
        ...packument(CONTROL_VERSIONS, "2.0.0"),
        name: pkg.name,
        ...(repo === undefined ? {} : { repository: repositoryField(pkg, repo) }),
      },
    };
    script[`https://api.npmjs.org/downloads/point/last-week/${pkg.name}`] = {
      status: 200,
      body: { downloads: 5000 },
    };
  }
  return script;
}

/** Version OSV is queried with: the one the selected (runtime first) specifier resolves to. */
function expectedOsvVersion(specifiers: Dependency["specifiers"]): string {
  const specifier = specifiers.runtime ?? specifiers.dev;
  const match = REGISTRY_SPECIFIERS.find((r) => r.specifier === specifier);
  if (match === undefined) throw new Error(`test model has no resolution for ${String(specifier)}`);
  return match.resolved;
}

/** Counts occurrences of each key. */
function tally(keys: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

// ---------------------------------------------------------------------------
// Property 14

describe("runScan properties", () => {
  // Feature: graveyard-scan, Property 14: Non-registry specifiers are unscanned
  // **Validates: Requirements 6.4**
  describe("Property 14: Non-registry specifiers are unscanned", () => {
    it("records a dependency whose every specifier is non-registry as unscanned, names the type, and sends no request", async () => {
      await fc.assert(
        fc.asyncProperty(
          arbDependencyNames(6).chain((names) =>
            fc.tuple(
              fc.constant(names),
              fc.array(arbNonRegistrySpecifiers, { minLength: names.length, maxLength: names.length }),
            ),
          ),
          async ([names, declared]) => {
            const dependencies: Dependency[] = names.map((name, i) => ({
              name,
              specifiers: declared[i]!.specifiers,
            }));

            // An empty script: any request would be recorded and then fail.
            const { result, requestUrls } = await scanWith(dependencies, {});

            expect(requestUrls).toEqual([]);
            expect(result.certificates).toEqual([]);
            expect(result.unscanned).toHaveLength(dependencies.length);

            const byName = new Map(result.unscanned.map((u) => [u.name, u]));
            expect(byName.size).toBe(names.length);
            names.forEach((name, i) => {
              const entry = byName.get(name);
              expect(entry).toBeDefined();
              expect(entry!.kinds).toEqual(declared[i]!.kinds);
              for (const label of declared[i]!.labels) {
                expect(entry!.reason).toContain(label);
              }
            });

            expect(result.summary.unscanned).toBe(names.length);
            expect(result.summary.totalDependencies).toBe(names.length);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    }, 30_000);

    it("leaves registry dependencies scanned and sends requests only for them", async () => {
      await fc.assert(
        fc.asyncProperty(
          arbDependencyNames(5),
          fc.array(arbNonRegistrySpecifiers, { minLength: 5, maxLength: 5 }),
          async (names, declared) => {
            const unscannedDependencies: Dependency[] = names.map((name, i) => ({
              name,
              specifiers: declared[i]!.specifiers,
            }));
            const control: Dependency = {
              name: CONTROL_NAME,
              specifiers: { runtime: "^1.0.0" },
            };

            const { result, requestUrls } = await scanWith(
              [control, ...unscannedDependencies],
              controlScript(),
            );

            // The OSV endpoint carries the name in its POST body, so allow it, but only once:
            // the control package is the only dependency that may query it.
            expect(requestUrls.length).toBeGreaterThan(0);
            expect(requestUrls.filter((url) => url === OSV_ENDPOINT)).toHaveLength(1);
            for (const url of requestUrls) {
              if (url !== OSV_ENDPOINT) expect(url).toContain(CONTROL_NAME);
              for (const name of names) expect(url).not.toContain(name);
            }
            expect(result.certificates.map((c) => c.name)).toEqual([CONTROL_NAME]);
            expect(result.unscanned.map((u) => u.name).sort()).toEqual([...names].sort());
          },
        ),
        { numRuns: NUM_RUNS },
      );
    }, 30_000);

    it("scans a dependency when one kind is a registry specifier, resolving from it", async () => {
      const arbRegistry = fc.constantFrom(
        { specifier: "^1.0.0", resolved: "1.2.0" },
        { specifier: "~1.0.0", resolved: "1.0.0" },
        { specifier: "1.x", resolved: "1.2.0" },
        { specifier: "2.0.0", resolved: "2.0.0" },
        { specifier: "latest", resolved: "2.0.0" },
      );

      await fc.assert(
        fc.asyncProperty(
          arbNonRegistrySpecifier,
          arbRegistry,
          fc.boolean(),
          async (nonRegistry, registry, nonRegistryIsRuntime) => {
            const specifiers: Dependency["specifiers"] = nonRegistryIsRuntime
              ? { runtime: nonRegistry.specifier, dev: registry.specifier }
              : { runtime: registry.specifier, dev: nonRegistry.specifier };

            const { result } = await scanWith(
              [{ name: CONTROL_NAME, specifiers }],
              controlScript(),
            );

            expect(result.unscanned).toEqual([]);
            expect(result.certificates).toHaveLength(1);
            const certificate = result.certificates[0]!;
            expect(certificate.name).toBe(CONTROL_NAME);
            expect(certificate.kinds).toEqual(["runtime", "dev"]);
            expect(certificate.resolvedVersion).toBe(registry.resolved);
          },
        ),
        { numRuns: NUM_RUNS },
      );
    }, 30_000);
  });

  // Feature: graveyard-scan, Property 27: One request per source per name and version
  // **Validates: Requirements 10.5, 10.1**
  describe("Property 27: One request per source per name and version", () => {
    it("sends at most one request per source per name and version, and one GitHub chain per distinct repository", async () => {
      await fc.assert(
        fc.asyncProperty(arbManifest27, async (model) => {
          // A package may be declared in several kinds and several times.
          const dependencies: Dependency[] = model.packages.flatMap((pkg) =>
            pkg.entries.map((specifiers) => ({ name: pkg.name, specifiers })),
          );

          const { result, requestUrls, osvQueries } = await scanWith(
            dependencies,
            manifest27Script(model),
          );

          // Every source answered, so no request failed for lack of a scripted response.
          expect(result.unscanned).toEqual([]);
          expect(result.certificates).toHaveLength(dependencies.length);
          for (const certificate of result.certificates) {
            expect(certificate.sources.npm).toBe("ok");
            expect(certificate.sources.downloads).toBe("ok");
            expect(certificate.sources.osv).toBe("ok");
            expect(["ok", "not_applicable"]).toContain(certificate.sources.github);
          }

          const names = model.packages.map((p) => p.name);

          // npm registry: one packument and one downloads request per name.
          const urlCounts = tally(requestUrls);
          for (const name of names) {
            expect(urlCounts.get(`https://registry.npmjs.org/${name}`)).toBe(1);
            expect(urlCounts.get(`https://api.npmjs.org/downloads/point/last-week/${name}`)).toBe(1);
          }

          // OSV: one query per distinct name and version, and no other.
          const expectedOsv = new Set(
            model.packages.flatMap((pkg) =>
              pkg.entries.map((specifiers) => `${pkg.name}@${expectedOsvVersion(specifiers)}`),
            ),
          );
          const osvCounts = tally(osvQueries.map((q) => `${q.name}@${q.version}`));
          for (const count of osvCounts.values()) expect(count).toBe(1);
          expect(new Set(osvCounts.keys())).toEqual(expectedOsv);
          expect(requestUrls.filter((url) => url === OSV_ENDPOINT)).toHaveLength(expectedOsv.size);

          // GitHub: one chain per distinct repository, whatever the casing used to reach it.
          const usedRepoIndexes = new Set(
            model.packages.map((p) => p.repoIndex).filter((index) => index >= 0),
          );
          const repoRequests = requestUrls
            .filter((url) => url.startsWith(GITHUB_REPOS_PREFIX))
            .map((url) => url.slice(GITHUB_REPOS_PREFIX.length).toLowerCase());
          const repoCounts = tally(repoRequests);
          for (const count of repoCounts.values()) expect(count).toBe(1);
          expect(new Set(repoCounts.keys())).toEqual(
            new Set([...usedRepoIndexes].map((i) => `${model.repos[i]!.owner}/${model.repos[i]!.repo}`)),
          );

          // A followed redirect is part of its chain: its target is requested once per chain.
          const hopCounts = tally(
            requestUrls.filter((url) => url.startsWith(GITHUB_REPOSITORIES_PREFIX)),
          );
          const expectedHops = [...usedRepoIndexes]
            .filter((i) => model.repos[i]!.hops === 1)
            .map((i) => `${GITHUB_REPOSITORIES_PREFIX}${1000 + i}`);
          expect(new Set(hopCounts.keys())).toEqual(new Set(expectedHops));
          for (const count of hopCounts.values()) expect(count).toBe(1);

          // Nothing else was requested.
          const githubTotal = requestUrls.filter((url) => url.startsWith(`${GITHUB_API}/`)).length;
          expect(githubTotal).toBe(usedRepoIndexes.size + expectedHops.length);
          expect(requestUrls).toHaveLength(
            names.length * 2 + expectedOsv.size + githubTotal,
          );
        }),
        { numRuns: NUM_RUNS },
      );
    }, 30_000);
  });

  // Feature: graveyard-scan, Property 44: One outcome per dependency
  // **Validates: Requirements 13.4**
  describe("Property 44: One outcome per dependency", () => {
    type NpmMode = "ok" | "not_found" | "server_error" | "rate_limited" | "garbage" | "hang" | "slow";
    type SourceMode = "ok" | "error" | "hang";
    type GithubMode = "ok" | "not_found" | "rate_limited" | "hang";

    type EntryModel = { specifiers: Dependency["specifiers"]; registry: boolean };

    type PackageModel = {
      name: string;
      npm: NpmMode;
      downloads: SourceMode;
      osv: SourceMode;
      github: GithubMode;
      hasRepo: boolean;
      /** One or more Dependency entries for the same name (so a name can repeat across kinds). */
      entries: EntryModel[];
    };

    type Manifest44 = {
      packages: PackageModel[];
      /** Dependencies with invalid names; they must be reported as unscanned. */
      invalid: Array<{ name: string; entries: EntryModel[] }>;
      deadlineMs: number;
      concurrency: number;
    };

    const arbEntry: fc.Arbitrary<EntryModel> = fc.oneof(
      arbSpecifierSet.map((specifiers) => ({ specifiers, registry: true })),
      arbNonRegistrySpecifiers.map((n) => ({ specifiers: n.specifiers, registry: false })),
      fc
        .tuple(arbNonRegistrySpecifier, arbRegistrySpecifier, fc.boolean())
        .map(([nonRegistry, registry, nonRegistryIsRuntime]) => ({
          specifiers: nonRegistryIsRuntime
            ? { runtime: nonRegistry.specifier, dev: registry.specifier }
            : { runtime: registry.specifier, dev: nonRegistry.specifier },
          registry: true,
        })),
    );

    const arbEntries = fc.array(arbEntry, { minLength: 1, maxLength: 3 });

    const arbPackageModel = (name: string): fc.Arbitrary<PackageModel> =>
      fc.record({
        name: fc.constant(name),
        npm: fc.constantFrom<NpmMode>(
          "ok",
          "ok",
          "ok",
          "not_found",
          "server_error",
          "rate_limited",
          "garbage",
          "hang",
          "slow",
        ),
        downloads: fc.constantFrom<SourceMode>("ok", "ok", "error", "hang"),
        osv: fc.constantFrom<SourceMode>("ok", "ok", "error", "hang"),
        github: fc.constantFrom<GithubMode>("ok", "ok", "not_found", "rate_limited", "hang"),
        hasRepo: fc.boolean(),
        entries: arbEntries,
      });

    /** Names npm rejects: leading `_` or `.`, whitespace, or an unscoped slash. */
    const arbInvalidNames: fc.Arbitrary<string[]> = fc.uniqueArray(
      fc
        .tuple(fc.constantFrom("_bad-", ".bad-", "bad name ", "bad/name-"), arbSegment)
        .map(([prefix, segment]) => `${prefix}${segment}`),
      { minLength: 0, maxLength: 3 },
    );

    const arbManifest44: fc.Arbitrary<Manifest44> = fc
      .tuple(arbDependencyNames(8), arbInvalidNames)
      .chain(([names, invalidNames]) =>
        fc.record({
          packages: fc.tuple(...names.map(arbPackageModel)),
          invalid: fc.tuple(
            ...invalidNames.map((name) =>
              arbEntries.map((entries) => ({ name, entries })),
            ),
          ),
          deadlineMs: fc.constantFrom(0, 15, DEADLINE_MS),
          concurrency: fc.constantFrom(1, 3, 10),
        }),
      );

    const OWNER = "own";

    function hangs(model: Manifest44): boolean {
      return model.packages.some(
        (p) => p.npm === "hang" || p.downloads === "hang" || p.osv === "hang" || p.github === "hang",
      );
    }

    function script44(model: Manifest44) {
      const script: Record<string, ScriptedResponse> = {};
      for (const pkg of model.packages) {
        const npmUrl = `https://registry.npmjs.org/${pkg.name}`;
        const repoSlug = `${OWNER}/${pkg.name}`;
        switch (pkg.npm) {
          case "ok":
          case "slow":
            script[npmUrl] = {
              status: 200,
              ...(pkg.npm === "slow" ? { delayMs: 30 } : {}),
              body: {
                ...packument(CONTROL_VERSIONS, "2.0.0"),
                name: pkg.name,
                ...(pkg.hasRepo
                  ? { repository: { type: "git", url: `https://github.com/${repoSlug}` } }
                  : {}),
              },
            };
            break;
          case "not_found":
            script[npmUrl] = { status: 404, body: { error: "Not found" } };
            break;
          case "server_error":
            script[npmUrl] = { status: 503 };
            break;
          case "rate_limited":
            script[npmUrl] = { status: 429 };
            break;
          case "garbage":
            script[npmUrl] = { status: 200, body: "<<not json>>" };
            break;
          case "hang":
            script[npmUrl] = { status: 200, hang: true };
            break;
        }

        const downloadsUrl = `https://api.npmjs.org/downloads/point/last-week/${pkg.name}`;
        script[downloadsUrl] =
          pkg.downloads === "ok"
            ? { status: 200, body: { downloads: 1234 } }
            : pkg.downloads === "error"
              ? { status: 500 }
              : { status: 200, hang: true };

        const githubUrl = `${GITHUB_REPOS_PREFIX}${repoSlug}`;
        switch (pkg.github) {
          case "ok":
            script[githubUrl] = {
              status: 200,
              body: { archived: false, pushed_at: "2025-12-01T00:00:00.000Z", full_name: repoSlug },
            };
            break;
          case "not_found":
            script[githubUrl] = { status: 404, body: { message: "Not Found" } };
            break;
          case "rate_limited":
            script[githubUrl] = { status: 429 };
            break;
          case "hang":
            script[githubUrl] = { status: 200, hang: true };
            break;
        }
      }
      return script;
    }

    /** Answers OSV queries per package name; every other request goes to the scripted transport. */
    function transport44(model: Manifest44, scripted: Transport): Transport {
      const osvModes = new Map(model.packages.map((p) => [p.name, p.osv]));
      return (input, init) => {
        if (String(input) !== OSV_ENDPOINT) return scripted(input, init);
        const query = readOsvQuery(init?.body);
        const mode = query === null ? "error" : (osvModes.get(query.name) ?? "error");
        if (mode === "ok") {
          return Promise.resolve(
            new Response(JSON.stringify({}), {
              status: 200,
              headers: { "content-type": "application/json" },
            }),
          );
        }
        if (mode === "error") return Promise.resolve(new Response(null, { status: 500 }));
        const signal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          if (signal?.aborted) reject(signal.reason);
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      };
    }

    it("yields exactly one Death_Certificate or Unscanned_Dependency per Dependency, under failing sources, repeated names, and the deadline", async () => {
      await fc.assert(
        fc.asyncProperty(arbManifest44, async (model) => {
          clearCache();
          const deadlineMs = hangs(model) && model.deadlineMs >= DEADLINE_MS ? 15 : model.deadlineMs;

          const dependencies: Dependency[] = [
            ...model.packages.map((p) => ({ name: p.name, entries: p.entries })),
            ...model.invalid,
          ].flatMap(({ name, entries }) => entries.map((e) => ({ name, specifiers: e.specifiers })));

          const counting = createCountingTransport(script44(model));
          const manifest: DependencyManifest = { dependencies, rejected: [] };
          const result = await runScan(manifest, {
            deadlineMs,
            scanTime: SCAN_TIME,
            transport: transport44(model, counting.transport),
            concurrency: model.concurrency,
          });

          // None missing, none doubled.
          expect(result.certificates.length + result.unscanned.length).toBe(dependencies.length);
          expect(result.summary.totalDependencies).toBe(dependencies.length);
          expect(result.summary.unscanned).toBe(result.unscanned.length);

          const certificateCounts = tally(result.certificates.map((c) => c.name));
          const unscannedCounts = tally(result.unscanned.map((u) => u.name));

          // Per name: registry entries are certificates, the rest are unscanned, nothing else appears.
          const expectedNames = new Set<string>();
          for (const pkg of model.packages) {
            expectedNames.add(pkg.name);
            const registry = pkg.entries.filter((e) => e.registry).length;
            expect(certificateCounts.get(pkg.name) ?? 0).toBe(registry);
            expect(unscannedCounts.get(pkg.name) ?? 0).toBe(pkg.entries.length - registry);
          }
          for (const entry of model.invalid) {
            expectedNames.add(entry.name);
            expect(certificateCounts.get(entry.name) ?? 0).toBe(0);
            expect(unscannedCounts.get(entry.name) ?? 0).toBe(entry.entries.length);
          }
          for (const name of [...certificateCounts.keys(), ...unscannedCounts.keys()]) {
            expect(expectedNames.has(name)).toBe(true);
          }

          // A name declared once never appears in both lists.
          const declared = tally(dependencies.map((d) => d.name));
          for (const [name, count] of declared) {
            if (count === 1) {
              expect((certificateCounts.get(name) ?? 0) + (unscannedCounts.get(name) ?? 0)).toBe(1);
            }
          }

          // Every certificate reports a status for each of its four sources, and unscanned entries explain themselves.
          for (const certificate of result.certificates) {
            for (const source of ["npm", "downloads", "osv", "github"] as const) {
              expect(typeof certificate.sources[source]).toBe("string");
            }
          }
          for (const entry of result.unscanned) {
            expect(entry.reason.length).toBeGreaterThan(0);
            expect(entry.kinds.length).toBeGreaterThan(0);
          }
        }),
        { numRuns: NUM_RUNS },
      );
    }, 120_000);
  });
});
