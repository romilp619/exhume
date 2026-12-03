import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { GraveSummaryTotals } from "@/lib/revived/summary";
import { SummaryBar, VULNERABILITY_MINIMUM_NOTE } from "./SummaryBar";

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
    expect(term.closest('[data-summary="secondary"]')).not.toBeNull();
    expect(term.closest('[data-summary="main"]')).toBeNull();
  });

  it("does not fold unknown into the other counts", () => {
    render(<SummaryBar summary={makeSummary({ unknown: 7 })} />);
    expect(valueOf("Dependencies")).toBe("10");
    expect(valueOf("Dead")).toBe("2");
    expect(valueOf("At risk")).toBe("3");
    expect(valueOf("Revived")).toBe("1");
    expect(valueOf("Vulnerabilities")).toBe("5");
  });

  it("shows the vulnerability total as a bare number, like the other stats", () => {
    const { container } = render(
      <SummaryBar summary={makeSummary({ vulnerabilityTotal: 38 })} />,
    );
    expect(valueOf("Vulnerabilities")).toBe("38");
    const value = screen.getByText("Vulnerabilities").nextElementSibling;
    expect(value?.classList.contains("whitespace-nowrap")).toBe(true);
    expect(container.querySelectorAll("dd")).toHaveLength(5);
  });

  it("shows 1 and 0 as bare numbers", () => {
    const { rerender } = render(<SummaryBar summary={makeSummary({ vulnerabilityTotal: 1 })} />);
    expect(valueOf("Vulnerabilities")).toBe("1");
    rerender(<SummaryBar summary={makeSummary({ vulnerabilityTotal: 0 })} />);
    expect(valueOf("Vulnerabilities")).toBe("0");
  });

  it("marks a minimum total with a plus sign and a plain-text note (Req 16.5)", () => {
    const { container } = render(
      <SummaryBar summary={makeSummary({ vulnerabilityTotal: 3, vulnerabilityTotalIsMinimum: true })} />,
    );
    expect(valueOf("Vulnerabilities")).toBe("3+");
    expect(screen.getByText(VULNERABILITY_MINIMUM_NOTE)).toBeVisible();
    expect(container.querySelectorAll("dd")).toHaveLength(6);
  });

  it("shows no minimum note for an exact total", () => {
    render(<SummaryBar summary={makeSummary({ vulnerabilityTotal: 3 })} />);
    expect(screen.queryByText(VULNERABILITY_MINIMUM_NOTE)).toBeNull();
  });

  it("keeps the Unscanned stat conditional on its own count", () => {
    const { rerender } = render(<SummaryBar summary={makeSummary({ unknown: 1 })} />);
    expect(screen.queryByText("Unscanned")).toBeNull();
    rerender(<SummaryBar summary={makeSummary({ unknown: 1, unscanned: 2 })} />);
    const term = screen.getByText("Unscanned");
    expect(term.tagName).toBe("DT");
    expect(term.nextElementSibling?.tagName).toBe("DD");
    expect(valueOf("Unscanned")).toBe("2");
    expect(term.closest('[data-summary="secondary"]')).not.toBeNull();
    expect(term.closest('[data-summary="main"]')).toBeNull();
  });
});

describe("SummaryBar layout", () => {
  it("lays the main stats out in two columns, and five columns at Desktop_Width", () => {
    const { container } = render(<SummaryBar summary={makeSummary()} />);
    const main = container.querySelector('dl[data-summary="main"]');
    expect(main).not.toBeNull();
    expect(main?.classList.contains("grid")).toBe(true);
    expect(main?.classList.contains("grid-cols-2")).toBe(true);
    expect(main?.classList.contains("lg:grid-cols-5")).toBe(true);
  });

  it("renders the main stats in the required order", () => {
    const { container } = render(<SummaryBar summary={makeSummary()} />);
    const labels = Array.from(
      container.querySelectorAll('dl[data-summary="main"] dt'),
      (term) => term.textContent,
    );
    expect(labels).toEqual(["Dependencies", "Dead", "At risk", "Revived", "Vulnerabilities"]);
  });

  it("renders the secondary chips with text-xs", () => {
    const { container } = render(
      <SummaryBar summary={makeSummary({ unknown: 2, unscanned: 1 })} />,
    );
    const secondary = container.querySelector('dl[data-summary="secondary"]');
    expect(secondary?.classList.contains("text-xs")).toBe(true);
    for (const label of ["Unknown (data unavailable)", "Unscanned"]) {
      const chip = screen.getByText(label).parentElement;
      expect(chip?.classList.contains("text-xs")).toBe(true);
    }
  });

  it("marks Dead and Revived with data-emphasis and an aria-hidden icon, keeping the dt text", () => {
    const { container } = render(<SummaryBar summary={makeSummary()} />);
    const cases = [
      { label: "Dead", emphasis: "dead" },
      { label: "Revived", emphasis: "revived" },
    ];
    for (const { label, emphasis } of cases) {
      const term = screen.getByText(label);
      expect(term.tagName).toBe("DT");
      expect(term.textContent).toBe(label);
      expect(term.parentElement?.getAttribute("data-emphasis")).toBe(emphasis);
      const icon = term.querySelector("svg");
      expect(icon).not.toBeNull();
      expect(icon?.getAttribute("aria-hidden")).toBe("true");
    }
    const emphasized = container.querySelectorAll("[data-emphasis]");
    expect(emphasized).toHaveLength(2);
  });

  it("gives the other main stats no emphasis marker or icon", () => {
    render(<SummaryBar summary={makeSummary()} />);
    for (const label of ["Dependencies", "At risk", "Vulnerabilities"]) {
      const term = screen.getByText(label);
      expect(term.parentElement?.hasAttribute("data-emphasis")).toBe(false);
      expect(term.querySelector("svg")).toBeNull();
    }
  });
});
