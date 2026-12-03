import { formatElapsed } from "./elapsed";

/** Decorative shovel digging into a dirt mound. Hidden from assistive technology.
 *  The shovel swings only under `motion-safe:`, so Reduced_Motion shows it still. */
export function DiggingShovel({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 48 48"
      className={className ?? "h-10 w-10"}
    >
      <g className="origin-bottom [transform-box:fill-box] motion-safe:animate-dig">
        <path
          d="M30 4l4 4-9 11-4-4z"
          fill="#8b6b3d"
        />
        <path
          d="M17 18l9 9-4 9q-3 1-6-2t-2-6z"
          fill="#94a3b8"
        />
      </g>
      <path d="M2 46q10-14 22-14t22 14z" fill="#3b2a1a" />
      <path d="M10 46q6-8 14-8t14 8z" fill="#523a22" />
    </svg>
  );
}

/** Elapsed seconds shown beside the progress text. Rendered outside the
 *  `role="status"` region so ticks are not announced. */
export function ElapsedCounter({ seconds }: { seconds: number }) {
  return (
    <span className="text-sm tabular-nums text-mist-muted" data-elapsed="">
      <span className="sr-only">Elapsed time </span>
      {formatElapsed(seconds)}
    </span>
  );
}
