/** Props for {@link RevivedGrave}. */
export type RevivedGraveProps = {
  /** Plain-text label of the original Verdict, e.g. "Dead" or "At risk".
   *  Rendered as "Original verdict: <label>" (Req 14.3). */
  originalVerdictLabel: string;
  /** First reason of the original Verdict, or `null` when it has none (Req 14.3). */
  firstReason: string | null;
  /** Optional class for the SVG; defaults to the size used by the other graves. */
  className?: string;
};

/**
 * Decorative tombstone coming back to life: teal stone, a green sprout, and a
 * glowing violet aura. Distinct in shape (sprout, rays, open ground) and color
 * from the Tombstone, Cracked Grave, and Undisturbed Ground (Req 14.2). Hidden
 * from assistive technology. The glow is animated only under
 * `motion-safe`, so it is static when the user prefers reduced motion (Req 14.5).
 */
export function RevivedGraveVisual({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      data-revived-visual=""
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 58h64v6H0z" fill="#1f2a1f" />
      <g className="motion-safe:animate-pulse motion-reduce:animate-none" data-glow="">
        <circle cx="32" cy="34" r="26" fill="#a78bfa" opacity="0.22" />
        <path
          d="M32 2v6M12 10l4 4M52 10l-4 4M4 30h6M54 30h6"
          stroke="#c4b5fd"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
      <path
        d="M14 58V32c0-10 8-16 18-16s18 6 18 16v26z"
        fill="#5eead4"
        stroke="#0f766e"
        strokeWidth="2"
      />
      <path
        d="M24 40a3 3 0 1 0 6 0M34 40a3 3 0 1 0 6 0"
        fill="none"
        stroke="#134e4a"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M32 16v-7" stroke="#16a34a" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M32 11c-7 0-9-5-9-7 7 0 9 4 9 7z" fill="#4ade80" stroke="#15803d" strokeWidth="1" />
      <path d="M32 9c6 0 8-4 8-6-6 0-8 3-8 6z" fill="#86efac" stroke="#15803d" strokeWidth="1" />
      <path
        d="M10 58l-2-6M16 58l1-5M48 58l-1-5M54 58l2-6"
        stroke="#4ade80"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Revived state for one dependency: the decorative visual plus the plain-text
 * "Revived" label, "Original verdict: <label>", and the first verdict reason, so
 * the state never depends on color or animation alone (Req 14.3, 14.7).
 *
 * This is content only and renders no button. `Grave` wraps it in its button,
 * whose accessible name is "<package name> Revived" (Req 14.4), and handles
 * activation and focus return (Req 14.6). Text is rendered through React
 * escaping.
 */
export function RevivedGrave({ originalVerdictLabel, firstReason, className }: RevivedGraveProps) {
  return (
    <span className="flex items-start gap-3" data-grave-state="revived">
      <RevivedGraveVisual className={className} />
      <span className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
        <span className="w-fit rounded bg-teal-300 px-1.5 py-0.5 font-semibold text-teal-950">
          Revived
        </span>
        <span>Original verdict: {originalVerdictLabel}</span>
        {firstReason !== null ? (
          <span className="break-words opacity-90">{firstReason}</span>
        ) : null}
      </span>
    </span>
  );
}
