import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RevivalEntry, RevivedRegistry } from "@/lib/revived/types";
import { sortCertificates } from "@/lib/summary";
import type {
  DataGap,
  DeathCertificate,
  RejectedEntry,
  ScanResult,
  SourceName,
  SourceStatus,
  SummaryTotals,
  UnscannedDependency,
} from "@/lib/types";
import { Graveyard } from "./Graveyard";

afterEach(() => {
  cleanup();
});

const ALL_OK: Record<SourceName, SourceStatus> = {
  npm: "ok",
  downloads: "ok",
  osv: "ok",
  github: "ok",
};

const SCAN_TIME = "2025-06-01T00:00:00.000Z";

function makeCertificate(overrides: Partial<DeathCertificate> = {}): DeathCertificate {
  return {
    name: "left-pad",
    kinds: ["runtime"],
    specifiers: { runtime: "^1.3.0" },
    resolvedVersion: "1.3.0",
    latestVersion: "1.3.0",
    lastPublish: "2020-01-01T00:00:00.000Z",
    lastPushDate: "2020-01-01T00:00:00.000Z",
    vulnerabilities: [],
    packageDeprecated: false,
    packageDeprecationMessage: null,
    versionDeprecated: false,
    versionDeprecationMessage: null,
    archived: false,
    weeklyDownloads: 1000,
    maintainerCount: 2,
    deadScore: 10,
    scoreReasons: ["First reason"],
    unknownSignals: [],
    verdict: "healthy",
    verdictReason: "No signals fired",
    sources: { ...ALL_OK },
    ...overrides,
  };
}

type ResultParts = {
  certificates?: DeathCertificate[];
  unscanned?: UnscannedDependency[];
  rejected?: RejectedEntry[];
  dataGaps?: DataGap[];
  summary?: Partial<SummaryTotals>;
};

function makeResult(parts: ResultParts = {}): ScanResult {
  const certificates = parts.certificates ?? [];
  const unscanned = parts.unscanned ?? [];
  const summary: SummaryTotals = {
    totalDependencies: certificates.length + unscanned.length,
    dead: certificates.filter((c) => c.verdict === "dead").length,
    atRisk: certificates.filter((c) => c.verdict === "at-risk").length,
    unknown: certificates.filter((c) => c.verdict === "unknown").length,
    healthy: certificates.filter((c) => c.verdict === "healthy").length,
    unscanned: unscanned.length,
    vulnerabilityTotal: certificates.reduce((sum, c) => sum + c.vulnerabilities.length, 0),
    vulnerabilityTotalIsMinimum: false,
    ...parts.summary,
  };
  return {
    scanTime: SCAN_TIME,
    certificates,
    unscanned,
    rejected: parts.rejected ?? [],
    summary,
    dataGaps: parts.dataGaps ?? [],
  };
}

/** A mixed result in unsorted order, sorted the way the scan orchestrator sorts it. */
function mixedResult(): ScanResult {
  const certificates = sortCertificates([
    makeCertificate({ name: "zod", verdict: "healthy", deadScore: 0 }),
    makeCertificate({ name: "moment", verdict: "at-risk", deadScore: 45 }),
    makeCertificate({ name: "request", verdict: "dead", deadScore: 80 }),
    makeCertificate({ name: "axios", verdict: "at-risk", deadScore: 45 }),
    makeCertificate({ name: "tslint", verdict: "dead", deadScore: 95 }),
    makeCertificate({ name: "react", verdict: "healthy", deadScore: 0 }),
    makeCertificate({ name: "lodash", verdict: "at-risk", deadScore: 60 }),
  ]);
  return makeResult({ certificates });
}

/** The Grave buttons currently shown. The Healthy_Toggle (it has `aria-controls`) is not a Grave. */
function graveButtons(): HTMLElement[] {
  return within(screen.getByRole("region", { name: "Dependencies" }))
    .getAllByRole("button")
    .filter((button) => !button.hasAttribute("aria-controls"));
}

