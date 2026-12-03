/**
 * The metadata gap: a failed or empty npm lookup is `unknown`, never `healthy`,
 * and known evidence still outranks missing data.
 *
 * Validates: Requirements 2.2, 2.3, 3.1, 3.2
 */

import { describe, expect, it } from "vitest";

import type { RiskSignals, SourceStatus } from "@/lib/types";

import { classify, metadataGapOf, type MetadataGap } from "./classify";

type GapCause = MetadataGap["cause"];

const CAUSES: readonly GapCause[] = ["not_found", "timeout", "rate_limited", "error"];

const ALL_STATUSES: readonly SourceStatus[] = [
  "ok",
  "not_found",
  "not_applicable",
  "rate_limited",
  "timeout",
  "error",
];

const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";

const NOTHING_KNOWN: RiskSignals = {
  deprecated: { known: false },
  versionDeprecated: { known: false },
  archived: { known: false },
  vulnsNoFix: { known: false },
  vulnsWithFix: { known: false },
  highestSeverity: { known: false },
  daysSincePublish: { known: false },
  daysSincePush: { known: false },
  weeklyDownloads: { known: false },
  maintainerCount: { known: false },
};

describe("classify with a metadata gap", () => {
  it.each(CAUSES)("archived is known true and the npm gap is %s: the verdict is dead", (cause) => {
    const signals: RiskSignals = { ...NOTHING_KNOWN, archived: { known: true, value: true } };

    const result = classify(signals, 0, null, { cause });

    expect(result.verdict).toBe("dead");
    expect(result.reason).toBe("Source repository is archived");
  });

  it.each(CAUSES)("a score of 30 with the npm gap %s is at-risk", (cause) => {
    const result = classify(NOTHING_KNOWN, 30, null, { cause });

    expect(result).toEqual({ verdict: "at-risk", reason: "Dead score is 30 (30 to 69)" });
  });

  it.each(CAUSES)("clean OSV and GitHub data with the npm gap %s is unknown", (cause) => {
    const signals: RiskSignals = {
      ...NOTHING_KNOWN,
      archived: { known: true, value: false },
      vulnsNoFix: { known: true, value: 0 },
      vulnsWithFix: { known: true, value: 0 },
    };

    expect(classify(signals, 0, null, { cause }).verdict).toBe("unknown");
  });

  it("without a gap, nothing known is still healthy", () => {
    expect(classify(NOTHING_KNOWN, 0)).toEqual({
      verdict: "healthy",
      reason: "No abandonment signals",
    });
    expect(classify(NOTHING_KNOWN, 0, null, null)).toEqual({
      verdict: "healthy",
      reason: "No abandonment signals",
    });
  });

  it("has the fixed reason sentence for each cause", () => {
    const reasonOf = (cause: GapCause): string => classify(NOTHING_KNOWN, 0, null, { cause }).reason;

    expect(reasonOf("not_found")).toBe(NOT_FOUND_REASON);
    expect(reasonOf("timeout")).toBe(
      "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed",
    );
    expect(reasonOf("rate_limited")).toBe(
      "npm registry metadata is unavailable because the registry rate limit was reached, so this dependency could not be assessed",
    );
    expect(reasonOf("error")).toBe(
      "npm registry metadata is unavailable because the request failed, so this dependency could not be assessed",
    );
  });

  it.each(["timeout", "rate_limited", "error"] as const)(
    "the %s reason names the npm registry",
    (cause) => {
      expect(classify(NOTHING_KNOWN, 0, null, { cause }).reason).toContain("npm registry");
    },
  );
});

describe("metadataGapOf", () => {
  it.each(ALL_STATUSES)("status %s with a null version", (status) => {
    const expected = CAUSES.includes(status as GapCause) ? { cause: status } : null;

    expect(metadataGapOf(status, null)).toEqual(expected);
  });

  it.each(ALL_STATUSES)("status %s with a resolved version has no gap", (status) => {
    expect(metadataGapOf(status, "1.2.3")).toBeNull();
  });

  it("ok and not_applicable never give a gap", () => {
    expect(metadataGapOf("ok", null)).toBeNull();
    expect(metadataGapOf("not_applicable", null)).toBeNull();
  });
});
