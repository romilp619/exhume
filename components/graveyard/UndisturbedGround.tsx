/** Decorative undisturbed ground for a `healthy` verdict. Hidden from assistive
 *  technology; the verdict is always conveyed by text in `Grave`. */
export function UndisturbedGround({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 40q16-8 32 0t32 0v24H0z" fill="#2c4a2c" />
      <path d="M0 48q16-6 32 0t32 0v16H0z" fill="#1f3320" />
      <path
        d="M16 40l2-8M22 40l-1-6M44 40l1-7M50 40l-2-8"
        stroke="#4f7a4f"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