/** Shows the healthy Graves, which are hidden behind the Healthy_Toggle by default. */
function expandHealthy(): void {
  fireEvent.click(screen.getByRole("button", { name: /^\d+ healthy, show all$/ }));
}

function graveButton(name: string): HTMLElement {
  return within(screen.getByRole("region", { name: "Dependencies" })).getByRole("button", {
    name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, `),
  });
}

function statValue(label: string): string {
  const summary = screen.getByRole("region", { name: "Scan summary" });
  const term = within(summary).getByText(label);
  return term.nextElementSibling?.textContent ?? "";
}

describe("Graveyard", () => {
  describe("Grave order", () => {
    it("renders one Grave per certificate in the order of ScanResult.certificates", () => {
      const result = mixedResult();
      render(<Graveyard result={result} />);
      expandHealthy();
      const buttons = graveButtons();
      expect(buttons).toHaveLength(result.certificates.length);
      result.certificates.forEach((certificate, index) => {
        expect(buttons[index]).toHaveAccessibleName(
          expect.stringContaining(`${certificate.name}, `),
        );
        expect(buttons[index]).toHaveAttribute("data-verdict", certificate.verdict);
      });
    });

    it("lists dead, then at-risk, then healthy, by score descending, then name ascending", () => {
      render(<Graveyard result={mixedResult()} />);
      expect(graveButtons().map((button) => button.getAttribute("data-verdict"))).toEqual([
        "dead",
        "dead",
        "at-risk",
        "at-risk",
        "at-risk",
      ]);
      expandHealthy();
      const buttons = graveButtons();
      expect(buttons.map((button) => button.getAttribute("data-verdict"))).toEqual([
        "dead",
        "dead",
        "at-risk",
        "at-risk",
        "at-risk",
        "healthy",
        "healthy",
      ]);
      const expectedNames = [
        "tslint, Dead",
        "request, Dead",
        "lodash, At risk",
        "axios, At risk",
        "moment, At risk",
        "react, Healthy",
        "zod, Healthy",
      ];
      expectedNames.forEach((name, index) => {
        expect(buttons[index]).toHaveAccessibleName(name);
      });
    });

    it("keeps every Grave in the same section as a plain list", () => {
      render(<Graveyard result={mixedResult()} />);
      const list = screen.getByRole("region", { name: "Dependencies" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(5);
      expandHealthy();
      expect(within(list).getAllByRole("listitem")).toHaveLength(7);
    });
  });

  describe("drawer", () => {
    it("opens the drawer for the selected Grave on the same page when clicked", async () => {
      const user = userEvent.setup();
      const href = window.location.href;
      render(<Graveyard result={mixedResult()} />);
      expandHealthy();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      await user.click(graveButton("lodash"));

      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAccessibleName(expect.stringContaining("lodash"));
      expect(window.location.href).toBe(href);
      expect(screen.getByRole("region", { name: "Scan summary" })).toBeInTheDocument();
      expect(graveButtons()).toHaveLength(7);
    });

    it("opens with the keyboard and moves focus into the dialog", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={mixedResult()} />);

      await user.tab();
      const first = graveButtons()[0];
      expect(first).toHaveFocus();
      await user.keyboard("{Enter}");

      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAccessibleName(expect.stringContaining("tslint"));
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    });

    it("opens with the Space key", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={mixedResult()} />);
      await user.tab();
      await user.keyboard(" ");
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("shows the certificate of the Grave that was activated", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={mixedResult()} />);
      expandHealthy();
      await user.click(graveButton("zod"));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: "zod" })).toBeInTheDocument();
    });

    it("closes with the close button, keeps the result, and restores focus to the Grave", async () => {
      const user = userEvent.setup();
      const result = mixedResult();
      render(<Graveyard result={result} />);
      expandHealthy();
      const grave = graveButton("axios");

      await user.click(grave);
      await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(graveButtons()).toHaveLength(result.certificates.length);
      expect(statValue("Dependencies")).toBe("7");
      expect(graveButton("axios")).toBe(grave);
      expect(grave).toHaveFocus();
    });

    it("closes with Esc, keeps the result, and restores focus to the Grave", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={mixedResult()} />);
      expandHealthy();

      await user.tab();
      const first = graveButtons()[0];
      await user.keyboard("{Enter}");
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      await user.keyboard("{Escape}");

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(graveButtons()).toHaveLength(7);
      expect(first).toHaveFocus();
    });

    it("returns focus to the originating Grave when it is not the first one", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={mixedResult()} />);
      expandHealthy();

      await user.click(graveButton("moment"));
      await user.keyboard("{Escape}");
      expect(graveButton("moment")).toHaveFocus();

      await user.click(graveButton("react"));
      await user.keyboard("{Escape}");
      expect(graveButton("react")).toHaveFocus();
    });

    it("closes the drawer and clears the selection when a new result arrives", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Graveyard result={mixedResult()} />);
      await user.click(graveButton("lodash"));
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      const next = makeResult({
        certificates: [makeCertificate({ name: "lodash", verdict: "dead", deadScore: 90 })],
      });
      rerender(<Graveyard result={next} />);

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(graveButtons()).toHaveLength(1);
      expect(statValue("Dependencies")).toBe("1");
      // No stale focus restore: the new Grave is not focused programmatically.
      expect(graveButton("lodash")).not.toHaveFocus();
    });

    it("does not reopen a drawer for the new result after Esc on a later selection", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Graveyard result={mixedResult()} />);
      await user.click(graveButton("lodash"));
      rerender(<Graveyard result={mixedResult()} />);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      expandHealthy();
      await user.click(graveButton("zod"));
      expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "zod" })).toBeVisible();
    });
  });

  describe("revived registry", () => {
    const revivalEntry: RevivalEntry = {
      package: "request",
      originalVersion: "2.88.2",
      revivedVersion: "2.88.3",
      publishedName: "@exhume/request",
      properties: 12,
      totalInputs: 1200,
      cvesFixed: [{ id: "GHSA-p8p7-x288-28g6", summary: "SSRF in request" }],
      behaviorChanges: [],
      crew: [{ agent: "Archaeologist", firstEntryDate: "2025-05-01" }],
      testedAt: "2025-05-20T00:00:00.000Z",
      gitCommit: "a".repeat(40),
    };
    const registry: RevivedRegistry = { entries: [revivalEntry] };

    function revivableResult(): ScanResult {
      return makeResult({
        certificates: sortCertificates([
          makeCertificate({
            name: "request",
            resolvedVersion: "2.88.2",
            verdict: "dead",
            deadScore: 95,
          }),
          makeCertificate({ name: "lodash", verdict: "at-risk", deadScore: 50 }),
          makeCertificate({ name: "zod", verdict: "healthy", deadScore: 0 }),
        ]),
      });
    }

    it("renders every Grave at its verdict and Revived 0 when the registry is empty", () => {
      const result = mixedResult();
      render(<Graveyard result={result} registry={{ entries: [] }} />);
      expandHealthy();
      const buttons = graveButtons();
      expect(buttons).toHaveLength(result.certificates.length);
      result.certificates.forEach((certificate, index) => {
        expect(buttons[index]).toHaveAttribute("data-verdict", certificate.verdict);
        expect(buttons[index]).not.toHaveAttribute("data-grave-state");
      });
      expect(screen.queryByText("Resurrection available")).not.toBeInTheDocument();
      expect(statValue("Revived")).toBe("0");
      expect(statValue("Dead")).toBe("2");
    });

    it("renders a matched dead certificate as a Revived_Grave and counts it as revived", () => {
      render(<Graveyard result={revivableResult()} registry={registry} />);
      expandHealthy();
      const grave = screen.getByRole("button", { name: "request Revived" });
      expect(grave).toHaveAttribute("data-grave-state", "revived");
      expect(within(grave).getByText("Resurrection available")).toBeInTheDocument();
      expect(graveButton("lodash")).toHaveAccessibleName("lodash, At risk");
      expect(graveButton("zod")).toHaveAccessibleName("zod, Healthy");
      expect(statValue("Revived")).toBe("1");
      expect(statValue("Dead")).toBe("0");
      expect(statValue("At risk")).toBe("1");
    });

    it("keeps the verdict when the resolved version differs from the registry entry", () => {
      const result = makeResult({
        certificates: [makeCertificate({ name: "request", resolvedVersion: "2.88.1", verdict: "dead" })],
      });
      render(<Graveyard result={result} registry={registry} />);
      expect(screen.getByRole("button", { name: "request, Dead" })).toBeInTheDocument();
      expect(statValue("Revived")).toBe("0");
    });

    it("opens the drawer with the Resurrection section on click and returns focus on close", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={revivableResult()} registry={registry} />);
      const grave = screen.getByRole("button", { name: "request Revived" });

      await user.click(grave);
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: "Resurrection" })).toBeInTheDocument();
      expect(within(dialog).getByText("Resurrection available")).toBeInTheDocument();

      await user.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(grave).toHaveFocus();
    });

    it("opens the drawer with Enter and returns focus on Esc", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={revivableResult()} registry={registry} />);
      const grave = screen.getByRole("button", { name: "request Revived" });

      grave.focus();
      expect(grave).toHaveFocus();
      await user.keyboard("{Enter}");
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: "Resurrection" })).toBeInTheDocument();

      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(grave).toHaveFocus();
    });

    it("opens the drawer with Space and returns focus on close", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={revivableResult()} registry={registry} />);
      const grave = screen.getByRole("button", { name: "request Revived" });

      grave.focus();
      await user.keyboard(" ");
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: "Resurrection" })).toBeInTheDocument();

      await user.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(grave).toHaveFocus();
    });

    it("shows no Resurrection section in the drawer of a Grave that is not revived", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={revivableResult()} registry={registry} />);
      await user.click(graveButton("lodash"));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).queryByRole("heading", { name: "Resurrection" })).not.toBeInTheDocument();
      expect(within(dialog).queryByText("Resurrection available")).not.toBeInTheDocument();
    });
  });

  describe("summary totals", () => {
    it("shows dependencies, dead, at-risk and vulnerability totals", () => {
      const certificates = sortCertificates([
        makeCertificate({ name: "a", verdict: "dead", deadScore: 90 }),
        makeCertificate({
          name: "b",
          verdict: "at-risk",
          deadScore: 40,
          vulnerabilities: [
            { id: "GHSA-1", severity: "high", summary: "one", fixedVersion: "1.0.1" },
            { id: "GHSA-2", severity: "low", summary: "two", fixedVersion: null },
          ],
        }),
        makeCertificate({ name: "c", verdict: "at-risk", deadScore: 30 }),
        makeCertificate({ name: "d", verdict: "healthy", deadScore: 0 }),
      ]);
      render(<Graveyard result={makeResult({ certificates })} />);

      expect(statValue("Dependencies")).toBe("4");
      expect(statValue("Dead")).toBe("1");
      expect(statValue("At risk")).toBe("2");
      expect(statValue("Revived")).toBe("0");
      expect(statValue("Vulnerabilities")).toBe("2 vulnerabilities");
      expect(
        within(screen.getByRole("region", { name: "Scan summary" })).queryByText("Unscanned"),
      ).not.toBeInTheDocument();
    });

    it("uses the singular for one vulnerability", () => {
      const certificates = [
        makeCertificate({
          name: "b",
          verdict: "at-risk",
          vulnerabilities: [{ id: "GHSA-1", severity: "high", summary: "s", fixedVersion: null }],
        }),
      ];
      render(<Graveyard result={makeResult({ certificates })} />);
      expect(statValue("Vulnerabilities")).toBe("1 vulnerability");
    });

    it("labels the vulnerability total as a minimum when vulnerability data is unknown", () => {
      const vulnerabilities = [1, 2, 3].map((n) => ({
        id: `GHSA-${n}`,
        severity: "high" as const,
        summary: `v${n}`,
        fixedVersion: null,
      }));
      const certificates = [
        makeCertificate({
          name: "a",
          verdict: "at-risk",
          vulnerabilities,
          sources: { ...ALL_OK, osv: "timeout" },
        }),
      ];
      render(<Graveyard result={makeResult({ certificates })} />);
      expect(statValue("Vulnerabilities")).toBe("at least 3 vulnerabilities");
    });

    it("shows the unscanned count when there are unscanned dependencies", () => {
      render(
        <Graveyard
          result={makeResult({
            certificates: [makeCertificate({ name: "a" })],
            unscanned: [
              { name: "local-lib", kinds: ["runtime"], reason: "file: specifier" },
              { name: "git-lib", kinds: ["dev"], reason: "git specifier" },
            ],
          })}
        />,
      );
      expect(statValue("Unscanned")).toBe("2");
      expect(statValue("Dependencies")).toBe("3");
    });
  });

  describe("partial data notices", () => {
    it("renders no notices section when there are no data gaps", () => {
      render(<Graveyard result={mixedResult()} />);
      expect(screen.queryByRole("status", { name: "Partial data notices" })).not.toBeInTheDocument();
    });

    it("renders one notice per source and cause with the affected count", () => {
      const dataGaps: DataGap[] = [
        { source: "github", cause: "rate_limited", affectedCount: 23 },
        { source: "github", cause: "timeout", affectedCount: 4 },
        { source: "osv", cause: "timeout", affectedCount: 2 },
        { source: "npm", cause: "not_found", affectedCount: 1 },
      ];
      render(
        <Graveyard
          result={makeResult({ certificates: [makeCertificate({ name: "a" })], dataGaps })}
        />,
      );
      const notices = screen.getByRole("status", { name: "Partial data notices" });
      const items = within(notices).getAllByRole("listitem");
      expect(items).toHaveLength(4);
      expect(items[0]).toHaveTextContent(/GitHub/);
      expect(items[0]).toHaveTextContent(/23 packages/);
      expect(items[1]).toHaveTextContent(/GitHub/);
      expect(items[1]).toHaveTextContent(/4 packages/);
      expect(items[2]).toHaveTextContent(/OSV\.dev/);
      expect(items[2]).toHaveTextContent(/2 packages/);
      expect(items[3]).toHaveTextContent(/npm registry/);
      expect(items[3]).toHaveTextContent(/1 package\b/);
    });

    it("states the GitHub rate limit and the unknown fields without configuration detail", () => {
      render(
        <Graveyard
          result={makeResult({
            certificates: [makeCertificate({ name: "a" })],
            dataGaps: [{ source: "github", cause: "rate_limited", affectedCount: 23 }],
          })}
        />,
      );
      const notices = screen.getByRole("status", { name: "Partial data notices" });
      expect(notices).toHaveTextContent(
        "GitHub rate limit reached, archived status and last push date unknown for 23 packages",
      );
      expect(notices.textContent).not.toMatch(/token|env|\.env|secret/i);
    });

    it("still renders every certificate and marks affected Graves as incomplete", () => {
      const certificates = sortCertificates([
        makeCertificate({
          name: "partial",
          verdict: "at-risk",
          deadScore: 50,
          sources: { ...ALL_OK, github: "rate_limited" },
        }),
        makeCertificate({ name: "complete", verdict: "healthy", deadScore: 0 }),
      ]);
      render(
        <Graveyard
          result={makeResult({
            certificates,
            dataGaps: [{ source: "github", cause: "rate_limited", affectedCount: 1 }],
          })}
        />,
      );
      expandHealthy();
      expect(graveButtons()).toHaveLength(2);
      expect(within(graveButton("partial")).getByText("Incomplete data")).toBeVisible();
      expect(within(graveButton("complete")).queryByText("Incomplete data")).not.toBeInTheDocument();
    });
  });

  describe("unscanned and rejected entries", () => {
    const unscanned: UnscannedDependency[] = [
      { name: "local-lib", kinds: ["runtime"], reason: 'Specifier "file:../local" is not scanned' },
      { name: "git-lib", kinds: ["runtime", "dev"], reason: "Git specifier is not scanned" },
    ];
    const rejected: RejectedEntry[] = [
      { name: "Not A Package!", reason: "Invalid npm package name" },
    ];

    it("lists unscanned and rejected entries with reasons in their own section", () => {
      render(
        <Graveyard
          result={makeResult({
            certificates: [makeCertificate({ name: "a" })],
            unscanned,
            rejected,
          })}
        />,
      );
      const section = screen.getByRole("region", { name: "Unscanned and rejected entries" });
      expect(
        within(section).getByRole("heading", { name: "Unscanned dependencies (2)" }),
      ).toBeInTheDocument();
      expect(
        within(section).getByRole("heading", { name: "Rejected entries (1)" }),
      ).toBeInTheDocument();

      const items = within(section).getAllByRole("listitem");
      expect(items).toHaveLength(3);
      expect(items[0]).toHaveTextContent('local-lib (runtime): Specifier "file:../local" is not scanned');
      expect(items[1]).toHaveTextContent("git-lib (runtime, dev): Git specifier is not scanned");
      expect(items[2]).toHaveTextContent("Not A Package!: Invalid npm package name");
    });

    it("keeps unscanned and rejected entries out of the Grave list", () => {
      render(
        <Graveyard
          result={makeResult({
            certificates: [makeCertificate({ name: "a" })],
            unscanned,
            rejected,
          })}
        />,
      );
      const graves = screen.getByRole("region", { name: "Dependencies" });
      expandHealthy();
      expect(graveButtons()).toHaveLength(1);
      expect(within(graves).queryByText(/local-lib/)).not.toBeInTheDocument();
      expect(within(graves).queryByText(/Not A Package!/)).not.toBeInTheDocument();
    });

    it("omits the section when nothing is unscanned or rejected", () => {
      render(<Graveyard result={mixedResult()} />);
      expect(
        screen.queryByRole("region", { name: "Unscanned and rejected entries" }),
      ).not.toBeInTheDocument();
    });

    it("renders markup in a reason as literal text", () => {
      const payload = "<img src=x onerror=alert(1)>";
      const { container } = render(
        <Graveyard
          result={makeResult({
            certificates: [makeCertificate({ name: "a" })],
            rejected: [{ name: "bad", reason: payload }],
          })}
        />,
      );
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByText(new RegExp("onerror=alert\\(1\\)"))).toBeInTheDocument();
    });
  });

  describe("empty manifest", () => {
    it("shows the empty-manifest message and no Graves", () => {
      render(<Graveyard result={makeResult()} />);
      expect(screen.getByText("No dependencies found in this package.json")).toBeVisible();
      expect(screen.queryByRole("region", { name: "Dependencies" })).not.toBeInTheDocument();
      expect(statValue("Dependencies")).toBe("0");
    });

    it("shows the message together with any rejected entries", () => {
      render(
        <Graveyard
          result={makeResult({
            rejected: [{ name: "Bad Name", reason: "Invalid npm package name" }],
          })}
        />,
      );
      expect(screen.getByText("No dependencies found in this package.json")).toBeVisible();
      expect(screen.getByRole("heading", { name: "Rejected entries (1)" })).toBeInTheDocument();
      expect(screen.getByText(/Invalid npm package name/)).toBeInTheDocument();
    });

    it("does not show the message when dependencies exist", () => {
      render(<Graveyard result={mixedResult()} />);
      expect(
        screen.queryByText("No dependencies found in this package.json"),
      ).not.toBeInTheDocument();
    });

    it("does not show the message when every dependency is unscanned", () => {
      render(
        <Graveyard
          result={makeResult({
            unscanned: [{ name: "local-lib", kinds: ["runtime"], reason: "file: specifier" }],
          })}
        />,
      );
      expect(
        screen.queryByText("No dependencies found in this package.json"),
      ).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Unscanned dependencies (1)" })).toBeInTheDocument();
    });
  });
});

describe("Graveyard Healthy_Toggle", () => {
  function healthyToggle(): HTMLElement {
    return screen.getByRole("button", { name: /^\d+ healthy, (show all|hide)$/ });
  }

  function healthyList(): HTMLElement {
    const id = healthyToggle().getAttribute("aria-controls");
    const list = id === null ? null : document.getElementById(id);
    if (list === null) throw new Error("aria-controls does not point at an existing element");
    return list;
  }

  it("is collapsed by default, with aria-controls pointing at an existing list", () => {
    render(<Graveyard result={mixedResult()} />);
    const toggle = healthyToggle();
    expect(toggle).toHaveTextContent("2 healthy, show all");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const list = healthyList();
    expect(list.tagName).toBe("UL");
    expect(list).not.toBeVisible();
    expect(within(list).queryAllByRole("button", { hidden: true })).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^react, / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^zod, / })).not.toBeInTheDocument();
  });

  it("renders the toggle after the non-healthy Graves", () => {
    render(<Graveyard result={mixedResult()} />);
    const lastPrimary = graveButtons()[graveButtons().length - 1];
    expect(
      lastPrimary.compareDocumentPosition(healthyToggle()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("expands to show the healthy Graves in scan order and updates the text", () => {
    render(<Graveyard result={mixedResult()} />);
    fireEvent.click(healthyToggle());

    const toggle = healthyToggle();
    expect(toggle).toHaveTextContent("2 healthy, hide");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = healthyList();
    expect(list).toBeVisible();
    const names = within(list)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual(["react, Healthy", "zod, Healthy"]);
    expect(within(list).getAllByRole("button").every((b) => b.dataset.verdict === "healthy")).toBe(
      true,
    );
    expect(graveButtons()).toHaveLength(7);
  });

  it("collapses again and restores the show-all text", () => {
    render(<Graveyard result={mixedResult()} />);
    fireEvent.click(healthyToggle());
    fireEvent.click(healthyToggle());

    const toggle = healthyToggle();
    expect(toggle).toHaveTextContent("2 healthy, show all");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(graveButtons()).toHaveLength(5);
    expect(screen.queryByRole("button", { name: /^react, / })).not.toBeInTheDocument();
  });

  it("renders no toggle when no Grave is healthy", () => {
    const certificates = sortCertificates([
      makeCertificate({ name: "request", verdict: "dead", deadScore: 80 }),
      makeCertificate({ name: "unknown-one", verdict: "unknown", deadScore: 0 }),
    ]);
    render(<Graveyard result={makeResult({ certificates })} />);
    expect(screen.queryByRole("button", { name: /healthy, (show all|hide)/ })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Dependencies" })).queryAllByRole("button"),
    ).toHaveLength(2);
    expect(
      within(screen.getByRole("region", { name: "Dependencies" }))
        .getAllByRole("button")
        .some((button) => button.hasAttribute("aria-controls")),
    ).toBe(false);
  });

  it("shows only the toggle when every Grave is healthy", () => {
    const certificates = sortCertificates([
      makeCertificate({ name: "a", verdict: "healthy" }),
      makeCertificate({ name: "b", verdict: "healthy" }),
      makeCertificate({ name: "c", verdict: "healthy" }),
    ]);
    render(<Graveyard result={makeResult({ certificates })} />);
    expect(healthyToggle()).toHaveTextContent("3 healthy, show all");
    expect(graveButtons()).toHaveLength(0);
    expandHealthy();
    expect(healthyToggle()).toHaveTextContent("3 healthy, hide");
    expect(graveButtons().map((b) => b.getAttribute("aria-label"))).toEqual([
      "a, Healthy",
      "b, Healthy",
      "c, Healthy",
    ]);
  });

  it("opens the drawer for a shown healthy Grave and returns focus to it on close", async () => {
    const user = userEvent.setup();
    render(<Graveyard result={mixedResult()} />);
    expandHealthy();
    const grave = graveButton("zod");

    await user.click(grave);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "zod" })).toBeInTheDocument();
    // The healthy list stays expanded while the drawer is open.
    expect(healthyToggle()).toHaveAttribute("aria-expanded", "true");

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(graveButton("zod")).toBe(grave);
    expect(grave).toHaveFocus();
  });

  it("returns focus to a healthy Grave opened with the keyboard and closed with Esc", async () => {
    const user = userEvent.setup();
    render(<Graveyard result={mixedResult()} />);
    expandHealthy();
    const grave = graveButton("react");
    grave.focus();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(grave).toHaveFocus();
  });

  it("collapses the healthy list again when a new result replaces the old one", () => {
    const { rerender } = render(<Graveyard result={mixedResult()} />);
    expandHealthy();
    expect(healthyToggle()).toHaveAttribute("aria-expanded", "true");
    expect(graveButtons()).toHaveLength(7);

    rerender(<Graveyard result={mixedResult()} />);

    const toggle = healthyToggle();
    expect(toggle).toHaveTextContent("2 healthy, show all");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(graveButtons()).toHaveLength(5);
    expect(healthyList()).not.toBeVisible();
  });

  describe("revived Grave", () => {
    const registry: RevivedRegistry = {
      entries: [
        {
          package: "request",
          originalVersion: "2.88.2",
          revivedVersion: "2.88.3",
          publishedName: "@exhume/request",
          properties: 12,
          totalInputs: 1200,
          cvesFixed: [{ id: "GHSA-p8p7-x288-28g6", summary: "SSRF in request" }],
          behaviorChanges: [],
          crew: [{ agent: "Archaeologist", firstEntryDate: "2025-05-01" }],
          testedAt: "2025-05-20T00:00:00.000Z",
          gitCommit: "a".repeat(40),
        },
      ],
    };

    function revivableResult(): ScanResult {
      return makeResult({
        certificates: sortCertificates([
          makeCertificate({ name: "request", resolvedVersion: "2.88.2", verdict: "dead", deadScore: 95 }),
          makeCertificate({ name: "zod", verdict: "healthy", deadScore: 0 }),
        ]),
      });
    }

    it("is not disabled, has no pointer-events-none, and opens the drawer right after render", async () => {
      const user = userEvent.setup();
      render(<Graveyard result={revivableResult()} registry={registry} />);
      const grave = screen.getByRole("button", { name: "request Revived" });

      expect(grave).toBeEnabled();
      expect(grave).not.toHaveAttribute("disabled");
      expect(grave.className).not.toContain("pointer-events-none");
      expect(grave.closest("li")?.className ?? "").not.toContain("pointer-events-none");

      await user.click(grave);
      expect(
        within(screen.getByRole("dialog")).getByRole("heading", { name: "Resurrection" }),
      ).toBeInTheDocument();
    });

    it("does not count the revived Grave as healthy", () => {
      render(<Graveyard result={revivableResult()} registry={registry} />);
      expect(healthyToggle()).toHaveTextContent("1 healthy, show all");
      expect(screen.getByRole("button", { name: "request Revived" })).toBeInTheDocument();
    });
  });
});
