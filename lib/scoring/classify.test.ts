import { describe, expect, it } from "vitest";
import { classify, STALE_PUBLISH_THRESHOLD_DAYS } from "./classify";
import type { Known, RiskSignals } from "../types";

const known = <T>(value: T): Known<T> => ({ known: true, value });

/** Signals with nothing wrong: every flag false, no vulnerabilities, fresh package. */
function cleanSignals(overrides: Partial<RiskSignals> = {}): RiskSignals {
  return {
    deprecated: known(false),
    versionDeprecated: known(false),
    archived: known(false),
    vulnsNoFix: known(0),
    vulnsWithFix: known(0),
    highestSeverity: { known: false },
    daysSincePublish: known(10),
    daysSincePush: known(10),
    weeklyDownloads: known(1_000_000),
    maintainerCount: known(3),
    ...overrides,
  };
}

describe("classify score boundaries (Req 12.2, 12.4)", () => {
  it("returns healthy at score 29 with no other signals", () => {
    expect(classify(cleanSignals(), 29).verdict).toBe("healthy");
  });

  it("returns at-risk at score 30", () => {
    expect(classify(cleanSignals(), 30).verdict).toBe("at-risk");
  });

  it("returns at-risk at score 69", () => {
    expect(classify(cleanSignals(), 69).verdict).toBe("at-risk");
  });

  it("returns dead at score 70", () => {
    expect(classify(cleanSignals(), 70).verdict).toBe("dead");
  });

  it("returns dead at score 100", () => {
    expect(classify(cleanSignals(), 100).verdict).toBe("dead");
  });

  it("returns healthy at score 0", () => {
    expect(classify(cleanSignals(), 0).verdict).toBe("healthy");
  });
});

describe("classify unfixed vulnerability and stale publish (Req 12.3, 12.4)", () => {
  it("uses a 730 day threshold", () => {
    expect(STALE_PUBLISH_THRESHOLD_DAYS).toBe(730);
  });

  it("is at-risk at 729 days with an unfixed vulnerability", () => {
    const signals = cleanSignals({ vulnsNoFix: known(1), daysSincePublish: known(729) });
    expect(classify(signals, 0).verdict).toBe("at-risk");
  });

  it("is dead at 730 days with an unfixed vulnerability", () => {
    const signals = cleanSignals({ vulnsNoFix: known(1), daysSincePublish: known(730) });
    expect(classify(signals, 0).verdict).toBe("dead");
  });

  it("is at-risk, not dead, at 730 days when the vulnerability has a fix", () => {
    const signals = cleanSignals({ vulnsWithFix: known(2), daysSincePublish: known(5000) });
    expect(classify(signals, 0).verdict).toBe("at-risk");
  });

  it("is healthy at 730 days with no vulnerabilities", () => {
    const signals = cleanSignals({ daysSincePublish: known(730) });
    expect(classify(signals, 0).verdict).toBe("healthy");
  });

  it("is at-risk, not dead, when days since publish is unknown (Req 12.6)", () => {
    const signals = cleanSignals({ vulnsNoFix: known(1), daysSincePublish: { known: false } });
    expect(classify(signals, 0).verdict).toBe("at-risk");
  });

  it("is healthy when the vulnerability count is unknown (Req 12.6)", () => {
    const signals = cleanSignals({
      vulnsNoFix: { known: false },
      vulnsWithFix: { known: false },
      daysSincePublish: known(5000),
    });
    expect(classify(signals, 0).verdict).toBe("healthy");
  });
});

describe("classify dead by deprecation or archive (Req 12.2)", () => {
  it("is dead when the package is deprecated", () => {
    const result = classify(cleanSignals({ deprecated: known(true) }), 0);
    expect(result.verdict).toBe("dead");
  });

  it("is dead when the repository is archived", () => {
    const result = classify(cleanSignals({ archived: known(true) }), 0);
    expect(result.verdict).toBe("dead");
  });

  it("does not treat unknown deprecated or archived as dead (Req 12.6)", () => {
    const signals = cleanSignals({ deprecated: { known: false }, archived: { known: false } });
    expect(classify(signals, 0).verdict).toBe("healthy");
  });
});

