/** Longest name engraved in full on the 64-unit headstone. */
export const ENGRAVE_MAX_CHARS = 10;

const ELLIPSIS = "…";

/**
 * The name to engrave. Returns `name` when it has at most `maxChars` code points,
 * otherwise its first `maxChars - 1` code points followed by "…".
 * `maxChars` below 1 (or not a number) is treated as 1.
 */
export function engraveName(
  name: string,
  maxChars: number = ENGRAVE_MAX_CHARS,
): string {
  const limit = maxChars >= 1 ? Math.floor(maxChars) : 1;
  const points = Array.from(name);
  if (points.length <= limit) return name;
  return points.slice(0, limit - 1).join("") + ELLIPSIS;
}
