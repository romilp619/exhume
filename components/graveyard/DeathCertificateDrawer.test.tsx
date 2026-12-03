import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraveState, RevivalEntry } from "@/lib/revived/types";
import type { DeathCertificate } from "@/lib/types";
import { DeathCertificateDrawer } from "./DeathCertificateDrawer";
import { RESURRECTION_BADGE_TEXT } from "./ResurrectionBadge";

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
  Reflect.deleteProperty(navigator, "clipboard");
});

const SCAN_TIME = "2026-11-30T12:00:00.000Z";
const XSS = "<img src=x onerror=alert(1)>";

function makeCertificate(overrides: Partial<DeathCertificate> = {}): DeathCertificate {
  return {
    name: "left-pad",
    kinds: ["runtime", "dev"],
    specifiers: { runtime: "^1.0.0", dev: "1.3.0" },
    resolvedVersion: "1.3.0",
    latestVersion: "1.3.0",
    lastPublish: "2021-03-04T10:00:00.000Z",
    lastPushDate: "2026-11-29T12:00:00.000Z",
    vulnerabilities: [
      {
        id: "GHSA-aaaa-bbbb-cccc",
        severity: "high",
        summary: "Prototype pollution in left-pad",
        fixedVersion: "1.3.1",
      },
      {
        id: "GHSA-dddd-eeee-ffff",
        severity: "unknown",
        summary: "Denial of service",
        fixedVersion: null,
      },
    ],
    packageDeprecated: true,
    packageDeprecationMessage: "use String.prototype.padStart",
    versionDeprecated: true,
    versionDeprecationMessage: "version message",
    archived: true,
    weeklyDownloads: 1234567,
    maintainerCount: 3,
    deadScore: 62,
    scoreReasons: ["Package is deprecated on npm", "No release for 2,097 days"],
    unknownSignals: [],
    verdict: "dead",
    verdictReason: "Deprecated on npm",
    sources: { npm: "ok", downloads: "ok", osv: "ok", github: "ok" },
    ...overrides,
  };
}

function renderDrawer(overrides: Partial<DeathCertificate> = {}, onClose = vi.fn()) {
  const result = render(
    <DeathCertificateDrawer
      certificate={makeCertificate(overrides)}
      scanTime={SCAN_TIME}
      onClose={onClose}
    />,
  );
  return { ...result, onClose };
}

/** The value cell next to a row label such as "Last published". */
function rowValue(label: string): HTMLElement {
  const value = screen.getByText(label).nextElementSibling;
  if (!(value instanceof HTMLElement)) throw new Error(`No value cell for row "${label}"`);
  return value;
}

function section(title: string): HTMLElement {
  const element = screen.getByRole("heading", { name: title }).closest("section");
  if (element === null) throw new Error(`No section "${title}"`);
  return element;
}

