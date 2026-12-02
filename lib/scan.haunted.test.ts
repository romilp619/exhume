import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createHauntedFixtureTransport } from "@/lib/__fixtures__/haunted-example/transport";
import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { parseManifest } from "@/lib/parsers/package-json";
import { runScan } from "@/lib/scan";
import type { ScanResult, SourceName, Verdict } from "@/lib/types";

// Requirements 18.11, 18.12, 18.13, 20.4, 20.5, 20.9, 20.10, 20.14
// Verdicts only: this test never imports or reads the Revived_Registry.
const EXPECTED_VERDICTS: Readonly<Record<string, Verdict>> = {
  request: "dead",
  "left-pad": "dead",
  "node-uuid": "dead",
  querystring: "dead",
  ip: "dead",
  "har-validator": "dead",
  tslint: "dead",
  "node-sass": "dead",
  lodash: "at-risk",
  minimist: "at-risk",
  express: "at-risk",
  moment: "at-risk",
  axios: "at-risk",
  react: "healthy",
  zod: "healthy",
};

const SOURCES: readonly SourceName[] = ["npm", "downloads", "osv", "github"];

describe("haunted example verdicts (Req 18.8, 18.10-18.13)", () => {
  let result: ScanResult;
  let captureTime: string;
  let fetchSpy: ReturnType<typeof vi.fn>;
  const originalFetch = globalThis.fetch;
  let assertNoMissingRequests: () => void;
  let requests: readonly string[];

  beforeAll(async () => {
    // Any use of the global fetch would be a live network request.
    fetchSpy = vi.fn(() => {
      throw new Error("Live network request attempted in haunted verdict test");
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    clearCache();

    const parsed = parseManifest(readFileSync(join(__dirname, "haunted-example.json"), "utf8"));
    if (!parsed.ok) throw new Error(`haunted-example.json failed to parse: ${parsed.reason}`);

    const fixture = createHauntedFixtureTransport();
    captureTime = fixture.fixture.captureTime;
    assertNoMissingRequests = fixture.assertNoMissingRequests;
    requests = fixture.requests;

    const clients = createClientBundle({ transport: fixture.transport });
    result = await runScan(parsed.manifest, {
      deadlineMs: 10_000,
      scanTime: new Date(captureTime),
      clients,
    });
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it("uses the fixture capture time as the Scan_Time (Req 18.10)", () => {
    expect(result.scanTime).toBe(new Date(captureTime).toISOString());
  });

  it("serves every request from the fixture with no missing request and no live network (Req 18.8)", () => {
    expect(() => assertNoMissingRequests()).not.toThrow();
    expect(requests.length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("scans all 15 dependencies with nothing unscanned or rejected", () => {
    expect(Object.keys(EXPECTED_VERDICTS)).toHaveLength(15);
    expect(result.unscanned).toEqual([]);
    expect(result.rejected).toEqual([]);
    expect(result.certificates).toHaveLength(15);
    expect(result.certificates.map((c) => c.name).sort()).toEqual(
      Object.keys(EXPECTED_VERDICTS).sort(),
    );
  });

  it("returns every source as ok for every dependency", () => {
    for (const certificate of result.certificates) {
      for (const source of SOURCES) {
        expect(
          certificate.sources[source],
          `${certificate.name}: source ${source}`,
        ).toBe("ok");
      }
    }
    expect(result.dataGaps).toEqual([]);
  });

  it("classifies dead, at-risk, and healthy dependencies as required (Req 18.11-18.13)", () => {
    const actual = Object.fromEntries(result.certificates.map((c) => [c.name, c.verdict]));
    expect(actual).toEqual(EXPECTED_VERDICTS);
  });

  it("gives every verdict a non-empty reason", () => {
    for (const certificate of result.certificates) {
      expect(certificate.verdictReason.trim().length, `${certificate.name} reason`).toBeGreaterThan(0);
    }
  });
});
