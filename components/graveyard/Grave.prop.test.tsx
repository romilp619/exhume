/**
 * Property 8: Grave keeps its accessible contract for every state.
 *
 * jsdom has no layout, so "visible" here means the label is plain text inside the
 * button, not removed from the DOM and not hidden with `aria-hidden`.
 */

import { cleanup, render, within } from "@testing-library/react";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";

import type { GraveState } from "@/lib/revived/types";
import { arbDeathCertificate } from "@/lib/revived/revived.arbitraries";
import type { DeathCertificate } from "@/lib/types";

import { Grave, VERDICT_LABEL } from "./Grave";
import { RESURRECTION_BADGE_TEXT } from "./ResurrectionBadge";

const NUM_RUNS = 100;

afterEach(() => {
  cleanup();
});

/** A certificate paired with a Grave_State consistent with its verdict:
 *  the verdict itself, or `revived` when the verdict is dead or at-risk. */
const arbGraveCase: fc.Arbitrary<{ certificate: DeathCertificate; graveState: GraveState }> =
  arbDeathCertificate.chain((certificate) => {
    const states: GraveState[] =
      certificate.verdict === "dead" || certificate.verdict === "at-risk"
        ? [certificate.verdict, "revived"]
        : [certificate.verdict];
    return fc.constantFrom(...states).map((graveState) => ({ certificate, graveState }));
  });

// Feature: moonlit-graveyard-ui, Property 8: Grave keeps its accessible contract for every state
describe("Property 8: Grave keeps its accessible contract for every state", () => {
  /**
   * **Validates: Requirements 1.5, 7.7, 7.8, 13.3**
   */
  it("renders one named button with verdict and state attributes, a text label, and only decorative svgs", () => {
    fc.assert(
      fc.property(arbGraveCase, ({ certificate, graveState }) => {
        const { container, unmount } = render(
          <Grave certificate={certificate} graveState={graveState} onSelect={() => {}} />,
        );
        try {
          const { name, verdict } = certificate;
          const revived = graveState === "revived";

          // A single button.
          const buttons = within(container).getAllByRole("button");
          expect(buttons).toHaveLength(1);
          const button = buttons[0];

          // Verdict attribute and accessible name.
          expect(button.getAttribute("data-verdict")).toBe(verdict);
          expect(button.getAttribute("aria-label")).toBe(
            revived ? `${name} Revived` : `${name}, ${VERDICT_LABEL[verdict]}`,
          );

          // Grave_State attribute only on revived Graves.
          expect(button.getAttribute("data-grave-state")).toBe(revived ? "revived" : null);
          if (!revived) {
            expect(container.querySelector("[data-grave-state]")).toBeNull();
          }

          // Resurrection badge only on revived Graves.
          expect(button.textContent?.includes(RESURRECTION_BADGE_TEXT)).toBe(revived);

          // Plain-text label for the state, not hidden from assistive technology.
          const label = revived ? "Revived" : VERDICT_LABEL[verdict];
          const labelNodes = within(button).queryAllByText(label);
          expect(labelNodes.length).toBeGreaterThanOrEqual(1);
          expect(labelNodes.some((node) => node.closest('[aria-hidden="true"]') === null)).toBe(
            true,
          );

          // Every svg is decorative, and the Grave has a visual for its state.
          const svgs = Array.from(button.querySelectorAll("svg"));
          expect(svgs.length).toBeGreaterThanOrEqual(1);
          for (const svg of svgs) {
            expect(svg.getAttribute("aria-hidden")).toBe("true");
          }
          const visuals = button.querySelectorAll("svg[data-visual]");
          expect(visuals).toHaveLength(1);
          expect(visuals[0].getAttribute("data-visual")).toBe(graveState);
        } finally {
          unmount();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000);
});
