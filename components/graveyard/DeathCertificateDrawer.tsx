"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import type { DeathCertificate, DependencyKind, VulnerabilityRecord } from "@/lib/types";
import type { GraveState, RevivalEntry } from "@/lib/revived/types";
import { ResurrectionBadge } from "./ResurrectionBadge";
import { ResurrectionSection } from "./ResurrectionSection";
import {
  SOURCE_LABEL,
  SOURCE_ORDER,
  STATUS_LABEL,
  VERDICT_LABEL,
  formatDateWithDaysBefore,
  formatScanDate,
  partialDataNotices,
  resolvedVersionText,
  signalLabel,
  sourceMessages,
  unknownReasons,
} from "./drawer-format";

export type DeathCertificateDrawerProps = {
  /** The certificate to show. Mount the drawer only while it is open. */
  certificate: DeathCertificate;
  /** ScanResult.scanTime (ISO 8601). Every "days before the scan" count uses it, never the browser clock. */
  scanTime: string;
  /** Called on Esc, the close button, or a backdrop click. The opener restores focus to the Grave here. */
  onClose: () => void;
  /** Grave_State of the shown certificate. Omitted means the drawer renders as before. */
  graveState?: GraveState;
  /** The Revival_Entry matched to the certificate. Used only when `graveState` is `revived`. */
  revival?: RevivalEntry | null;
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const KIND_LABEL: Record<DependencyKind, string> = { runtime: "runtime", dev: "dev" };

function osvUrl(id: string): string {
  return `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-ink-accent">{title}</h3>
      <div className="mt-2 text-sm">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1 py-1">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function VulnerabilityItem({ record }: { record: VulnerabilityRecord }) {
  return (
    <li className="rounded border border-ink-muted/40 bg-parchment-deep/40 p-3">
      <p className="font-medium">
        <a
          href={osvUrl(record.id)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-ink-accent underline"
        >
          {record.id}
        </a>
      </p>
      <p className="mt-1">Severity: {record.severity}</p>
      <p className="mt-1 break-words">{record.summary}</p>
      <p className="mt-1">
        {record.fixedVersion === null ? "No fixed version" : `Fixed in ${record.fixedVersion}`}
      </p>
    </li>
  );
}

function vulnerabilitiesContent(certificate: DeathCertificate) {
  const { vulnerabilities, sources } = certificate;
  if (vulnerabilities.length > 0) {
    return (
      <ul className="space-y-2">
        {vulnerabilities.map((record, index) => (
          <VulnerabilityItem key={`${record.id}-${index}`} record={record} />
        ))}
      </ul>
    );
  }
  if (sources.osv === "ok") return <p>No known vulnerabilities</p>;
  return <p>Vulnerability data unavailable, so this package may still have known vulnerabilities</p>;
}

function packageDeprecationText(certificate: DeathCertificate): string {
  if (certificate.packageDeprecated === null) return "Unknown";
  if (!certificate.packageDeprecated) return "Not deprecated";
  return certificate.packageDeprecationMessage === null
    ? "Deprecated on npm"
    : `Deprecated on npm: ${certificate.packageDeprecationMessage}`;
}

function versionDeprecationText(certificate: DeathCertificate): string {
  if (certificate.versionDeprecated === null) return "Unknown";
  if (!certificate.versionDeprecated) return "Not deprecated";
  // The per-version message is shown only when the package itself is not deprecated (Req 7.11).
  if (certificate.packageDeprecated === true) return "Deprecated";
  const version = certificate.resolvedVersion ?? "resolved version";
  const message =
    certificate.versionDeprecationMessage === null ? "" : `: ${certificate.versionDeprecationMessage}`;
  // npm messages often end with their own full stop, so add one only when it is missing.
  const separator = /[.!?]\s*$/.test(message) ? " " : ". ";
  const latest =
    certificate.latestVersion === null ? "" : `${separator}Latest version: ${certificate.latestVersion}`;
  return `${version} is deprecated${message}${latest}`;
}

function archivedText(archived: boolean | null): string {
  if (archived === null) return "Unknown";
  return archived ? "Archived" : "Not archived";
}

function nullable(value: string | number | null): string {
  if (value === null) return "Unknown";
  return typeof value === "number" ? value.toLocaleString("en-US") : value;
}

export function DeathCertificateDrawer({
  certificate,
  scanTime,
  onClose,
  graveState,
  revival,
}: DeathCertificateDrawerProps) {
  const isRevived = graveState === "revived";
  const isUnknown = certificate.verdict === "unknown";
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const panel = panelRef.current;
    if (panel === null) return;
    panel.focus();

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function focusables(): HTMLElement[] {
      return panel === null ? [] : Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || panel === null) return;
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (first === undefined || last === undefined) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !panel.contains(active);
      if (event.shiftKey) {
        if (outside || active === first || active === panel) {
          event.preventDefault();
          last.focus();
        }
      } else if (outside || active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function onFocusIn(event: FocusEvent) {
      if (panel === null) return;
      if (event.target instanceof Node && !panel.contains(event.target)) {
        (focusables()[0] ?? panel).focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  const notices = partialDataNotices(certificate.sources);
  const messages = sourceMessages(certificate.sources);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="h-full w-full max-w-xl overflow-y-auto border-l-4 border-double border-ink-muted bg-parchment p-6 text-ink shadow-[inset_0_0_60px_rgba(90,67,40,0.35)] outline-none"
      >
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-wide text-ink-muted">Death certificate</p>
            <h2 id={titleId} className="break-words text-2xl font-bold">
              {certificate.name}
            </h2>
            {isRevived && <ResurrectionBadge className="mt-2" />}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded border border-ink-muted px-3 py-1 text-sm hover:bg-parchment-deep focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink-accent"
          >
            Close
          </button>
        </header>

        <p className="mt-4 text-lg font-semibold">
          Verdict: {VERDICT_LABEL[certificate.verdict]}
          <span className="ml-3 text-sm font-normal text-ink-muted">
            {isUnknown ? "Dead score unavailable" : `Dead score ${certificate.deadScore} / 100`}
          </span>
        </p>
        <p className="mt-1 break-words text-sm">{certificate.verdictReason}</p>

        <Section title="Package">
          <dl>
            <Row label="Declared as">
              {certificate.kinds.length === 0 ? (
                "Unknown"
              ) : (
                <ul>
                  {certificate.kinds.map((kind) => (
                    <li key={kind}>
                      {KIND_LABEL[kind]}: {nullable(certificate.specifiers[kind] ?? null)}
                    </li>
                  ))}
                </ul>
              )}
            </Row>
            <Row label="Resolved version">{resolvedVersionText(certificate)}</Row>
            <Row label="Latest version">{nullable(certificate.latestVersion)}</Row>
            <Row label="Package deprecation">{packageDeprecationText(certificate)}</Row>
            <Row label="Version deprecation">{versionDeprecationText(certificate)}</Row>
            <Row label="Last published">
              {certificate.lastPublish === null
                ? "Unknown"
                : formatDateWithDaysBefore(certificate.lastPublish, scanTime)}
            </Row>
            <Row label="Last push">
              {certificate.lastPushDate === null
                ? "Unknown"
                : formatDateWithDaysBefore(certificate.lastPushDate, scanTime)}
            </Row>
            <Row label="Archived status">{archivedText(certificate.archived)}</Row>
            <Row label="Weekly downloads">{nullable(certificate.weeklyDownloads)}</Row>
            <Row label="Maintainers">{nullable(certificate.maintainerCount)}</Row>
          </dl>
          {messages.length > 0 && (
            <ul className="mt-2 list-disc pl-5">
              {messages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-ink-muted">Scan date: {formatScanDate(scanTime)}</p>
        </Section>

        {isUnknown ? (
          <Section title="Why unknown">
            <ul className="list-disc space-y-1 pl-5">
              {unknownReasons(certificate).map((reason, index) => (
                <li key={`${index}-${reason}`} className="break-words">
                  {reason}
                </li>
              ))}
            </ul>
          </Section>
        ) : (
          <Section title="Why this score">
            {certificate.scoreReasons.length === 0 ? (
              <p>No risk signals added to the score</p>
            ) : (
              <ul className="list-disc space-y-1 pl-5">
                {certificate.scoreReasons.map((reason, index) => (
                  <li key={`${index}-${reason}`} className="break-words">
                    {reason}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}

        <Section title={`Vulnerabilities (${certificate.vulnerabilities.length})`}>
          {vulnerabilitiesContent(certificate)}
        </Section>

        <Section title="Not checked">
          {certificate.unknownSignals.length === 0 ? (
            <p>Every signal was checked</p>
          ) : (
            <ul className="list-disc pl-5">
              {certificate.unknownSignals.map((name) => (
                <li key={name}>{signalLabel(name)}</li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Data sources">
          <ul className="space-y-1">
            {SOURCE_ORDER.map((source) => (
              <li key={source}>
                {SOURCE_LABEL[source]}: {STATUS_LABEL[certificate.sources[source]]}
              </li>
            ))}
          </ul>
          {notices.length > 0 && (
            <ul className="mt-3 space-y-2" aria-label="Partial data notices">
              {notices.map((notice) => (
                <li
                  key={notice}
                  className="rounded border border-amber-800 bg-amber-100 p-2 text-amber-950"
                >
                  {notice}
                </li>
              ))}
            </ul>
          )}
        </Section>

        {isRevived && revival != null && <ResurrectionSection entry={revival} />}
      </div>
    </div>
  );
}
