import { describe, expect, it } from "vitest";
import type {
  CollectedData,
  Fetched,
  GithubRepo,
  NpmMetadata,
  Severity,
  VulnerabilityRecord,
} from "../types";
import { deriveDeprecation, extractSignals } from "./signals";

const SCAN_TIME = new Date("2025-01-31T12:00:00.000Z");

function npmMetadata(overrides: Partial<NpmMetadata> = {}): NpmMetadata {
  return {
    lastPublish: "2025-01-01T12:00:00.000Z",
    publishTimes: {},
    versions: ["1.0.0", "2.0.0"],
    distTags: { latest: "2.0.0" },
    latestVersion: "2.0.0",
    maintainerCount: 3,
    deprecationByVersion: {
      "1.0.0": { deprecated: false, message: null },
      "2.0.0": { deprecated: false, message: null },
    },
    repoRef: null,
    ...overrides,
  };
}

function vuln(severity: Severity, fixedVersion: string | null, id = "GHSA-x"): VulnerabilityRecord {
  return { id, severity, summary: "s", fixedVersion };
}

function github(overrides: Partial<GithubRepo> = {}): GithubRepo {
  return {
    archived: false,
    pushedAt: "2025-01-30T12:00:00.000Z",
    fullName: "o/r",
    ...overrides,
  };
}

function collected(overrides: Partial<CollectedData> = {}): CollectedData {
  return {
    resolvedVersion: "1.0.0",
    npm: { status: "ok", data: npmMetadata() },
    downloads: { status: "ok", data: 1234 },
    osv: { status: "ok", data: [] },
    github: { status: "ok", data: github() },
    ...overrides,
  };
}

const ok = <T>(data: T): Fetched<T> => ({ status: "ok", data });

describe("extractSignals day counts", () => {
  it("measures whole days from the injected Scan_Time", () => {
    const signals = extractSignals(
      collected({
        npm: ok(npmMetadata({ lastPublish: "2025-01-01T12:00:00.000Z" })),
        github: ok(github({ pushedAt: "2025-01-30T12:00:00.000Z" })),
      }),
      SCAN_TIME,
    );
    expect(signals.daysSincePublish).toEqual({ known: true, value: 30 });
    expect(signals.daysSincePush).toEqual({ known: true, value: 1 });
  });

  it("floors partial days", () => {
    const signals = extractSignals(
      collected({ npm: ok(npmMetadata({ lastPublish: "2025-01-01T12:00:01.000Z" })) }),
      SCAN_TIME,
    );
    expect(signals.daysSincePublish).toEqual({ known: true, value: 29 });
  });

  it("gives 0 days when the timestamp equals Scan_Time", () => {
    const signals = extractSignals(
      collected({ github: ok(github({ pushedAt: SCAN_TIME.toISOString() })) }),
      SCAN_TIME,
    );
    expect(signals.daysSincePush).toEqual({ known: true, value: 0 });
  });

  it("clamps a timestamp after Scan_Time to 0 days", () => {
    const signals = extractSignals(
      collected({ github: ok(github({ pushedAt: "2030-01-01T00:00:00.000Z" })) }),
      SCAN_TIME,
    );
    expect(signals.daysSincePush).toEqual({ known: true, value: 0 });
  });

  it("changes with the injected Scan_Time and ignores the real clock", () => {
    const data = collected();
    const later = new Date(SCAN_TIME.getTime() + 10 * 86_400_000);
    expect(extractSignals(data, later).daysSincePublish).toEqual({ known: true, value: 40 });
    expect(extractSignals(data, SCAN_TIME).daysSincePublish).toEqual({ known: true, value: 30 });
  });

  it("is unknown when lastPublish is null or unparseable", () => {
    const nullPublish = extractSignals(
      collected({ npm: ok(npmMetadata({ lastPublish: null })) }),
      SCAN_TIME,
    );
    expect(nullPublish.daysSincePublish).toEqual({ known: false });

    const badPublish = extractSignals(
      collected({ npm: ok(npmMetadata({ lastPublish: "not-a-date" })) }),
      SCAN_TIME,
    );
    expect(badPublish.daysSincePublish).toEqual({ known: false });

    const badPush = extractSignals(
      collected({ github: ok(github({ pushedAt: "garbage" })) }),
      SCAN_TIME,
    );
    expect(badPush.daysSincePush).toEqual({ known: false });
  });

  it("is unknown when Scan_Time is an invalid date", () => {
    const signals = extractSignals(collected(), new Date(Number.NaN));
    expect(signals.daysSincePublish).toEqual({ known: false });
    expect(signals.daysSincePush).toEqual({ known: false });
  });
});

