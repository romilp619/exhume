"use client";

export type HauntedExampleButtonProps = {
  /** Called when the user asks for the built-in sample scan. */
  onClick: () => void;
  /** True while a scan is running. */
  disabled?: boolean;
};

/** One-click scan of the bundled sample manifest (Req 18.1). */
export function HauntedExampleButton({ onClick, disabled = false }: HauntedExampleButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-md border border-purple-400 bg-purple-800 px-4 py-2 font-semibold text-white hover:bg-purple-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-300 disabled:cursor-not-allowed disabled:opacity-60"
    >
      Try a haunted example
    </button>
  );
}
