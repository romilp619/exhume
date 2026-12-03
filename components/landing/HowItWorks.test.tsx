import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { describeProveExample, NO_CVES_FIXED_TEXT, type ProveExampleView } from "@/lib/revived/prove-example";
import { CREW_ORDER, type RevivalEntry } from "@/lib/revived/types";
import { HowItWorks } from "./HowItWorks";

afterEach(() => {
  cleanup();
});

const EXAMPLE: ProveExampleView = {
  packageName: "ip",
  originalVersion: "2.0.1",
  properties: "21",
  totalInputs: "33,500",
  cveIds: ["CVE-2024-29415"],
};

function stepOf(title: string): HTMLElement {
  const heading = screen.getByRole("heading", { level: 3, name: title });
  const item = heading.closest("li");
  if (item === null) throw new Error(`No step item for ${title}`);
  return item;
}

describe("HowItWorks", () => {
  it("renders the 'How it works' heading and an ordered list of Scan, Revive, Prove", () => {
    const { container } = render(<HowItWorks example={EXAMPLE} crew={CREW_ORDER} />);

    expect(screen.getByRole("heading", { level: 2, name: "How it works" })).toBeTruthy();

    const ol = container.querySelector("ol");
    expect(ol).not.toBeNull();
    const steps = Array.from(ol!.children).filter((el) => el.tagName === "LI");
    expect(steps).toHaveLength(3);
    const titles = steps.map((li) => li.querySelector("h3")?.textContent?.trim());
    expect(titles).toEqual(["Scan", "Revive", "Prove"]);
  });

  it("names the npm registry, OSV.dev and GitHub as sources in the Scan step", () => {
    render(<HowItWorks example={EXAMPLE} crew={CREW_ORDER} />);
    const text = stepOf("Scan").textContent ?? "";
    expect(text).toContain("npm registry");
    expect(text).toContain("OSV.dev");
    expect(text).toContain("GitHub");
  });

  it("shows the crew count and the CREW_ORDER names in order in the Revive step", () => {
    render(<HowItWorks example={EXAMPLE} crew={CREW_ORDER} />);
    const revive = stepOf("Revive");

    expect(revive.textContent).toContain("Kiro agents");
    expect(revive.textContent).toContain(String(CREW_ORDER.length));
    expect(CREW_ORDER.length).toBe(4);

    const names = Array.from(revive.querySelectorAll("[data-crew] > li")).map((li) => li.textContent);
    expect(names).toEqual([...CREW_ORDER]);
  });

  it("describes the Prove step as differential property tests producing an equivalence certificate", () => {
    render(<HowItWorks example={EXAMPLE} crew={CREW_ORDER} />);
    const text = stepOf("Prove").textContent ?? "";
    expect(text).toContain("Differential property tests");
    expect(text).toContain("equivalence certificate");
  });

  it("renders only the description in the Prove step when the example is null", () => {
    const { container } = render(<HowItWorks example={null} crew={CREW_ORDER} />);
    const prove = stepOf("Prove");

    expect(container.querySelector("[data-prove-example]")).toBeNull();
    expect(prove.textContent).not.toContain("Example:");
    expect(prove.textContent).not.toContain(NO_CVES_FIXED_TEXT);
    // Heading plus the single description paragraph, nothing else.
    expect(Array.from(prove.children).map((el) => el.tagName)).toEqual(["H3", "P"]);
    expect(prove.textContent).toContain("equivalence certificate");
  });

  it("shows the example line after the description when an example is given", () => {
    const { container } = render(<HowItWorks example={EXAMPLE} crew={CREW_ORDER} />);
    const line = container.querySelector("[data-prove-example]");
    expect(line).not.toBeNull();
    expect(stepOf("Prove").contains(line)).toBe(true);
    for (const part of ["ip", "2.0.1", "21", "33,500", "CVE-2024-29415"]) {
      expect(line!.textContent).toContain(part);
    }
  });

  it("shows 'no CVEs fixed' for an example with no CVE IDs", () => {
    const entry = {
      package: "querystring",
      originalVersion: "0.2.1",
      properties: 3,
      totalInputs: 6000,
      cvesFixed: [],
    } as unknown as RevivalEntry;
    const { container } = render(<HowItWorks example={describeProveExample(entry)} crew={CREW_ORDER} />);
    const text = container.querySelector("[data-prove-example]")?.textContent ?? "";
    expect(text).toContain("no CVEs fixed");
    expect(text).toContain("6,000");
  });

  it("renders the crew count and names from the crew prop, not constants", () => {
    const { container } = render(<HowItWorks example={null} crew={["Witness", "Surgeon"]} />);
    const revive = stepOf("Revive");
    expect(revive.textContent).toContain("A crew of 2 Kiro agents");
    const names = Array.from(container.querySelectorAll("[data-crew] > li")).map((li) => li.textContent);
    expect(names).toEqual(["Witness", "Surgeon"]);
  });
});
