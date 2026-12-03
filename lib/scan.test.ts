/**
 * Integration tests for `runScan` with injected mock clients (and, where the
 * real GitHub client's behavior matters, the counting transport).
 *
 * The end-to-end smoke test lives in `scan.smoke.test.ts`; the cases here cover
 * the deadline, per-source statuses, concurrency, GitHub rate limiting, version
 * resolution, and mixed failures.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";
import { DEFAULT_CONCURRENCY, PACKUMENT_CONCURRENCY, runScan } from "@/lib/scan";
import type {
  Dependency,
  DependencyManifest,
  Fetched,
  GithubRepo,
  NpmMetadata,
  RepoRef,
  ScanResult,
  SourceName,
  SourceStatus,
  VulnerabilityRecord,
} from "@/lib/types";

const SCAN_TIME = new Date("2026-01-01T00:00:00.000Z");
const DEADLINE_MS = 10_000;
const OSV_URL = "POST https://api.osv.dev/v1/query";

// ---------------------------------------------------------------------------
// Builders

const dep = (name: string, specifiers: Dependency["specifiers"]): Dependency => ({
  name,
  specifiers,
});

const manifestOf = (...dependencies: Dependency[]): DependencyManifest => ({
  dependencies,
  rejected: [],
});

const metadata = (overrides: Partial<NpmMetadata> = {}): NpmMetadata => ({
  lastPublish: "2025-06-01T00:00:00.000Z",
  publishTimes: { "1.0.0": "2024-01-01T00:00:00.000Z", "1.2.0": "2025-06-01T00:00:00.000Z" },
  versions: ["1.0.0", "1.2.0"],
  distTags: { latest: "1.2.0" },
  latestVersion: "1.2.0",
  maintainerCount: 2,
  deprecationByVersion: {},
  repoRef: null,
  ...overrides,
});

const githubRepo = (overrides: Partial<GithubRepo> = {}): GithubRepo => ({
  archived: false,
  pushedAt: "2025-12-01T00:00:00Z",
  fullName: "acme/pkg",
  ...overrides,
});

const ok = <T>(data: T): Fetched<T> => ({ status: "ok", data });
const failed = (status: Exclude<SourceStatus, "ok">): Fetched<never> => ({ status });

const NEVER = <T>(): Promise<T> => new Promise<T>(() => undefined);

type MockOverrides = {
  npm?: (name: string) => Promise<Fetched<NpmMetadata>>;
  downloads?: (name: string) => Promise<Fetched<number>>;
  osv?: (name: string, version: string) => Promise<Fetched<VulnerabilityRecord[]>>;
  github?: (ref: RepoRef) => Promise<Fetched<GithubRepo>>;
};

/** Mock client bundle whose every method is a spy. Defaults answer `ok` with a GitHub-hosted package. */
function mockClients(overrides: MockOverrides = {}) {
  const npm = vi.fn(
    overrides.npm ?? (async () => ok(metadata({ repoRef: { owner: "acme", repo: "pkg" } }))),
  );
  const downloads = vi.fn(overrides.downloads ?? (async () => ok(5000)));
  const osv = vi.fn(overrides.osv ?? (async () => ok<VulnerabilityRecord[]>([])));
  const github = vi.fn(overrides.github ?? (async () => ok(githubRepo())));

  const clients: ClientBundle = {
    npm: { fetchNpmMetadata: npm, fetchWeeklyDownloads: downloads },
    osv: { fetchVulnerabilities: osv },
    github: {
      lookupRepo: github,
      fetchRootManifest: async () => ({ status: "not_found" }),
    },
  };
  return { clients, npm, downloads, osv, github };
}

const byName = (result: ScanResult) =>
  Object.fromEntries(result.certificates.map((c) => [c.name, c]));

const packument = (repository: unknown, versions: string[], latest: string) => ({
  name: "pkg",
  "dist-tags": { latest },
  versions: Object.fromEntries(versions.map((v) => [v, { version: v }])),
  time: {
    created: "2019-01-01T00:00:00.000Z",
    modified: "2025-06-01T00:00:00.000Z",
    ...Object.fromEntries(versions.map((v, i) => [v, `${2020 + i}-01-01T00:00:00.000Z`])),
  },
  maintainers: [{ name: "a" }, { name: "b" }],
  repository,
});

