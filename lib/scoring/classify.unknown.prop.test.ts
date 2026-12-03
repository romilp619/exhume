/**
 * Property tests for the metadata gap in `classify`.
 *
 * Property 3: classification is total over any signals, score, latest version and gap.
 * Property 4: with a gap the verdict is never `healthy`.
 * Property 5: known evidence outranks missing data.
 * Also: `metadataGapOf` is non-null exactly for the four statuses with no version.
 *
 * Validates: Requirements 2.2, 2.3, 2.10, 3.1, 3.2
 */

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { SourceStatus, Verdict } from "@/lib/types";

import { classify, metadataGapOf, type MetadataGap } from "./classify";
import { classifyLegacy } from "./classify.legacy.fixture";
import { arbRiskSignals } from "./risk-signals.arbitraries";

const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";

const VERDICTS: readonly Verdict[] = ["dead", "at-risk", "unknown", "healthy"];

const arbCause = fc.constantFrom<MetadataGap["cause"]>(
  "not_found",
  "timeout",
  "rate_limited",
  "error",
);
const arbGapValue: fc.Arbitrary<MetadataGap> = arbCause.map((cause) => ({ cause }));
const arbOptionalGap: fc.Arbitrary<MetadataGap | null | undefined> = fc.oneof(
  fc.constant<undefined>(undefined),
  fc.constant<null>(null),
  arbGapValue,
);

const arbScore: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.constantFrom(0, 29, 30, 69, 70, 100), weight: 2 },
  { arbitrary: fc.integer({ min: 0, max: 100 }), weight: 3 },
);

const arbLatestVersion: fc.Arbitrary<string | null | undefined> = fc.oneof(
  fc.constant<undefined>(undefined),
  fc.constant<null>(null),
  fc.string({ maxLength: 12 }),
);

const ALL_STATUSES: readonly SourceStatus[] = [
  "ok",
  "not_found",
  "not_applicable",
  "rate_limited",
  "timeout",
  "error",
];

describe("Property 3: classify is total with a metadata gap", () => {
  it("never throws and returns a known verdict with a non-empty reason", () => {
    fc.assert(
      fc.property(
        arbRiskSignals,
        arbScore,
        arbLatestVersion,
        arbOptionalGap,
        (signals, score, latestVersion, gap) => {
          const result = classify(signals, score, latestVersion, gap);
          expect(VERDICTS).toContain(result.verdict);
          expect(result.reason.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("Property 4 and 5: a gap is never healthy, and known evidence wins", () => {
  it("is unknown iff the legacy verdict is healthy, otherwise equals the legacy result", () => {
    fc.assert(
      fc.property(
        arbRiskSignals,
        arbScore,
        arbLatestVersion,
        arbGapValue,
        (signals, score, latestVersion, gap) => {
          const result = classify(signals, score, latestVersion, gap);
          const legacy = classifyLegacy(signals, score, latestVersion);

          expect(result.verdict).not.toBe("healthy");
          if (legacy.verdict === "healthy") {
            expect(result.verdict).toBe("unknown");
            if (gap.cause === "not_found") expect(result.reason).toBe(NOT_FOUND_REASON);
            else expect(result.reason).toContain("npm registry");
          } else {
            expect(result).toEqual(legacy);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("metadataGapOf", () => {
  it("is non-null iff the status is one of the four failure statuses and the version is null", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ALL_STATUSES),
        fc.option(fc.string(), { nil: null }),
        (status, version) => {
          const gap = metadataGapOf(status, version);
          const expectsGap =
            version === null &&
            (status === "not_found" ||
              status === "timeout" ||
              status === "rate_limited" ||
              status === "error");

          expect(gap !== null).toBe(expectsGap);
          if (gap !== null) expect(gap.cause).toBe(status);
        },
      ),
      { numRuns: 100 },
    );
  });
});
