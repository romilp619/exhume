/**
 * Bug condition exploration for the npm packument timeout bug.
 *
 * Property 1 (Bug Condition): a scan with large npm packuments returns real
 * npm, OSV and GitHub data, keeps small requests from queueing behind
 * packuments, and reports data that could not be fetched as `timeout`.
 *
 * These tests encode the EXPECTED behavior. They fail on the unfixed code
 * (5 s packument limit, 10 s scan deadline, one shared pool of 10) and pass
 * after the fix. Everything runs on a virtual clock over a slow injected
 * transport, so there is no live network and a 31 MB document is generated in
 * memory at test time.
 *
 * Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 2.8
 */

import { beforeEach, describe, expect, it } from "vitest";

import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { buildLargePackument, fixtureRepoRef } from "@/lib/clients/large-packument.fixture";
import { downloadsUrl, packumentUrl } from "@/lib/clients/npm-registry";
import { OSV_QUERY_URL } from "@/lib/clients/osv";
import {
  createSlowTransport,
  type SlowRequestRecord,
  type SlowRoute,
  type SlowTransport,
} from "@/lib/clients/slow-transport.fixture";
import { useVirtualClock } from "@/lib/clients/virtual-clock.fixture";
import { SCAN_DEADLINE_MS } from "@/lib/manifest-pipeline";
import { runScan } from "@/lib/scan";
import type {
  DeathCertificate,
  Dependency,
  DependencyManifest,
  ScanResult,
  SourceName,
  SourceStatus,
} from "@/lib/types";

const SCAN_TIME = new Date("2025-07-01T00:00:00.000Z");
const MB = 1_000_000;
const TEST_TIMEOUT_MS = 120_000;

/** Latency of the small OSV, GitHub and downloads responses, in virtual ms. */
const SMALL_LATENCY_MS = 300;
/** Latency before packument headers arrive, in virtual ms. */
const PACKUMENT_LATENCY_MS = 100;

const clock = useVirtualClock();

beforeEach(() => {
  clearCache();
});

// ---------------------------------------------------------------------------
// Scenario builders

/** One dependency. `transferSeconds` is omitted for a small packument that arrives at once. */
type DepSpec = {
  name: string;
  bytes: number;
  transferSeconds?: number;
  versions?: number;
};

const large = (name: string, megabytes: number, transferSeconds: number): DepSpec => ({
  name,
  bytes: Math.round(megabytes * MB),
  transferSeconds,
  versions: 40,
});

const small = (name: string): DepSpec => ({ name, bytes: 20_000, versions: 5 });

const dependencyOf = (spec: DepSpec): Dependency => ({
  name: spec.name,
  specifiers: { runtime: "^1.0.0" },
});

const manifestOf = (specs: readonly DepSpec[]): DependencyManifest => ({
  dependencies: specs.map(dependencyOf),
  rejected: [],
});

/** Routes for every dependency, plus one OSV route shared by all of them. */
function routesOf(specs: readonly DepSpec[]): Record<string, SlowRoute> {
  const routes: Record<string, SlowRoute> = {
    [`POST ${OSV_QUERY_URL}`]: { latencyMs: SMALL_LATENCY_MS, body: {} },
  };
  for (const spec of specs) {
    const repo = fixtureRepoRef(spec.name);
    const bytesPerSecond =
      spec.transferSeconds === undefined ? undefined : spec.bytes / spec.transferSeconds;
    routes[packumentUrl(spec.name)] = {
      latencyMs: PACKUMENT_LATENCY_MS,
      ...(bytesPerSecond !== undefined ? { bytesPerSecond } : {}),
      body: () =>
        buildLargePackument({
          name: spec.name,
          versions: spec.versions ?? 5,
          bytesApprox: spec.bytes,
        }),
    };
    routes[downloadsUrl(spec.name)] = {
      latencyMs: SMALL_LATENCY_MS,
      body: { downloads: 250_000, package: spec.name },
    };
    routes[`https://api.github.com/repos/${repo.owner}/${repo.repo}`] = {
      latencyMs: SMALL_LATENCY_MS,
      body: {
        archived: false,
        pushed_at: "2025-06-15T00:00:00Z",
        full_name: `${repo.owner}/${repo.repo}`,
      },
    };
  }
  return routes;
}

type ScanRun = {
  result: ScanResult;
  slow: SlowTransport;
  /** Virtual time at which `runScan` returned. */
  finishedAtMs: number;
};