beforeEach(() => {
  clearCache();
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------

describe("runScan deadline (Req 13.3)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("returns exactly at the deadline with every source `timeout` when nothing ever resolves", async () => {
    const { clients } = mockClients({
      npm: () => NEVER(),
      downloads: () => NEVER(),
      osv: () => NEVER(),
      github: () => NEVER(),
    });

    let settled = false;
    const promise = runScan(
      manifestOf(
        dep("one", { runtime: "^1.0.0" }),
        dep("two", { dev: "^1.0.0" }),
        dep("three", { runtime: "^1.0.0" }),
      ),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients },
    ).then((r) => {
      settled = true;
      return r;
    });

    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const result = await promise;
    expect(settled).toBe(true);

    expect(result.certificates).toHaveLength(3);
    expect(result.unscanned).toHaveLength(0);
    for (const certificate of result.certificates) {
      expect(certificate.sources).toEqual({
        npm: "timeout",
        downloads: "timeout",
        osv: "timeout",
        github: "timeout",
      });
      expect(certificate.vulnerabilities).toEqual([]);
      expect(certificate.resolvedVersion).toBeNull();
      expect(certificate.latestVersion).toBeNull();
    }
    expect(result.dataGaps).toEqual([
      { source: "npm", cause: "timeout", affectedCount: 3 },
      { source: "downloads", cause: "timeout", affectedCount: 3 },
      { source: "osv", cause: "timeout", affectedCount: 3 },
      { source: "github", cause: "timeout", affectedCount: 3 },
    ]);
    expect(result.summary.vulnerabilityTotalIsMinimum).toBe(true);
  });

  it("keeps data that settled before the deadline and times out only what is pending", async () => {
    const { clients } = mockClients({
      npm: async (name) =>
        name === "stuck-npm"
          ? NEVER()
          : ok(metadata({ repoRef: { owner: "acme", repo: name } })),
      downloads: async () => ok(1234),
      osv: async (name) => (name === "stuck-osv" ? NEVER() : ok([])),
      github: async (ref) => (ref.repo === "stuck-github" ? NEVER() : ok(githubRepo({ archived: true }))),
    });

    const promise = runScan(
      manifestOf(
        dep("stuck-npm", { runtime: "^1.0.0" }),
        dep("stuck-osv", { runtime: "^1.0.0" }),
        dep("stuck-github", { runtime: "^1.0.0" }),
      ),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients },
    );
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);
    const result = await promise;
    const certificates = byName(result);

    // Downloads, OSV, and GitHub start only after npm settles, so none ran.
    expect(certificates["stuck-npm"]!.sources).toEqual({
      npm: "timeout",
      downloads: "timeout",
      osv: "timeout",
      github: "timeout",
    });
    expect(certificates["stuck-osv"]!.weeklyDownloads).toBe(1234);

    expect(certificates["stuck-osv"]!.sources).toEqual({
      npm: "ok",
      downloads: "ok",
      osv: "timeout",
      github: "ok",
    });
    expect(certificates["stuck-osv"]!.resolvedVersion).toBe("1.2.0");
    expect(certificates["stuck-osv"]!.archived).toBe(true);

    expect(certificates["stuck-github"]!.sources).toEqual({
      npm: "ok",
      downloads: "ok",
      osv: "ok",
      github: "timeout",
    });
    expect(certificates["stuck-github"]!.archived).toBeNull();
    expect(certificates["stuck-github"]!.lastPushDate).toBeNull();
    expect(certificates["stuck-github"]!.unknownSignals).toEqual(
      expect.arrayContaining(["archived", "daysSincePush"]),
    );
    expect(result.certificates).toHaveLength(3);
  });

  it("does not send queued requests after the deadline and ignores late results", async () => {
    // One slot, and the first request never settles: later requests stay queued.
    const { clients, npm } = mockClients({ npm: () => NEVER() });

    const promise = runScan(
      manifestOf(dep("a", { runtime: "^1.0.0" }), dep("b", { runtime: "^1.0.0" })),
      { deadlineMs: 500, scanTime: SCAN_TIME, clients, concurrency: 1, packumentConcurrency: 1 },
    );
    await vi.advanceTimersByTimeAsync(500);
    const result = await promise;

    expect(npm).toHaveBeenCalledTimes(1);
    expect(result.certificates).toHaveLength(2);
    for (const certificate of result.certificates) {
      expect(certificate.sources.npm).toBe("timeout");
    }
  });

  it("skips packument requests still queued at the deadline once the packument lane is full", async () => {
    // Every packument hangs, so only PACKUMENT_CONCURRENCY are ever sent; the rest stay queued.
    const { clients, npm } = mockClients({ npm: () => NEVER() });

    const names = ["a", "b", "c", "d", "e", "f"];
    const promise = runScan(manifestOf(...names.map((n) => dep(n, { runtime: "^1.0.0" }))), {
      deadlineMs: 500,
      scanTime: SCAN_TIME,
      clients,
    });
    await vi.advanceTimersByTimeAsync(500);
    const result = await promise;

    expect(npm).toHaveBeenCalledTimes(PACKUMENT_CONCURRENCY);
    expect(result.certificates).toHaveLength(names.length);
    for (const certificate of result.certificates) {
      expect(certificate.sources.npm).toBe("timeout");
    }
  });
  it("works with the real clients: hanging transport requests become `timeout`", async () => {
    const counting = createCountingTransport({
      "https://registry.npmjs.org/slow": { status: 200, hang: true },
      "https://api.npmjs.org/downloads/point/last-week/slow": { status: 200, hang: true },
    });
    const promise = runScan(manifestOf(dep("slow", { runtime: "^1.0.0" })), {
      deadlineMs: 2_000,
      scanTime: SCAN_TIME,
      transport: counting.transport,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    const result = await promise;
    expect(result.certificates[0]!.sources).toEqual({
      npm: "timeout",
      downloads: "timeout",
      osv: "timeout",
      github: "timeout",
    });
  });
});

