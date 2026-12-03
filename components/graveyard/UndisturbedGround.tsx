/** Decorative small grass mound for a `healthy` verdict. Hidden from assistive
 *  technology; the verdict is always conveyed by text in `Grave`. */
export function UndisturbedGround({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      data-visual="healthy"
      className={className ?? "h-10 w-10"}
    >
      <path d="M2 56C6 42 18 36 32 36s26 6 30 20z" fill="#2c4a2c" />
      <path d="M0 50q16-6 32 0t32 0v14H0z" fill="#1f3320" />
      <path
        d="M16 44l-2-9M22 41l-1-8M32 38v-8M42 41l1-8M48 44l2-9"
        stroke="#5f8f5f"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
