"use client";

import { useId, useState, type ChangeEvent, type FormEvent } from "react";

export type PackageJsonUploadProps = {
  /** Called with the chosen file. The server validates size, encoding, and content. */
  onSubmit: (file: File) => void;
  /** True while a scan is running; disables the submit button. */
  disabled?: boolean;
};

/** File picker for a package.json upload. The chosen file is kept across failed scans. */
export function PackageJsonUpload({ onSubmit, disabled = false }: PackageJsonUploadProps) {
  const inputId = useId();
  const hintId = useId();
  const [file, setFile] = useState<File | null>(null);

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    setFile(event.target.files?.[0] ?? null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (disabled || file === null) return;
    onSubmit(file);
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Scan an uploaded package.json" className="space-y-3">
      <div>
        <label htmlFor={inputId} className="block text-sm font-semibold text-orange-300">
          package.json file
        </label>
        <p id={hintId} className="mt-1 text-xs text-zinc-400">
          Up to 512 KiB. The file is scanned and then discarded, nothing is stored.
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          id={inputId}
          name="file"
          type="file"
          accept=".json,application/json"
          aria-describedby={hintId}
          onChange={handleChange}
          className="min-w-0 flex-1 text-sm text-zinc-300 file:mr-3 file:rounded-md file:border file:border-zinc-600 file:bg-zinc-800 file:px-3 file:py-2 file:text-zinc-100 hover:file:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400"
        />
        <button
          type="submit"
          disabled={disabled || file === null}
          className="rounded-md bg-orange-500 px-4 py-2 font-semibold text-black hover:bg-orange-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          Scan package.json
        </button>
      </div>
      {file !== null ? (
        <p className="text-xs text-zinc-400">Selected file: {file.name}</p>
      ) : null}
    </form>
  );
}
