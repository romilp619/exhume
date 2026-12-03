/**
 * UI check: a dependency whose sources timed out is shown with the plain-text
 * reason and no data-backed claim.
 *
 * The result is produced by the real `runScan` over clients that time out, so
 * the certificate has exactly the shape a timed-out scan produces. The
 * Graveyard must then show "Incomplete data" on the Grave, the notice with the
 * timeout cause, the "Timed out" source statuses in the drawer, and it must not
 * claim that the package has no known vulnerabilities or that every signal was
 * checked.
 *
 * Validates: Requirements 2.5
 */

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import type { ClientBundle } from "@/lib/clients/bundle";
import { SCAN_DEADLINE_MS } from "@/lib/manifest-pipeline";
import { runScan } from "@/lib/scan";
import { sortCertificates } from "@/lib/summary";
import type { DeathCertificate, Fetched, ScanResult } from "@/lib/types";

import { Graveyard } from "./Graveyard";

afterEach(() => {
  cleanup();
});

const timeout = async <T,>(): Promise<Fetched<T>> => ({ status: "timeout" });

/** Clients whose every request times out, as for a packument over the 30 s limit. */
const TIMED_OUT_CLIENTS: ClientBundle = {
  npm: { fetchNpmMetadata: timeout, fetchWeeklyDownloads: timeout },
  osv: { fetchVulnerabilities: timeout },
  github: {
    lookupRepo: timeout,
    fetchRootManifest: async () => ({ status: "unreachable" }),
  },
};

async function timedOutResult(): Promise<ScanResult> {
  return runScan(
    {
      dependencies: [{ name: "next", specifiers: { runtime: "^15.0.0" } }],
      rejected: [],
    },
    {
      deadlineMs: SCAN_DEADLINE_MS,
      scanTime: new Date("2026-03-01T12:00:00.000Z"),
      clients: TIMED_OUT_CLIENTS,
    },
  );
}

describe("Graveyard with a timed-out dependency", () => {
  it("starts from a certificate with every source timed out and no data", async () => {
    const { certificates } = await timedOutResult();
    expect(certificates).toHaveLength(1);
    expect(certificates[0]?.sources).toEqual({
      npm: "timeout",
      downloads: "timeout",
      osv: "timeout",
      github: "timeout",
    });
    expect(certificates[0]?.lastPublish).toBeNull();
    expect(certificates[0]?.weeklyDownloads).toBeNull();
  });

  it("labels the Grave as unknown and states the timeout in the notices", async () => {
    render(<Graveyard result={await timedOutResult()} />);

    // Changed for the `unknown` verdict: the Grave now carries the plain-text label
    // "Unknown - data unavailable", which replaces the "Incomplete data" chip.
    const grave = within(screen.getByRole("region", { name: "Dependencies" })).getByRole("button");
    expect(grave).toHaveAccessibleName("next, Unknown - data unavailable");
    expect(within(grave).getByText("Unknown - data unavailable")).toBeVisible();
    expect(within(grave).queryByText("Incomplete data")).not.toBeInTheDocument();

    const notices = within(screen.getByRole("status", { name: "Partial data notices" }));
    expect(notices.getByText(/^npm registry did not respond in time, .* unknown for 1 package$/)).toBeVisible();
    expect(notices.getByText(/^OSV\.dev did not respond in time, known vulnerabilities unknown for 1 package$/)).toBeVisible();
    expect(notices.getByText(/^GitHub did not respond in time, .* unknown for 1 package$/)).toBeVisible();
  });

  it("shows 'Timed out' in the certificate and makes no claim backed by missing data", async () => {
    const user = userEvent.setup();
    render(<Graveyard result={await timedOutResult()} />);
    await user.click(screen.getByRole("button", { name: /^next, / }));

    const dialog = screen.getByRole("dialog", { name: "next" });
    const view = within(dialog);

    // The plain-text reason for each source.
    expect(view.getByText("npm registry: Timed out")).toBeVisible();
    expect(view.getByText("OSV.dev: Timed out")).toBeVisible();
    expect(view.getByText("GitHub: Timed out")).toBeVisible();
    expect(view.getByText("npm downloads: Timed out")).toBeVisible();
    expect(
      view.getByText(/^npm registry request timed out, versions, last publish date,/),
    ).toBeVisible();
    expect(view.getByText("OSV.dev request timed out, vulnerabilities unknown")).toBeVisible();

    // No claim that needs data that was never received.
    expect(view.queryByText("No known vulnerabilities")).not.toBeInTheDocument();
    expect(view.queryByText("Every signal was checked")).not.toBeInTheDocument();
    expect(view.getByText(/Vulnerability data unavailable/)).toBeVisible();
    const packageRows = within(
      view.getByRole("heading", { name: "Package" }).closest("section") as HTMLElement,
    );
    expect(packageRows.getByText("Last published").nextElementSibling).toHaveTextContent(/^Unknown$/);
    expect(packageRows.getByText("Weekly downloads").nextElementSibling).toHaveTextContent(/^Unknown$/);
    const notChecked = within(
      view.getByRole("heading", { name: "Not checked" }).closest("section") as HTMLElement,
    );
    expect(notChecked.getAllByRole("listitem").length).toBeGreaterThan(0);
  });

  it("lists the unknown Grave before a healthy Grave", async () => {
    const user = userEvent.setup();
    const timedOut = await timedOutResult();
    const unknownCertificate = timedOut.certificates[0];
    if (unknownCertificate === undefined) throw new Error("expected one certificate");
    const healthy: DeathCertificate = {
      ...unknownCertificate,
      name: "zod",
      verdict: "healthy",
      verdictReason: "No abandonment signals",
      sources: { npm: "ok", downloads: "ok", osv: "ok", github: "ok" },
    };
    const certificates = sortCertificates([healthy, unknownCertificate]);
    render(<Graveyard result={{ ...timedOut, certificates }} />);

    // Healthy Graves are collapsed by default: the unknown Grave is visible and
    // the toggle counts the hidden healthy one.
    const region = within(screen.getByRole("region", { name: "Dependencies" }));
    expect(region.getByRole("button", { name: /^next, / })).toBeVisible();
    const toggle = region.getByRole("button", { name: "1 healthy, show all" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(region.queryByRole("button", { name: /^zod, / })).not.toBeInTheDocument();

    await user.click(toggle);

    const graves = region
      .getAllByRole("button")
      .filter((button) => button !== toggle);
    expect(graves.map((grave) => grave.getAttribute("aria-label"))).toEqual([
      "next, Unknown - data unavailable",
      "zod, Healthy",
    ]);
  });

  it("explains in the drawer why the verdict is unknown", async () => {
    const user = userEvent.setup();
    render(<Graveyard result={await timedOutResult()} />);
    await user.click(screen.getByRole("button", { name: /^next, / }));

    const view = within(screen.getByRole("dialog", { name: "next" }));
    expect(view.getByText(/^Verdict: Unknown - data unavailable/)).toBeVisible();
    expect(view.getByRole("heading", { name: "Why unknown" })).toBeVisible();
  });
});