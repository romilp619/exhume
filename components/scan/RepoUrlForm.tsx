"use client";

import { useId, useState, type FormEvent, type Ref } from "react";

export type RepoUrlFormProps = {
  /** Ref to the text input, so a parent can move focus to it. */
  inputRef?: Ref<HTMLInputElement>;
  /** Called with the URL exactly as typed (not trimmed). Validation happens on the server. */
  onSubmit: (repoUrl: string) => void;
  /** True while a scan is running; disables the submit button. */
  disabled?: boolean;
};

/** Text field for a public GitHub repository URL. The typed value is kept across failed scans. */
export function RepoUrlForm({ onSubmit, disabled = false, inputRef }: RepoUrlFormProps) {
  const inputId = useId();
  const hintId = useId();
  const [value, setValue] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (disabled) return;
    onSubmit(value);
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Scan a GitHub repository" className="space-y-3">
      <div>
        <label htmlFor={inputId} className="block text-sm font-semibold text-orange-300">
          GitHub repository URL
        </label>
        <p id={hintId} className="mt-1 text-xs text-zinc-400">
          A public repository, for example https://github.com/owner/repo
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          ref={inputRef}
          id={inputId}
          name="repoUrl"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://github.com/owner/repo"
          aria-describedby={hintId}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="min-w-0 flex-1 rounded-md border border-zinc-600 bg-zinc-950 px-3 py-2 text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400"
        />
        <button
          type="submit"
          disabled={disabled}
          className="rounded-md bg-orange-500 px-4 py-2 font-semibold text-black hover:bg-orange-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Scan repository
        </button>
      </div>
    </form>
  );
}
