/** Decorative leaning headstone on a mound with ivy, for an `at-risk` verdict.
 *  Hidden from assistive technology; the verdict is always conveyed by text in
 *  `Grave`. */
export function CrackedGrave({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      data-visual="at-risk"
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 58h64v6H0z" fill="#1c2519" />
      <path d="M4 58C8 50 20 48 32 48s24 2 28 10z" fill="#3a3320" />
      <g transform="rotate(-8 32 56)">
        <path
          d="M14 56V28C14 16 22 10 32 10s18 6 18 18v28z"
          fill="#c9b98f"
          stroke="#7a6a48"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M32 10l-4 9 6 6"
          fill="none"
          stroke="#3b3220"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15 56c0-8 5-10 3-17s-3-9 0-14"
          fill="none"
          stroke="#166534"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path d="M18 44c-5 0-6-4-6-5 5 0 6 3 6 5z" fill="#22c55e" stroke="#14532d" strokeWidth="1" />
        <path d="M19 34c5 0 6-4 6-5-5 0-6 3-6 5z" fill="#4ade80" stroke="#14532d" strokeWidth="1" />
        <path d="M16 27c-4-1-5-4-4-6 4 0 5 3 4 6z" fill="#22c55e" stroke="#14532d" strokeWidth="1" />
      </g>
    </svg>
  );
}
