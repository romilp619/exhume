/**
 * Property tests for the npm packument limits, on a virtual clock over a slow
 * injected transport (no live network).
 *
 * Every packument is a small document (100 KB) delivered at a slow
 * `bytesPerSecond`, so a transfer of any length costs no memory and no real
 * time. The transport records every request, which lets the properties check
 * what the scan actually did instead of what it reported.
 *
 * Timing notes:
 * - A packument request takes its latency (100 ms) plus its transfer time, plus
 *   up to about 200 ms of chunk rounding and 50 ms of clock stepping. Claims
 *   that depend on the 30 s limit are therefore made for transfers up to 28 s
 *   (must be `ok`) and from 31 s (must be `timeout`). Between the two the
 *   outcome is not asserted, because it depends on that rounding.
 * - Packuments share a lane of 4. A scan of many slow packuments cannot finish
 *   all of them before the 45 s deadline, and the ones still queued or in
 *   flight then are recorded as `timeout`. The "within 30 s is ok" claim is
 *   therefore checked against what the transport saw: it holds for every
 *   packument that was started early enough to finish before the deadline, and
 *   every other `timeout` must be explained by the deadline.
 * - Fake timers stay installed for a whole test, so every property run
 *   measures time relative to its own start and clears the cache first.
 *
 * Feature: npm-packument-timeout-fix, Property 1 (bug condition) and the
 * invariants of Property 3.
 *
 * Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5
 */

import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { buildLargePackument, fixtureRepoRef } from "@/lib/clients/large-packument.fixture";
import { downloadsUrl, PACKUMENT_TIMEOUT_MS, packumentUrl } from "@/lib/clients/npm-registry";
import { OSV_QUERY_URL } from "@/lib/clients/osv";
import {
  createSlowTransport,
  type SlowRequestRecord,
  type SlowRoute,
  type SlowTransport,
} from "@/lib/clients/slow-transport.fixture";
import { useVirtualClock } from "@/lib/clients/virtual-clock.fixture";
import { SCAN_DEADLINE_MS } from "@/lib/manifest-pipeline";
import { PACKUMENT_CONCURRENCY, runScan } from "@/lib/scan";
import type { DeathCertificate, DependencyManifest, ScanResult, SourceStatus } from "@/lib/types";

const SCAN_TIME = new Date("2025-07-01T00:00:00.000Z");
const TEST_TIMEOUT_MS = 600_000;

const PACKUMENT_BYTES = 100_000;
const PACKUMENT_LATENCY_MS = 100;
const SMALL_LATENCY_MS = 50;

/** Transfers up to this are far enough from the 30 s limit to always be `ok`. */
const SURELY_OK_MS = 28_000;
/** Transfers from this are far enough over the 30 s limit to always be `timeout`. */
const SURELY_TIMEOUT_MS = 31_000;
/** A scan that ends this far after its deadline has overrun it (one clock step plus slack). */
const END_SLACK_MS = 150;
/** Slack for a request that finishes close to the deadline. */
const DEADLINE_MARGIN_MS = 1_500;

const clock = useVirtualClock();

beforeEach(() => {
  clearCache();
});

// ---------------------------------------------------------------------------
// Scenario

const nameOf = (index: number): string => `pkg-${String(index).padStart(2, "0")}`;

function manifestOf(count: number): DependencyManifest {
  return {
    dependencies: Array.from({ length: count }, (_, index) => ({
      name: nameOf(index),
      specifiers: { runtime: "^1.0.0" },
    })),
    rejected: [],
  };
}

function routesOf(transfersMs: readonly number[]): Record<string, SlowRoute> {
  const routes: Record<string, SlowRoute> = {
    [`POST ${OSV_QUERY_URL}`]: { latencyMs: SMALL_LATENCY_MS, body: {} },
  };
  transfersMs.forEach((transferMs, index) => {
    const name = nameOf(index);
    const repo = fixtureRepoRef(name);
    routes[packumentUrl(name)] = {
      latencyMs: PACKUMENT_LATENCY_MS,
      // A transfer of 0 arrives together with the headers.
      ...(transferMs > 0 ? { bytesPerSecond: (PACKUMENT_BYTES * 1000) / transferMs } : {}),
      body: () => buildLargePackument({ name, versions: 5, bytesApprox: PACKUMENT_BYTES }),
    };
    routes[downloadsUrl(name)] = {
      latencyMs: SMALL_LATENCY_MS,
      body: { downloads: 250_000, package: name },
    };
    routes[`https://api.github.com/repos/${repo.owner}/${repo.repo}`] = {
      latencyMs: SMALL_LATENCY_MS,
      body: {
        archived: false,
        pushed_at: "2025-06-15T00:00:00Z",
        full_name: `${repo.owner}/${repo.repo}`,
      },
    };
  });
  return routes;
}

