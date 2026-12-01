import { describe, expect, it } from "vitest";
import type { HighestSeverity, RiskSignals } from "../types";
import { computeDeadScore } from "./score";

const unknown = { known: false } as const;

function known<T>(value: T): { known: true; value: T } {
  return { known: true, value };
}

const ALL_UNKNOWN: RiskSignals = {
  deprecated: unknown,
  versionDeprecated: unknown,
  archived: unknown,
  vulnsNoFix: unknown,
  vulnsWithFix: unknown,
  highestSeverity: unknown,
  daysSincePublish: unknown,
  daysSincePush: unknown,
  weeklyDownloads: unknown,
  maintainerCount: unknown,
};

const ALL_LEAST_RISKY: RiskSignals = {
  deprecated: known(false),
  versionDeprecated: known(false),
  archived: known(false),
  vulnsNoFix: known(0),
  vulnsWithFix: known(0),
  highestSeverity: known("none"),
  daysSincePublish: known(0),
  daysSincePush: known(0),
  weeklyDownloads: known(100),
  maintainerCount: known(2),
};

/** Starts from all-unknown so only the overridden signal can contribute. */
function only(overrides: Partial<RiskSignals>): RiskSignals {
  return { ...ALL_UNKNOWN, ...overrides };
}

describe("computeDeadScore baselines (Req 11.4, 11.7)", () => {
  it("returns 0 and no reasons when every signal is unknown", () => {
    expect(computeDeadScore(ALL_UNKNOWN)).toEqual({ score: 0, reasons: [] });
  });

  it("returns 0 and no reasons when every signal is at its least risky value", () => {
    expect(computeDeadScore(ALL_LEAST_RISKY)).toEqual({ score: 0, reasons: [] });
  });
});

describe("W1 / W2 deprecation (Req 11.10, 11.11, 11.12, 11.22)", () => {
  it("adds 40 for a deprecated package with the exact reason text", () => {
    expect(computeDeadScore(only({ deprecated: known(true) }))).toEqual({
      score: 40,
      reasons: ["Package is deprecated on npm (+40)"],
    });
  });

  it("adds 10 for a deprecated version when the package is known not deprecated", () => {
    expect(
      computeDeadScore(only({ deprecated: known(false), versionDeprecated: known(true) })),
    ).toEqual({ score: 10, reasons: ["Resolved version is deprecated on npm (+10)"] });
  });

  it("gives the version weight 0 when the package is deprecated (40 replaces 10)", () => {
    expect(
      computeDeadScore(only({ deprecated: known(true), versionDeprecated: known(true) })),
    ).toEqual({ score: 40, reasons: ["Package is deprecated on npm (+40)"] });
  });

  it("gives the version weight 0 when package deprecation is unknown", () => {
    expect(computeDeadScore(only({ versionDeprecated: known(true) }))).toEqual({
      score: 0,
      reasons: [],
    });
  });
});

describe("W3 archived (Req 11.13)", () => {
  it("adds 35 with the exact reason text", () => {
    expect(computeDeadScore(only({ archived: known(true) }))).toEqual({
      score: 35,
      reasons: ["Source repository is archived (+35)"],
    });
  });
});

describe("W4 / W5 vulnerability counts (Req 11.14, 11.15)", () => {
  it.each([
    [1, 15, "1 vulnerability with no fixed version (+15)"],
    [2, 30, "2 vulnerabilities with no fixed version (+30)"],
    [3, 30, "3 vulnerabilities with no fixed version (+30)"],
  ])("W4 with %i unfixed -> %i", (n, weight, reason) => {
    expect(computeDeadScore(only({ vulnsNoFix: known(n) }))).toEqual({
      score: weight,
      reasons: [reason],
    });
  });

  it.each([
    [1, 5, "1 vulnerability with a fixed version available (+5)"],
    [2, 10, "2 vulnerabilities with a fixed version available (+10)"],
    [5, 10, "5 vulnerabilities with a fixed version available (+10)"],
  ])("W5 with %i fixable -> %i", (n, weight, reason) => {
    expect(computeDeadScore(only({ vulnsWithFix: known(n) }))).toEqual({
      score: weight,
      reasons: [reason],
    });
  });
});

describe("W6 highest severity (Req 11.16)", () => {
  it.each<[HighestSeverity, number]>([
    ["critical", 10],
    ["high", 6],
    ["moderate", 3],
    ["low", 1],
  ])("%s -> %i with exact reason text", (severity, weight) => {
    expect(computeDeadScore(only({ highestSeverity: known(severity) }))).toEqual({
      score: weight,
      reasons: [`Highest known vulnerability severity is ${severity} (+${weight})`],
    });
  });

  it("none -> 0 with no reason", () => {
    expect(computeDeadScore(only({ highestSeverity: known("none") }))).toEqual({
      score: 0,
      reasons: [],
    });
  });
});