/** Runs `runScan` with the default deadline and clients over the slow transport. */
async function scanWith(specs: readonly DepSpec[]): Promise<ScanRun> {
  const slow = createSlowTransport({ routes: routesOf(specs), clock });
  const clients = createClientBundle({ transport: slow.transport });
  const pending = runScan(manifestOf(specs), {
    deadlineMs: SCAN_DEADLINE_MS,
    scanTime: SCAN_TIME,
    clients,
  });
  const result = await clock.runUntilSettled(pending);
  return { result, slow, finishedAtMs: clock.now() };
}

// ---------------------------------------------------------------------------
// Readers

function certOf(result: ScanResult, name: string): DeathCertificate {
  const cert = result.certificates.find((c) => c.name === name);
  if (cert === undefined) throw new Error(`no certificate for ${name}`);
  return cert;
}

/** "name:source" for every source recorded as `timeout`. Empty when none timed out. */
function timedOutSources(result: ScanResult): string[] {
  return result.certificates.flatMap((cert) =>
    (Object.entries(cert.sources) as Array<[SourceName, SourceStatus]>)
      .filter(([, status]) => status === "timeout")
      .map(([source]) => `${cert.name}:${source}`),
  );
}

function packumentRequest(slow: SlowTransport, name: string): SlowRequestRecord {
  const record = slow.requests.find((r) => r.url === packumentUrl(name));
  if (record === undefined) throw new Error(`no packument request for ${name}`);
  return record;
}

const durationOf = (record: SlowRequestRecord): number | null =>
  record.endMs === null ? null : record.endMs - record.startMs;

/**
 * A verdict is "healthy backed by data" when it is healthy and a source that
 * feeds the verdict (npm, OSV or GitHub) returned data. Downloads alone do not
 * back a verdict, so they are not counted.
 */
function healthyBackedByData(cert: DeathCertificate): boolean {
  const gotData = [cert.sources.npm, cert.sources.osv, cert.sources.github].some(
    (status) => status === "ok",
  );
  return cert.verdict === "healthy" && gotData;
}

const EXHUME_SMALL_NAMES = [
  "semver",
  "fast-check",
  "vitest",
  "jsdom",
  "postcss",
  "@types/react",
  "@types/semver",
  "@tailwindcss/postcss",
  "@testing-library/react",
  "@testing-library/jest-dom",
  "@types/react-dom",
] as const;

// ---------------------------------------------------------------------------

