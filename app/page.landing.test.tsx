import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DeathCertificate, ScanResult } from "@/lib/types";
import Page from "./page";

const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // jsdom has no scrollIntoView, so remove the stub instead of restoring a value.
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

function makeResult(): ScanResult {
  const certificate: DeathCertificate = {
    name: "left-pad",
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
    scoreReasons: ["reason"],
    unknownSignals: [],
    verdict: "dead",
    verdictReason: "reason",
    sources: { npm: "ok", downloads: "ok", osv: "ok", github: "ok" },
  };
  return {
    scanTime: "2026-11-30T00:00:00.000Z",
    certificates: [certificate],
    unscanned: [],
    rejected: [],
    summary: {
      totalDependencies: 1,
      dead: 1,
      atRisk: 0,
      unknown: 0,
      healthy: 0,
      unscanned: 0,
      vulnerabilityTotal: 0,
      vulnerabilityTotalIsMinimum: false,
    },
    dataGaps: [],
  };
}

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

function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: reduce && query.includes("prefers-reduced-motion") })),
  );
}

function hero(): HTMLElement {
  return screen.getByRole("banner");
}

function scanFormSection(): HTMLElement {
  const section = screen
    .getByRole("heading", { level: 2, name: "Dig up your dependencies" })
    .closest("section");
  if (section === null) throw new Error("scan form section not found");
  return section;
}

/** The elements `scrollIntoView` was called on, in call order. */
function scrolledElements(): unknown[] {
  return scrollIntoView.mock.contexts;
}

describe("hero buttons", () => {
  it("shows Scan your project and Try a haunted example in the hero", () => {
    render(<Page />);
    expect(within(hero()).getByRole("button", { name: "Scan your project" })).toBeEnabled();
    expect(within(hero()).getByRole("button", { name: "Try a haunted example" })).toBeEnabled();
  });

  it("Scan your project scrolls to the scan form and focuses the repository URL input", async () => {
    const user = userEvent.setup();
    stubReducedMotion(false);
    render(<Page />);
    await user.click(within(hero()).getByRole("button", { name: "Scan your project" }));
    expect(screen.getByLabelText("GitHub repository URL")).toHaveFocus();
    expect(scrolledElements()).toEqual([scanFormSection()]);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("Try a haunted example in the hero runs the example scan and shows the result", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => jsonResponse(makeResult()));
    render(<Page />);
    await user.click(within(hero()).getByRole("button", { name: "Try a haunted example" }));
    expect(await screen.findByRole("button", { name: "left-pad, Dead" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/scan");
    expect(JSON.parse(String(init?.body))).toEqual({ example: true });
  });

  it("scrolls the scan form into view when the hero example starts, so progress is visible", async () => {
    const user = userEvent.setup();
    stubFetch(() => new Promise<Response>(() => {}));
    render(<Page />);
    await user.click(within(hero()).getByRole("button", { name: "Try a haunted example" }));
    expect(scrolledElements()).toEqual([scanFormSection()]);
    expect(screen.getByRole("status")).toHaveTextContent("Digging up your dependencies");
  });

  it("disables the hero example button while a scan runs and enables it afterwards", async () => {
    const user = userEvent.setup();
    let release!: (response: Response) => void;
    stubFetch(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    render(<Page />);
    const example = within(hero()).getByRole("button", { name: "Try a haunted example" });
    await user.click(example);
    expect(example).toBeDisabled();
    await act(async () => {
      release(jsonResponse(makeResult()));
    });
    await screen.findByRole("heading", { name: "Your graveyard" });
    expect(example).toBeEnabled();
  });
});

describe("after a scan finishes", () => {
  it("scrolls to Your graveyard smoothly and moves focus to its heading", async () => {
    const user = userEvent.setup();
    stubReducedMotion(false);
    stubFetch(() => jsonResponse(makeResult()));
    render(<Page />);
    await user.click(within(scanFormSection()).getByRole("button", { name: "Try a haunted example" }));
    const heading = await screen.findByRole("heading", { level: 2, name: "Your graveyard" });
    expect(heading).toHaveFocus();
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(scrolledElements().at(-1)).toBe(heading);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: "smooth", block: "start" });
  });

  it("scrolls instantly when the user prefers reduced motion", async () => {
    const user = userEvent.setup();
    stubReducedMotion(true);
    stubFetch(() => jsonResponse(makeResult()));
    render(<Page />);
    await user.click(within(scanFormSection()).getByRole("button", { name: "Try a haunted example" }));
    const heading = await screen.findByRole("heading", { level: 2, name: "Your graveyard" });
    expect(heading).toHaveFocus();
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: "instant", block: "start" });
  });

  it("does not scroll to the graveyard when a scan fails", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse({ error: "Scan failed" }, 500));
    render(<Page />);
    await user.click(within(scanFormSection()).getByRole("button", { name: "Try a haunted example" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("heading", { name: "Your graveyard" })).not.toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("scrolls and focuses again after a second successful scan", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse(makeResult()), () => jsonResponse(makeResult()));
    render(<Page />);
    const example = () => within(scanFormSection()).getByRole("button", { name: "Try a haunted example" });
    await user.click(example());
    const heading = await screen.findByRole("heading", { level: 2, name: "Your graveyard" });
    expect(heading).toHaveFocus();
    await user.click(screen.getByLabelText("GitHub repository URL"));
    expect(heading).not.toHaveFocus();
    scrollIntoView.mockClear();
    await user.click(example());
    await screen.findByRole("button", { name: "left-pad, Dead" });
    expect(screen.getByRole("heading", { level: 2, name: "Your graveyard" })).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrolledElements().at(-1)).toBe(
      screen.getByRole("heading", { level: 2, name: "Your graveyard" }),
    );
  });
});

describe("Use it in your editor section", () => {
  it("renders before the footer, after the scan form", () => {
    render(<Page />);
    const section = screen.getByRole("heading", { level: 2, name: "Use it in your editor" }).closest("section");
    expect(section).not.toBeNull();
    const footer = screen.getByRole("contentinfo");
    expect(section!.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scanFormSection().compareDocumentPosition(section!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("renders after Your graveyard once a scan has finished", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse(makeResult()));
    render(<Page />);
    await user.click(within(scanFormSection()).getByRole("button", { name: "Try a haunted example" }));
    const graveyard = await screen.findByRole("heading", { level: 2, name: "Your graveyard" });
    const editor = screen.getByRole("heading", { level: 2, name: "Use it in your editor" });
    expect(graveyard.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
