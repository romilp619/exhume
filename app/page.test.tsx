import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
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
});
