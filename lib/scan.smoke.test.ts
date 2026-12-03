import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport } from "@/lib/clients/counting-transport";
import { runScan } from "@/lib/scan";
import type { Dependency, DependencyManifest } from "@/lib/types";

const SCAN_TIME = new Date("2026-01-01T00:00:00.000Z");
const OSV_URL = "POST https://api.osv.dev/v1/query";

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

const dep = (name: string, specifiers: Dependency["specifiers"]): Dependency => ({
  name,
  specifiers,
});

const manifestOf = (...dependencies: Dependency[]): DependencyManifest => ({
  dependencies,
  rejected: [],
});

beforeEach(() => {
  clearCache();
});

describe("runScan smoke", () => {
  it("scans a mixed manifest, dedupes requests, and reports every dependency once", async () => {
    const counting = createCountingTransport({
      "https://registry.npmjs.org/alpha": {
        status: 200,
        body: packument("git+https://github.com/acme/alpha.git", ["1.0.0", "1.2.0"], "1.2.0"),
      },
      "https://registry.npmjs.org/alpha-fork": {
        status: 200,
        body: packument("github:acme/Alpha", ["1.0.0", "1.2.0"], "1.2.0"),
      },
      "https://registry.npmjs.org/beta": {
        status: 200,
        body: packument({ type: "git", url: "https://gitlab.com/x/beta.git" }, ["1.0.0", "2.0.0"], "2.0.0"),
      },
      "https://registry.npmjs.org/gone": { status: 404 },
      "https://api.npmjs.org/downloads/point/last-week/alpha": { status: 200, body: { downloads: 5000 } },
      "https://api.npmjs.org/downloads/point/last-week/alpha-fork": { status: 200, body: { downloads: 10 } },
      "https://api.npmjs.org/downloads/point/last-week/beta": { status: 200, body: { downloads: 90 } },
      [OSV_URL]: {
        status: 200,
        body: {
          vulns: [
            {
              id: "GHSA-test-0001",
              summary: "Example flaw",
              database_specific: { severity: "HIGH" },
              affected: [{ ranges: [{ type: "SEMVER", events: [{ introduced: "0" }] }] }],
            },
          ],
        },
      },
      "https://api.github.com/repos/acme/alpha": {
        status: 200,
        body: { archived: false, pushed_at: "2025-12-01T00:00:00Z", full_name: "acme/alpha" },
      },
    });

    const result = await runScan(
      manifestOf(
        dep("alpha", { runtime: "^1.0.0", dev: "^0.1.0" }),
        dep("alpha-fork", { dev: "~1.0.0" }),
        dep("beta", { runtime: "^9.0.0" }),
        dep("gone", { runtime: "^1.0.0" }),
        dep("forked", { runtime: "git+https://github.com/x/forked.git" }),
      ),
      { deadlineMs: 5000, scanTime: SCAN_TIME, transport: counting.transport },
    );

    expect(result.scanTime).toBe("2026-01-01T00:00:00.000Z");
    expect(result.certificates.length + result.unscanned.length).toBe(5);
    expect(result.unscanned).toEqual([
      expect.objectContaining({ name: "forked", kinds: ["runtime"], reason: expect.stringContaining("git URL") }),
    ]);

    const byName = Object.fromEntries(result.certificates.map((c) => [c.name, c]));

    // alpha: runtime specifier wins (^1.0.0 -> 1.2.0); unfixed vuln on a package stale for 5+ years.
    const alpha = byName["alpha"]!;
    expect(alpha.kinds).toEqual(["runtime", "dev"]);
    expect(alpha.resolvedVersion).toBe("1.2.0");
    expect(alpha.latestVersion).toBe("1.2.0");
    expect(alpha.sources).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "ok" });
    expect(alpha.vulnerabilities).toHaveLength(1);
    expect(alpha.lastPushDate).toBe("2025-12-01T00:00:00Z");
    expect(alpha.archived).toBe(false);
    expect(alpha.weeklyDownloads).toBe(5000);
    expect(alpha.maintainerCount).toBe(2);
    expect(alpha.verdict).toBe("dead");
    expect(alpha.packageDeprecated).toBe(false);

    // beta: nothing matches ^9.0.0, OSV falls back to the latest version, repo is not on GitHub.
    const beta = byName["beta"]!;
    expect(beta.resolvedVersion).toBeNull();
    expect(beta.versionDeprecated).toBeNull();
    expect(beta.sources).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "not_applicable" });
    expect(beta.unknownSignals).toContain("versionDeprecated");

    // gone: 404 on npm, nothing else is requested.
    const gone = byName["gone"]!;
    expect(gone.sources).toEqual({
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    });
    expect(counting.count("https://api.npmjs.org/downloads/point/last-week/gone")).toBe(0);

    // One GitHub chain for acme/alpha, shared by alpha and alpha-fork (case-insensitive).
    expect(counting.count("https://api.github.com/repos/acme/alpha")).toBe(1);
    // One OSV query per distinct name and version: alpha@1.2.0, alpha-fork@1.0.0, beta@2.0.0.
    expect(counting.count("https://api.osv.dev/v1/query", "POST")).toBe(3);
    expect(counting.count("https://registry.npmjs.org/alpha")).toBe(1);

    expect(result.summary.totalDependencies).toBe(5);
    expect(result.summary.unscanned).toBe(1);
    // `gone` is a registry 404, so it is `unknown` and not `healthy`.
    expect(result.summary.dead + result.summary.atRisk + result.summary.unknown + result.summary.healthy).toBe(4);
    expect(result.summary.unknown).toBe(1);
    expect(gone.verdict).toBe("unknown");
    expect(gone.verdictReason).toBe("Not found on the npm registry (private, removed or misspelled package)");
    expect(result.dataGaps).toContainEqual({ source: "npm", cause: "not_found", affectedCount: 1 });
    // Certificates arrive sorted: dead first.
    expect(result.certificates[0]!.verdict).toBe("dead");
  });

  it("marks pending sources timeout when the deadline fires and returns what settled", async () => {
    const counting = createCountingTransport({
      "https://registry.npmjs.org/slow": { status: 200, hang: true },
      "https://registry.npmjs.org/quick": {
        status: 200,
        body: packument(undefined, ["1.0.0"], "1.0.0"),
      },
      "https://api.npmjs.org/downloads/point/last-week/quick": { status: 200, hang: true },
      [OSV_URL]: { status: 200, body: {} },
    });

    const started = performance.now();
    const result = await runScan(
      manifestOf(dep("slow", { runtime: "^1.0.0" }), dep("quick", { runtime: "^1.0.0" })),
      { deadlineMs: 150, scanTime: SCAN_TIME, transport: counting.transport },
    );
    expect(performance.now() - started).toBeLessThan(2000);

    const byName = Object.fromEntries(result.certificates.map((c) => [c.name, c]));
    expect(byName["slow"]!.sources).toEqual({
      npm: "timeout",
      downloads: "timeout",
      osv: "timeout",
      github: "timeout",
    });
    // Settled data is kept: npm, OSV, and the missing repository are known; downloads timed out.
    expect(byName["quick"]!.sources).toEqual({
      npm: "ok",
      downloads: "timeout",
      osv: "ok",
      github: "not_applicable",
    });
    expect(byName["quick"]!.resolvedVersion).toBe("1.0.0");
    expect(result.certificates).toHaveLength(2);
  });

  it("sends no request for an invalid package name and records it as unscanned", async () => {
    const counting = createCountingTransport({});
    const result = await runScan(
      { dependencies: [dep("../etc/passwd", { runtime: "^1.0.0" })], rejected: [{ name: "x", reason: "bad" }] },
      { deadlineMs: 1000, scanTime: SCAN_TIME, transport: counting.transport },
    );
    expect(counting.requests).toHaveLength(0);
    expect(result.certificates).toHaveLength(0);
    expect(result.unscanned).toHaveLength(1);
    expect(result.rejected).toEqual([{ name: "x", reason: "bad" }]);
  });
});
