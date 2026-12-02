/**
 * Test fixture: small, deterministic dependency scenarios for the preservation
 * tests of the npm packument timeout fix.
 *
 * Every scenario describes how the four sources answer for one package: the
 * npm packument, the downloads endpoint, OSV and GitHub. All documents are
 * small and all answers are immediate, so no request takes anywhere near the
 * 5 s limit and no scan comes near the 10 s deadline. That is the input space
 * where the fix must change nothing.
 *
 * `createScenarioTransport` answers from a map of package name -> scenario
 * with the counting transport (OSV has one URL for every package, so it gets
 * one counting transport per answer kind and is routed by the package name in
 * the request body). It records every request so tests can count requests per
 * source.
 */

import {
  createCountingTransport,
  type CountingTransport,
  type TransportScript,
} from "@/lib/clients/counting-transport";
import type { Transport } from "@/lib/clients/http";
import { downloadsUrl, packumentUrl } from "@/lib/clients/npm-registry";
import { OSV_QUERY_URL } from "@/lib/clients/osv";
import { runScan } from "@/lib/scan";
import type { Dependency, DependencyManifest, ScanResult } from "@/lib/types";

/** Scan_Time used by every preservation test. */
export const PRESERVATION_SCAN_TIME = new Date("2025-07-01T00:00:00.000Z");

/** The scan deadline of the unfixed code, fixed here on purpose. */
export const PRESERVATION_DEADLINE_MS = 10_000;

export type PackumentKind =
  | "ok"
  | "ok-deprecated"
  | "ok-stale"
  | "ok-no-repo"
  | "http-404"
  | "http-429"
  | "http-500"
  | "malformed-json"
  | "network-error";
export type DownloadsKind = "ok" | "http-404" | "http-500";
export type OsvKind = "empty" | "vulnerable" | "http-429" | "http-500" | "malformed-json";
export type GithubKind = "ok" | "archived" | "http-404" | "http-500" | "malformed-json";

export type Scenario = {
  id: string;
  specifiers: Dependency["specifiers"];
  packument: PackumentKind;
  downloads: DownloadsKind;
  osv: OsvKind;
  github: GithubKind;
};

const base: Omit<Scenario, "id"> = {
  specifiers: { runtime: "^2.0.0" },
  packument: "ok",
  downloads: "ok",
  osv: "empty",
  github: "ok",
};

const scenario = (id: string, overrides: Partial<Omit<Scenario, "id">> = {}): Scenario => ({
  id,
  ...base,
  ...overrides,
});

/** Scenarios that cover every typed failure of every source, plus healthy, vulnerable, deprecated and abandoned packages. */
export const SCENARIOS: readonly Scenario[] = [
  scenario("healthy"),
  scenario("vulnerable", { osv: "vulnerable" }),
  scenario("deprecated", { packument: "ok-deprecated" }),
  scenario("abandoned", { packument: "ok-stale", github: "archived" }),
  scenario("no-repository", { packument: "ok-no-repo" }),
  scenario("runtime-and-dev", { specifiers: { runtime: "^1.0.0", dev: "^2.0.0" } }),
  scenario("dev-only", { specifiers: { dev: "~2.0.0" } }),
  scenario("npm-404", { packument: "http-404" }),
  scenario("npm-429", { packument: "http-429" }),
  scenario("npm-500", { packument: "http-500" }),
  scenario("npm-malformed-json", { packument: "malformed-json" }),
  scenario("npm-network-error", { packument: "network-error" }),
  scenario("downloads-404", { downloads: "http-404" }),
  scenario("downloads-500", { downloads: "http-500" }),
  scenario("osv-429", { osv: "http-429" }),
  scenario("osv-500", { osv: "http-500" }),
  scenario("osv-malformed-json", { osv: "malformed-json" }),
  scenario("github-404", { github: "http-404" }),
  scenario("github-500", { github: "http-500" }),
  scenario("github-malformed-json", { github: "malformed-json" }),
];

// ---------------------------------------------------------------------------
// Documents

const PACKUMENT_TIMES_CURRENT = {
  created: "2020-01-01T00:00:00.000Z",
  modified: "2025-06-01T00:00:00.000Z",
  "1.0.0": "2020-01-01T00:00:00.000Z",
  "2.0.0": "2024-01-01T00:00:00.000Z",
  "2.1.0": "2025-06-01T00:00:00.000Z",
};

