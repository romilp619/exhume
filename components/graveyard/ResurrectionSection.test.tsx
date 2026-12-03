import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RevivalEntry } from "@/lib/revived/types";
import {
  COPIED_TEXT,
  COPY_FAILED_TEXT,
  NO_BEHAVIOR_CHANGES_TEXT,
  NO_CVES_TEXT,
  notPublishedNote,
  ResurrectionSection,
} from "./ResurrectionSection";

// Vitest globals are off, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
});

const XSS = "<img src=x onerror=alert(1)>";
const SCRIPT = "<script>alert(1)</script>";

function makeEntry(overrides: Partial<RevivalEntry> = {}): RevivalEntry {
  return {
    package: "ip",
    originalVersion: "2.0.1",
    revivedVersion: "2.0.2",
    publishedName: "@exhume/ip",
    properties: 12,
    totalInputs: 12345678,
    cvesFixed: [
      { id: "CVE-2023-42282", summary: "isPublic misclassifies some private addresses" },
      { id: "GHSA-2p57-rm9w-gvfp", summary: "SSRF in ip.isPublic" },
    ],
    behaviorChanges: [
      {
        cve: "CVE-2023-42282",
        function: "isPublic",
        exampleInputs: ["0x7f.1"],
        originalOutput: true,
        revivedOutput: false,
      },
    ],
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

/** The value cell next to a row label such as "Original version". */
function rowValue(label: string, scope: HTMLElement | Document = document.body): HTMLElement {
  const value = within(scope as HTMLElement).getByText(label).nextElementSibling;
  if (!(value instanceof HTMLElement)) throw new Error(`No value cell for row "${label}"`);
  return value;
}

type ClipboardStub = { writeText: (text: string) => Promise<void> };

function stubClipboard(writeText: ClipboardStub["writeText"]) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

const SNIPPET_TEXT =
  '"ip": "npm:@exhume/ip@2.0.2"\nnpm install ip@npm:@exhume/ip@2.0.2';

describe("ResurrectionSection fields", () => {
  it("labels the section Resurrection", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    expect(screen.getByRole("heading", { name: "Resurrection" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Resurrection" })).toBeInTheDocument();
  });

  it("shows every summary field", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    expect(rowValue("Original version")).toHaveTextContent(/^2\.0\.1$/);
    expect(rowValue("Revived version")).toHaveTextContent(/^2\.0\.2$/);
    expect(rowValue("Published name")).toHaveTextContent(/^@exhume\/ip$/);
    expect(rowValue("Properties")).toHaveTextContent(/^12$/);
    expect(rowValue("Test date")).toHaveTextContent(/^2026-01-06T10:00:00\.000Z$/);
    expect(rowValue("Git commit")).toHaveTextContent(
      /^0123456789abcdef0123456789abcdef01234567$/,
    );
  });

  it("formats the number of inputs with thousands separators", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    expect(rowValue("Inputs tested")).toHaveTextContent(/^12,345,678$/);
  });

  it("formats the property count with thousands separators", () => {
    render(<ResurrectionSection entry={makeEntry({ properties: 1234, totalInputs: 999 })} />);
    expect(rowValue("Properties")).toHaveTextContent(/^1,234$/);
    expect(rowValue("Inputs tested")).toHaveTextContent(/^999$/);
  });

  it("states the resurrection record path for an unscoped package", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    expect(screen.getByText("revived/ip/RESURRECTION.md")).toBeInTheDocument();
  });

  it("states the resurrection record path for a scoped package with the scope__name folder", () => {
    render(
      <ResurrectionSection
        entry={makeEntry({ package: "@foo/bar", publishedName: "@exhume/foo__bar" })}
      />,
    );
    expect(screen.getByText("revived/foo__bar/RESURRECTION.md")).toBeInTheDocument();
  });
});

describe("ResurrectionSection CVEs", () => {
  it("lists each fixed CVE with its summary and a count in the heading", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    expect(screen.getByRole("heading", { name: "CVEs fixed (2)" })).toBeInTheDocument();
    expect(screen.getByText("isPublic misclassifies some private addresses")).toBeInTheDocument();
    expect(screen.getByText("SSRF in ip.isPublic")).toBeInTheDocument();
    expect(screen.queryByText(NO_CVES_TEXT)).not.toBeInTheDocument();
  });

  it("links each id to osv.dev in a new tab with rel noopener noreferrer", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    const link = screen.getByRole("link", { name: "CVE-2023-42282" });
    expect(link).toHaveAttribute("href", "https://osv.dev/vulnerability/CVE-2023-42282");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("URL-encodes the id in the link", () => {
    render(
      <ResurrectionSection
        entry={makeEntry({
          cvesFixed: [{ id: "GHSA/x y?z#1", summary: "s" }],
        })}
      />,
    );
    expect(screen.getByRole("link", { name: "GHSA/x y?z#1" })).toHaveAttribute(
      "href",
      "https://osv.dev/vulnerability/GHSA%2Fx%20y%3Fz%231",
    );
  });

  it("does not build a javascript: link from an id", () => {
    render(
      <ResurrectionSection
        entry={makeEntry({ cvesFixed: [{ id: "javascript:alert(1)", summary: "s" }] })}
      />,
    );
    const href = screen.getByRole("link", { name: "javascript:alert(1)" }).getAttribute("href");
    expect(href).toBe("https://osv.dev/vulnerability/javascript%3Aalert(1)");
  });

  it('shows "No CVEs fixed" when there are none', () => {
    render(<ResurrectionSection entry={makeEntry({ cvesFixed: [] })} />);
    expect(screen.getByText("No CVEs fixed")).toBeInTheDocument();
    expect(NO_CVES_TEXT).toBe("No CVEs fixed");
    expect(screen.getByRole("heading", { name: "CVEs fixed (0)" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("ResurrectionSection behavior changes", () => {
  it("shows the CVE id, function, example inputs, original output, and revived output", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    expect(screen.getByRole("heading", { name: "Behavior changes (1)" })).toBeInTheDocument();
    const heading = screen.getByRole("heading", { name: "Behavior changes (1)" });
    const list = heading.nextElementSibling;
    if (!(list instanceof HTMLElement)) throw new Error("No behavior change list");
    const item = within(within(list).getByRole("listitem"));
    expect(item.getByText("CVE").nextElementSibling).toHaveTextContent(/^CVE-2023-42282$/);
    expect(item.getByText("Function").nextElementSibling).toHaveTextContent(/^isPublic$/);
    expect(item.getByText("Example inputs").nextElementSibling).toHaveTextContent(
      /^\["0x7f\.1"\]$/,
    );
    expect(item.getByText("Original output").nextElementSibling).toHaveTextContent(/^true$/);
    expect(item.getByText("Revived output").nextElementSibling).toHaveTextContent(/^false$/);
    expect(screen.queryByText(NO_BEHAVIOR_CHANGES_TEXT)).not.toBeInTheDocument();
  });

  it("renders undefined and non-serializable values as text without throwing", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    render(
      <ResurrectionSection
        entry={makeEntry({
          behaviorChanges: [
            {
              cve: "CVE-1",
              function: "f",
              exampleInputs: [undefined, null],
              originalOutput: undefined,
              revivedOutput: circular,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Original output").nextElementSibling).toHaveTextContent(
      /^undefined$/,
    );
    expect(screen.getByText("Revived output").nextElementSibling).toHaveTextContent(
      /^\[object Object\]$/,
    );
  });

  it('shows "No behavior changes: identical to the original on every tested input" when there are none', () => {
    render(<ResurrectionSection entry={makeEntry({ behaviorChanges: [] })} />);
    expect(
      screen.getByText("No behavior changes: identical to the original on every tested input"),
    ).toBeInTheDocument();
    expect(NO_BEHAVIOR_CHANGES_TEXT).toBe(
      "No behavior changes: identical to the original on every tested input",
    );
    expect(screen.getByRole("heading", { name: "Behavior changes (0)" })).toBeInTheDocument();
  });
});

describe("ResurrectionSection crew", () => {
  it('shows "Revived by:" with each contribution in Crew_Order', () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    const label = screen.getByText("Revived by:");
    expect(label.parentElement).toHaveTextContent(
      "Revived by: Archaeologist (2026-01-02), Surgeon (2026-01-03), Exorcist (2026-01-04), Witness (2026-01-05)",
    );
  });

  it("orders contributions by Crew_Order even when the entry lists them differently", () => {
    render(
      <ResurrectionSection
        entry={makeEntry({
          crew: [
            { agent: "Witness", firstEntryDate: "2026-02-04" },
            { agent: "Archaeologist", firstEntryDate: "2026-02-01" },
            { agent: "Exorcist", firstEntryDate: "2026-02-03" },
            { agent: "Surgeon", firstEntryDate: "2026-02-02" },
          ],
        })}
      />,
    );
    expect(screen.getByText("Revived by:").parentElement).toHaveTextContent(
      "Revived by: Archaeologist (2026-02-01), Surgeon (2026-02-02), Exorcist (2026-02-03), Witness (2026-02-04)",
    );
  });

  it("shows only the agents present", () => {
    render(
      <ResurrectionSection
        entry={makeEntry({ crew: [{ agent: "Surgeon", firstEntryDate: "2026-03-01" }] })}
      />,
    );
    const text = screen.getByText("Revived by:").parentElement?.textContent ?? "";
    expect(text).toBe("Revived by: Surgeon (2026-03-01)");
  });
});

describe("ResurrectionSection install snippet", () => {
  it("shows the dependency line and the command as selectable text in a preformatted block", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    const pre = screen.getByText(/npm install ip@npm:@exhume\/ip@2\.0\.2/);
    expect(pre.tagName).toBe("PRE");
    expect(pre.textContent).toBe(SNIPPET_TEXT);
    expect(pre.className).toContain("select-text");
    expect(pre.className).not.toContain("select-none");
  });

  it("shows a scoped package snippet with the folder-rule Published_Name", () => {
    render(
      <ResurrectionSection
        entry={makeEntry({ package: "@foo/bar", revivedVersion: "1.0.1" })}
      />,
    );
    const pre = screen.getByText(/npm install/);
    expect(pre.textContent).toBe(
      '"@foo/bar": "npm:@exhume/foo__bar@1.0.1"\nnpm install @foo/bar@npm:@exhume/foo__bar@1.0.1',
    );
  });

  it("says the revived package is not published to npm yet, next to the snippet", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    const note = screen.getByText(notPublishedNote("@exhume/ip"));
    expect(note).toBeVisible();
    expect(note).toHaveTextContent(/^Not published to npm yet\. @exhume\/ip is not on the npm registry/);
    expect(note).toHaveTextContent("Try it today");
    const pre = screen.getByText(/npm install ip@npm:@exhume\/ip@2\.0\.2/);
    expect(note.compareDocumentPosition(pre) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The note is not part of the copied snippet.
    expect(pre.textContent).toBe(SNIPPET_TEXT);
  });

  it("has a Copy snippet button and an empty live region before any copy", () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    expect(screen.getByRole("button", { name: "Copy snippet" })).toBeInTheDocument();
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(/^$/);
  });

  it('writes the snippet to the clipboard and shows "Copied" in the live region', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    render(<ResurrectionSection entry={makeEntry()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy snippet" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Copied"));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(SNIPPET_TEXT);
    expect(screen.getByRole("status")).toHaveTextContent(COPIED_TEXT);
    expect(screen.queryByText(COPY_FAILED_TEXT)).not.toBeInTheDocument();
  });

  it("shows the failure text when the clipboard write rejects, and keeps the snippet", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    stubClipboard(writeText);
    render(<ResurrectionSection entry={makeEntry()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy snippet" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Copy failed, select the snippet and copy it manually",
      ),
    );
    expect(COPY_FAILED_TEXT).toBe("Copy failed, select the snippet and copy it manually");
    expect(screen.queryByText(COPIED_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText(/npm install ip@/).textContent).toBe(SNIPPET_TEXT);
  });

  it("shows the failure text when the clipboard write throws synchronously", async () => {
    stubClipboard(() => {
      throw new Error("sync failure");
    });
    render(<ResurrectionSection entry={makeEntry()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy snippet" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(COPY_FAILED_TEXT));
  });

  it("shows the failure text when the clipboard is unavailable", async () => {
    expect(navigator.clipboard).toBeUndefined();
    render(<ResurrectionSection entry={makeEntry()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy snippet" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(COPY_FAILED_TEXT));
  });

  it("replaces the failure message with Copied after a later successful copy", async () => {
    render(<ResurrectionSection entry={makeEntry()} />);
    const button = screen.getByRole("button", { name: "Copy snippet" });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(COPY_FAILED_TEXT));

    stubClipboard(vi.fn().mockResolvedValue(undefined));
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^Copied$/));
  });
});

describe("ResurrectionSection escaping of entry values", () => {
  it("renders markup and script-like strings from every entry value as text", () => {
    const { container } = render(
      <ResurrectionSection
        entry={makeEntry({
          originalVersion: XSS,
          revivedVersion: SCRIPT,
          publishedName: XSS,
          testedAt: XSS,
          gitCommit: SCRIPT,
          cvesFixed: [{ id: SCRIPT, summary: XSS }],
          behaviorChanges: [
            {
              cve: XSS,
              function: SCRIPT,
              exampleInputs: [XSS],
              originalOutput: SCRIPT,
              revivedOutput: XSS,
            },
          ],
          crew: [{ agent: "Archaeologist", firstEntryDate: XSS }],
        })}
      />,
    );
    expect(container.querySelector("img, script")).toBeNull();
    expect(document.body.querySelector("img, script")).toBeNull();
    expect(rowValue("Original version")).toHaveTextContent(XSS);
    expect(rowValue("Published name")).toHaveTextContent(XSS);
    expect(rowValue("Test date")).toHaveTextContent(XSS);
    expect(rowValue("Git commit")).toHaveTextContent(SCRIPT);
    expect(screen.getByText(XSS, { selector: "p" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: SCRIPT })).toHaveAttribute(
      "href",
      `https://osv.dev/vulnerability/${encodeURIComponent(SCRIPT)}`,
    );
    expect(screen.getByText("Function").nextElementSibling).toHaveTextContent(SCRIPT);
    expect(screen.getByText("Revived output").nextElementSibling).toHaveTextContent(
      JSON.stringify(XSS),
    );
    expect(screen.getByText("Revived by:").parentElement).toHaveTextContent(
      `Archaeologist (${XSS})`,
    );
  });

  it("renders markup in the package name inside the snippet and path as text", () => {
    const { container } = render(
      <ResurrectionSection entry={makeEntry({ package: "<b>pkg</b>" })} />,
    );
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText(/npm install/).textContent).toContain("<b>pkg</b>");
  });

  it("does not use dangerouslySetInnerHTML", async () => {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const source = await readFile(join(import.meta.dirname, "ResurrectionSection.tsx"), "utf8");
    expect(source).not.toContain("dangerouslySetInnerHTML");
  });
});
