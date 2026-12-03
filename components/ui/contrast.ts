/**
 * WCAG 2.1 colour contrast helpers. Pure functions, no I/O, never throw.
 */

export type Rgb = { r: number; g: number; b: number };

const HEX_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Parses "#rgb" or "#rrggbb". Returns null for anything else. */
export function parseHexColor(hex: string): Rgb | null {
  if (typeof hex !== "string" || !HEX_PATTERN.test(hex)) {
    return null;
  }
  const digits = hex.slice(1);
  const full =
    digits.length === 3
      ? digits
          .split("")
          .map((c) => c + c)
          .join("")
      : digits;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

/** Clamps a channel to 0..255. Non-finite values become 0. */
function normalizeChannel(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(255, Math.max(0, value));
}

function linearize(channel: number): number {
  const c = normalizeChannel(channel) / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance of an sRGB colour, 0 to 1. */
export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * linearize(rgb.r) + 0.7152 * linearize(rgb.g) + 0.0722 * linearize(rgb.b);
}

/** WCAG 2.1 contrast ratio, 1 to 21, symmetric in its arguments. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}