describe("classify version-only deprecation (Req 12.4, 12.9, 12.10)", () => {
  const versionOnly = (): RiskSignals => cleanSignals({ versionDeprecated: known(true) });

  it("is at-risk when only the resolved version is deprecated", () => {
    expect(classify(versionOnly(), 0, "2.5.0").verdict).toBe("at-risk");
  });

  it("states the exact upgrade reason with the latest version", () => {
    expect(classify(versionOnly(), 0, "2.5.0").reason).toBe(
      "This version is deprecated, upgrade to 2.5.0",
    );
  });

  it("states the fallback upgrade reason when latestVersion is omitted", () => {
    expect(classify(versionOnly(), 0).reason).toBe(
      "This version is deprecated, upgrade to the latest version",
    );
  });

  it("states the fallback upgrade reason when latestVersion is null or empty", () => {
    const fallback = "This version is deprecated, upgrade to the latest version";
    expect(classify(versionOnly(), 0, null).reason).toBe(fallback);
    expect(classify(versionOnly(), 0, "").reason).toBe(fallback);
  });

  it("gives the same verdict with and without latestVersion", () => {
    expect(classify(versionOnly(), 0, "2.5.0").verdict).toBe(classify(versionOnly(), 0).verdict);
  });

  it("is not at-risk through this condition when Package_Deprecated is unknown (Req 12.6)", () => {
    const signals = cleanSignals({ versionDeprecated: known(true), deprecated: { known: false } });
    const result = classify(signals, 0, "2.5.0");
    expect(result.verdict).toBe("healthy");
  });

  it("is dead when archived and version-only deprecated", () => {
    const signals = cleanSignals({ versionDeprecated: known(true), archived: known(true) });
    const result = classify(signals, 0, "2.5.0");
    expect(result.verdict).toBe("dead");
    expect(result.reason).not.toContain("upgrade to");
  });

  it("is dead when version-only deprecated and score is 70", () => {
    const result = classify(versionOnly(), 70, "2.5.0");
    expect(result.verdict).toBe("dead");
    expect(result.reason).not.toContain("upgrade to");
  });

  it("is dead when version-only deprecated with an unfixed vulnerability at 730 days", () => {
    const signals = cleanSignals({
      versionDeprecated: known(true),
      vulnsNoFix: known(1),
      daysSincePublish: known(730),
    });
    expect(classify(signals, 0, "2.5.0").verdict).toBe("dead");
  });

  it("keeps the upgrade reason at 29 and 69 when version-only deprecated", () => {
    expect(classify(versionOnly(), 29, "2.5.0").reason).toBe(
      "This version is deprecated, upgrade to 2.5.0",
    );
    expect(classify(versionOnly(), 69, "2.5.0").verdict).toBe("at-risk");
  });
});

describe("classify reasons (Req 12.8)", () => {
  it("returns a non-empty reason for every verdict", () => {
    const cases: Array<[RiskSignals, number]> = [
      [cleanSignals(), 0],
      [cleanSignals(), 30],
      [cleanSignals({ vulnsWithFix: known(1) }), 0],
      [cleanSignals({ deprecated: known(true) }), 0],
      [cleanSignals({ archived: known(true) }), 0],
      [cleanSignals(), 70],
    ];
    for (const [signals, score] of cases) {
      expect(classify(signals, score).reason.length).toBeGreaterThan(0);
    }
  });

  it("names the condition that produced the dead verdict", () => {
    expect(classify(cleanSignals({ deprecated: known(true) }), 0).reason).toMatch(/deprecated/i);
    expect(classify(cleanSignals({ archived: known(true) }), 0).reason).toMatch(/archived/i);
    expect(classify(cleanSignals(), 85).reason).toContain("85");
  });
});
