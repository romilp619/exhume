import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import type { GraveSummaryTotals } from "@/lib/revived/summary";
import { SummaryBar, formatVulnerabilityTotal } from "./SummaryBar";

afterEach(() => {
  cleanup();
});

const count = fc.integer({ min: 0, max: 1_000_000 });

// Counts that are 0 about a third of the time, so both sides of each `> 0` check are covered.
const maybeZero = fc.oneof(fc.constant(0), count);

const summaryArb: fc.Arbitrary<GraveSummaryTotals> = fc.record({
  totalDependencies: count,
  dead: count,
  atRisk: count,
  unknown: maybeZero,
  healthy: count,
  revived: count,
  unscanned: maybeZero,
  vulnerabilityTotal: count,
  vulnerabilityTotalIsMinimum: fc.boolean(),
});

/** The dt/dd pairs of a definition list, as [label, value] in document order. */
function pairsOf(list: Element): [string, string][] {
  return Array.from(list.querySelectorAll("dt")).map((dt) => {
    const dd = dt.nextElementSibling;
    expect(dd?.tagName).toBe("DD");
    return [dt.textContent ?? "", dd?.textContent ?? ""];
  });
}

describe("SummaryBar properties", () => {
  // Feature: moonlit-graveyard-ui, Property 9: Summary_Bar renders main stats and conditional chips
  // **Validates: Requirements 6.3, 6.4, 6.7**
  it("renders the five main stats in order and the Unknown and Unscanned chips only above 0", () => {
    fc.assert(
      fc.property(summaryArb, (summary) => {
        const { container, unmount } = render(<SummaryBar summary={summary} />);
        try {
          const main = container.querySelector('dl[data-summary="main"]');
          expect(main).not.toBeNull();
          expect(pairsOf(main as Element)).toEqual([
            ["Dependencies", String(summary.totalDependencies)],
            ["Dead", String(summary.dead)],
            ["At risk", String(summary.atRisk)],
            ["Revived", String(summary.revived)],
            [
              "Vulnerabilities",
              formatVulnerabilityTotal(
                summary.vulnerabilityTotal,
                summary.vulnerabilityTotalIsMinimum,
              ),
            ],
          ]);

          const expectedChips: [string, string][] = [];
          if (summary.unknown > 0) {
            expectedChips.push(["Unknown (data unavailable)", String(summary.unknown)]);
          }
          if (summary.unscanned > 0) {
            expectedChips.push(["Unscanned", String(summary.unscanned)]);
          }

          const secondary = container.querySelector('[data-summary="secondary"]');
          if (expectedChips.length === 0) {
            expect(secondary).toBeNull();
          } else {
            expect(secondary).not.toBeNull();
            expect(main?.contains(secondary)).toBe(false);
            expect(pairsOf(secondary as Element)).toEqual(expectedChips);
          }

          // The value is a bare number, with a trailing "+" exactly when the total is a minimum.
          const vulnerabilityValue = pairsOf(main as Element)[4]?.[1] ?? "";
          expect(vulnerabilityValue).toMatch(/^\d+\+?$/);
          expect(vulnerabilityValue.endsWith("+")).toBe(summary.vulnerabilityTotalIsMinimum);
        } finally {
          unmount();
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  }, 30_000);
});