const PACKUMENT_TIMES_STALE = {
  created: "2016-01-01T00:00:00.000Z",
  modified: "2019-03-01T00:00:00.000Z",
  "1.0.0": "2016-01-01T00:00:00.000Z",
  "2.0.0": "2018-01-01T00:00:00.000Z",
  "2.1.0": "2019-03-01T00:00:00.000Z",
};

/** Repository the scenario packument for `name` points at. */
export function scenarioRepo(name: string): { owner: string; repo: string } {
  return { owner: "acme", repo: name };
}

export function scenarioPackument(name: string, kind: PackumentKind): unknown {
  const stale = kind === "ok-stale";
  const deprecated = kind === "ok-deprecated";
  const document: Record<string, unknown> = {
    name,
    "dist-tags": { latest: "2.1.0" },
    versions: {
      "1.0.0": { name, version: "1.0.0" },
      "2.0.0": { name, version: "2.0.0" },
      "2.1.0": {
        name,
        version: "2.1.0",
        ...(deprecated ? { deprecated: "Use another package instead" } : {}),
      },
    },
    time: stale ? PACKUMENT_TIMES_STALE : PACKUMENT_TIMES_CURRENT,
    maintainers: [{ name: "alice" }, { name: "bob" }],
  };
  if (kind !== "ok-no-repo") {
    document["repository"] = { type: "git", url: `git+https://github.com/acme/${name}.git` };
  }
  return document;
}

function osvBody(kind: OsvKind): TransportScript[string] {
  switch (kind) {
    case "empty":
      return { status: 200, body: {} };
    case "vulnerable":
      return {
        status: 200,
        body: {
          vulns: [
            {
              id: "GHSA-aaaa-bbbb-cccc",
              summary: "Prototype pollution",
              database_specific: { severity: "HIGH" },
              affected: [
                {
                  package: { ecosystem: "npm", name: "any" },
                  ranges: [
                    { type: "SEMVER", events: [{ introduced: "0" }, { fixed: "2.2.0" }] },
                  ],
                },
              ],
            },
          ],
        },
      };
    case "http-429":
      return { status: 429, body: {} };
    case "http-500":
      return { status: 500, body: {} };
    case "malformed-json":
      return { status: 200, body: "not json" };
  }
}

// ---------------------------------------------------------------------------
// Transport

export type SourceCounts = { packument: number; downloads: number; osv: number; github: number };

export type ScenarioTransport = {
  transport: Transport;
  /** Request counts per source over everything sent through `transport`. */
  counts(): SourceCounts;
  /** Every request URL sent through `transport`, in order. */
  readonly urls: readonly string[];
};

/** Counting-transport script entries for one package, except OSV and network errors. */
function scriptFor(name: string, scenarioOf: Scenario): TransportScript {
  const script: Record<string, TransportScript[string]> = {};

  switch (scenarioOf.packument) {
    case "ok":
    case "ok-deprecated":
    case "ok-stale":
    case "ok-no-repo":
      script[packumentUrl(name)] = {
        status: 200,
        body: scenarioPackument(name, scenarioOf.packument),
      };
      break;
    case "http-404":
      script[packumentUrl(name)] = { status: 404, body: { error: "Not found" } };
      break;
    case "http-429":
      script[packumentUrl(name)] = { status: 429, body: {} };
      break;
    case "http-500":
      script[packumentUrl(name)] = { status: 500, body: {} };
      break;
    case "malformed-json":
      script[packumentUrl(name)] = { status: 200, body: "not json" };
      break;
    case "network-error":
      // Handled by the wrapper, which throws before reaching the script.
      break;
  }

  switch (scenarioOf.downloads) {
    case "ok":
      script[downloadsUrl(name)] = { status: 200, body: { downloads: 250_000, package: name } };
      break;
    case "http-404":
      script[downloadsUrl(name)] = { status: 404, body: { error: "package not found" } };
      break;
    case "http-500":
      script[downloadsUrl(name)] = { status: 500, body: {} };
      break;
  }

  const { owner, repo } = scenarioRepo(name);
  const repoUrl = `https://api.github.com/repos/${owner}/${repo}`;
  switch (scenarioOf.github) {
    case "ok":
      script[repoUrl] = {
        status: 200,
        body: { archived: false, pushed_at: "2025-06-15T00:00:00Z", full_name: `${owner}/${repo}` },
      };
      break;
    case "archived":
      script[repoUrl] = {
        status: 200,
        body: { archived: true, pushed_at: "2019-03-01T00:00:00Z", full_name: `${owner}/${repo}` },
      };
      break;
    case "http-404":
      script[repoUrl] = { status: 404, body: { message: "Not Found" } };
      break;
    case "http-500":
      script[repoUrl] = { status: 500, body: {} };
      break;
    case "malformed-json":
      script[repoUrl] = { status: 200, body: "not json" };
      break;
  }
  return script;
}