describe("DeathCertificateDrawer dialog semantics", () => {
  it("exposes a modal dialog named by the package name", () => {
    renderDrawer();
    const dialog = screen.getByRole("dialog", { name: "left-pad" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByRole("heading", { level: 2, name: "left-pad" })).toBeInTheDocument();
  });

  it("names a scoped package in the dialog name", () => {
    renderDrawer({ name: "@scope/pkg" });
    expect(screen.getByRole("dialog", { name: /@scope\/pkg/ })).toBeInTheDocument();
  });
});

describe("DeathCertificateDrawer parchment styling", () => {
  it("renders the dialog panel with a parchment background and ink text", () => {
    renderDrawer();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("bg-parchment");
    expect(dialog).toHaveClass("text-ink");
  });
});

describe("DeathCertificateDrawer focus", () => {
  it("moves focus into the dialog on open", () => {
    renderDrawer();
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("keeps Tab inside the dialog and wraps from last to first", async () => {
    const user = userEvent.setup();
    renderDrawer();
    const dialog = screen.getByRole("dialog");
    const close = screen.getByRole("button", { name: "Close" });
    const first = screen.getByRole("link", { name: "GHSA-aaaa-bbbb-cccc" });
    const second = screen.getByRole("link", { name: "GHSA-dddd-eeee-ffff" });

    await user.tab();
    expect(close).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();
    await user.tab();
    expect(second).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("wraps Shift+Tab from the first control to the last, and from the dialog itself", async () => {
    const user = userEvent.setup();
    renderDrawer();
    const close = screen.getByRole("button", { name: "Close" });
    const second = screen.getByRole("link", { name: "GHSA-dddd-eeee-ffff" });

    // Focus starts on the dialog container.
    await user.tab({ shift: true });
    expect(second).toHaveFocus();

    close.focus();
    await user.tab({ shift: true });
    expect(second).toHaveFocus();
  });

  it("pulls focus back inside when something outside the dialog gets focus", () => {
    render(
      <div>
        <button type="button">Outside</button>
        <DeathCertificateDrawer
          certificate={makeCertificate()}
          scanTime={SCAN_TIME}
          onClose={vi.fn()}
        />
      </div>,
    );
    const dialog = screen.getByRole("dialog");
    screen.getByRole("button", { name: "Outside" }).focus();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });

  it("locks body scroll while open and restores it on unmount", () => {
    document.body.style.overflow = "auto";
    const { unmount } = renderDrawer();
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("auto");
  });
});

describe("DeathCertificateDrawer closing", () => {
  it("calls onClose on Escape", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDrawer();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when the close button is activated", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDrawer();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose on a backdrop press but not on a press inside the dialog", () => {
    const { onClose } = renderDrawer();
    const dialog = screen.getByRole("dialog");
    fireEvent.mouseDown(dialog);
    expect(onClose).not.toHaveBeenCalled();
    const backdrop = dialog.parentElement;
    if (backdrop === null) throw new Error("No backdrop");
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses the latest onClose callback after a re-render", async () => {
    const user = userEvent.setup();
    const first = vi.fn();
    const second = vi.fn();
    const certificate = makeCertificate();
    const { rerender } = render(
      <DeathCertificateDrawer certificate={certificate} scanTime={SCAN_TIME} onClose={first} />,
    );
    rerender(
      <DeathCertificateDrawer certificate={certificate} scanTime={SCAN_TIME} onClose={second} />,
    );
    await user.keyboard("{Escape}");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe("DeathCertificateDrawer fields", () => {
  it("shows every certificate field", () => {
    renderDrawer();
    expect(screen.getByText("Verdict: Dead")).toBeInTheDocument();
    expect(screen.getByText("Dead score 62 / 100")).toBeInTheDocument();
    expect(screen.getByText("Deprecated on npm", { selector: "p" })).toBeInTheDocument();

    const declared = within(rowValue("Declared as"));
    expect(declared.getByText("runtime: ^1.0.0")).toBeInTheDocument();
    expect(declared.getByText("dev: 1.3.0")).toBeInTheDocument();
    expect(rowValue("Resolved version")).toHaveTextContent("1.3.0");
    expect(rowValue("Latest version")).toHaveTextContent("1.3.0");
    expect(rowValue("Package deprecation")).toHaveTextContent(
      "Deprecated on npm: use String.prototype.padStart",
    );
    expect(rowValue("Archived status")).toHaveTextContent("Archived");
    expect(rowValue("Weekly downloads")).toHaveTextContent("1,234,567");
    expect(rowValue("Maintainers")).toHaveTextContent("3");

    const why = within(section("Why this score"));
    expect(why.getByText("Package is deprecated on npm")).toBeInTheDocument();
    expect(why.getByText("No release for 2,097 days")).toBeInTheDocument();
  });

  it("shows each data source status", () => {
    renderDrawer({ sources: { npm: "ok", downloads: "timeout", osv: "ok", github: "not_found" } });
    const sources = within(section("Data sources"));
    expect(sources.getByText("npm registry: OK")).toBeInTheDocument();
    expect(sources.getByText("npm downloads: Timed out")).toBeInTheDocument();
    expect(sources.getByText("OSV.dev: OK")).toBeInTheDocument();
    expect(sources.getByText("GitHub: Not found")).toBeInTheDocument();
  });

  it("shows the per-version deprecation message when only the version is deprecated", () => {
    renderDrawer({
      packageDeprecated: false,
      packageDeprecationMessage: null,
      versionDeprecated: true,
      versionDeprecationMessage: "use 1.2.0 instead",
      resolvedVersion: "1.1.0",
      latestVersion: "2.0.0",
    });
    expect(rowValue("Package deprecation")).toHaveTextContent("Not deprecated");
    expect(rowValue("Version deprecation")).toHaveTextContent(
      "1.1.0 is deprecated: use 1.2.0 instead. Latest version: 2.0.0",
    );
  });

  it.each([".", "!", "?"])(
    "adds no second full stop before Latest version when the message ends with %s",
    (end) => {
      renderDrawer({
        packageDeprecated: false,
        packageDeprecationMessage: null,
        versionDeprecated: true,
        versionDeprecationMessage: `Please see the docs for other options${end}`,
        resolvedVersion: "9.39.4",
        latestVersion: "10.16.0",
      });
      expect(rowValue("Version deprecation")).toHaveTextContent(
        `9.39.4 is deprecated: Please see the docs for other options${end} Latest version: 10.16.0`,
      );
      expect(rowValue("Version deprecation")).not.toHaveTextContent(/[.!?]\.|\.\./);
    },
  );

  it("adds a full stop before Latest version when the message has no final punctuation", () => {
    renderDrawer({
      packageDeprecated: false,
      packageDeprecationMessage: null,
      versionDeprecated: true,
      versionDeprecationMessage: "use 1.2.0 instead",
      resolvedVersion: "1.1.0",
      latestVersion: "2.0.0",
    });
    expect(rowValue("Version deprecation")).toHaveTextContent(
      /^1\.1\.0 is deprecated: use 1\.2\.0 instead\. Latest version: 2\.0\.0$/,
    );
  });

  it("does not repeat the version message when the whole package is deprecated", () => {
    renderDrawer();
    expect(rowValue("Version deprecation")).toHaveTextContent(/^Deprecated$/);
    expect(screen.queryByText(/version message/)).not.toBeInTheDocument();
  });

  it("shows Deprecated on npm when the package is deprecated without a message", () => {
    renderDrawer({ packageDeprecationMessage: null });
    expect(rowValue("Package deprecation")).toHaveTextContent(/^Deprecated on npm$/);
  });

  it("shows Not archived and Not deprecated for clean values", () => {
    renderDrawer({ archived: false, packageDeprecated: false, versionDeprecated: false });
    expect(rowValue("Archived status")).toHaveTextContent("Not archived");
    expect(rowValue("Package deprecation")).toHaveTextContent("Not deprecated");
    expect(rowValue("Version deprecation")).toHaveTextContent("Not deprecated");
  });

  it("shows Unknown for every value that was not collected", () => {
    renderDrawer({
      kinds: [],
      specifiers: {},
      resolvedVersion: null,
      latestVersion: null,
      lastPublish: null,
      lastPushDate: null,
      packageDeprecated: null,
      packageDeprecationMessage: null,
      versionDeprecated: null,
      versionDeprecationMessage: null,
      archived: null,
      weeklyDownloads: null,
      maintainerCount: null,
      sources: { npm: "error", downloads: "error", osv: "error", github: "error" },
    });
    for (const label of [
      "Declared as",
      "Resolved version",
      "Latest version",
      "Package deprecation",
      "Version deprecation",
      "Last published",
      "Last push",
      "Archived status",
      "Weekly downloads",
      "Maintainers",
    ]) {
      expect(rowValue(label)).toHaveTextContent(/^Unknown$/);
    }
  });

  it("explains when no published version matches the declared specifier", () => {
    renderDrawer({
      resolvedVersion: null,
      specifiers: { runtime: "^9.0.0" },
      kinds: ["runtime"],
    });
    expect(rowValue("Resolved version")).toHaveTextContent("No published version matches ^9.0.0");
  });

  it("shows a message when there are no score reasons", () => {
    renderDrawer({ scoreReasons: [], deadScore: 0, verdict: "healthy" });
    expect(screen.getByText("Verdict: Healthy")).toBeInTheDocument();
    expect(screen.getByText("No risk signals added to the score")).toBeInTheDocument();
  });
});

describe("DeathCertificateDrawer dates", () => {
  it("shows each date as an absolute date and as whole days before scanTime", () => {
    renderDrawer();
    expect(rowValue("Last published")).toHaveTextContent(
      "2021-03-04 (2,097 days before the scan)",
    );
    expect(rowValue("Last push")).toHaveTextContent("2026-11-29 (1 day before the scan)");
    expect(screen.getByText("Scan date: 2026-11-30")).toBeInTheDocument();
  });

  it("measures days from the injected scanTime, not from the current clock", () => {
    const { rerender } = renderDrawer({ lastPublish: "2020-01-01T00:00:00.000Z" });
    expect(rowValue("Last published")).toHaveTextContent(
      "2020-01-01 (2,525 days before the scan)",
    );
    rerender(
      <DeathCertificateDrawer
        certificate={makeCertificate({ lastPublish: "2020-01-01T00:00:00.000Z" })}
        scanTime="2020-01-11T00:00:00.000Z"
        onClose={vi.fn()}
      />,
    );
    expect(rowValue("Last published")).toHaveTextContent("2020-01-01 (10 days before the scan)");
    expect(screen.getByText("Scan date: 2020-01-11")).toBeInTheDocument();
  });
});

describe("DeathCertificateDrawer vulnerabilities", () => {
  it("lists each record with severity, summary, fix, and an osv.dev link", () => {
    renderDrawer();
    expect(screen.getByRole("heading", { name: "Vulnerabilities (2)" })).toBeInTheDocument();
    const items = within(section("Vulnerabilities (2)")).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    const first = within(items[0] as HTMLElement);
    expect(first.getByRole("link", { name: "GHSA-aaaa-bbbb-cccc" })).toHaveAttribute(
      "href",
      "https://osv.dev/vulnerability/GHSA-aaaa-bbbb-cccc",
    );
    expect(first.getByText("Severity: high")).toBeInTheDocument();
    expect(first.getByText("Prototype pollution in left-pad")).toBeInTheDocument();
    expect(first.getByText("Fixed in 1.3.1")).toBeInTheDocument();

    const second = within(items[1] as HTMLElement);
    expect(second.getByText("Severity: unknown")).toBeInTheDocument();
    expect(second.getByText("No fixed version")).toBeInTheDocument();
  });

  it("opens advisory links safely in a new tab", () => {
    renderDrawer();
    const link = screen.getByRole("link", { name: "GHSA-aaaa-bbbb-cccc" });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  });

  it("URL-encodes the advisory id in the link", () => {
    renderDrawer({
      vulnerabilities: [
        { id: "GHSA/x y?z#1", severity: "low", summary: "s", fixedVersion: null },
      ],
    });
    expect(screen.getByRole("link", { name: "GHSA/x y?z#1" })).toHaveAttribute(
      "href",
      "https://osv.dev/vulnerability/GHSA%2Fx%20y%3Fz%231",
    );
  });

  it('shows "No known vulnerabilities" only when OSV answered', () => {
    renderDrawer({ vulnerabilities: [] });
    expect(screen.getByText("No known vulnerabilities")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Vulnerabilities (0)" })).toBeInTheDocument();
  });

  it("does not claim a clean result when OSV data is missing", () => {
    renderDrawer({
      vulnerabilities: [],
      sources: { npm: "ok", downloads: "ok", osv: "timeout", github: "ok" },
    });
    expect(screen.queryByText("No known vulnerabilities")).not.toBeInTheDocument();
    expect(
      screen.getByText(/Vulnerability data unavailable, so this package may still have known/),
    ).toBeInTheDocument();
  });
});

describe("DeathCertificateDrawer partial data", () => {
  it("shows no notices when every source is ok", () => {
    renderDrawer();
    expect(screen.queryByRole("list", { name: "Partial data notices" })).not.toBeInTheDocument();
  });

  it("shows one notice per source with a data gap, naming cause and unknown fields", () => {
    renderDrawer({
      sources: { npm: "ok", downloads: "error", osv: "timeout", github: "rate_limited" },
    });
    const notices = within(screen.getByRole("list", { name: "Partial data notices" }));
    expect(notices.getAllByRole("listitem")).toHaveLength(3);
    expect(
      notices.getByText("GitHub rate limit reached, archived status and last push date unknown"),
    ).toBeInTheDocument();
    expect(
      notices.getByText("OSV.dev request timed out, vulnerabilities unknown"),
    ).toBeInTheDocument();
    expect(
      notices.getByText("npm downloads request failed, weekly downloads unknown"),
    ).toBeInTheDocument();
  });

  it("shows the npm gap with all four unknown fields", () => {
    renderDrawer({ sources: { npm: "timeout", downloads: "ok", osv: "ok", github: "ok" } });
    expect(
      screen.getByText(
        "npm registry request timed out, versions, last publish date, deprecation status, and maintainer count unknown",
      ),
    ).toBeInTheDocument();
  });

  it("shows the npm not-found message and notice", () => {
    renderDrawer({
      resolvedVersion: null,
      sources: { npm: "not_found", downloads: "not_found", osv: "ok", github: "not_applicable" },
    });
    expect(screen.getByText("Package not found on the npm registry")).toBeInTheDocument();
    expect(rowValue("Resolved version")).toHaveTextContent(/^Unknown$/);
  });

  it("shows the non-GitHub repository message without a GitHub notice", () => {
    renderDrawer({
      archived: null,
      lastPushDate: null,
      sources: { npm: "ok", downloads: "ok", osv: "ok", github: "not_applicable" },
    });
    expect(screen.getByText("Source repository is not on GitHub")).toBeInTheDocument();
    expect(screen.getByText("GitHub: Not applicable")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Partial data notices" })).not.toBeInTheDocument();
  });

  it("shows the GitHub not-found message", () => {
    renderDrawer({ sources: { npm: "ok", downloads: "ok", osv: "ok", github: "not_found" } });
    expect(screen.getByText("Source repository not found on GitHub")).toBeInTheDocument();
  });
});

describe("DeathCertificateDrawer Not checked", () => {
  it("lists each unknown signal by its plain-language name", () => {
    renderDrawer({ unknownSignals: ["archived", "daysSincePush", "somethingNew"] });
    const notChecked = within(section("Not checked"));
    expect(notChecked.getByText("Archived status")).toBeInTheDocument();
    expect(notChecked.getByText("Days since last push")).toBeInTheDocument();
    expect(notChecked.getByText("somethingNew")).toBeInTheDocument();
    expect(notChecked.queryByText("Every signal was checked")).not.toBeInTheDocument();
  });

  it("says every signal was checked when none are unknown", () => {
    renderDrawer({ unknownSignals: [] });
    expect(within(section("Not checked")).getByText("Every signal was checked")).toBeInTheDocument();
  });
});

describe("DeathCertificateDrawer escaping of external text", () => {
  it("renders a deprecation message containing markup as text", () => {
    const { container } = renderDrawer({ packageDeprecationMessage: XSS });
    expect(container.querySelector("img")).toBeNull();
    expect(document.body.querySelector("img")).toBeNull();
    expect(rowValue("Package deprecation")).toHaveTextContent(`Deprecated on npm: ${XSS}`);
  });

  it("renders a version deprecation message containing markup as text", () => {
    renderDrawer({
      packageDeprecated: false,
      packageDeprecationMessage: null,
      versionDeprecated: true,
      versionDeprecationMessage: XSS,
    });
    expect(document.body.querySelector("img")).toBeNull();
    expect(rowValue("Version deprecation")).toHaveTextContent(XSS);
  });

  it("renders a vulnerability summary containing markup as text", () => {
    renderDrawer({
      vulnerabilities: [
        { id: "GHSA-xxxx-yyyy-zzzz", severity: "high", summary: XSS, fixedVersion: null },
      ],
    });
    expect(document.body.querySelector("img")).toBeNull();
    expect(screen.getByText(XSS)).toBeInTheDocument();
  });

  it("renders markup in a score reason, the verdict reason, and the name as text", () => {
    renderDrawer({
      name: "<b>pkg</b>",
      scoreReasons: [XSS],
      verdictReason: "<script>alert(1)</script>",
    });
    expect(document.body.querySelector("img, script, b")).toBeNull();
    expect(within(section("Why this score")).getByText(XSS)).toBeInTheDocument();
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "<b>pkg</b>" })).toBeInTheDocument();
  });

  it("does not build a javascript: link from an advisory id", () => {
    renderDrawer({
      vulnerabilities: [
        { id: "javascript:alert(1)", severity: "low", summary: "s", fixedVersion: null },
      ],
    });
    const href = screen.getByRole("link", { name: "javascript:alert(1)" }).getAttribute("href");
    expect(href?.startsWith("https://osv.dev/vulnerability/")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Resurrection (Req 15.4, 16.1, 16.9, 16.10, 16.11)
// ---------------------------------------------------------------------------

function makeRevival(overrides: Partial<RevivalEntry> = {}): RevivalEntry {
  return {
    package: "left-pad",
    originalVersion: "1.3.0",
    revivedVersion: "1.3.1",
    publishedName: "@exhume/left-pad",
    properties: 4,
    totalInputs: 4000,
    cvesFixed: [{ id: "CVE-2099-0001", summary: "Revival CVE summary" }],
    behaviorChanges: [],
    crew: [
      { agent: "Archaeologist", firstEntryDate: "2026-01-02" },
      { agent: "Surgeon", firstEntryDate: "2026-01-03" },
      { agent: "Exorcist", firstEntryDate: "2026-01-04" },
      { agent: "Witness", firstEntryDate: "2026-01-05" },
    ],
    testedAt: "2026-01-06T10:00:00.000Z",
    gitCommit: "0123456789abcdef0123456789abcdef01234567",
    ...overrides,
  };
}

function renderRevivedDrawer(
  options: { revival?: RevivalEntry | null; onClose?: () => void } = {},
) {
  const onClose = options.onClose ?? vi.fn();
  const result = render(
    <DeathCertificateDrawer
      certificate={makeCertificate()}
      scanTime={SCAN_TIME}
      onClose={onClose}
      graveState="revived"
      revival={"revival" in options ? options.revival : makeRevival()}
    />,
  );
  return { ...result, onClose };
}

/** HTML with generated ids removed, so two renders of the same drawer compare equal. */
function stableHtml(container: HTMLElement): string {
  return container.innerHTML.replace(/\s(id|aria-labelledby)="[^"]*"/g, "");
}

function expectNoResurrection() {
  expect(screen.queryByText(RESURRECTION_BADGE_TEXT)).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Resurrection" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Copy snippet" })).not.toBeInTheDocument();
  expect(screen.queryByText("Revived by:")).not.toBeInTheDocument();
}

describe("DeathCertificateDrawer without a revived grave state", () => {
  it("shows no badge and no Resurrection section when the new props are omitted", () => {
    renderDrawer();
    expectNoResurrection();
  });

  it.each<GraveState>(["dead", "at-risk", "healthy"])(
    "shows no badge and no Resurrection section for %s even when a Revival_Entry is passed",
    (graveState) => {
      render(
        <DeathCertificateDrawer
          certificate={makeCertificate()}
          scanTime={SCAN_TIME}
          onClose={vi.fn()}
          graveState={graveState}
          revival={makeRevival()}
        />,
      );
      expectNoResurrection();
    },
  );

  it.each<GraveState>(["dead", "at-risk", "healthy"])(
    "renders the same markup as when the props are omitted for %s",
    (graveState) => {
      const certificate = makeCertificate();
      const omitted = render(
        <DeathCertificateDrawer certificate={certificate} scanTime={SCAN_TIME} onClose={vi.fn()} />,
      );
      const before = stableHtml(omitted.container);
      omitted.unmount();

      const withProps = render(
        <DeathCertificateDrawer
          certificate={certificate}
          scanTime={SCAN_TIME}
          onClose={vi.fn()}
          graveState={graveState}
          revival={makeRevival()}
        />,
      );
      expect(stableHtml(withProps.container)).toBe(before);
    },
  );

  it("keeps the existing sections when no Resurrection section is shown", () => {
    renderDrawer();
    for (const title of [
      "Why this score",
      "Vulnerabilities (2)",
      "Not checked",
      "Data sources",
    ]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
  });
});

describe("DeathCertificateDrawer with a revived grave state", () => {
  it("shows the Resurrection_Badge in the heading area, after the package name", () => {
    renderRevivedDrawer();
    const badge = screen.getByText(RESURRECTION_BADGE_TEXT);
    expect(RESURRECTION_BADGE_TEXT).toBe("Resurrection available");
    const header = screen.getByRole("heading", { level: 2, name: "left-pad" }).closest("header");
    expect(header).not.toBeNull();
    expect(header).toContainElement(badge);
    expect(screen.getAllByText(RESURRECTION_BADGE_TEXT)).toHaveLength(1);
  });

  it("keeps the dialog name as the package name only", () => {
    renderRevivedDrawer();
    expect(screen.getByRole("dialog", { name: "left-pad" })).toBeInTheDocument();
  });

  it("shows the Resurrection section with the Revival_Entry values", () => {
    renderRevivedDrawer();
    const resurrection = screen.getByRole("region", { name: "Resurrection" });
    const inside = within(resurrection);
    expect(inside.getByText("Original version").nextElementSibling).toHaveTextContent(/^1\.3\.0$/);
    expect(inside.getByText("Revived version").nextElementSibling).toHaveTextContent(/^1\.3\.1$/);
    expect(inside.getByText("Published name").nextElementSibling).toHaveTextContent(
      /^@exhume\/left-pad$/,
    );
    expect(inside.getByText("Inputs tested").nextElementSibling).toHaveTextContent(/^4,000$/);
    expect(inside.getByText("Revival CVE summary")).toBeInTheDocument();
    expect(inside.getByText("Revived by:").parentElement).toHaveTextContent(
      "Revived by: Archaeologist (2026-01-02), Surgeon (2026-01-03), Exorcist (2026-01-04), Witness (2026-01-05)",
    );
    expect(inside.getByText("revived/left-pad/RESURRECTION.md")).toBeInTheDocument();
    expect(inside.getByRole("button", { name: "Copy snippet" })).toBeInTheDocument();
  });

  it("renders the section after the existing sections and leaves them unchanged", () => {
    const { container } = renderRevivedDrawer();
    expect(screen.getByRole("heading", { name: "Why this score" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Vulnerabilities (2)" })).toBeInTheDocument();
    expect(rowValue("Resolved version")).toHaveTextContent("1.3.0");
    expect(rowValue("Weekly downloads")).toHaveTextContent("1,234,567");

    const sections = Array.from(container.querySelectorAll("section"));
    expect(sections.length).toBeGreaterThan(1);
    expect(sections[sections.length - 1]).toBe(screen.getByRole("region", { name: "Resurrection" }));
  });

  it("shows the badge but no section when revived without a Revival_Entry", () => {
    renderRevivedDrawer({ revival: null });
    expect(screen.getByText(RESURRECTION_BADGE_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Resurrection" })).not.toBeInTheDocument();
  });

  it("shows the badge but no section when revived and revival is omitted", () => {
    render(
      <DeathCertificateDrawer
        certificate={makeCertificate()}
        scanTime={SCAN_TIME}
        onClose={vi.fn()}
        graveState="revived"
      />,
    );
    expect(screen.getByText(RESURRECTION_BADGE_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Resurrection" })).not.toBeInTheDocument();
  });

  it("renders Revival_Entry values containing markup as text", () => {
    renderRevivedDrawer({
      revival: makeRevival({
        cvesFixed: [{ id: "CVE-2099-0002", summary: XSS }],
        behaviorChanges: [
          {
            cve: "CVE-2099-0002",
            function: "<script>alert(1)</script>",
            exampleInputs: [XSS],
            originalOutput: XSS,
            revivedOutput: "<b>x</b>",
          },
        ],
        gitCommit: XSS,
      }),
    });
    expect(document.body.querySelector("img, script, b")).toBeNull();
    const resurrection = within(screen.getByRole("region", { name: "Resurrection" }));
    expect(resurrection.getByText(XSS, { selector: "p" })).toBeInTheDocument();
    expect(resurrection.getByText("Git commit").nextElementSibling).toHaveTextContent(XSS);
  });
});

describe("DeathCertificateDrawer focus with the Resurrection section", () => {
  it("moves focus into the dialog on open", () => {
    renderRevivedDrawer();
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("tabs through the heading, vulnerability, CVE, and copy controls, then wraps to Close", async () => {
    const user = userEvent.setup();
    renderRevivedDrawer();
    const dialog = screen.getByRole("dialog");
    const order = [
      screen.getByRole("button", { name: "Close" }),
      screen.getByRole("link", { name: "GHSA-aaaa-bbbb-cccc" }),
      screen.getByRole("link", { name: "GHSA-dddd-eeee-ffff" }),
      screen.getByRole("link", { name: "CVE-2099-0001" }),
      screen.getByRole("button", { name: "Copy snippet" }),
    ];

    for (const control of order) {
      await user.tab();
      expect(control).toHaveFocus();
    }
    await user.tab();
    expect(order[0]).toHaveFocus();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("wraps Shift+Tab from Close to the Copy snippet button in the section", async () => {
    const user = userEvent.setup();
    renderRevivedDrawer();
    const close = screen.getByRole("button", { name: "Close" });
    const copy = screen.getByRole("button", { name: "Copy snippet" });

    await user.tab({ shift: true });
    expect(copy).toHaveFocus();

    close.focus();
    await user.tab({ shift: true });
    expect(copy).toHaveFocus();
  });

  it("pulls focus back inside when something outside the dialog gets focus", () => {
    render(
      <div>
        <button type="button">Outside</button>
        <DeathCertificateDrawer
          certificate={makeCertificate()}
          scanTime={SCAN_TIME}
          onClose={vi.fn()}
          graveState="revived"
          revival={makeRevival()}
        />
      </div>,
    );
    const dialog = screen.getByRole("dialog");
    screen.getByRole("button", { name: "Outside" }).focus();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });

  it("closes on Escape while focus is on the Copy snippet button", async () => {
    const user = userEvent.setup();
    const { onClose } = renderRevivedDrawer();
    screen.getByRole("button", { name: "Copy snippet" }).focus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps focus on the Copy snippet button after a copy and still closes on Escape", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { onClose } = renderRevivedDrawer();
    const copy = screen.getByRole("button", { name: "Copy snippet" });

    copy.focus();
    fireEvent.click(copy);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copied"));
    expect(copy).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the copy failure message inside the dialog without moving focus", async () => {
    renderRevivedDrawer();
    const copy = screen.getByRole("button", { name: "Copy snippet" });
    copy.focus();
    fireEvent.click(copy);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Copy failed, select the snippet and copy it manually",
      ),
    );
    expect(copy).toHaveFocus();
    expect(screen.getByRole("dialog")).toContainElement(screen.getByRole("status"));
  });

  it("closes on a backdrop press but not on a press inside the Resurrection section", () => {
    const { onClose } = renderRevivedDrawer();
    fireEvent.mouseDown(screen.getByRole("region", { name: "Resurrection" }));
    expect(onClose).not.toHaveBeenCalled();
    const backdrop = screen.getByRole("dialog").parentElement;
    if (backdrop === null) throw new Error("No backdrop");
    fireEvent.mouseDown(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("locks body scroll while open and restores it on unmount", () => {
    document.body.style.overflow = "auto";
    const { unmount } = renderRevivedDrawer();
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("auto");
  });

  it("lets the opener restore focus to the Grave after closing from the section", async () => {
    const user = userEvent.setup();
    function Opener() {
      const [open, setOpen] = useState(false);
      const [restore, setRestore] = useState(false);
      const graveRef = useRef<HTMLButtonElement>(null);
      // Mirrors Graveyard: after the drawer unmounts, the opener restores focus to the Grave.
      useEffect(() => {
        if (restore && !open) graveRef.current?.focus();
      }, [restore, open]);
      return (
        <div>
          <button type="button" ref={graveRef} onClick={() => setOpen(true)}>
            Grave
          </button>
          {open && (
            <DeathCertificateDrawer
              certificate={makeCertificate()}
              scanTime={SCAN_TIME}
              onClose={() => {
                setOpen(false);
                setRestore(true);
              }}
              graveState="revived"
              revival={makeRevival()}
            />
          )}
        </div>
      );
    }
    render(<Opener />);
    const grave = screen.getByRole("button", { name: "Grave" });
    await user.click(grave);
    expect(screen.getByRole("dialog")).toHaveFocus();

    screen.getByRole("button", { name: "Copy snippet" }).focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
    expect(screen.getByRole("button", { name: "Grave" })).toHaveFocus();
  });
});

describe("DeathCertificateDrawer with verdict unknown", () => {
  const TIMEOUT_REASON =
    "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed";
  const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";
  const DEPENDENT_CHECKS =
    "Vulnerability, archive and maintenance checks depend on the npm result, so they could not run";

  const TIMED_OUT: Partial<DeathCertificate> = {
    verdict: "unknown",
    verdictReason: TIMEOUT_REASON,
    deadScore: 0,
    scoreReasons: [],
    resolvedVersion: null,
    vulnerabilities: [],
    sources: { npm: "timeout", downloads: "timeout", osv: "timeout", github: "timeout" },
  };

  const NOT_FOUND: Partial<DeathCertificate> = {
    ...TIMED_OUT,
    verdictReason: NOT_FOUND_REASON,
    sources: {
      npm: "not_found",
      downloads: "not_applicable",
      osv: "not_applicable",
      github: "not_applicable",
    },
  };

  it("shows the verdict label and 'Dead score unavailable'", () => {
    renderDrawer(TIMED_OUT);
    expect(screen.getByText(/^Verdict: Unknown - data unavailable/)).toBeVisible();
    expect(screen.getByText("Dead score unavailable")).toBeVisible();
    expect(screen.queryByText(/Dead score 0 \/ 100/)).not.toBeInTheDocument();
  });

  it("replaces 'Why this score' with a 'Why unknown' section", () => {
    renderDrawer(TIMED_OUT);
    expect(screen.getByRole("heading", { name: "Why unknown" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Why this score" })).not.toBeInTheDocument();
  });

  it("lists the timeout reason and the dependent-checks item for a timed-out npm lookup", () => {
    renderDrawer(TIMED_OUT);
    const items = within(section("Why unknown")).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([TIMEOUT_REASON, DEPENDENT_CHECKS]);
    expect(TIMEOUT_REASON).toContain("metadata is unavailable because the request timed out");
  });

  it("lists partial score reasons after the unknown reasons", () => {
    renderDrawer({ ...TIMED_OUT, scoreReasons: ["Weekly downloads are low"] });
    const items = within(section("Why unknown")).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      TIMEOUT_REASON,
      DEPENDENT_CHECKS,
      "Weekly downloads are low",
    ]);
  });

  it("lists only the exact not_found reason for an npm 404, and keeps the source message", () => {
    renderDrawer(NOT_FOUND);
    const items = within(section("Why unknown")).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([NOT_FOUND_REASON]);
    expect(screen.queryByText(DEPENDENT_CHECKS)).not.toBeInTheDocument();
    expect(screen.getByText("Package not found on the npm registry")).toBeVisible();
  });

  it("leaves other verdicts on 'Why this score'", () => {
    renderDrawer();
    expect(screen.getByRole("heading", { name: "Why this score" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Why unknown" })).not.toBeInTheDocument();
    expect(screen.getByText(/Dead score 62 \/ 100/)).toBeVisible();
  });
});