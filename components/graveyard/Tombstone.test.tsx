import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Tombstone } from "./Tombstone";

afterEach(() => {
  cleanup();
});

type Point = { x: number; y: number };

/** Vertices of a path made only of absolute M and relative l commands. */
function crackPoints(d: string): Point[] {
  const points: Point[] = [];
  const pattern = /([Ml])([^Ml]*)/g;
  let current: Point = { x: 0, y: 0 };
  for (const [, command, args] of d.matchAll(pattern)) {
    const numbers = (args.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    for (let i = 0; i < numbers.length; i += 2) {
      const [x, y] = [numbers[i], numbers[i + 1]];
      current = command === "M" ? { x, y } : { x: current.x + x, y: current.y + y };
      points.push(current);
    }
  }
  return points;
}

describe("Tombstone", () => {
  it("engraves RIP and nothing else", () => {
    const { container } = render(<Tombstone />);
    const texts = Array.from(container.querySelectorAll("text"), (node) => node.textContent);
    expect(texts).toEqual(["RIP"]);
  });

  it("stays decorative and marked as the dead visual", () => {
    const { container } = render(<Tombstone />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("focusable", "false");
    expect(svg).toHaveAttribute("data-visual", "dead");
  });

  it("keeps every point of the crack clear of the RIP text and inside the stone's right edge", () => {
    const { container } = render(<Tombstone />);
    const text = container.querySelector("text");
    const stoneEdgeX = 52;
    const centre = Number(text?.getAttribute("x"));
    const baseline = Number(text?.getAttribute("y"));
    const size = Number(text?.getAttribute("font-size"));
    // RIP in a 9-unit bold serif is at most about 2.2 em wide, so use that as the box.
    const box = {
      left: centre - size * 1.1,
      right: centre + size * 1.1,
      top: baseline - size,
      bottom: baseline,
    };
    const crack = container.querySelector('path[stroke="#1e293b"]');
    expect(crack).not.toBeNull();
    const points = crackPoints(crack?.getAttribute("d") ?? "");
    expect(points.length).toBeGreaterThan(2);
    for (const { x, y } of points) {
      const insideBox = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      expect(insideBox).toBe(false);
      expect(x).toBeLessThanOrEqual(stoneEdgeX);
      // Clear of the text box horizontally, with room for the 2-unit stroke.
      expect(x).toBeGreaterThan(box.right + 1);
    }
    // The crack starts on the edge of the stone.
    expect(points[0].x).toBe(stoneEdgeX);
  });
});