describe("extractSignals Highest_Known_Severity", () => {
  const severityOf = (severities: Severity[]) =>
    extractSignals(
      collected({ osv: ok(severities.map((s, i) => vuln(s, null, `GHSA-${i}`))) }),
      SCAN_TIME,
    ).highestSeverity;

  it("is none (known) when there are no advisories", () => {
    expect(severityOf([])).toEqual({ known: true, value: "none" });
  });

  it("is none (known) when every advisory is unknown", () => {
    expect(severityOf(["unknown", "unknown"])).toEqual({ known: true, value: "none" });
  });

  it("ignores unknown advisories alongside a known one", () => {
    expect(severityOf(["unknown", "low", "unknown"])).toEqual({ known: true, value: "low" });
  });

  it("returns the most severe known level in a mixed set", () => {
    expect(severityOf(["unknown", "moderate", "unknown", "high", "low"])).toEqual({
      known: true,
      value: "high",
    });
    expect(severityOf(["low", "critical", "unknown", "high"])).toEqual({
      known: true,
      value: "critical",
    });
  });

  it("counts vulnerabilities with and without a fixed version", () => {
    const signals = extractSignals(
      collected({
        osv: ok([vuln("unknown", null, "a"), vuln("high", "1.2.3", "b"), vuln("low", null, "c")]),
      }),
      SCAN_TIME,
    );
    expect(signals.vulnsNoFix).toEqual({ known: true, value: 2 });
    expect(signals.vulnsWithFix).toEqual({ known: true, value: 1 });
  });
});

describe("deprecation signals (Req 7.12, 7.13)", () => {
  it("Package_Deprecated is unknown when there is no latest dist-tag", () => {
    const signals = extractSignals(
      collected({ npm: ok(npmMetadata({ distTags: {}, latestVersion: null })) }),
      SCAN_TIME,
    );
    expect(signals.deprecated).toEqual({ known: false });
  });

  it("Package_Deprecated is unknown when latest names a version absent from the metadata", () => {
    const signals = extractSignals(
      collected({ npm: ok(npmMetadata({ distTags: { latest: "9.9.9" }, latestVersion: null })) }),
      SCAN_TIME,
    );
    expect(signals.deprecated).toEqual({ known: false });
  });

  it("Version_Deprecated stays known when only latest is missing", () => {
    const signals = extractSignals(
      collected({
        resolvedVersion: "1.0.0",
        npm: ok(npmMetadata({ distTags: {}, latestVersion: null })),
      }),
      SCAN_TIME,
    );
    expect(signals.versionDeprecated).toEqual({ known: true, value: false });
  });

  it("Version_Deprecated is unknown when there is no Resolved_Version", () => {
    const signals = extractSignals(collected({ resolvedVersion: null }), SCAN_TIME);
    expect(signals.versionDeprecated).toEqual({ known: false });
    expect(signals.deprecated).toEqual({ known: true, value: false });
  });

  it("reads each flag from its own version document", () => {
    const metadata = npmMetadata({
      deprecationByVersion: {
        "1.0.0": { deprecated: true, message: "old" },
        "2.0.0": { deprecated: false, message: null },
      },
    });
    const signals = extractSignals(
      collected({ resolvedVersion: "1.0.0", npm: ok(metadata) }),
      SCAN_TIME,
    );
    expect(signals.deprecated).toEqual({ known: true, value: false });
    expect(signals.versionDeprecated).toEqual({ known: true, value: true });
  });

  it("is true for Package_Deprecated when the latest version is deprecated", () => {
    const metadata = npmMetadata({
      deprecationByVersion: { "2.0.0": { deprecated: true, message: "dead" } },
    });
    expect(deriveDeprecation(metadata, "2.0.0")).toEqual({
      deprecated: { known: true, value: true },
      versionDeprecated: { known: true, value: true },
    });
  });

  it("treats a latest version listed only in versions[] as known and not deprecated", () => {
    const metadata = npmMetadata({
      versions: ["2.0.0"],
      deprecationByVersion: {},
    });
    expect(deriveDeprecation(metadata, null)).toEqual({
      deprecated: { known: true, value: false },
      versionDeprecated: { known: false },
    });
  });

  it("does not read inherited keys such as __proto__ or constructor as a version", () => {
    const metadata = npmMetadata({ distTags: { latest: "constructor" }, latestVersion: null });
    expect(deriveDeprecation(metadata, "toString").deprecated).toEqual({ known: false });
  });
});

