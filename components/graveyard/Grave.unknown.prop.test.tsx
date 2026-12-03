/**
 * Property 8: every verdict has a plain-text label and a reason on screen.
 *
 * **Validates: Requirements 2.7**
 */

import { cleanup, render, screen } from "@testing-library/react";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import { VERDICTS, type DeathCertificate, type Verdict } from "@/lib/types";

import { Grave, VERDICT_LABEL } from "./Grave";

afterEach(() => {
  cleanup();
});

// Lower-case words only, so a name or reason can never spell a capitalised label by accident.
const arbWords = fc
  .array(fc.stringMatching(/^[a-z]{1,8}$/), { minLength: 1, maxLength: 5 })
  .map((words) => words.join(" "));
const arbName = fc.stringMatching(/^[a-z][a-z0-9-]{0,12}$/);

function certificate(name: string, verdict: Verdict, reason: string): DeathCertificate {
  return {
    name,
    kinds: ["runtime"],
    specifiers: { runtime: "^1.0.0" },
    resolvedVersion: verdict === "unknown" ? null : "1.0.0",
    latestVersion: null,
    lastPublish: null,
    lastPushDate: null,
    vulnerabilities: [],
    packageDeprecated: null,
    packageDeprecationMessage: null,
    versionDeprecated: null,
    versionDeprecationMessage: null,
    archived: null,
    weeklyDownloads: null,
    maintainerCount: null,
    deadScore: 0,
    scoreReasons: verdict === "unknown" ? [] : [reason],
    unknownSignals: [],
    verdict,
    verdictReason: reason,
    sources:
      verdict === "unknown"
        ? { npm: "timeout", downloads: "ok", osv: "timeout", github: "timeout" }
        : { npm: "ok", downloads: "ok", osv: "ok", github: "ok" },
  };
}

describe("Property 8: Grave shows a label and a reason for every verdict", () => {
  it("names the verdict in the accessible name, shows a reason, and says Healthy only for healthy", () => {
    fc.assert(
      fc.property(fc.constantFrom(...VERDICTS), arbName, arbWords, (verdict, name, reason) => {
        const { unmount } = render(
          <Grave certificate={certificate(name, verdict, reason)} onSelect={() => {}} />,
        );
        try {
          const button = screen.getByRole("button");
          const label = VERDICT_LABEL[verdict];
          expect(button.getAttribute("aria-label")?.endsWith(label)).toBe(true);
          expect(button.textContent).toContain(label);
          expect(button.textContent).toContain(reason);
          expect(button.textContent?.includes("Healthy")).toBe(verdict === "healthy");
        } finally {
          unmount();
        }
      }),
      { numRuns: 25 },
    );
  }, 30_000);
});