describe("Property 1: large packuments complete with real data", () => {
  it(
    "case 1: a 31 MB packument that takes 8 s to transfer still gives npm, OSV and GitHub data",
    async () => {
      const { result, slow } = await scanWith([large("next", 31, 8)]);
      const cert = certOf(result, "next");

      const next = packumentRequest(slow, "next");
      expect.soft(
        { npm: cert.sources.npm, osv: cert.sources.osv, github: cert.sources.github },
        `npm packument request ${next.outcome} after ${durationOf(next)} ms of virtual time`,
      ).toEqual({ npm: "ok", osv: "ok", github: "ok" });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "case 2: an Exhume-shaped manifest (8 large of 5 to 31 MB, 11 small) has no timed-out source",
    async () => {
      const specs: DepSpec[] = [
        large("next", 31, 12),
        large("typescript", 16, 8),
        large("react", 7, 6),
        large("react-dom", 6, 5.5),
        large("@types/node", 9, 7),
        large("tailwindcss", 5, 4),
        large("tsx", 5, 4),
        large("@testing-library/user-event", 5, 4),
        ...EXHUME_SMALL_NAMES.map(small),
      ];
      expect(specs).toHaveLength(19);

      const { result } = await scanWith(specs);

      expect(result.certificates).toHaveLength(19);
      expect(timedOutSources(result)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "case 3: small requests do not queue behind 12 large packuments, and at most 4 packuments are in flight",
    async () => {
      // Small dependencies come first so their npm lookups settle while the
      // large packuments hold every shared slot. Each large packument takes
      // 4 s, under the old 5 s limit, so nothing times out and any delay is
      // pure queueing.
      const smallDeps = ["small-a", "small-b", "small-c"].map(small);
      const largeDeps = Array.from({ length: 12 }, (_, index) =>
        large(`large-${String(index + 1).padStart(2, "0")}`, 4, 4),
      );

      const { slow } = await scanWith([...smallDeps, ...largeDeps]);

      const osvDelays = smallDeps.map((spec) => {
        const npmEnd = packumentRequest(slow, spec.name).endMs;
        const osv = slow.requests.find(
          (r) => r.url === OSV_QUERY_URL && r.body?.includes(`"name":"${spec.name}"`) === true,
        );
        const delay = npmEnd === null || osv === undefined ? null : osv.startMs - npmEnd;
        return { name: spec.name, npmResultAtMs: npmEnd, osvDelayMs: delay };
      });
      const late = osvDelays.filter((d) => d.osvDelayMs === null || d.osvDelayMs > 1000);

      expect.soft(late, "small dependencies whose OSV request started over 1 s after their npm result").toEqual([]);
      expect.soft(slow.maxPackumentsInFlight, "most packument requests in flight at once").toBeLessThanOrEqual(4);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "case 4: a 20 s packument followed by 300 ms OSV and GitHub finishes with every source ok",
    async () => {
      const { result, slow, finishedAtMs } = await scanWith([
        { name: "slow-pkg", bytes: 3 * MB, transferSeconds: 20, versions: 20 },
      ]);
      const cert = certOf(result, "slow-pkg");

      const packument = packumentRequest(slow, "slow-pkg");
      expect.soft(
        cert.sources,
        `packument ${packument.outcome} after ${durationOf(packument)} ms; scan returned at ${finishedAtMs} ms`,
      ).toEqual({ npm: "ok", downloads: "ok", osv: "ok", github: "ok" });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "case 5: a 60 s packument times out at 30 s, OSV and GitHub time out, and no data-backed healthy verdict appears",
    async () => {
      const { result, slow, finishedAtMs } = await scanWith([
        { name: "glacial", bytes: 3 * MB, transferSeconds: 60, versions: 20 },
      ]);
      const cert = certOf(result, "glacial");
      const packument = packumentRequest(slow, "glacial");

      expect.soft(
        { npm: cert.sources.npm, osv: cert.sources.osv, github: cert.sources.github },
      ).toEqual({ npm: "timeout", osv: "timeout", github: "timeout" });
      expect.soft(packument.outcome).toBe("aborted");
      expect.soft(
        durationOf(packument),
        "the packument request is cut off at the 30 s cap",
      ).toBeGreaterThanOrEqual(29_900);
      expect.soft(durationOf(packument)).toBeLessThanOrEqual(30_100);
      expect.soft(finishedAtMs, "the scan ends within the 45 s deadline").toBeLessThanOrEqual(SCAN_DEADLINE_MS);
      expect.soft(healthyBackedByData(cert), "healthy verdict backed by data").toBe(false);
      expect.soft(cert.verdict, "a timed-out npm lookup is unknown, not healthy").toBe("unknown");
      expect.soft(cert.lastPublish).toBeNull();
      expect.soft(cert.unknownSignals.length).toBeGreaterThan(0);
      expect.soft(result.dataGaps).toContainEqual({ source: "npm", cause: "timeout", affectedCount: 1 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reproduction: next-sized 31 MB packument (8 s) with 18 other dependencies, defaults, all data present",
    async () => {
      const specs: DepSpec[] = [
        large("next", 31, 8),
        large("typescript", 16, 6),
        large("react", 7, 4),
        large("react-dom", 6, 4),
        large("tailwindcss", 5, 4),
        large("@types/node", 9, 4.5),
        ...EXHUME_SMALL_NAMES.map(small),
        small("tiny-a"),
        small("tiny-b"),
      ];
      expect(specs).toHaveLength(19);

      const { result, slow } = await scanWith(specs);

      // The 31 MB document finishes after about 8 s of transfer and yields real data.
      const next = packumentRequest(slow, "next");
      const nextCert = certOf(result, "next");
      expect.soft(
        { npm: nextCert.sources.npm, osv: nextCert.sources.osv, github: nextCert.sources.github },
        `next packument request ${next.outcome} after ${durationOf(next)} ms of virtual time`,
      ).toEqual({ npm: "ok", osv: "ok", github: "ok" });
      expect.soft(next.outcome).toBe("completed");

      // OSV, GitHub and downloads requests that started while `next` was still
      // downloading finish within their own 5 s limit.
      const nextEndMs = next.endMs ?? Number.POSITIVE_INFINITY;
      const duringLarge = slow.requests.filter(
        (r) => !r.isPackument && r.startMs < nextEndMs,
      );
      expect.soft(duringLarge.length, "small requests made while next was downloading").toBeGreaterThan(0);
      const overLimit = duringLarge
        .filter((r) => r.outcome !== "completed" || (durationOf(r) ?? Infinity) > 5000)
        .map((r) => ({ url: r.url, outcome: r.outcome, durationMs: durationOf(r) }));
      expect.soft(overLimit, "small requests that did not finish within 5 s").toEqual([]);

      expect.soft(timedOutSources(result), "sources recorded as timeout").toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
