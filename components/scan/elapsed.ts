/**
 * Whole seconds from `startMs` to `nowMs`.
 * Returns 0 when `nowMs` is before `startMs` or when either value is not finite.
 */
export function elapsedWholeSeconds(startMs: number, nowMs: number): number {
  if (typeof startMs !== "number" || typeof nowMs !== "number") return 0;
  if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return 0;
  const seconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  // `nowMs - startMs` can overflow to Infinity for extreme finite inputs.
  return Number.isFinite(seconds) ? seconds : 0;
}

/** Formats a whole number of seconds as "<S> s". */
export function formatElapsed(seconds: number): string {
  return `${seconds} s`;
}
