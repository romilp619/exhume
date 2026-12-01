/** Decorative tombstone for a `dead` verdict. Hidden from assistive technology;
 *  the verdict is always conveyed by text in `Grave`. */
export function Tombstone({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 64 64"
      className={className ?? "h-16 w-16"}
    >
      <path d="M0 58h64v6H0z" fill="#1f2a1f" />
      <path
        d="M14 58V26C14 13 22 6 32 6s18 7 18 20v32z"
        fill="#9aa3b2"
        stroke="#5b6475"
        strokeWidth="2"
      />
      <path d="M32 18v18M25 25h14" stroke="#4a5262" strokeWidth="3" strokeLinecap="round" />
      <path d="M20 58v-4M28 58v-3M38 58v-4" stroke="#2f3a2f" strokeWidth="2" />
    </svg>
  );
}