describe("W7 days since publish tiers (Req 11.17)", () => {
  it.each([
    [0, 0],
    [364, 0],
    [365, 10],
    [729, 10],
    [730, 20],
    [1459, 20],
    [1460, 30],
    [100000, 30],
  ])("%i days -> %i", (days, weight) => {
    const result = computeDeadScore(only({ daysSincePublish: known(days) }));
    expect(result.score).toBe(weight);
    expect(result.reasons).toHaveLength(weight > 0 ? 1 : 0);
  });

  it("counts only the highest tier reached", () => {
    expect(computeDeadScore(only({ daysSincePublish: known(2000) })).score).toBe(30);
  });

  it("formats the reason with digit grouping (Req 11.22)", () => {
    expect(computeDeadScore(only({ daysSincePublish: known(2340) }))).toEqual({
      score: 30,
      reasons: ["Last published 2,340 days ago (+30)"],
    });
  });
});

describe("W8 days since push tiers (Req 11.18)", () => {
  it.each([
    [0, 0],
    [364, 0],
    [365, 5],
    [729, 5],
    [730, 10],
    [100000, 10],
  ])("%i days -> %i", (days, weight) => {
    const result = computeDeadScore(only({ daysSincePush: known(days) }));
    expect(result.score).toBe(weight);
    expect(result.reasons).toHaveLength(weight > 0 ? 1 : 0);
  });

  it("uses the exact reason text", () => {
    expect(computeDeadScore(only({ daysSincePush: known(1000) }))).toEqual({
      score: 10,
      reasons: ["Last pushed to the source repository 1,000 days ago (+10)"],
    });
  });
});

describe("W9 weekly downloads (Req 11.19)", () => {
  it("99 downloads -> 5 with the exact reason text", () => {
    expect(computeDeadScore(only({ weeklyDownloads: known(99) }))).toEqual({
      score: 5,
      reasons: ["Only 99 weekly downloads (+5)"],
    });
  });

  it("100 downloads -> 0 with no reason", () => {
    expect(computeDeadScore(only({ weeklyDownloads: known(100) }))).toEqual({
      score: 0,
      reasons: [],
    });
  });

  it("uses singular and zero forms correctly", () => {
    expect(computeDeadScore(only({ weeklyDownloads: known(1) })).reasons).toEqual([
      "Only 1 weekly download (+5)",
    ]);
    expect(computeDeadScore(only({ weeklyDownloads: known(0) })).reasons).toEqual([
      "Only 0 weekly downloads (+5)",
    ]);
  });
});

describe("W10 maintainers (Req 11.20, 11.21)", () => {
  it("0 maintainers -> 6 with the exact reason text", () => {
    expect(computeDeadScore(only({ maintainerCount: known(0) }))).toEqual({
      score: 6,
      reasons: ["No maintainers listed on npm (+6)"],
    });
  });

  it("1 maintainer -> 3 with the exact reason text", () => {
    expect(computeDeadScore(only({ maintainerCount: known(1) }))).toEqual({
      score: 3,
      reasons: ["Only 1 maintainer listed on npm (+3)"],
    });
  });

  it("2 maintainers -> 0 with no reason", () => {
    expect(computeDeadScore(only({ maintainerCount: known(2) }))).toEqual({
      score: 0,
      reasons: [],
    });
  });
});

describe("cap at 100 (Req 11.9, 11.23)", () => {
  it("returns 100 and keeps one reason per contributing signal when the sum exceeds 100", () => {
    const maxed: RiskSignals = {
      deprecated: known(true), // 40
      versionDeprecated: known(true), // 0 (replaced by W1)
      archived: known(true), // 35
      vulnsNoFix: known(2), // 30
      vulnsWithFix: known(2), // 10
      highestSeverity: known("critical"), // 10
      daysSincePublish: known(2340), // 30
      daysSincePush: known(800), // 10
      weeklyDownloads: known(0), // 5
      maintainerCount: known(0), // 6
    };
    const result = computeDeadScore(maxed);
    expect(result.score).toBe(100); // uncapped sum is 176
    expect(result.reasons).toEqual([
      "Package is deprecated on npm (+40)",
      "Source repository is archived (+35)",
      "2 vulnerabilities with no fixed version (+30)",
      "2 vulnerabilities with a fixed version available (+10)",
      "Highest known vulnerability severity is critical (+10)",
      "Last published 2,340 days ago (+30)",
      "Last pushed to the source repository 800 days ago (+10)",
      "Only 0 weekly downloads (+5)",
      "No maintainers listed on npm (+6)",
    ]);
  });

  it("does not cap a sum of exactly 100", () => {
    // 40 + 35 + 15 + 10 = 100
    const result = computeDeadScore(
      only({
        deprecated: known(true),
        archived: known(true),
        vulnsNoFix: known(1),
        daysSincePush: known(730),
      }),
    );
    expect(result.score).toBe(100);
    expect(result.reasons).toHaveLength(4);
  });
});
