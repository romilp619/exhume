import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DeathCertificate, ScanResult, SourceName, SourceStatus, Verdict } from "@/lib/types";
import Page from "./page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ALL_OK: Record<SourceName, SourceStatus> = {
  npm: "ok",
  downloads: "ok",
  osv: "ok",
  github: "ok",
};

function makeCertificate(name: string, verdict: Verdict): DeathCertificate {
  return {
    name,
    kinds: ["runtime"],
    specifiers: { runtime: "1.0.0" },
    resolvedVersion: "1.0.0",
    latestVersion: "1.0.0",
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
    deadScore: 50,
    scoreReasons: [`${name} reason`],
    unknownSignals: [],
    verdict,
    verdictReason: "reason",
    sources: { ...ALL_OK },
  };
}

function makeResult(certificates: DeathCertificate[]): ScanResult {
  return {
    scanTime: "2026-11-30T00:00:00.000Z",
    certificates,
    unscanned: [],
    rejected: [],
    summary: {
      totalDependencies: certificates.length,
      dead: certificates.filter((c) => c.verdict === "dead").length,
      atRisk: certificates.filter((c) => c.verdict === "at-risk").length,
      unknown: certificates.filter((c) => c.verdict === "unknown").length,
      healthy: certificates.filter((c) => c.verdict === "healthy").length,
      unscanned: 0,
      vulnerabilityTotal: 0,
      vulnerabilityTotalIsMinimum: false,
    },
    dataGaps: [],
  };
}