type Run = {
  result: ScanResult;
  slow: SlowTransport;
  /** Virtual time, relative to the start of the run, at which `runScan` returned. */
  finishedAtMs: number;
};

type RunOptions = {
  deadlineMs: number;
  packumentConcurrency?: number;
};

/** Runs one scan with the default clients over the slow transport. */
async function runScenario(transfersMs: readonly number[], options: RunOptions): Promise<Run> {
  clearCache();
  const startedAt = clock.now();
  const relative = { now: (): number => clock.now() - startedAt };
  const slow = createSlowTransport({ routes: routesOf(transfersMs), clock: relative });

  const pending = runScan(manifestOf(transfersMs.length), {
    deadlineMs: options.deadlineMs,
    scanTime: SCAN_TIME,
    transport: slow.transport,
    ...(options.packumentConcurrency !== undefined
      ? { packumentConcurrency: options.packumentConcurrency }
      : {}),
  });
  const result = await clock.runUntilSettled(pending, { maxMs: options.deadlineMs + 10_000 });
  return { result, slow, finishedAtMs: relative.now() };
}

// ---------------------------------------------------------------------------
// Readers

function certOf(result: ScanResult, name: string): DeathCertificate {
  const cert = result.certificates.find((c) => c.name === name);
  if (cert === undefined) throw new Error(`no certificate for ${name}`);
  return cert;
}

const packumentRecord = (slow: SlowTransport, name: string): SlowRequestRecord | undefined =>
  slow.requests.find((r) => r.url === packumentUrl(name));

const npmStatusOf = (result: ScanResult, index: number): SourceStatus =>
  certOf(result, nameOf(index)).sources.npm;

/** The package a small request (downloads, OSV or GitHub) belongs to, or null. */
function smallRequestOwner(record: SlowRequestRecord, count: number): number | null {
  for (let index = 0; index < count; index += 1) {
    const name = nameOf(index);
    const repo = fixtureRepoRef(name);
    if (record.url === downloadsUrl(name)) return index;
    if (record.url === `https://api.github.com/repos/${repo.owner}/${repo.repo}`) return index;
    if (record.url === OSV_QUERY_URL && record.body?.includes(`"name":"${name}"`) === true) {
      return index;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Generators

/** Transfer times from 0 to 60 s, weighted so that fast, slow and over-the-limit packuments all occur. */
const transferMs = fc.oneof(
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 3_000 }) },
  { weight: 3, arbitrary: fc.integer({ min: 3_000, max: SURELY_OK_MS }) },
  { weight: 1, arbitrary: fc.integer({ min: SURELY_OK_MS, max: SURELY_TIMEOUT_MS }) },
  { weight: 2, arbitrary: fc.integer({ min: SURELY_TIMEOUT_MS, max: 60_000 }) },
);

const manifestTransfers = fc.array(transferMs, { minLength: 1, maxLength: 30 });

// ---------------------------------------------------------------------------