const PACKUMENT_ORIGIN = "https://registry.npmjs.org/";
const DOWNLOADS_ORIGIN = "https://api.npmjs.org/";
const GITHUB_ORIGIN = "https://api.github.com/";

function osvPackageName(init: RequestInit | undefined): string | null {
  if (typeof init?.body !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(init.body);
    if (typeof parsed !== "object" || parsed === null) return null;
    const pkg = (parsed as { package?: unknown }).package;
    if (typeof pkg !== "object" || pkg === null) return null;
    const name = (pkg as { name?: unknown }).name;
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}

/** Answers every request for the packages in `assignments`. Any other URL fails loudly. */
export function createScenarioTransport(
  assignments: ReadonlyMap<string, Scenario>,
): ScenarioTransport {
  const script: Record<string, TransportScript[string]> = {};
  const networkFailures = new Set<string>();
  for (const [name, scenarioOf] of assignments) {
    Object.assign(script, scriptFor(name, scenarioOf));
    if (scenarioOf.packument === "network-error") networkFailures.add(packumentUrl(name));
  }
  const main = createCountingTransport(script);

  const osvKinds: readonly OsvKind[] = ["empty", "vulnerable", "http-429", "http-500", "malformed-json"];
  const osvTransports = new Map<OsvKind, CountingTransport>(
    osvKinds.map((kind) => [
      kind,
      createCountingTransport({ [`POST ${OSV_QUERY_URL}`]: osvBody(kind) }),
    ]),
  );

  const urls: string[] = [];
  const transport: Transport = async (input, init) => {
    const url = String(input);
    urls.push(url);

    if (url === OSV_QUERY_URL) {
      const name = osvPackageName(init);
      const scenarioOf = name === null ? undefined : assignments.get(name);
      const osv = scenarioOf === undefined ? undefined : osvTransports.get(scenarioOf.osv);
      if (osv === undefined) throw new Error(`scenario transport: no OSV scenario for ${String(name)}`);
      return osv.transport(input, init);
    }
    if (networkFailures.has(url)) throw new TypeError("fetch failed");
    return main.transport(input, init);
  };

  return {
    transport,
    urls,
    counts: () => ({
      packument: urls.filter((u) => u.startsWith(PACKUMENT_ORIGIN)).length,
      downloads: urls.filter((u) => u.startsWith(DOWNLOADS_ORIGIN)).length,
      osv: urls.filter((u) => u === OSV_QUERY_URL).length,
      github: urls.filter((u) => u.startsWith(GITHUB_ORIGIN)).length,
    }),
  };
}

// ---------------------------------------------------------------------------
// Scanning

export type ManifestEntry = { name: string; scenario: Scenario };

export type ScenarioScan = {
  result: ScanResult;
  counts: SourceCounts;
  urls: readonly string[];
};

/**
 * Runs `runScan` with the real clients over the scenario transport, with the
 * deadline fixed to 10 s and no GitHub token. The global cache is not cleared
 * here, so a second call within the TTL sees cache hits.
 */
export async function scanEntries(entries: readonly ManifestEntry[]): Promise<ScenarioScan> {
  const assignments = new Map<string, Scenario>();
  for (const entry of entries) assignments.set(entry.name, entry.scenario);
  const scenarioTransport = createScenarioTransport(assignments);

  const manifest: DependencyManifest = {
    dependencies: entries.map((entry) => ({
      name: entry.name,
      specifiers: { ...entry.scenario.specifiers },
    })),
    rejected: [],
  };
  const result = await runScan(manifest, {
    deadlineMs: PRESERVATION_DEADLINE_MS,
    scanTime: PRESERVATION_SCAN_TIME,
    transport: scenarioTransport.transport,
  });
  return { result, counts: scenarioTransport.counts(), urls: scenarioTransport.urls };
}