describe("failed sources yield unknown signals (Req 11.7)", () => {
  const failures = ["not_found", "rate_limited", "timeout", "error", "not_applicable"] as const;

  for (const status of failures) {
    it(`npm ${status}: npm-derived signals are unknown, others unaffected`, () => {
      const signals = extractSignals(collected({ npm: { status } }), SCAN_TIME);
      expect(signals.deprecated).toEqual({ known: false });
      expect(signals.versionDeprecated).toEqual({ known: false });
      expect(signals.daysSincePublish).toEqual({ known: false });
      expect(signals.maintainerCount).toEqual({ known: false });
      expect(signals.weeklyDownloads.known).toBe(true);
      expect(signals.vulnsNoFix.known).toBe(true);
      expect(signals.archived.known).toBe(true);
    });

    it(`downloads ${status}: weeklyDownloads is unknown, others unaffected`, () => {
      const signals = extractSignals(collected({ downloads: { status } }), SCAN_TIME);
      expect(signals.weeklyDownloads).toEqual({ known: false });
      expect(signals.daysSincePublish.known).toBe(true);
      expect(signals.maintainerCount.known).toBe(true);
    });

    it(`osv ${status}: vulnerability signals are unknown, others unaffected`, () => {
      const signals = extractSignals(collected({ osv: { status } }), SCAN_TIME);
      expect(signals.vulnsNoFix).toEqual({ known: false });
      expect(signals.vulnsWithFix).toEqual({ known: false });
      expect(signals.highestSeverity).toEqual({ known: false });
      expect(signals.deprecated.known).toBe(true);
      expect(signals.archived.known).toBe(true);
    });

    it(`github ${status}: archived and daysSincePush are unknown, others unaffected`, () => {
      const signals = extractSignals(collected({ github: { status } }), SCAN_TIME);
      expect(signals.archived).toEqual({ known: false });
      expect(signals.daysSincePush).toEqual({ known: false });
      expect(signals.daysSincePublish.known).toBe(true);
      expect(signals.vulnsWithFix.known).toBe(true);
    });
  }

  it("makes every signal unknown when all sources timed out", () => {
    const signals = extractSignals(
      {
        resolvedVersion: "1.0.0",
        npm: { status: "timeout" },
        downloads: { status: "timeout" },
        osv: { status: "timeout" },
        github: { status: "timeout" },
      },
      SCAN_TIME,
    );
    for (const value of Object.values(signals)) {
      expect(value).toEqual({ known: false });
    }
  });

  it("keeps maintainerCount unknown when npm is ok but reports no maintainer count", () => {
    const signals = extractSignals(
      collected({ npm: ok(npmMetadata({ maintainerCount: null })) }),
      SCAN_TIME,
    );
    expect(signals.maintainerCount).toEqual({ known: false });
  });

  it("keeps a zero maintainer count and zero downloads as known values", () => {
    const signals = extractSignals(
      collected({
        npm: ok(npmMetadata({ maintainerCount: 0 })),
        downloads: ok(0),
      }),
      SCAN_TIME,
    );
    expect(signals.maintainerCount).toEqual({ known: true, value: 0 });
    expect(signals.weeklyDownloads).toEqual({ known: true, value: 0 });
  });
});
