"use client";

import { useState, type ReactNode } from "react";
import { buildInstallSnippet } from "@/lib/revived/install-snippet";
import { CREW_ORDER, type BehaviorChange, type RevivalEntry } from "@/lib/revived/types";

export type ResurrectionSectionProps = {
  /** The Revival_Entry matched to the shown Death_Certificate. */
  entry: RevivalEntry;
};

export const COPIED_TEXT = "Copied";
export const COPY_FAILED_TEXT = "Copy failed, select the snippet and copy it manually";
export const NO_CVES_TEXT = "No CVEs fixed";
export const NO_BEHAVIOR_CHANGES_TEXT =
  "No behavior changes: identical to the original on every tested input";

/** Shown above the install snippet: the revived package is not on the npm registry yet. */
export function notPublishedNote(publishedName: string): string {
  return `Not published to npm yet. ${publishedName} is not on the npm registry, so this snippet will not resolve until it is. To use this revived package today, build and pack it from the revived folder of the Exhume repository and install the tarball under the same name (see "Try it today" in the README).`;
}

type CopyStatus = "idle" | "copied" | "failed";

function osvUrl(id: string): string {
  return `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;
}

/** `@scope/name` -> `scope__name`; unscoped names are unchanged. */
function folderName(packageName: string): string {
  if (packageName.startsWith("@")) {
    const rest = packageName.slice(1);
    const slash = rest.indexOf("/");
    if (slash !== -1) return `${rest.slice(0, slash)}__${rest.slice(slash + 1)}`;
  }
  return packageName;
}

/** JSON text for a value from a behavior-changes manifest. Never throws. */
function valueText(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 py-1">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function BehaviorChangeItem({ change }: { change: BehaviorChange }) {
  return (
    <li className="rounded border border-ink-muted/40 bg-parchment-deep/40 p-3">
      <dl>
        <Row label="CVE">{change.cve}</Row>
        <Row label="Function">{change.function}</Row>
        <Row label="Example inputs">
          <code className="break-words">{valueText(change.exampleInputs)}</code>
        </Row>
        <Row label="Original output">
          <code className="break-words">{valueText(change.originalOutput)}</code>
        </Row>
        <Row label="Revived output">
          <code className="break-words">{valueText(change.revivedOutput)}</code>
        </Row>
      </dl>
    </li>
  );
}

export function ResurrectionSection({ entry }: ResurrectionSectionProps) {
  const [status, setStatus] = useState<CopyStatus>("idle");

  const snippet = buildInstallSnippet(entry);
  const snippetText = `${snippet.dependencyLine}\n${snippet.command}`;
  const crew = CREW_ORDER.flatMap((agent) => {
    const contribution = entry.crew.find((item) => item.agent === agent);
    return contribution === undefined ? [] : [contribution];
  });

  async function copySnippet() {
    try {
      if (typeof navigator === "undefined" || navigator.clipboard === undefined) {
        setStatus("failed");
        return;
      }
      await navigator.clipboard.writeText(snippetText);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <section className="mt-6" aria-labelledby="resurrection-heading">
      <h3
        id="resurrection-heading"
        className="text-sm font-semibold uppercase tracking-wide text-ink-accent"
      >
        Resurrection
      </h3>
      <div className="mt-2 text-sm">
        <dl>
          <Row label="Original version">{entry.originalVersion}</Row>
          <Row label="Revived version">{entry.revivedVersion}</Row>
          <Row label="Published name">{entry.publishedName}</Row>
          <Row label="Properties">{entry.properties.toLocaleString("en-US")}</Row>
          <Row label="Inputs tested">{entry.totalInputs.toLocaleString("en-US")}</Row>
          <Row label="Test date">{entry.testedAt}</Row>
          <Row label="Git commit">
            <code className="break-all">{entry.gitCommit}</code>
          </Row>
        </dl>

        <h4 className="mt-4 font-semibold">CVEs fixed ({entry.cvesFixed.length})</h4>
        {entry.cvesFixed.length === 0 ? (
          <p className="mt-1">{NO_CVES_TEXT}</p>
        ) : (
          <ul className="mt-1 space-y-2">
            {entry.cvesFixed.map((cve, index) => (
              <li key={`${cve.id}-${index}`} className="rounded border border-ink-muted/40 bg-parchment-deep/40 p-3">
                <p className="font-medium">
                  <a
                    href={osvUrl(cve.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-ink-accent underline"
                  >
                    {cve.id}
                  </a>
                </p>
                <p className="mt-1 break-words">{cve.summary}</p>
              </li>
            ))}
          </ul>
        )}

        <h4 className="mt-4 font-semibold">Behavior changes ({entry.behaviorChanges.length})</h4>
        {entry.behaviorChanges.length === 0 ? (
          <p className="mt-1">{NO_BEHAVIOR_CHANGES_TEXT}</p>
        ) : (
          <ul className="mt-1 space-y-2">
            {entry.behaviorChanges.map((change, index) => (
              <BehaviorChangeItem key={`${change.cve}-${change.function}-${index}`} change={change} />
            ))}
          </ul>
        )}

        <p className="mt-4 break-words">
          <span className="text-ink-muted">Revived by:</span>{" "}
          {crew.map((item, index) => (
            <span key={item.agent}>
              {index > 0 ? ", " : ""}
              {`${item.agent} (${item.firstEntryDate})`}
            </span>
          ))}
        </p>

        <p className="mt-2 break-words">
          Full resurrection record: <code>{`revived/${folderName(entry.package)}/RESURRECTION.md`}</code>
        </p>

        <h4 className="mt-4 font-semibold">Install snippet</h4>
        <p className="mt-1 break-words text-ink-muted">{notPublishedNote(entry.publishedName)}</p>
        <pre className="mt-1 select-text overflow-x-auto whitespace-pre-wrap break-all rounded border border-ink-muted/40 bg-parchment-deep p-3 text-xs text-ink">
          {snippetText}
        </pre>
        <div className="mt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              void copySnippet();
            }}
            className="rounded border border-ink-muted px-3 py-1 text-sm hover:bg-parchment-deep focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink-accent"
          >
            Copy snippet
          </button>
          <span role="status" aria-live="polite" className="text-sm">
            {status === "copied" ? COPIED_TEXT : status === "failed" ? COPY_FAILED_TEXT : ""}
          </span>
        </div>
      </div>
    </section>
  );
}
