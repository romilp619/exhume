/**
 * Property 3 (Configuration): the scan limits are consistent, documented, and
 * used from one place.
 *
 * The route `maxDuration` is a literal in `route.ts` (Next.js reads it
 * statically and rejects an imported value), so this test reads the file and
 * extracts it. It also reads `.kiro/steering/tech.md` and checks that the table
 * row of each limit states the current value, so the constants and the
 * documentation cannot drift apart.
 *
 * Validates: Requirements 2.1, 2.3, 2.4, 2.6, 2.7
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { CLIENT_TIMEOUT_MS } from "@/components/scan/scan-client";
import { clearCache } from "@/lib/clients/cache";
import { REQUEST_TIMEOUT_MS } from "@/lib/clients/http";
import { PACKUMENT_TIMEOUT_MS } from "@/lib/clients/npm-registry";
import { SCAN_DEADLINE_MS as PIPELINE_SCAN_DEADLINE_MS } from "@/lib/manifest-pipeline";
import { createRateLimiter } from "@/lib/rate-limit";
import { DEFAULT_CONCURRENCY, PACKUMENT_CONCURRENCY } from "@/lib/scan";

import { createScanHandler, SCAN_DEADLINE_MS } from "./handler";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const read = (...segments: string[]): string => readFileSync(path.join(ROOT, ...segments), "utf-8");

/** The `maxDuration` literal of the route, in seconds. */
function routeMaxDurationSeconds(): number {
  const source = read("app", "api", "scan", "route.ts");
  const match = /^export const maxDuration\s*=\s*(\d+)\s*;/m.exec(source);
  if (match === null) throw new Error("route.ts has no `export const maxDuration = <number>;` literal");
  return Number(match[1]);
}

/** The table row of tech.md that mentions `marker`, split into trimmed cells. */
function steeringCells(markdown: string, marker: string): string[] {
  const rows = markdown
    .split(/\r?\n/)
    .filter((line) => line.trimStart().startsWith("|") && line.includes(marker));
  if (rows.length !== 1) {
    throw new Error(`tech.md should have exactly one table row mentioning ${marker}, found ${rows.length}`);
  }
  return (rows[0] as string)
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());
}

describe("Property 3: limits are consistent", () => {
  const maxDurationMs = routeMaxDurationSeconds() * 1000;

  it("route maxDuration covers the scan deadline, the manifest fetch (two 5 s calls) and 5 s of headroom", () => {
    expect(maxDurationMs).toBeGreaterThanOrEqual(SCAN_DEADLINE_MS + 2 * REQUEST_TIMEOUT_MS + 5_000);
  });

  it("the packument timeout is longer than the other per-request limit", () => {
    expect(PACKUMENT_TIMEOUT_MS).toBeGreaterThan(REQUEST_TIMEOUT_MS);
  });

  it("the scan deadline holds one packument, one small request, and 10 s for queueing and parsing", () => {
    expect(SCAN_DEADLINE_MS).toBeGreaterThanOrEqual(
      PACKUMENT_TIMEOUT_MS + REQUEST_TIMEOUT_MS + 10_000,
    );
  });

  it("the packument lane is no wider than the shared pool", () => {
    expect(PACKUMENT_CONCURRENCY).toBeLessThanOrEqual(DEFAULT_CONCURRENCY);
  });

  it("pins the chosen values", () => {
    expect({
      packumentTimeoutMs: PACKUMENT_TIMEOUT_MS,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
      scanDeadlineMs: SCAN_DEADLINE_MS,
      packumentConcurrency: PACKUMENT_CONCURRENCY,
      sharedConcurrency: DEFAULT_CONCURRENCY,
      maxDurationSeconds: maxDurationMs / 1000,
      clientTimeoutMs: CLIENT_TIMEOUT_MS,
    }).toEqual({
      packumentTimeoutMs: 30_000,
      requestTimeoutMs: 5_000,
      scanDeadlineMs: 45_000,
      packumentConcurrency: 4,
      sharedConcurrency: 10,
      maxDurationSeconds: 60,
      clientTimeoutMs: 60_000,
    });
  });
});

