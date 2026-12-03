import { afterEach, describe, expect, it, vi } from "vitest";
import { prefersReducedMotion, scrollBehavior, scrollToAndFocus } from "./scroll-focus";

afterEach(() => {
  vi.unstubAllGlobals();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  document.body.innerHTML = "";
});

function stubMatchMedia(matches: boolean): ReturnType<typeof vi.fn> {
  const matchMedia = vi.fn(() => ({ matches }));
  vi.stubGlobal("matchMedia", matchMedia);
  return matchMedia;
}

describe("prefersReducedMotion", () => {
  it("is false when matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
  });

  it("queries prefers-reduced-motion and returns its result", () => {
    const matchMedia = stubMatchMedia(true);
    expect(prefersReducedMotion()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
    stubMatchMedia(false);
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe("scrollBehavior", () => {
  it("is instant under reduced motion and smooth otherwise", () => {
    stubMatchMedia(true);
    expect(scrollBehavior()).toBe("instant");
    stubMatchMedia(false);
    expect(scrollBehavior()).toBe("smooth");
  });
});

describe("scrollToAndFocus", () => {
  it("focuses the focus target without scrolling and scrolls the scroll target", () => {
    stubMatchMedia(false);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const section = document.createElement("section");
    const input = document.createElement("input");
    section.append(input);
    document.body.append(section);
    const focus = vi.spyOn(input, "focus");
    scrollToAndFocus(section, input);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(input);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(section);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("does not throw where scrollIntoView is unavailable", () => {
    stubMatchMedia(false);
    const heading = document.createElement("h2");
    heading.tabIndex = -1;
    document.body.append(heading);
    expect(() => scrollToAndFocus(heading)).not.toThrow();
    expect(document.activeElement).toBe(heading);
  });
});
