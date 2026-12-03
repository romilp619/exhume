import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ScanResult } from "@/lib/types";
import { EMPTY_REPO_URL_MESSAGE, PROGRESS_TEXT, ScanForm } from "./ScanForm";
import { CLIENT_MESSAGES, RATE_LIMIT_MESSAGE, type ScanOutcome, type ScanRequest } from "./scan-client";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const EMPTY_RESULT: ScanResult = {
  scanTime: "2026-11-30T00:00:00.000Z",
  certificates: [],
  unscanned: [],
  rejected: [],
  summary: {
    totalDependencies: 0,
    dead: 0,
    atRisk: 0,
    unknown: 0,
    healthy: 0,
    unscanned: 0,
    vulnerabilityTotal: 0,
    vulnerabilityTotalIsMinimum: false,
  },
  dataGaps: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type ScanFn = (request: ScanRequest) => Promise<ScanOutcome>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function repoInput(): HTMLInputElement {
  return screen.getByLabelText("GitHub repository URL") as HTMLInputElement;
}

function fileInput(): HTMLInputElement {
  return screen.getByLabelText("package.json file") as HTMLInputElement;
}

function packageJsonFile(name = "package.json"): File {
  return new File(['{"dependencies":{"left-pad":"1.3.0"}}'], name, { type: "application/json" });
}

describe("ScanForm", () => {
  describe("controls", () => {
    it("shows the repo field, the upload field, and the haunted example button label", () => {
      render(<ScanForm onResult={() => {}} scan={async () => ({ ok: true, result: EMPTY_RESULT })} />);
      expect(repoInput()).toBeInTheDocument();
      expect(fileInput()).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Scan repository" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Try a haunted example" })).toBeEnabled();
      // Upload submit needs a file first.
      expect(screen.getByRole("button", { name: "Scan package.json" })).toBeDisabled();
    });

    it("shows no progress text or error before any scan", () => {
      render(<ScanForm onResult={() => {}} scan={async () => ({ ok: true, result: EMPTY_RESULT })} />);
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("repository URL submit", () => {
    it("sends the URL as typed and passes the result to onResult", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({ ok: true, result: EMPTY_RESULT }));
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      await user.type(repoInput(), "https://github.com/owner/repo");
      await user.click(screen.getByRole("button", { name: "Scan repository" }));

      await waitFor(() => expect(onResult).toHaveBeenCalledTimes(1));
      expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT);
      expect(scan).toHaveBeenCalledTimes(1);
      expect(scan).toHaveBeenCalledWith({ kind: "repo", repoUrl: "https://github.com/owner/repo" });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("submits with the Enter key", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({ ok: true, result: EMPTY_RESULT }));
      render(<ScanForm onResult={() => {}} scan={scan} />);

      await user.type(repoInput(), "https://github.com/owner/repo{Enter}");

      await waitFor(() => expect(scan).toHaveBeenCalledTimes(1));
    });

    it("posts JSON { repoUrl } to /api/scan through the default client", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(EMPTY_RESULT));
      vi.stubGlobal("fetch", fetchMock);
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} />);

      await user.type(repoInput(), "https://github.com/owner/repo");
      await user.click(screen.getByRole("button", { name: "Scan repository" }));

      await waitFor(() => expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/scan");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ repoUrl: "https://github.com/owner/repo" });
    });

    it("shows a message and sends nothing when the field is empty", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({ ok: true, result: EMPTY_RESULT }));
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      await user.click(screen.getByRole("button", { name: "Scan repository" }));

      expect(screen.getByRole("alert")).toHaveTextContent(EMPTY_REPO_URL_MESSAGE);
      expect(scan).not.toHaveBeenCalled();
      expect(onResult).not.toHaveBeenCalled();
    });
  });

  describe("package.json upload submit", () => {
    it("sends the chosen file and passes the result to onResult", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({ ok: true, result: EMPTY_RESULT }));
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      const file = packageJsonFile();
      await user.upload(fileInput(), file);
      expect(screen.getByText("Selected file: package.json")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Scan package.json" }));

      await waitFor(() => expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT));
      expect(scan).toHaveBeenCalledTimes(1);
      expect(scan).toHaveBeenCalledWith({ kind: "upload", file });
    });

    it("posts multipart form data with the file in the `file` field through the default client", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(EMPTY_RESULT));
      vi.stubGlobal("fetch", fetchMock);
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} />);

      const file = packageJsonFile();
      await user.upload(fileInput(), file);
      await user.click(screen.getByRole("button", { name: "Scan package.json" }));

      await waitFor(() => expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT));
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/scan");
      expect(init?.method).toBe("POST");
      expect(init?.body).toBeInstanceOf(FormData);
      const sent = (init?.body as FormData).get("file");
      expect(sent).toBeInstanceOf(File);
      expect((sent as File).name).toBe("package.json");
      expect((sent as File).size).toBe(file.size);
      // The browser must set the multipart boundary, so no Content-Type is forced.
      expect(init?.headers).toBeUndefined();
    });
  });

  describe("haunted example button", () => {
    it("requests an example scan and passes the result to onResult", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({ ok: true, result: EMPTY_RESULT }));
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      await waitFor(() => expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT));
      expect(scan).toHaveBeenCalledWith({ kind: "example" });
    });

    it("posts exactly { example: true } to /api/scan through the default client, with no user content", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(EMPTY_RESULT));
      vi.stubGlobal("fetch", fetchMock);
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} />);

      // Whatever is typed in the repo field must not leak into the example request.
      await user.type(repoInput(), "https://github.com/owner/repo");
      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      await waitFor(() => expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT));
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/scan");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ example: true });
    });
  });

  describe("pending state", () => {
    it("shows progress text in a polite live region and disables the controls while a scan runs", async () => {
      const user = userEvent.setup();
      const pending = deferred<ScanOutcome>();
      const scan = vi.fn<ScanFn>(() => pending.promise);
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      await user.type(repoInput(), "https://github.com/owner/repo");
      await user.click(screen.getByRole("button", { name: "Scan repository" }));

      const status = screen.getByRole("status");
      expect(status).toHaveAttribute("aria-live", "polite");
      expect(status).toHaveTextContent(PROGRESS_TEXT);
      expect(screen.getByRole("button", { name: "Scan repository" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Try a haunted example" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Scan package.json" })).toBeDisabled();
      expect(screen.getByRole("region", { name: "Dig up your dependencies" })).toHaveAttribute(
        "aria-busy",
        "true",
      );
      expect(onResult).not.toHaveBeenCalled();

      await act(async () => {
        pending.resolve({ ok: true, result: EMPTY_RESULT });
      });

      expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT);
      expect(status).toBeEmptyDOMElement();
      expect(screen.getByRole("button", { name: "Scan repository" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Try a haunted example" })).toBeEnabled();
    });

    it("shows progress text for the haunted example scan too", async () => {
      const user = userEvent.setup();
      const pending = deferred<ScanOutcome>();
      render(<ScanForm onResult={() => {}} scan={() => pending.promise} />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
      expect(screen.getByRole("status")).toHaveTextContent(PROGRESS_TEXT);

      await act(async () => {
        pending.resolve({ ok: true, result: EMPTY_RESULT });
      });
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    it("clears the previous error when a new scan starts", async () => {
      const user = userEvent.setup();
      const pending = deferred<ScanOutcome>();
      const scan = vi
        .fn<ScanFn>()
        .mockResolvedValueOnce({ ok: false, status: 500, message: "Boom" })
        .mockReturnValueOnce(pending.promise);
      render(<ScanForm onResult={() => {}} scan={scan} />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Boom");

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();

      await act(async () => {
        pending.resolve({ ok: true, result: EMPTY_RESULT });
      });
    });
  });

  describe("error states", () => {
    it("shows the failure message in an alert and does not call onResult", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({
        ok: false,
        status: 404,
        message: "Repository not found or not public",
      }));
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      await user.type(repoInput(), "https://github.com/owner/missing");
      await user.click(screen.getByRole("button", { name: "Scan repository" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Repository not found or not public");
      expect(onResult).not.toHaveBeenCalled();
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    it("keeps the typed repository URL after a failure and re-enables the controls", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({
        ok: false,
        status: 400,
        message: "That is not a GitHub repository URL",
      }));
      render(<ScanForm onResult={() => {}} scan={scan} />);

      await user.type(repoInput(), "https://example.com/not/github");
      await user.click(screen.getByRole("button", { name: "Scan repository" }));

      await screen.findByRole("alert");
      expect(repoInput()).toHaveValue("https://example.com/not/github");
      expect(screen.getByRole("button", { name: "Scan repository" })).toBeEnabled();
    });

    it("keeps the chosen file after a failure so it can be resubmitted", async () => {
      const user = userEvent.setup();
      const scan = vi
        .fn<ScanFn>()
        .mockResolvedValueOnce({ ok: false, status: 400, message: "The uploaded file is empty" })
        .mockResolvedValueOnce({ ok: true, result: EMPTY_RESULT });
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      const file = packageJsonFile();
      await user.upload(fileInput(), file);
      await user.click(screen.getByRole("button", { name: "Scan package.json" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("The uploaded file is empty");
      expect(fileInput().files?.[0]).toBe(file);
      expect(screen.getByText("Selected file: package.json")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Scan package.json" })).toBeEnabled();

      await user.click(screen.getByRole("button", { name: "Scan package.json" }));
      await waitFor(() => expect(onResult).toHaveBeenCalledWith(EMPTY_RESULT));
      expect(scan).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps both inputs when a scan from the haunted example button fails", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => ({ ok: false, status: 500, message: "Scan failed" }));
      render(<ScanForm onResult={() => {}} scan={scan} />);

      await user.type(repoInput(), "https://github.com/owner/repo");
      await user.upload(fileInput(), packageJsonFile());
      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Scan failed");
      expect(repoInput()).toHaveValue("https://github.com/owner/repo");
      expect(screen.getByText("Selected file: package.json")).toBeInTheDocument();
    });

    it("shows the 429 message and keeps the typed URL (server message)", async () => {
      const user = userEvent.setup();
      const fetchMock = vi.fn<typeof fetch>(async () =>
        jsonResponse({ error: RATE_LIMIT_MESSAGE }, 429),
      );
      vi.stubGlobal("fetch", fetchMock);
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} />);

      await user.type(repoInput(), "https://github.com/owner/repo");
      await user.click(screen.getByRole("button", { name: "Scan repository" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Too many scans, try again in a minute",
      );
      expect(onResult).not.toHaveBeenCalled();
      expect(repoInput()).toHaveValue("https://github.com/owner/repo");
    });

    it("shows the 429 message when the response body carries none, and keeps the chosen file", async () => {
      const user = userEvent.setup();
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async () => new Response("", { status: 429 })),
      );
      render(<ScanForm onResult={() => {}} />);

      const file = packageJsonFile();
      await user.upload(fileInput(), file);
      await user.click(screen.getByRole("button", { name: "Scan package.json" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Too many scans, try again in a minute",
      );
      expect(fileInput().files?.[0]).toBe(file);
    });

    it("shows a network error message when fetch rejects", async () => {
      const user = userEvent.setup();
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async () => {
          throw new TypeError("Failed to fetch");
        }),
      );
      render(<ScanForm onResult={() => {}} />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(CLIENT_MESSAGES.network);
    });

    it("shows a generic message when the injected scan function throws", async () => {
      const user = userEvent.setup();
      const scan = vi.fn<ScanFn>(async () => {
        throw new Error("unexpected");
      });
      const onResult = vi.fn();
      render(<ScanForm onResult={onResult} scan={scan} />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(CLIENT_MESSAGES.generic);
      expect(onResult).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Try a haunted example" })).toBeEnabled();
    });

    it("renders an error containing markup as plain text", async () => {
      const user = userEvent.setup();
      const markup = '<img src=x onerror="alert(1)">';
      const scan = vi.fn<ScanFn>(async () => ({ ok: false, status: 400, message: markup }));
      render(<ScanForm onResult={() => {}} scan={scan} />);

      await user.click(screen.getByRole("button", { name: "Try a haunted example" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(markup);
      expect(alert.querySelector("img")).toBeNull();
    });
  });
});

describe("ScanForm Loading_Indicator", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function exampleButton(): HTMLElement {
    return screen.getByRole("button", { name: "Try a haunted example" });
  }

  function counter(): HTMLElement | null {
    return document.querySelector<HTMLElement>("[data-elapsed]");
  }

  function startExampleScan() {
    act(() => {
      exampleButton().click();
    });
  }

  async function tick(ms: number): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("shows the counter at 0 s when a scan starts and 3 s after 3 seconds (12.1, 12.2)", async () => {
    vi.useFakeTimers();
    const pending = deferred<ScanOutcome>();
    render(<ScanForm onResult={() => {}} scan={() => pending.promise} />);
    expect(counter()).toBeNull();

    startExampleScan();
    expect(counter()).not.toBeNull();
    expect(counter()).toHaveTextContent(/(^|\s)0 s$/);

    await tick(1000);
    expect(counter()).toHaveTextContent(/(^|\s)1 s$/);
    await tick(2000);
    expect(counter()).toHaveTextContent(/(^|\s)3 s$/);

    await act(async () => {
      pending.resolve({ ok: true, result: EMPTY_RESULT });
    });
  });

  it("keeps the counter out of the status region, which holds only PROGRESS_TEXT (12.1, 12.3)", async () => {
    vi.useFakeTimers();
    const pending = deferred<ScanOutcome>();
    render(<ScanForm onResult={() => {}} scan={() => pending.promise} />);

    startExampleScan();
    await tick(3000);

    const status = screen.getByRole("status");
    expect(status.textContent).toBe(PROGRESS_TEXT);
    expect(status.textContent).not.toMatch(/\d+ s\b/);
    expect(status).not.toContainElement(counter());

    await act(async () => {
      pending.resolve({ ok: true, result: EMPTY_RESULT });
    });
  });

  it("removes the counter and clears every timer after the scan resolves (12.4)", async () => {
    vi.useFakeTimers();
    const pending = deferred<ScanOutcome>();
    render(<ScanForm onResult={() => {}} scan={() => pending.promise} />);

    startExampleScan();
    await tick(2000);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await act(async () => {
      pending.resolve({ ok: true, result: EMPTY_RESULT });
    });

    expect(counter()).toBeNull();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("removes the counter and clears every timer after the scan fails (12.4)", async () => {
    vi.useFakeTimers();
    const pending = deferred<ScanOutcome>();
    render(<ScanForm onResult={() => {}} scan={() => pending.promise} />);

    startExampleScan();
    await tick(2000);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await act(async () => {
      pending.resolve({ ok: false, status: 500, message: "Boom" });
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Boom");
    expect(counter()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears every timer when the form unmounts during a pending scan (12.5)", async () => {
    vi.useFakeTimers();
    const pending = deferred<ScanOutcome>();
    const { unmount } = render(<ScanForm onResult={() => {}} scan={() => pending.promise} />);

    startExampleScan();
    await tick(2000);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
    pending.resolve({ ok: true, result: EMPTY_RESULT });
  });

  it("restarts the counter at 0 s when a second scan starts (12.6)", async () => {
    vi.useFakeTimers();
    const first = deferred<ScanOutcome>();
    const second = deferred<ScanOutcome>();
    const scan = vi.fn<ScanFn>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<ScanForm onResult={() => {}} scan={scan} />);

    startExampleScan();
    await tick(5000);
    expect(counter()).toHaveTextContent(/(^|\s)5 s$/);

    await act(async () => {
      first.resolve({ ok: true, result: EMPTY_RESULT });
    });
    expect(counter()).toBeNull();

    startExampleScan();
    expect(scan).toHaveBeenCalledTimes(2);
    expect(counter()).toHaveTextContent(/(^|\s)0 s$/);

    await tick(1000);
    expect(counter()).toHaveTextContent(/(^|\s)1 s$/);

    await act(async () => {
      second.resolve({ ok: true, result: EMPTY_RESULT });
    });
  });

  it("renders a decorative shovel whose animation applies only under motion-safe (12.1, 12.7)", async () => {
    vi.useFakeTimers();
    const pending = deferred<ScanOutcome>();
    const { container } = render(<ScanForm onResult={() => {}} scan={() => pending.promise} />);
    expect(container.querySelector("svg[aria-hidden='true']")).toBeNull();

    startExampleScan();

    const shovel = container.querySelector("svg[aria-hidden='true']");
    expect(shovel).not.toBeNull();
    expect(shovel).toHaveAttribute("focusable", "false");

    const classTokens = Array.from(shovel!.querySelectorAll("[class]")).flatMap((el) =>
      (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean),
    );
    const animationTokens = classTokens.filter((token) => /animate-/.test(token));
    expect(animationTokens.length).toBeGreaterThan(0);
    for (const token of animationTokens) {
      expect(token.startsWith("motion-safe:")).toBe(true);
    }
    expect(shovel!.getAttribute("class") ?? "").not.toMatch(/animate-/);

    await act(async () => {
      pending.resolve({ ok: true, result: EMPTY_RESULT });
    });
  });
});
