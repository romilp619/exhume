import { useId } from "react";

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
 * Decorative green headstone coming back to life: a sprout on top and a radial
 * green glow behind it. Distinct in shape (sprout, glow, open ground) and color
 * from the other Grave_Visuals (Req 14.2, 7.4). Hidden from assistive
 * technology. The glow is animated only under `motion-safe`, so it is static
 * when the user prefers reduced motion (Req 14.5). The gradient id is derived
 * from `useId`, so many revived graves on one page never share an id.
 */
export function RevivedGraveVisual({ className }: { className?: string }) {
  const glowId = `revived-glow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      data-visual="revived"
      data-revived-visual=""
      className={className ?? "h-16 w-16"}
    >
      <defs>
        <radialGradient id={glowId} cx="50%" cy="55%" r="50%">
          <stop offset="0%" stopColor="#4ade80" stopOpacity="0.7" />
          <stop offset="60%" stopColor="#4ade80" stopOpacity="0.25" />
          <stop offset="100%" stopColor="#4ade80" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g className="motion-safe:animate-pulse motion-reduce:animate-none" data-glow="">
        <circle cx="32" cy="36" r="30" fill={`url(#${glowId})`} />
      </g>
      <path d="M0 58h64v6H0z" fill="#14301c" />
      <path
        d="M14 58V32c0-10 8-16 18-16s18 6 18 16v26z"
        fill="#86efac"
        stroke="#15803d"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M24 42a3 3 0 1 0 6 0M34 42a3 3 0 1 0 6 0"
        fill="none"
        stroke="#14532d"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M32 16v-7" stroke="#16a34a" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M32 11c-7 0-9-5-9-7 7 0 9 4 9 7z" fill="#4ade80" stroke="#15803d" strokeWidth="1" />
      <path d="M32 9c6 0 8-4 8-6-6 0-8 3-8 6z" fill="#bbf7d0" stroke="#15803d" strokeWidth="1" />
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
        <span className="w-fit rounded bg-green-300 px-1.5 py-0.5 font-semibold text-green-950">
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
