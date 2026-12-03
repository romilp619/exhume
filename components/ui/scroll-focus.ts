/** True when the user asked the OS or browser to reduce motion. False where `matchMedia` is missing. */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Smooth scrolling, or an instant jump when the user prefers reduced motion. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "instant" : "smooth";
}

/** Scrolls `element` to the top of the viewport, respecting `prefers-reduced-motion`. */
export function scrollToElement(element: HTMLElement): void {
  // `scrollIntoView` is missing in some non-browser DOMs, so call it only when present.
  element.scrollIntoView?.({ behavior: scrollBehavior(), block: "start" });
}

/**
 * Moves focus to `focusTarget` without letting the browser jump there, then scrolls
 * `scrollTarget` into view. `focusTarget` defaults to `scrollTarget`.
 */
export function scrollToAndFocus(
  scrollTarget: HTMLElement,
  focusTarget: HTMLElement = scrollTarget,
): void {
  focusTarget.focus({ preventScroll: true });
  scrollToElement(scrollTarget);
}
