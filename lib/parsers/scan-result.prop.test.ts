/**
 * Property tests for `isScanResult`.
 *
 * Property 7: the client parser accepts the new verdict and rejects unrecognized ones.
 * - Any valid `ScanResult`, with certificates of all four verdicts, is accepted
 *   after a JSON round trip.
 * - Replacing one certificate verdict with a string outside the set is rejected.
 * - Any input value gives a boolean and never throws.
 *
 * **Validates: Requirements 2.6**
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { arbDeathCertificate } from "@/lib/revived/revived.arbitraries";
import { VERDICTS } from "@/lib/types";
import type { ScanResult } from "@/lib/types";

import { isScanResult } from "./scan-result";

const NUM_RUNS = 100;

const arbScanResult: fc.Arbitrary<ScanResult> = fc
  .array(arbDeathCertificate, { maxLength: 5 })
  .map((certificates) => ({
    scanTime: "2026-01-01T00:00:00.000Z",
    certificates,
    unscanned: [{ name: "local-dep", kinds: ["runtime" as const], reason: "file: specifier" }],
    rejected: [{ name: "Bad Name", reason: "invalid" }],
    summary: {
      totalDependencies: certificates.length + 1,
      dead: 0,
      atRisk: 0,
      unknown: 0,
      healthy: 0,
      unscanned: 1,
      vulnerabilityTotal: 0,
      vulnerabilityTotalIsMinimum: false,
    },
    dataGaps: [{ source: "npm" as const, cause: "timeout" as const, affectedCount: 1 }],
  }));

/** Strings that are not one of the four verdicts. */
const arbBadVerdict: fc.Arbitrary<string> = fc
  .oneof(fc.constantFrom("mystery", "Healthy", "DEAD", "revived", "", "at_risk"), fc.string())
  .filter((s) => !(VERDICTS as readonly string[]).includes(s));

describe("Property 7: isScanResult", () => {
  it("accepts a valid result after a JSON round trip", () => {
    fc.assert(
      fc.property(arbScanResult, (result) => {
        const roundTripped: unknown = JSON.parse(JSON.stringify(result));
        expect(isScanResult(roundTripped)).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("accepts every verdict in the closed set, including unknown", () => {
    fc.assert(
      fc.property(arbScanResult, fc.constantFrom(...VERDICTS), (result, verdict) => {
        const withVerdict: ScanResult = {
          ...result,
          certificates: result.certificates.map((c) => ({ ...c, verdict })),
        };
        expect(isScanResult(JSON.parse(JSON.stringify(withVerdict)))).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it("rejects a result in which one certificate verdict is outside the set", () => {
    fc.assert(
      fc.property(
        arbScanResult.filter((r) => r.certificates.length > 0),
        fc.nat(),
        arbBadVerdict,
        (result, at, badVerdict) => {
          const index = at % result.certificates.length;
          const certificates: unknown[] = result.certificates.map((c, i) =>
            i === index ? { ...c, verdict: badVerdict } : c,
          );
          const broken: unknown = JSON.parse(JSON.stringify({ ...result, certificates }));
          expect(isScanResult(broken)).toBe(false);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it("returns a boolean and never throws for any value", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        expect(typeof isScanResult(value)).toBe("boolean");
      }),
      { numRuns: NUM_RUNS },
    );
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        expect(typeof isScanResult(value)).toBe("boolean");
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