describe("packument limits over manifests of 1 to 30 dependencies", () => {
  it(
    "ok within 30 s, timeout over 30 s, at most 4 in flight, small requests start within 1 s, scan ends by 45 s",
    async () => {
      await fc.assert(
        fc.asyncProperty(manifestTransfers, async (transfers) => {
          const { result, slow, finishedAtMs } = await runScenario(transfers, {
            deadlineMs: SCAN_DEADLINE_MS,
          });

          // The scan ends by the deadline.
          expect(finishedAtMs).toBeLessThanOrEqual(SCAN_DEADLINE_MS + END_SLACK_MS);
          expect(result.certificates).toHaveLength(transfers.length);

          // Packuments never exceed the lane of 4.
          expect(slow.maxPackumentsInFlight).toBeLessThanOrEqual(PACKUMENT_CONCURRENCY);

          transfers.forEach((transfer, index) => {
            const cert = certOf(result, nameOf(index));
            const record = packumentRecord(slow, nameOf(index));
            const label = `${nameOf(index)} (transfer ${transfer} ms, started ${record?.startMs ?? "never"} ms)`;

            // Every request is bounded by the 30 s limit.
            if (record !== undefined && record.endMs !== null) {
              expect(record.endMs - record.startMs, label).toBeLessThanOrEqual(
                PACKUMENT_TIMEOUT_MS + END_SLACK_MS,
              );
            }

            // Over 30 s is `timeout`, and OSV and GitHub follow it.
            if (transfer >= SURELY_TIMEOUT_MS) {
              expect(cert.sources.npm, label).toBe("timeout");
            }

            // Within 30 s is `ok` when it started early enough to finish before the deadline.
            const finishesInTime =
              record !== undefined && record.startMs + transfer + DEADLINE_MARGIN_MS <= SCAN_DEADLINE_MS;
            if (transfer <= SURELY_OK_MS && finishesInTime) {
              expect(cert.sources.npm, label).toBe("ok");
              expect(cert.sources.osv, label).toBe("ok");
              expect(cert.sources.github, label).toBe("ok");
            }

            // Any other `timeout` of a fast packument is explained by the deadline.
            if (transfer <= SURELY_OK_MS && cert.sources.npm !== "ok") {
              expect(cert.sources.npm, label).toBe("timeout");
              if (record === undefined) {
                // Still queued when the deadline fired.
                expect(finishedAtMs, label).toBeGreaterThanOrEqual(SCAN_DEADLINE_MS - END_SLACK_MS);
              } else {
                expect(record.startMs + transfer, label).toBeGreaterThanOrEqual(
                  SCAN_DEADLINE_MS - DEADLINE_MARGIN_MS,
                );
              }
            }

            // A source without data is never reported as one that answered.
            if (cert.sources.npm === "timeout") {
              expect(cert.sources.osv, label).toBe("timeout");
              expect(cert.sources.github, label).toBe("timeout");
              expect(cert.lastPublish, label).toBeNull();
            }
          });

          // Small requests start within 1 s of becoming ready, never queued behind packuments.
          for (const request of slow.requests) {
            if (request.isPackument) continue;
            const owner = smallRequestOwner(request, transfers.length);
            expect(owner, `small request ${request.url} belongs to a package`).not.toBeNull();
            const packument = packumentRecord(slow, nameOf(owner as number));
            expect(packument?.endMs ?? null, `${request.url} ran before its npm result`).not.toBeNull();
            const readyAtMs = packument?.endMs as number;
            expect(request.startMs - readyAtMs, `${request.url} waited for a slot`).toBeLessThanOrEqual(
              1_000,
            );
          }
        }),
        {
          numRuns: 40,
          examples: [
            // More slow packuments than the lane and the deadline can serve.
            [Array.from({ length: 30 }, () => 25_000)],
            [[0]],
            [[60_000]],
            [[8_000, 60_000, 0, 28_000, 31_000]],
          ],
        },
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "monotonic: a longer transfer never turns a timeout into ok",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(transferMs, { minLength: 1, maxLength: 6 }),
          fc.nat({ max: 5 }),
          fc.integer({ min: 0, max: 60_000 }),
          async (transfers, rawIndex, extraMs) => {
            const index = rawIndex % transfers.length;
            const shorter = transfers[index] as number;
            const longer = Math.min(60_000, shorter + extraMs);
            const slowerTransfers = transfers.map((value, i) => (i === index ? longer : value));

            const fast = await runScenario(transfers, { deadlineMs: SCAN_DEADLINE_MS });
            const slow = await runScenario(slowerTransfers, { deadlineMs: SCAN_DEADLINE_MS });

            const label = `${nameOf(index)}: ${shorter} ms -> ${longer} ms`;
            if (npmStatusOf(slow.result, index) === "ok") {
              expect(npmStatusOf(fast.result, index), label).toBe("ok");
            }
          },
        ),
        {
          numRuns: 25,
          examples: [
            [[10_000], 0, 25_000], // ok -> timeout across the 30 s limit
            [[29_000, 0], 0, 2_000], // close to the limit
            [[1_000, 1_000, 1_000, 1_000, 1_000, 1_000], 5, 60_000], // behind a full lane
          ],
        },
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe("packumentConcurrency option", () => {
  it(
    "in-flight packuments never exceed the configured value, for any value from 1 to 20",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(fc.integer({ min: 500, max: 3_000 }), { minLength: 1, maxLength: 20 }),
          fc.integer({ min: 1, max: 20 }),
          async (transfers, limit) => {
            const { slow, result } = await runScenario(transfers, {
              deadlineMs: 15_000,
              packumentConcurrency: limit,
            });

            expect(result.certificates).toHaveLength(transfers.length);
            expect(slow.maxPackumentsInFlight).toBeLessThanOrEqual(limit);
            // Every transfer lasts over 500 ms, so the first wave fills the lane
            // and the check above is not met by sending nothing.
            expect(slow.maxPackumentsInFlight).toBe(Math.min(limit, transfers.length));
          },
        ),
        {
          numRuns: 30,
          examples: [
            [Array.from({ length: 20 }, () => 2_000), 1],
            [Array.from({ length: 20 }, () => 2_000), 20],
            [Array.from({ length: 6 }, () => 1_000), 5],
          ],
        },
      );
    },
    TEST_TIMEOUT_MS,
  );
});
