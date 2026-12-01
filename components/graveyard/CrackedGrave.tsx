/** Decorative cracked grave for an `at-risk` verdict. Hidden from assistive
 *  technology; the verdict is always conveyed by text in `Grave`. */
export function CrackedGrave({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 58h64v6H0z" fill="#1f2a1f" />
      <path
        d="M14 58V28C14 16 22 10 32 10s18 6 18 18v30z"
        fill="#b8a98a"
        stroke="#7a6a48"
        strokeWidth="2"
      />
      <path
        d="M32 10l-5 12 8 8-7 10 6 8"
        fill="none"
        stroke="#3b3220"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M44 56l6-3M12 56l7-2" stroke="#2f3a2f" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
