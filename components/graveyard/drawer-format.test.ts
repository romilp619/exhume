import { describe, expect, it } from "vitest";
import type { DeathCertificate, SourceName, SourceStatus } from "@/lib/types";
import { unknownReasons } from "./drawer-format";

const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";
const TIMEOUT_REASON =
  "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed";
const DEPENDENT_ITEM =
  "Vulnerability, archive and maintenance checks depend on the npm result, so they could not run";

function makeCertificate(
  sources: Record<SourceName, SourceStatus>,
  overrides: Partial<DeathCertificate> = {},
): DeathCertificate {
  return {
    name: "next",
    kinds: ["runtime"],
    specifiers: { runtime: "^14.0.0" },
    resolvedVersion: null,
    latestVersion: null,
    lastPublish: null,
    lastPushDate: null,
    vulnerabilities: [],
    packageDeprecated: false,
    packageDeprecationMessage: null,
    versionDeprecated: false,
    versionDeprecationMessage: null,
    archived: false,
    weeklyDownloads: null,
    maintainerCount: null,
    deadScore: 0,
    scoreReasons: [],
    unknownSignals: [],
    verdict: "unknown",
    verdictReason: TIMEOUT_REASON,
    sources,
    ...overrides,
  };
}

describe("unknownReasons", () => {
  it.each(["timeout", "rate_limited", "error"] as const)(
    "adds the dependent-checks item when npm is %s and OSV and GitHub failed",
    (npm) => {
      const certificate = makeCertificate({
        npm,
        downloads: "ok",
        osv: "error",
        github: "timeout",
      });
      expect(unknownReasons(certificate)).toEqual([certificate.verdictReason, DEPENDENT_ITEM]);
    },
  );

  it("omits the dependent-checks item when OSV and GitHub both returned data", () => {
    const certificate = makeCertificate({
      npm: "timeout",
      downloads: "ok",
      osv: "ok",
      github: "ok",
    });
    expect(unknownReasons(certificate)).toEqual([TIMEOUT_REASON]);
  });

  it("omits the dependent-checks item when only one of OSV and GitHub failed", () => {
    const certificate = makeCertificate({
      npm: "error",
      downloads: "ok",
      osv: "ok",
      github: "error",
    });
    expect(unknownReasons(certificate)).toEqual([certificate.verdictReason]);
  });

  it("appends the score reasons after the verdict reason and the dependent item", () => {
    const certificate = makeCertificate(
      { npm: "timeout", downloads: "ok", osv: "error", github: "error" },
      { scoreReasons: ["Low weekly downloads"] },
    );
    expect(unknownReasons(certificate)).toEqual([
      TIMEOUT_REASON,
      DEPENDENT_ITEM,
      "Low weekly downloads",
    ]);
  });

  it("returns only the exact not_found reason for npm not_found with OSV and GitHub not applicable", () => {
    const certificate = makeCertificate(
      {
        npm: "not_found",
        downloads: "not_applicable",
        osv: "not_applicable",
        github: "not_applicable",
      },
      { verdictReason: NOT_FOUND_REASON },
    );
    const reasons = unknownReasons(certificate);
    expect(reasons).toEqual([NOT_FOUND_REASON]);
    expect(reasons.join(" ")).not.toContain("depend on the npm result");
  });

  it("keeps score reasons for not_found without adding the dependent item", () => {
    const certificate = makeCertificate(
      {
        npm: "not_found",
        downloads: "not_applicable",
        osv: "not_applicable",
        github: "not_applicable",
      },
      { verdictReason: NOT_FOUND_REASON, scoreReasons: ["extra"] },
    );
    expect(unknownReasons(certificate)).toEqual([NOT_FOUND_REASON, "extra"]);
  });
});
