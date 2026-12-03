import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { GraveSummaryTotals } from "@/lib/revived/summary";
import { SummaryBar } from "./SummaryBar";

afterEach(() => {
  cleanup();
});

function makeSummary(overrides: Partial<GraveSummaryTotals> = {}): GraveSummaryTotals {
  return {
    totalDependencies: 10,
    dead: 2,
    atRisk: 3,
    unknown: 0,
    healthy: 4,
    revived: 1,
    unscanned: 0,
    vulnerabilityTotal: 5,
    vulnerabilityTotalIsMinimum: false,
    ...overrides,
  };
}

/** The value (dd) that belongs to a stat label (dt). */
function valueOf(label: string): string | null {
  const term = screen.getByText(label);
  const value = term.nextElementSibling;
  return value instanceof HTMLElement ? value.textContent : null;
}

describe("SummaryBar", () => {
  it("does not show the Unknown stat when the unknown count is 0", () => {
    render(<SummaryBar summary={makeSummary({ unknown: 0 })} />);
    expect(screen.queryByText("Unknown (data unavailable)")).toBeNull();
  });

  it("shows the Unknown stat as its own dt/dd pair with the count when above 0", () => {
    render(<SummaryBar summary={makeSummary({ unknown: 3 })} />);
    const term = screen.getByText("Unknown (data unavailable)");
    expect(term.tagName).toBe("DT");
    expect(term.nextElementSibling?.tagName).toBe("DD");
    expect(valueOf("Unknown (data unavailable)")).toBe("3");
  });

  it("does not fold unknown into the other counts", () => {
    render(<SummaryBar summary={makeSummary({ unknown: 7 })} />);
    expect(valueOf("Dependencies")).toBe("10");
    expect(valueOf("Dead")).toBe("2");
    expect(valueOf("At risk")).toBe("3");
    expect(valueOf("Revived")).toBe("1");
    expect(valueOf("Vulnerabilities")).toBe("5 vulnerabilities");
  });

  it("keeps the Unscanned stat conditional on its own count", () => {
    const { rerender } = render(<SummaryBar summary={makeSummary({ unknown: 1 })} />);
    expect(screen.queryByText("Unscanned")).toBeNull();
    rerender(<SummaryBar summary={makeSummary({ unknown: 1, unscanned: 2 })} />);
    expect(valueOf("Unscanned")).toBe("2");
  });
});
