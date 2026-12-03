"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { scrollToAndFocus, scrollToElement } from "@/components/ui/scroll-focus";

import type { ScanResult } from "@/lib/types";

import { elapsedWholeSeconds } from "./elapsed";
import { HauntedExampleButton } from "./HauntedExampleButton";
import { DiggingShovel, ElapsedCounter } from "./LoadingIndicator";
import { PackageJsonUpload } from "./PackageJsonUpload";
import { RepoUrlForm } from "./RepoUrlForm";
import { postScan, type ScanOutcome, type ScanRequest } from "./scan-client";

/** Text shown while a scan runs (Req 13.5). */
export const PROGRESS_TEXT = "Digging up your dependencies…";

/** Shown when the repository field is submitted empty. No request is sent. */
export const EMPTY_REPO_URL_MESSAGE =
  "Enter a GitHub repository URL, for example https://github.com/owner/repo";

/** Actions other parts of the page can trigger on the scan form. */
export type ScanFormHandle = {
  /** Scrolls the form into view and moves focus to the repository URL input. */
  focusRepoInput: () => void;
  /** Scrolls the form into view (so progress is visible) and runs the haunted example. */
  runExample: () => void;
};

export type ScanFormProps = {
  /** Called with the Scan_Result when a scan succeeds. */
  onResult: (result: ScanResult) => void;
  /** Called whenever a scan starts or ends. */
  onPendingChange?: (pending: boolean) => void;
  /** Receives the {@link ScanFormHandle}. */
  ref?: Ref<ScanFormHandle>;
  /**
   * Sends the request and resolves to an outcome. Defaults to `postScan`, which
   * posts to this app's `/api/scan`. Must not throw.
   */
  scan?: (request: ScanRequest) => Promise<ScanOutcome>;
};

/**
 * The Scan_Form: repository URL field, package.json upload, and the haunted
 * example button. Owns the pending and error state. On any failure it shows a
 * plain-text message and leaves what the user entered untouched (Req 14.7, 19.7).
 */
export function ScanForm({ onResult, onPendingChange, ref, scan = postScan }: ScanFormProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const startedAt = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);
  const repoInputRef = useRef<HTMLInputElement>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    onPendingChange?.(pending);
  }, [pending, onPendingChange]);

  // While a scan is pending, refresh the elapsed seconds once a second. The
  // cleanup clears the interval when the scan ends and when the form unmounts.
  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => {
      setElapsed(elapsedWholeSeconds(startedAt.current, Date.now()));
    }, 1000);
    return () => clearInterval(id);
  }, [pending]);

  async function run(request: ScanRequest): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    startedAt.current = Date.now();
    setElapsed(0);
    setPending(true);

    let outcome: ScanOutcome;
    try {
      outcome = await scan(request);
    } catch {
      outcome = { ok: false, status: 0, message: "Something went wrong while scanning, please try again" };
    } finally {
      inFlight.current = false;
    }

    if (!mounted.current) return;
    setPending(false);
    if (outcome.ok) {
      onResult(outcome.result);
    } else {
      setError(outcome.message);
    }
  }

  function handleRepoUrl(repoUrl: string): void {
    if (repoUrl.trim() === "") {
      setError(EMPTY_REPO_URL_MESSAGE);
      return;
    }
    void run({ kind: "repo", repoUrl });
  }

  useImperativeHandle(ref, () => ({
    focusRepoInput: () => {
      const section = sectionRef.current;
      const input = repoInputRef.current;
      if (section !== null && input !== null) scrollToAndFocus(section, input);
    },
    runExample: () => {
      if (sectionRef.current !== null) scrollToElement(sectionRef.current);
      void run({ kind: "example" });
    },
  }));

  return (
    <section
      ref={sectionRef}
      aria-labelledby="scan-form-heading"
      aria-busy={pending}
      className="space-y-6 rounded-lg border border-zinc-700 bg-zinc-900/70 p-6"
    >
      <div>
        <h2 id="scan-form-heading" className="text-xl font-bold text-orange-400">
          Dig up your dependencies
        </h2>
        <p className="mt-1 text-sm text-zinc-300">
          Scan a public GitHub repository or upload a package.json to see which dependencies are
          dead, at risk, or healthy.
        </p>
      </div>

      <RepoUrlForm onSubmit={handleRepoUrl} disabled={pending} inputRef={repoInputRef} />

      <p className="text-center text-xs uppercase tracking-widest text-zinc-500">or</p>

      <PackageJsonUpload
        onSubmit={(file) => void run({ kind: "upload", file })}
        disabled={pending}
      />

      <p className="text-center text-xs uppercase tracking-widest text-zinc-500">or</p>

      <div className="flex justify-center">
        <HauntedExampleButton onClick={() => void run({ kind: "example" })} disabled={pending} />
      </div>

      <div className="flex min-h-10 items-center justify-center gap-3">
        {pending ? <DiggingShovel /> : null}
        <div role="status" aria-live="polite" className="min-h-6 text-sm text-orange-200">
          {pending ? PROGRESS_TEXT : null}
        </div>
        {pending ? <ElapsedCounter seconds={elapsed} /> : null}
      </div>

      {error !== null ? (
        <p
          role="alert"
          className="rounded-md border border-red-400 bg-red-950 px-3 py-2 text-sm text-red-100"
        >
          {error}
        </p>
      ) : null}
    </section>
  );
}
