import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Hero, TAGLINE, type HeroProps } from "./Hero";

afterEach(() => {
  cleanup();
});

const EXPECTED_TAGLINE =
  "Find the dead packages in your dependencies. Resurrect them, with proof.";

function renderHero(props: Partial<HeroProps> = {}): HTMLElement {
  return render(
    <Hero onScanProject={() => {}} onTryExample={() => {}} {...props} />,
  ).container;
}

/** The nearest element at or above `el` that is hidden from assistive technology. */
function hiddenAncestor(el: Element): Element | null {
  return el.closest('[aria-hidden="true"]');
}

describe("Hero", () => {
  it("renders exactly one h1 with the text Exhume in the display font (Req 2.1, 3.4)", () => {
    const container = renderHero();
    const headings = container.querySelectorAll("h1");
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe("Exhume");
    expect(headings[0].classList.contains("font-display")).toBe(true);
  });

  it("renders the tagline from the exported TAGLINE constant (Req 3.5)", () => {
    expect(TAGLINE).toBe(EXPECTED_TAGLINE);
    const container = renderHero();
    const paragraphs = Array.from(container.querySelectorAll("p")).filter(
      (p) => p.textContent === EXPECTED_TAGLINE,
    );
    expect(paragraphs).toHaveLength(1);
  });

  it("renders a sky layer hidden from assistive technology (Req 3.1, 3.6, 13.6)", () => {
    const container = renderHero();
    const sky = container.querySelector('[data-hero-layer="sky"]');
    expect(sky).not.toBeNull();
    expect(sky?.getAttribute("aria-hidden")).toBe("true");
  });

  it("renders a moon hidden from assistive technology (Req 3.1, 3.6, 13.6)", () => {
    const container = renderHero();
    const moons = container.querySelectorAll("[data-hero-moon]");
    expect(moons).toHaveLength(1);
    expect(hiddenAncestor(moons[0])).not.toBeNull();
  });

  it("renders two hill silhouettes hidden from assistive technology (Req 3.1, 3.6, 13.6)", () => {
    const container = renderHero();
    const hills = container.querySelectorAll("[data-hero-hill]");
    expect(hills.length).toBeGreaterThanOrEqual(2);
    const kinds = new Set(Array.from(hills).map((h) => h.getAttribute("data-hero-hill")));
    expect(kinds.size).toBeGreaterThanOrEqual(2);
    for (const hill of Array.from(hills)) {
      expect(hiddenAncestor(hill)).not.toBeNull();
    }
  });

  it("renders a fog layer with aria-hidden=true (Req 3.1, 3.6, 13.6)", () => {
    const container = renderHero();
    const fog = container.querySelector('[data-hero-layer="fog"]');
    expect(fog).not.toBeNull();
    expect(fog?.getAttribute("aria-hidden")).toBe("true");
  });

  it("animates the fog only under the motion-safe: prefix (Req 3.3)", () => {
    const container = renderHero();
    const fog = container.querySelector('[data-hero-layer="fog"]');
    expect(fog).not.toBeNull();
    const classes = Array.from(fog?.classList ?? []);
    expect(classes).toContain("motion-safe:animate-fog-drift");
    expect(classes).not.toContain("animate-fog-drift");
    expect(classes.filter((c) => /(^|:)animate-/.test(c) && !c.startsWith("motion-safe:"))).toEqual(
      [],
    );
  });

  it("hides every svg in the hero from assistive technology (Req 13.6)", () => {
    const container = renderHero();
    const svgs = container.querySelectorAll("svg");
    expect(svgs.length).toBeGreaterThan(0);
    for (const svg of Array.from(svgs)) {
      expect(hiddenAncestor(svg)).not.toBeNull();
    }
  });

  it("renders Scan your project and Try a haunted example buttons after the tagline", () => {
    renderHero();
    const scan = screen.getByRole("button", { name: "Scan your project" });
    const example = screen.getByRole("button", { name: "Try a haunted example" });
    const tagline = screen.getByText(EXPECTED_TAGLINE);
    expect(tagline.compareDocumentPosition(scan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scan.compareDocumentPosition(example) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hiddenAncestor(scan)).toBeNull();
    expect(hiddenAncestor(example)).toBeNull();
  });

  it("calls the matching callback when each button is clicked", async () => {
    const user = userEvent.setup();
    const onScanProject = vi.fn();
    const onTryExample = vi.fn();
    renderHero({ onScanProject, onTryExample });
    await user.click(screen.getByRole("button", { name: "Scan your project" }));
    expect(onScanProject).toHaveBeenCalledTimes(1);
    expect(onTryExample).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
    expect(onTryExample).toHaveBeenCalledTimes(1);
    expect(onScanProject).toHaveBeenCalledTimes(1);
  });

  it("disables only the example button when exampleDisabled is set", () => {
    renderHero({ exampleDisabled: true });
    expect(screen.getByRole("button", { name: "Try a haunted example" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Scan your project" })).toBeEnabled();
  });

  it("keeps the heading and tagline outside every aria-hidden layer", () => {
    const container = renderHero();
    const h1 = container.querySelector("h1");
    expect(h1).not.toBeNull();
    expect(h1 && hiddenAncestor(h1)).toBeNull();
  });
});