const RESULT_A = makeResult([makeCertificate("left-pad", "dead"), makeCertificate("lodash", "at-risk")]);
const RESULT_B = makeResult([makeCertificate("react", "healthy")]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch(...responses: Array<() => Response | Promise<Response>>) {
  const queue = [...responses];
  const fetchMock = vi.fn<typeof fetch>(async () => {
    const next = queue.shift();
    if (next === undefined) throw new Error("unexpected extra fetch");
    return next();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Page", () => {
  it("renders the title, the scan form, and no graveyard before a scan", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "Exhume" })).toBeInTheDocument();
    expect(screen.getByLabelText("GitHub repository URL")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try a haunted example" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Your graveyard" })).not.toBeInTheDocument();
  });

  it("renders results on the same page without navigating after a haunted example scan", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => jsonResponse(RESULT_A));
    const hrefBefore = window.location.href;
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

    expect(await screen.findByRole("heading", { name: "Your graveyard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "lodash, At risk" })).toBeInTheDocument();
    expect(window.location.href).toBe(hrefBefore);

    // The scan form is still on the page, and the only request was the example POST.
    expect(screen.getByLabelText("GitHub repository URL")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/scan");
    expect(JSON.parse(String(init?.body))).toEqual({ example: true });
  });

  it("renders results after a repository URL scan", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => jsonResponse(RESULT_A));
    render(<Page />);

    await user.type(screen.getByLabelText("GitHub repository URL"), "https://github.com/owner/repo");
    await user.click(screen.getByRole("button", { name: "Scan repository" }));

    expect(await screen.findByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({ repoUrl: "https://github.com/owner/repo" });
    expect(screen.getByLabelText("GitHub repository URL")).toHaveValue("https://github.com/owner/repo");
  });

  it("renders results after a package.json upload scan", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => jsonResponse(RESULT_B));
    render(<Page />);

    const file = new File(["{}"], "package.json", { type: "application/json" });
    await user.upload(screen.getByLabelText("package.json file"), file);
    await user.click(screen.getByRole("button", { name: "Scan package.json" }));

    // Healthy graves are collapsed by default, so expand the list before looking one up.
    await user.click(await screen.findByRole("button", { name: "1 healthy, show all" }));
    expect(await screen.findByRole("button", { name: "react, Healthy" })).toBeInTheDocument();
    const [, init] = fetchMock.mock.calls[0];
    expect(init?.body).toBeInstanceOf(FormData);
  });

  it("shows progress text while pending and no graveyard until the scan finishes", async () => {
    const user = userEvent.setup();
    let release!: (response: Response) => void;
    stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

    expect(screen.getByRole("status")).toHaveTextContent("Digging up your dependencies");
    expect(screen.queryByRole("heading", { name: "Your graveyard" })).not.toBeInTheDocument();

    await act(async () => {
      release(jsonResponse(RESULT_A));
    });
    expect(await screen.findByRole("heading", { name: "Your graveyard" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("shows an error and no graveyard when the first scan fails", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse({ error: "Repository not found or not public" }, 404));
    render(<Page />);

    await user.type(screen.getByLabelText("GitHub repository URL"), "https://github.com/owner/missing");
    await user.click(screen.getByRole("button", { name: "Scan repository" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Repository not found or not public");
    expect(screen.queryByRole("heading", { name: "Your graveyard" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("GitHub repository URL")).toHaveValue("https://github.com/owner/missing");
  });

  it("shows the 429 message and keeps the typed URL", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse({ error: "Too many scans, try again in a minute" }, 429));
    render(<Page />);

    await user.type(screen.getByLabelText("GitHub repository URL"), "https://github.com/owner/repo");
    await user.click(screen.getByRole("button", { name: "Scan repository" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many scans, try again in a minute");
    expect(screen.getByLabelText("GitHub repository URL")).toHaveValue("https://github.com/owner/repo");
  });

  it("keeps the previous result when a later scan fails", async () => {
    const user = userEvent.setup();
    stubFetch(
      () => jsonResponse(RESULT_A),
      () => jsonResponse({ error: "Too many scans, try again in a minute" }, 429),
    );
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
    expect(await screen.findByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many scans, try again in a minute");
    expect(screen.getByRole("heading", { name: "Your graveyard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "lodash, At risk" })).toBeInTheDocument();
  });

  it("keeps the previous result while a later scan is pending", async () => {
    const user = userEvent.setup();
    let release!: (response: Response) => void;
    stubFetch(
      () => jsonResponse(RESULT_A),
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
    expect(await screen.findByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
    expect(screen.getByRole("status")).toHaveTextContent("Digging up your dependencies");
    expect(screen.getByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();

    await act(async () => {
      release(jsonResponse(RESULT_B));
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "left-pad, Dead" })).not.toBeInTheDocument(),
    );
  });

  it("replaces the previous result when a later scan succeeds", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse(RESULT_A), () => jsonResponse(RESULT_B));
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
    expect(await screen.findByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

    // Healthy graves are collapsed by default, so expand the list before looking one up.
    await user.click(await screen.findByRole("button", { name: "1 healthy, show all" }));
    expect(await screen.findByRole("button", { name: "react, Healthy" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "left-pad, Dead" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "lodash, At risk" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Your graveyard" })).toHaveLength(1);
  });

  it("clears the error after a later successful scan", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse({ error: "Scan failed" }, 500), () => jsonResponse(RESULT_A));
    render(<Page />);

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Scan failed");

    await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

    expect(await screen.findByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  describe("page structure", () => {
    function structureResult(): ScanResult {
      const unknown: DeathCertificate = {
        ...makeCertificate("ghost-pkg", "unknown"),
        resolvedVersion: null,
        latestVersion: null,
        lastPublish: null,
        lastPushDate: null,
        packageDeprecated: null,
        versionDeprecated: null,
        archived: null,
        weeklyDownloads: null,
        maintainerCount: null,
        deadScore: 0,
        scoreReasons: [],
        verdictReason: "Not found on the npm registry (private, removed or misspelled package)",
        sources: { npm: "not_found", downloads: "not_applicable", osv: "not_applicable", github: "not_applicable" },
      };
      // `ip` at its certified original version resolves to the revived state.
      const revived: DeathCertificate = { ...makeCertificate("ip", "dead"), resolvedVersion: "2.0.1" };
      return makeResult([
        makeCertificate("left-pad", "dead"),
        makeCertificate("lodash", "at-risk"),
        revived,
        unknown,
        makeCertificate("react", "healthy"),
      ]);
    }

    function headings(level: 1 | 2): string[] {
      return screen.getAllByRole("heading", { level }).map((heading) => heading.textContent ?? "");
    }

    it("renders one h1, then h2 headings for How it works and the scan form before a scan", () => {
      render(<Page />);
      expect(headings(1)).toEqual(["Exhume"]);
      expect(headings(2)).toEqual(["How it works", "Dig up your dependencies"]);

      const h1 = screen.getByRole("heading", { level: 1 });
      const how = screen.getByRole("heading", { level: 2, name: "How it works" });
      const form = screen.getByRole("heading", { level: 2, name: "Dig up your dependencies" });
      expect(h1.compareDocumentPosition(how) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(how.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("keeps one h1 and adds the Your graveyard h2 after the scan form once a scan finishes", async () => {
      const user = userEvent.setup();
      stubFetch(() => jsonResponse(structureResult()));
      render(<Page />);
      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
      await screen.findByRole("heading", { level: 2, name: "Your graveyard" });

      expect(headings(1)).toEqual(["Exhume"]);
      expect(headings(2)).toEqual(["How it works", "Dig up your dependencies", "Your graveyard"]);
    });

    it("hides every svg from assistive technology and renders the footer after the graveyard", async () => {
      const user = userEvent.setup();
      stubFetch(() => jsonResponse(structureResult()));
      const { container } = render(<Page />);
      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
      await screen.findByRole("heading", { level: 2, name: "Your graveyard" });
      // Expand the healthy list so the grass mound visual is on the page too.
      await user.click(screen.getByRole("button", { name: "1 healthy, show all" }));

      // The page shows every Grave_State, so every Grave_Visual is covered.
      expect(screen.getByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "lodash, At risk" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "ip Revived" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "ghost-pkg, Unknown - data unavailable" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "react, Healthy" })).toBeInTheDocument();

      // Hero svgs sit inside aria-hidden layers, so aria-hidden on an ancestor counts (Req 3.6, 13.6).
      const svgs = Array.from(container.querySelectorAll("svg"));
      expect(svgs.length).toBeGreaterThan(0);
      const exposed = svgs.filter((svg) => svg.closest('[aria-hidden="true"]') === null);
      expect(exposed).toEqual([]);

      const graveyard = screen.getByRole("heading", { level: 2, name: "Your graveyard" }).closest("section");
      const footer = screen.getByRole("contentinfo");
      expect(graveyard).not.toBeNull();
      expect(graveyard!.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(graveyard!.contains(footer)).toBe(false);
      expect(within(footer).getByRole("link", { name: "GitHub repository" })).toHaveAttribute(
        "href",
        "https://github.com/romilp619/exhume",
      );
    });

    it("renders the footer after the form and How it works before any scan", () => {
      render(<Page />);
      const footer = screen.getByRole("contentinfo");
      const form = screen.getByRole("heading", { level: 2, name: "Dig up your dependencies" });
      expect(form.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("shows ip 2.0.1 with 33,500 inputs from the bundled registry in the Prove step", () => {
      render(<Page />);
      const how = screen.getByRole("heading", { level: 2, name: "How it works" }).closest("section");
      expect(how).not.toBeNull();
      const prove = within(how!).getByRole("heading", { level: 3, name: "Prove" }).closest("li");
      expect(prove).not.toBeNull();
      expect(prove).toHaveTextContent(/Example:\s*ip\s+2\.0\.1,/);
      expect(prove).toHaveTextContent("33,500");
      expect(prove).toHaveTextContent("CVE-2024-29415");
    });
  });

  describe("unknown verdict", () => {
    const TIMEOUT_REASON =
      "npm registry metadata is unavailable because the request timed out, so this dependency could not be assessed";
    const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";

    function unknownCertificate(name: string, reason: string, npm: SourceStatus): DeathCertificate {
      const notFound = npm === "not_found";
      return {
        ...makeCertificate(name, "unknown"),
        resolvedVersion: null,
        latestVersion: null,
        lastPublish: null,
        lastPushDate: null,
        packageDeprecated: null,
        versionDeprecated: null,
        archived: null,
        weeklyDownloads: null,
        maintainerCount: null,
        deadScore: 0,
        scoreReasons: [],
        verdictReason: reason,
        sources: notFound
          ? { npm, downloads: "not_applicable", osv: "not_applicable", github: "not_applicable" }
          : { npm, downloads: "ok", osv: "timeout", github: "timeout" },
      };
    }

    it("shows the grey grave, its label, the Unknown count and the 'Why unknown' drawer", async () => {
      const user = userEvent.setup();
      stubFetch(() =>
        jsonResponse(
          makeResult([
            unknownCertificate("next", TIMEOUT_REASON, "timeout"),
            makeCertificate("react", "healthy"),
          ]),
        ),
      );
      render(<Page />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      const grave = await screen.findByRole("button", { name: "next, Unknown - data unavailable" });
      expect(grave).toHaveAttribute("data-verdict", "unknown");
      expect(grave.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
      expect(grave.className).toContain("border-dashed");
      expect(within(grave).getByText(TIMEOUT_REASON)).toBeVisible();

      const summary = screen.getByRole("region", { name: "Scan summary" });
      expect(within(summary).getByText("Unknown (data unavailable)").nextElementSibling).toHaveTextContent(
        /^1$/,
      );

      await user.click(grave);
      const dialog = screen.getByRole("dialog", { name: "next" });
      expect(within(dialog).getByRole("heading", { name: "Why unknown" })).toBeVisible();
      expect(within(dialog).getByText(/^Verdict: Unknown - data unavailable/)).toBeVisible();
    });

    it("shows the exact not_found reason on the grave", async () => {
      const user = userEvent.setup();
      stubFetch(() =>
        jsonResponse(makeResult([unknownCertificate("left-padd", NOT_FOUND_REASON, "not_found")])),
      );
      render(<Page />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      const grave = await screen.findByRole("button", { name: "left-padd, Unknown - data unavailable" });
      expect(within(grave).getByText(NOT_FOUND_REASON)).toBeVisible();
    });

    it("shows the unexpected-response message and no graveyard for an unrecognized verdict", async () => {
      const user = userEvent.setup();
      const bad = makeResult([makeCertificate("next", "healthy")]);
      const body = {
        ...bad,
        certificates: bad.certificates.map((certificate) => ({ ...certificate, verdict: "mystery" })),
      };
      stubFetch(() => jsonResponse(body));
      render(<Page />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Exhume sent an unexpected response, please try again",
      );
      expect(screen.queryByRole("heading", { name: "Your graveyard" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^next, / })).not.toBeInTheDocument();
    });
  });
});