describe("Property 3: limits are documented in .kiro/steering/tech.md", () => {
  const tech = read(".kiro", "steering", "tech.md");

  it.each([
    ["PACKUMENT_TIMEOUT_MS", `${PACKUMENT_TIMEOUT_MS / 1000} s`],
    ["REQUEST_TIMEOUT_MS", `${REQUEST_TIMEOUT_MS / 1000} s`],
    ["SCAN_DEADLINE_MS", `${SCAN_DEADLINE_MS / 1000} s`],
    ["PACKUMENT_CONCURRENCY", String(PACKUMENT_CONCURRENCY)],
    ["DEFAULT_CONCURRENCY", String(DEFAULT_CONCURRENCY)],
    ["app/api/scan/route.ts", `${routeMaxDurationSeconds()} s`],
    ["CLIENT_TIMEOUT_MS", `${CLIENT_TIMEOUT_MS / 1000} s`],
  ])("the row for %s states %s", (marker, value) => {
    const cells = steeringCells(tech, marker);
    // Cell 0 is the name, cell 1 the value, cell 2 where it lives, cell 3 the reason.
    expect(cells[1]).toBe(value);
    expect((cells[3] ?? "").length).toBeGreaterThan(0);
  });

  it("names the test that enforces the invariants", () => {
    expect(tech).toContain("app/api/scan/limits.test.ts");
  });
});

describe("Property 3: web handler and the pipeline share one deadline constant", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearCache();
  });

  it("handler.ts re-exports the constant from lib/manifest-pipeline", () => {
    expect(SCAN_DEADLINE_MS).toBe(PIPELINE_SCAN_DEADLINE_MS);
  });

  it("handler.ts defaults its deadline to SCAN_DEADLINE_MS and defines no deadline literal of its own", () => {
    const source = read("app", "api", "scan", "handler.ts");
    expect(source).toMatch(/deps\.deadlineMs\s*\?\?\s*SCAN_DEADLINE_MS/);
    expect(source).toMatch(/SCAN_DEADLINE_MS[^;]*from\s+"@\/lib\/manifest-pipeline"/s);
    expect(source).not.toMatch(/const\s+\w*[dD]eadline\w*\s*=\s*\d/);
  });

  it("a handler built without deadlineMs arms its timer with SCAN_DEADLINE_MS", async () => {
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const handler = createScanHandler({
      rateLimiter: createRateLimiter(() => 0),
      // An empty manifest finishes at once: nothing is fetched, no network is needed.
      transport: () => Promise.reject(new Error("no request expected")),
      getToken: () => undefined,
      now: () => new Date("2026-03-01T12:00:00.000Z"),
    });

    const form = new FormData();
    form.append(
      "file",
      new File([JSON.stringify({ dependencies: {} })], "package.json", { type: "application/json" }),
    );
    const response = await handler(
      new Request("http://localhost/api/scan", { method: "POST", body: form }),
    );

    expect(response.status).toBe(200);
    const delays = setTimeoutSpy.mock.calls.map((call) => call[1]);
    expect(delays).toContain(SCAN_DEADLINE_MS);
  });
});

describe("Property 1: the client waits as long as the server may take", () => {
  it("CLIENT_TIMEOUT_MS is at least the route maxDuration", () => {
    expect(CLIENT_TIMEOUT_MS).toBeGreaterThanOrEqual(routeMaxDurationSeconds() * 1000);
  });

  it("CLIENT_TIMEOUT_MS covers the scan deadline, the manifest fetch (two 5 s calls) and 5 s of headroom", () => {
    expect(CLIENT_TIMEOUT_MS).toBeGreaterThanOrEqual(SCAN_DEADLINE_MS + 2 * REQUEST_TIMEOUT_MS + 5_000);
  });

  it("CLIENT_TIMEOUT_MS is 60 s", () => {
    expect(CLIENT_TIMEOUT_MS).toBe(60_000);
  });
});
