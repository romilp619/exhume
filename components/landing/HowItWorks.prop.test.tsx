/**
 * Property 4 (render part): the Prove step of HowItWorks shows every string of
 * the Prove example view, and "no CVEs fixed" exactly when `cveIds` is empty.
 *
 * **Validates: Requirements 4.5, 4.7, 4.9**
 */

import { cleanup, render } from "@testing-library/react";
import * as fc from "fast-check";
import { afterEach, describe, it } from "vitest";

import { CREW_ORDER } from "@/lib/revived/types";
import { describeProveExample, NO_CVES_FIXED_TEXT } from "@/lib/revived/prove-example";
import { arbRevivalEntry } from "@/lib/revived/revived.arbitraries";

import { HowItWorks } from "./HowItWorks";

afterEach(() => {
  cleanup();
});

describe("HowItWorks renders the Prove example view", () => {
  // Feature: moonlit-graveyard-ui, Property 4: Prove example view carries the entry's data
  it("shows every view string, and 'no CVEs fixed' exactly when cveIds is empty", () => {
    fc.assert(
      fc.property(arbRevivalEntry, (entry) => {
        const view = describeProveExample(entry);
        const { container } = render(<HowItWorks example={view} crew={CREW_ORDER} />);
        try {
          const line = container.querySelector("[data-prove-example]");
          if (line === null) throw new Error("Prove example line is missing");
          const text = line.textContent ?? "";

          const expected = [view.packageName, view.originalVersion, view.properties, view.totalInputs, ...view.cveIds];
          for (const s of expected) {
            if (!text.includes(s)) throw new Error(`"${s}" missing from "${text}"`);
          }

          const showsNoCves = text.includes(NO_CVES_FIXED_TEXT);
          if (showsNoCves !== (view.cveIds.length === 0)) {
            throw new Error(`"${NO_CVES_FIXED_TEXT}" shown=${showsNoCves} with ${view.cveIds.length} CVE ids: "${text}"`);
          }
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  }, 30_000);
});