// ---------------------------------------------------------------------------

describe("runScan source statuses (Req 14.6)", () => {
  const FAILURES = ["not_found", "rate_limited", "timeout", "error"] as const;

  describe.each(["downloads", "osv", "github"] as const)("a failing %s source", (source) => {
    it.each(FAILURES)("records `%s` for that source only and keeps the rest", async (status) => {
      const { clients } = mockClients({
        ...(source === "downloads" ? { downloads: async () => failed(status) } : {}),
        ...(source === "osv" ? { osv: async () => failed(status) } : {}),
        ...(source === "github" ? { github: async () => failed(status) } : {}),
      });

      const result = await runScan(manifestOf(dep("pkg", { runtime: "^1.0.0" })), {
        deadlineMs: DEADLINE_MS,
        scanTime: SCAN_TIME,
        clients,
      });

      const expected: Record<SourceName, SourceStatus> = {
        npm: "ok",
        downloads: "ok",
        osv: "ok",
        github: "ok",
      };
      expected[source] = status;
      const certificate = result.certificates[0]!;
      expect(certificate.sources).toEqual(expected);
      // Data from the other sources is still present.
      expect(certificate.latestVersion).toBe("1.2.0");
      expect(certificate.resolvedVersion).toBe("1.2.0");
      expect(result.dataGaps).toEqual([{ source, cause: status, affectedCount: 1 }]);
    });
  });

  it.each([
    ["not_found", "not_applicable"],
    ["rate_limited", "error"],
    ["timeout", "timeout"],
    ["error", "error"],
  ] as const)(
    "npm `%s` leaves osv and github as `%s`, and still asks for downloads",
    async (npmStatus, dependentStatus) => {
      const { clients, osv, github, downloads } = mockClients({
        npm: async () => failed(npmStatus),
      });
      const result = await runScan(manifestOf(dep("pkg", { runtime: "^1.0.0" })), {
        deadlineMs: DEADLINE_MS,
        scanTime: SCAN_TIME,
        clients,
      });

      const certificate = result.certificates[0]!;
      expect(certificate.sources.npm).toBe(npmStatus);
      expect(certificate.sources.osv).toBe(dependentStatus);
      expect(certificate.sources.github).toBe(dependentStatus);
      expect(certificate.latestVersion).toBeNull();
      expect(osv).not.toHaveBeenCalled();
      expect(github).not.toHaveBeenCalled();
      if (npmStatus === "not_found") {
        expect(certificate.sources.downloads).toBe("not_applicable");
        expect(downloads).not.toHaveBeenCalled();
      } else {
        expect(certificate.sources.downloads).toBe("ok");
      }
    },
  );

  it("records `not_applicable` for GitHub when the repository is not on GitHub", async () => {
    const { clients, github } = mockClients({ npm: async () => ok(metadata({ repoRef: null })) });
    const result = await runScan(manifestOf(dep("pkg", { runtime: "^1.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    expect(result.certificates[0]!.sources.github).toBe("not_applicable");
    expect(github).not.toHaveBeenCalled();
    expect(result.dataGaps).toEqual([]);
  });

  it("turns a rejecting client into an `error` source without failing the scan", async () => {
    const { clients } = mockClients({
      osv: async () => {
        throw new Error("boom");
      },
    });
    const result = await runScan(manifestOf(dep("pkg", { runtime: "^1.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    expect(result.certificates[0]!.sources.osv).toBe("error");
    expect(result.certificates[0]!.sources.npm).toBe("ok");
  });
});

// ---------------------------------------------------------------------------

describe("runScan version resolution (Req 6.3, 6.5)", () => {
  it("queries OSV for the runtime specifier's version when runtime and dev differ", async () => {
    const { clients, osv } = mockClients({
      npm: async () =>
        ok(
          metadata({
            versions: ["1.0.0", "1.5.0", "2.0.0", "2.5.0"],
            distTags: { latest: "2.5.0" },
            latestVersion: "2.5.0",
          }),
        ),
    });
    const result = await runScan(
      manifestOf(dep("pkg", { runtime: "^1.0.0", dev: "^2.0.0" })),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients },
    );
    expect(result.certificates[0]!.resolvedVersion).toBe("1.5.0");
    expect(result.certificates[0]!.kinds).toEqual(["runtime", "dev"]);
    expect(osv).toHaveBeenCalledTimes(1);
    expect(osv).toHaveBeenCalledWith("pkg", "1.5.0");
  });

  it("uses the dev specifier when the package has no runtime declaration", async () => {
    const { clients, osv } = mockClients({
      npm: async () =>
        ok(metadata({ versions: ["1.0.0", "2.5.0"], distTags: { latest: "2.5.0" }, latestVersion: "2.5.0" })),
    });
    const result = await runScan(manifestOf(dep("pkg", { dev: "^2.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    expect(result.certificates[0]!.resolvedVersion).toBe("2.5.0");
    expect(osv).toHaveBeenCalledWith("pkg", "2.5.0");
  });

  it("resolves a dist-tag specifier through the registry's dist-tags", async () => {
    const { clients, osv } = mockClients({
      npm: async () =>
        ok(
          metadata({
            versions: ["1.0.0", "2.0.0-beta.1"],
            distTags: { latest: "1.0.0", next: "2.0.0-beta.1" },
            latestVersion: "1.0.0",
          }),
        ),
    });
    const result = await runScan(manifestOf(dep("pkg", { runtime: "next" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    expect(result.certificates[0]!.resolvedVersion).toBe("2.0.0-beta.1");
    expect(osv).toHaveBeenCalledWith("pkg", "2.0.0-beta.1");
  });

  it("falls back to the latest version for OSV when no version matches the specifier", async () => {
    const { clients, osv } = mockClients();
    const result = await runScan(manifestOf(dep("pkg", { runtime: "^9.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    const certificate = result.certificates[0]!;
    expect(osv).toHaveBeenCalledTimes(1);
    expect(osv).toHaveBeenCalledWith("pkg", "1.2.0");
    expect(certificate.resolvedVersion).toBeNull();
    expect(certificate.latestVersion).toBe("1.2.0");
    // OSV was still queried, so its status is `ok`; version-level deprecation is unknown.
    expect(certificate.sources.osv).toBe("ok");
    expect(certificate.versionDeprecated).toBeNull();
    expect(certificate.unknownSignals).toContain("versionDeprecated");
  });

  it("falls back to the highest stable version when there is no `latest` dist-tag", async () => {
    const { clients, osv } = mockClients({
      npm: async () =>
        ok(
          metadata({
            versions: ["1.0.0", "3.0.0-beta.1", "2.0.0"],
            distTags: {},
            latestVersion: null,
          }),
        ),
    });
    await runScan(manifestOf(dep("pkg", { runtime: "^9.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    expect(osv).toHaveBeenCalledWith("pkg", "2.0.0");
  });

  it("does not query OSV when the package has no published versions", async () => {
    const { clients, osv } = mockClients({
      npm: async () => ok(metadata({ versions: [], distTags: {}, latestVersion: null })),
    });
    const result = await runScan(manifestOf(dep("pkg", { runtime: "^1.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    expect(osv).not.toHaveBeenCalled();
    expect(result.certificates[0]!.sources.osv).toBe("not_applicable");
  });
});

// ---------------------------------------------------------------------------

describe("runScan concurrency (Req 13.2)", () => {
  it("starts every dependency's npm lookup before any of them settles", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { clients, npm } = mockClients({
      npm: async () => {
        await gate;
        return ok(metadata());
      },
    });

    const promise = runScan(
      manifestOf(
        dep("a", { runtime: "^1.0.0" }),
        dep("b", { runtime: "^1.0.0" }),
        dep("c", { runtime: "^1.0.0" }),
      ),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients },
    );
    await vi.waitFor(() => expect(npm).toHaveBeenCalledTimes(3));
    open();
    const result = await promise;
    expect(result.certificates).toHaveLength(3);
  });

  it("runs downloads, OSV, and GitHub for one package concurrently", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { clients, downloads, osv, github } = mockClients({
      downloads: async () => {
        await gate;
        return ok(1);
      },
      osv: async () => {
        await gate;
        return ok([]);
      },
      github: async () => {
        await gate;
        return ok(githubRepo());
      },
    });

    const promise = runScan(manifestOf(dep("pkg", { runtime: "^1.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });
    // All three are in flight while none has settled.
    await vi.waitFor(() => {
      expect(downloads).toHaveBeenCalledTimes(1);
      expect(osv).toHaveBeenCalledTimes(1);
      expect(github).toHaveBeenCalledTimes(1);
    });
    open();
    const result = await promise;
    expect(result.certificates[0]!.sources).toEqual({
      npm: "ok",
      downloads: "ok",
      osv: "ok",
      github: "ok",
    });
  });

  it("never exceeds the configured number of requests in flight", async () => {
    // Packuments run in their own lane, so the shared pool and the packument
    // lane are measured separately, each against its own configured limit.
    const counter = () => {
      let active = 0;
      let peak = 0;
      return {
        peak: () => peak,
        track: async <T>(value: T): Promise<T> => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 3));
          active -= 1;
          return value;
        },
      };
    };
    const shared = counter();
    const packuments = counter();
    const { clients } = mockClients({
      npm: (name) =>
        packuments.track(ok(metadata({ repoRef: { owner: "acme", repo: name } }))),
      downloads: () => shared.track(ok(10)),
      osv: () => shared.track(ok<VulnerabilityRecord[]>([])),
      github: () => shared.track(ok(githubRepo())),
    });

    const dependencies = Array.from({ length: 8 }, (_, i) => dep(`pkg-${i}`, { runtime: "^1.0.0" }));
    const result = await runScan(manifestOf(...dependencies), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
      concurrency: 3,
      packumentConcurrency: 2,
    });
    expect(result.certificates).toHaveLength(8);
    expect(shared.peak()).toBe(3);
    expect(packuments.peak()).toBe(2);
  });

  it("defines the packument concurrency as 4, within the shared pool size", () => {
    expect(PACKUMENT_CONCURRENCY).toBe(4);
    expect(DEFAULT_CONCURRENCY).toBe(10);
    expect(PACKUMENT_CONCURRENCY).toBeLessThanOrEqual(DEFAULT_CONCURRENCY);
  });

  it("keeps at most PACKUMENT_CONCURRENCY packuments in flight by default", async () => {
    let active = 0;
    let peak = 0;
    const { clients, npm } = mockClients({
      npm: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 3));
        active -= 1;
        return ok(metadata());
      },
    });

    const dependencies = Array.from({ length: 12 }, (_, i) => dep(`pkg-${i}`, { runtime: "^1.0.0" }));
    const result = await runScan(manifestOf(...dependencies), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      clients,
    });

    expect(result.certificates).toHaveLength(12);
    expect(npm).toHaveBeenCalledTimes(12);
    expect(peak).toBe(PACKUMENT_CONCURRENCY);
  });

  it("never lets a packument hold a shared slot: small requests start while 10 packuments are in flight", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let packumentsInFlight = 0;
    let packumentPeak = 0;
    const { clients, npm, downloads, osv, github } = mockClients({
      npm: async (name) => {
        if (name === "small") return ok(metadata({ repoRef: { owner: "acme", repo: "small" } }));
        packumentsInFlight += 1;
        packumentPeak = Math.max(packumentPeak, packumentsInFlight);
        await gate;
        packumentsInFlight -= 1;
        return ok(metadata());
      },
    });

    // "small" is first, so its packument settles at once; the ten large ones then hold the packument lane.
    const bigNames = Array.from({ length: 10 }, (_, i) => `big-${i}`);
    const promise = runScan(
      manifestOf(...["small", ...bigNames].map((n) => dep(n, { runtime: "^1.0.0" }))),
      {
        deadlineMs: DEADLINE_MS,
        scanTime: SCAN_TIME,
        clients,
        // A shared pool of 2 would be full if packuments used it.
        concurrency: 2,
        packumentConcurrency: 10,
      },
    );

    // All ten large packuments are in flight, and the small dependency's other sources have started.
    await vi.waitFor(() => {
      expect(packumentsInFlight).toBe(10);
      expect(downloads).toHaveBeenCalledWith("small");
      expect(osv).toHaveBeenCalledWith("small", "1.2.0");
      expect(github).toHaveBeenCalledWith({ owner: "acme", repo: "small" });
    });
    expect(npm).toHaveBeenCalledTimes(11);
    expect(packumentPeak).toBe(10);

    open();
    const result = await promise;
    expect(result.certificates).toHaveLength(11);
    expect(byName(result)["small"]!.sources).toEqual({
      npm: "ok",
      downloads: "ok",
      osv: "ok",
      github: "ok",
    });
  });

  it("deduplicates a packument requested twice in one scan on the packument lane", async () => {
    const { clients, npm } = mockClients();
    const result = await runScan(
      manifestOf(dep("pkg", { runtime: "^1.0.0" }), dep("pkg", { dev: "^1.0.0" })),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients, packumentConcurrency: 1 },
    );
    expect(npm).toHaveBeenCalledTimes(1);
    expect(result.certificates.every((c) => c.sources.npm === "ok")).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("runScan GitHub rate limiting and token degradation (Req 9.8, 14.6)", () => {
  const rateLimitedScript = {
    "https://registry.npmjs.org/one": {
      status: 200,
      body: packument("git+https://github.com/acme/one.git", ["1.0.0"], "1.0.0"),
    },
    "https://registry.npmjs.org/two": {
      status: 200,
      body: packument("git+https://github.com/acme/two.git", ["1.0.0"], "1.0.0"),
    },
    "https://api.npmjs.org/downloads/point/last-week/one": { status: 200, body: { downloads: 100 } },
    "https://api.npmjs.org/downloads/point/last-week/two": { status: 200, body: { downloads: 200 } },
    [OSV_URL]: { status: 200, body: {} },
    "https://api.github.com/repos/acme/one": {
      status: 403,
      headers: { "x-ratelimit-remaining": "0" },
      body: { message: "API rate limit exceeded" },
    },
    "https://api.github.com/repos/acme/two": {
      status: 200,
      body: { archived: true, pushed_at: "2025-12-01T00:00:00Z", full_name: "acme/two" },
    },
  } as const;

  it("marks later dependencies `rate_limited` without sending more GitHub requests", async () => {
    const counting = createCountingTransport(rateLimitedScript);
    // One slot makes the order deterministic: acme/one is looked up before acme/two.
    const result = await runScan(
      manifestOf(dep("one", { runtime: "^1.0.0" }), dep("two", { runtime: "^1.0.0" })),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, transport: counting.transport, concurrency: 1 },
    );

    expect(counting.count("https://api.github.com/repos/acme/one")).toBe(1);
    expect(counting.count("https://api.github.com/repos/acme/two")).toBe(0);

    const certificates = byName(result);
    for (const name of ["one", "two"]) {
      expect(certificates[name]!.sources).toEqual({
        npm: "ok",
        downloads: "ok",
        osv: "ok",
        github: "rate_limited",
      });
      expect(certificates[name]!.archived).toBeNull();
      expect(certificates[name]!.lastPushDate).toBeNull();
      expect(certificates[name]!.unknownSignals).toEqual(
        expect.arrayContaining(["archived", "daysSincePush"]),
      );
    }
    expect(result.dataGaps).toEqual([{ source: "github", cause: "rate_limited", affectedCount: 2 }]);
  });

  it("without a token sends unauthenticated GitHub requests and still returns full certificates", async () => {
    const counting = createCountingTransport(rateLimitedScript);
    const result = await runScan(
      manifestOf(dep("one", { runtime: "^1.0.0" }), dep("two", { runtime: "^1.0.0" })),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, transport: counting.transport, concurrency: 1 },
    );

    const githubRequests = counting.requests.filter((r) => r.url.startsWith("https://api.github.com/"));
    expect(githubRequests.length).toBeGreaterThan(0);
    expect(githubRequests.every((r) => !r.hasAuthorization)).toBe(true);

    // Degraded, not failed: npm, downloads, and OSV data are all present.
    expect(result.certificates).toHaveLength(2);
    for (const certificate of result.certificates) {
      expect(certificate.latestVersion).toBe("1.0.0");
      expect(certificate.weeklyDownloads).not.toBeNull();
      expect(certificate.maintainerCount).toBe(2);
      expect(certificate.verdictReason).not.toBe("");
    }
  });

  it("sends the token only to GitHub and never includes it in the result", async () => {
    const token = "ghp_integration_test_token";
    const counting = createCountingTransport(rateLimitedScript);
    const result = await runScan(manifestOf(dep("two", { runtime: "^1.0.0" })), {
      deadlineMs: DEADLINE_MS,
      scanTime: SCAN_TIME,
      transport: counting.transport,
      token,
    });

    const authorized = counting.requests.filter((r) => r.hasAuthorization);
    expect(authorized.length).toBeGreaterThan(0);
    expect(authorized.every((r) => r.url.startsWith("https://api.github.com/"))).toBe(true);
    expect(result.certificates[0]!.sources.github).toBe("ok");
    expect(result.certificates[0]!.archived).toBe(true);
    expect(JSON.stringify(result)).not.toContain(token);
  });
});

// ---------------------------------------------------------------------------

describe("runScan mixed failures (Req 13.4, 14.6)", () => {
  it("produces one outcome per dependency when sources fail in different ways", async () => {
    const { clients } = mockClients({
      npm: async (name) => {
        if (name === "gone") return failed("not_found");
        if (name === "npm-timeout") return failed("timeout");
        if (name === "npm-down") return failed("error");
        return ok(metadata({ repoRef: { owner: "acme", repo: name } }));
      },
      osv: async (name) => {
        if (name === "osv-limited") return failed("rate_limited");
        if (name === "osv-throws") throw new Error("boom");
        return ok([]);
      },
      github: async (ref) => (ref.repo === "gh-broken" ? failed("error") : ok(githubRepo())),
    });

    const manifest: DependencyManifest = {
      dependencies: [
        dep("fine", { runtime: "^1.0.0" }),
        dep("gone", { runtime: "^1.0.0" }),
        dep("npm-timeout", { runtime: "^1.0.0" }),
        dep("npm-down", { dev: "^1.0.0" }),
        dep("osv-limited", { runtime: "^1.0.0" }),
        dep("osv-throws", { runtime: "^1.0.0" }),
        dep("gh-broken", { runtime: "^1.0.0" }),
        dep("local", { runtime: "file:../local" }),
        dep("Bad Name", { runtime: "^1.0.0" }),
      ],
      rejected: [{ name: "x", reason: "not a string" }],
    };
    const result = await runScan(manifest, { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients });

    expect(result.certificates).toHaveLength(7);
    expect(result.unscanned.map((u) => u.name).sort()).toEqual(["Bad Name", "local"]);
    expect(result.rejected).toEqual([{ name: "x", reason: "not a string" }]);
    expect(result.summary.totalDependencies).toBe(9);
    expect(result.summary.unscanned).toBe(2);
    expect(result.summary.dead + result.summary.atRisk + result.summary.unknown + result.summary.healthy).toBe(7);
    expect(result.summary.unknown).toBe(3);
    expect(result.summary.vulnerabilityTotalIsMinimum).toBe(true);

    const certificates = byName(result);
    // A failed or empty (404) npm lookup is `unknown`, never `healthy`.
    expect(certificates["gone"]!.verdict).toBe("unknown");
    expect(certificates["gone"]!.verdictReason).toBe(
      "Not found on the npm registry (private, removed or misspelled package)",
    );
    expect(certificates["npm-timeout"]!.verdict).toBe("unknown");
    expect(certificates["npm-down"]!.verdict).toBe("unknown");
    expect(certificates["fine"]!.sources).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "ok" });
    expect(certificates["gone"]!.sources).toEqual({
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    });
    expect(certificates["npm-timeout"]!.sources).toMatchObject({ npm: "timeout", osv: "timeout", github: "timeout" });
    expect(certificates["npm-down"]!.sources).toMatchObject({ npm: "error", osv: "error", github: "error" });
    expect(certificates["osv-limited"]!.sources.osv).toBe("rate_limited");
    expect(certificates["osv-throws"]!.sources.osv).toBe("error");
    expect(certificates["gh-broken"]!.sources.github).toBe("error");
    expect(certificates["npm-down"]!.kinds).toEqual(["dev"]);

    expect(result.dataGaps).toEqual(
      expect.arrayContaining([
        { source: "npm", cause: "not_found", affectedCount: 1 },
        { source: "npm", cause: "timeout", affectedCount: 1 },
        { source: "npm", cause: "error", affectedCount: 1 },
        { source: "osv", cause: "rate_limited", affectedCount: 1 },
        { source: "github", cause: "error", affectedCount: 2 },
      ]),
    );
  });

  it("reports the same package under both kinds once and shares its requests", async () => {
    const { clients, npm, osv } = mockClients();
    const result = await runScan(
      manifestOf(dep("pkg", { runtime: "^1.0.0", dev: "^1.0.0" })),
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients },
    );
    expect(result.certificates).toHaveLength(1);
    expect(npm).toHaveBeenCalledTimes(1);
    expect(osv).toHaveBeenCalledTimes(1);
  });

  it("returns an empty, well-formed result for an empty manifest", async () => {
    const { clients, npm } = mockClients();
    const result = await runScan(
      { dependencies: [], rejected: [] },
      { deadlineMs: DEADLINE_MS, scanTime: SCAN_TIME, clients },
    );
    expect(npm).not.toHaveBeenCalled();
    expect(result.certificates).toEqual([]);
    expect(result.unscanned).toEqual([]);
    expect(result.summary.totalDependencies).toBe(0);
    expect(result.dataGaps).toEqual([]);
  });
});
