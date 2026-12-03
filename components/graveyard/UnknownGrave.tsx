/** Decorative grey grave for an `unknown` verdict: a flat mound with a dashed
 *  outline and a question mark. Hidden from assistive technology; the verdict
 *  is always conveyed by text in `Grave`. */
export function UnknownGrave({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 58h64v6H0z" fill="#27272a" />
      <path
        d="M10 58C10 44 20 36 32 36s22 8 22 22z"
        fill="#52525b"
        stroke="#a1a1aa"
        strokeWidth="2"
        strokeDasharray="4 3"
      />
      <path
        d="M26 24c0-4 3-7 7-7s7 3 7 6c0 5-7 5-7 10"
        fill="none"
        stroke="#d4d4d8"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="33" cy="40" r="1.8" fill="#d4d4d8" />
    </svg>
  );
}
