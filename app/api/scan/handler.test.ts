/**
 * Integration tests for the Scan_API handler (`createScanHandler`).
 *
 * Every test runs the real handler, parsers, clients, and orchestrator over a
 * scripted counting transport, so nothing touches the network. The rate
 * limiter clock and the Scan_Time clock are injected.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearCache, cacheGet } from "@/lib/clients/cache";
import { createClientBundle, type ClientBundle } from "@/lib/clients/bundle";
import {
  createCountingTransport,
  type CountingTransport,
  type TransportScript,
} from "@/lib/clients/counting-transport";
import { createGithubClient } from "@/lib/clients/github";
import { validateRepoUrl } from "@/lib/parsers/repo-url";
import { createRateLimiter, RATE_LIMIT_WINDOW_MS } from "@/lib/rate-limit";

import {
  createScanHandler,
  MAX_DEPENDENCIES,
  MESSAGES,
  type CreateClientsOptions,
  type ScanHandlerDeps,
} from "./handler";

// ---------------------------------------------------------------------------
// Fixtures and helpers

const ENDPOINT = "http://localhost/api/scan";
const SCAN_TIME = new Date("2026-03-01T12:00:00.000Z");
const START_MS = Date.parse("2026-03-01T12:00:00.000Z");
const KIB_512 = 512 * 1024;

const API = "https://api.github.com";
const contentsUrl = (owner: string, repo: string): string =>
  `${API}/repos/${owner}/${repo}/contents/package.json`;
const repoUrl = (owner: string, repo: string): string => `${API}/repos/${owner}/${repo}`;
const packumentUrl = (name: string): string => `https://registry.npmjs.org/${name}`;

const EMPTY_MANIFEST = '{"dependencies":{}}';

const GITHUB_REPO_BODY = (fullName: string): unknown => ({
  archived: false,
  pushed_at: "2026-02-01T00:00:00Z",
  full_name: fullName,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await response.json();
  if (!isRecord(parsed)) throw new Error("response body is not a JSON object");
  return parsed;
}

function certificateNames(body: Record<string, unknown>): string[] {
  const certificates = body.certificates;
  if (!Array.isArray(certificates)) throw new Error("response has no certificates array");
  return certificates.map((certificate: unknown) => {
    if (!isRecord(certificate) || typeof certificate.name !== "string") {
      throw new Error("certificate has no name");
    }
    return certificate.name;
  });
}

function npmNotFoundScript(names: readonly string[]): TransportScript {
  return Object.fromEntries(names.map((name) => [packumentUrl(name), { status: 404 }]));
}

function manifestText(runtime: readonly string[], dev: readonly string[] = []): string {
  const toEntries = (names: readonly string[]): Record<string, string> =>
    Object.fromEntries(names.map((name) => [name, "^1.0.0"]));
  return JSON.stringify({
    dependencies: toEntries(runtime),
    devDependencies: toEntries(dev),
  });
}

function numberedNames(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `dep-${i}`);
}

function jsonRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function rawJsonRequest(text: string, headers: Record<string, string> = {}): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: text,
  });
}

function uploadRequest(
  content: string | Uint8Array | null,
  headers: Record<string, string> = {},
): Request {
  const form = new FormData();
  if (content !== null) {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    form.append("file", new File([bytes as BlobPart], "package.json", { type: "application/json" }));
  }
  return new Request(ENDPOINT, { method: "POST", headers, body: form });
}

/** A valid JSON manifest padded with trailing whitespace to exactly `bytes` bytes. */
function paddedManifest(bytes: number): string {
  const base = EMPTY_MANIFEST;
  return base + " ".repeat(bytes - base.length);
}

type Harness = {
  handler: (request: Request) => Promise<Response>;
  counting: CountingTransport;
  createClients: ReturnType<typeof vi.fn<(options: CreateClientsOptions) => ClientBundle>>;
  bundles: ClientBundle[];
  getToken: ReturnType<typeof vi.fn<() => string | undefined>>;
  clock: { ms: number };
};

function setup(
  script: TransportScript = {},
  overrides: Partial<ScanHandlerDeps> = {},
  token: string | undefined = undefined,
): Harness {
  const counting = createCountingTransport(script);
  const clock = { ms: START_MS };
  const bundles: ClientBundle[] = [];
  const createClients = vi.fn((options: CreateClientsOptions): ClientBundle => {
    const bundle = createClientBundle({
      transport: counting.transport,
      token: options.token,
      signal: options.signal,
    });
    bundles.push(bundle);
    return bundle;
  });
  const getToken = vi.fn((): string | undefined => token);
  const handler = createScanHandler({
    rateLimiter: createRateLimiter(() => clock.ms),
    createClients,
    getToken,
    now: () => SCAN_TIME,
    ...overrides,
  });
  return { handler, counting, createClients, bundles, getToken, clock };
}

beforeEach(() => {
  clearCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Rate limiting (Req 19.1, 19.2, 19.4, 19.5)

describe("rate limiting", () => {
  it("returns 429 with the exact message on the 11th request and makes no external call", async () => {
    const script: TransportScript = {
      [contentsUrl("acme", "widget")]: { status: 200, body: EMPTY_MANIFEST },
    };
    const h = setup(script);

    for (let i = 0; i < 10; i++) {
      const res = await h.handler(jsonRequest({ repoUrl: "not a url" }, { "x-forwarded-for": "9.9.9.9" }));
      expect(res.status).toBe(400);
    }

    const res = await h.handler(
      jsonRequest({ repoUrl: "https://github.com/acme/widget" }, { "x-forwarded-for": "9.9.9.9" }),
    );
    expect(res.status).toBe(429);
    expect(await readJson(res)).toEqual({ error: "Too many scans, try again in a minute" });
    expect(h.counting.requests).toHaveLength(0);
    expect(h.createClients).not.toHaveBeenCalled();
    expect(h.getToken).not.toHaveBeenCalled();
  });

  it("checks the limit before reading or validating the request", async () => {
    const h = setup();
    for (let i = 0; i < 10; i++) {
      await h.handler(jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": "9.9.9.9" }));
    }

    const unsupported = new Request(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "text/plain", "x-forwarded-for": "9.9.9.9" },
      body: "hello",
    });
    const res = await h.handler(unsupported);
    expect(res.status).toBe(429);
    expect(await readJson(res)).toEqual({ error: MESSAGES.rateLimited });
  });

  it("counts repo URL, upload, and haunted example requests under one count", async () => {
    const h = setup({}, { loadHauntedManifest: async () => EMPTY_MANIFEST });
    const headers = { "x-forwarded-for": "7.7.7.7" };

    for (let i = 0; i < 4; i++) {
      expect((await h.handler(jsonRequest({ repoUrl: "nope" }, headers))).status).toBe(400);
    }
    for (let i = 0; i < 3; i++) {
      expect((await h.handler(uploadRequest(EMPTY_MANIFEST, headers))).status).toBe(200);
    }
    for (let i = 0; i < 3; i++) {
      expect((await h.handler(jsonRequest({ example: true }, headers))).status).toBe(200);
    }

    // Ten requests of mixed kinds are used up. Every kind is now limited.
    const repo = await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/widget" }, headers));
    const upload = await h.handler(uploadRequest(EMPTY_MANIFEST, headers));
    const example = await h.handler(jsonRequest({ example: true }, headers));
    for (const res of [repo, upload, example]) {
      expect(res.status).toBe(429);
      expect(await readJson(res)).toEqual({ error: MESSAGES.rateLimited });
    }
    expect(h.counting.requests).toHaveLength(0);
  });

  it("counts clients with a missing or empty x-forwarded-for under one shared key", async () => {
    const h = setup();

    for (let i = 0; i < 5; i++) {
      expect((await h.handler(jsonRequest({ repoUrl: "nope" }))).status).toBe(400);
    }
    for (let i = 0; i < 3; i++) {
      expect((await h.handler(jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": "" }))).status).toBe(400);
    }
    for (let i = 0; i < 2; i++) {
      expect((await h.handler(jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": " , 1.2.3.4" }))).status).toBe(400);
    }

    expect((await h.handler(jsonRequest({ repoUrl: "nope" }))).status).toBe(429);
    expect((await h.handler(jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": "  " }))).status).toBe(429);
    // A request with a determined address has its own count.
    expect((await h.handler(jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": "1.2.3.4" }))).status).toBe(400);
  });

  it("counts each Client_IP separately and uses the first x-forwarded-for entry", async () => {
    const h = setup();
    for (let i = 0; i < 10; i++) {
      await h.handler(jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": "1.1.1.1, 10.0.0.1" }));
    }
    const sameClient = await h.handler(
      jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": "1.1.1.1, 10.0.0.2" }),
    );
    const otherClient = await h.handler(
      jsonRequest({ repoUrl: "nope" }, { "x-forwarded-for": "2.2.2.2" }),
    );
    expect(sameClient.status).toBe(429);
    expect(otherClient.status).toBe(400);
  });

  it("allows requests again once the 60-second window has passed", async () => {
    const h = setup();
    const headers = { "x-forwarded-for": "3.3.3.3" };
    for (let i = 0; i < 10; i++) await h.handler(jsonRequest({ repoUrl: "nope" }, headers));
    expect((await h.handler(jsonRequest({ repoUrl: "nope" }, headers))).status).toBe(429);

    h.clock.ms += RATE_LIMIT_WINDOW_MS + 1;
    expect((await h.handler(jsonRequest({ repoUrl: "nope" }, headers))).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Request shape

describe("request shape", () => {
  it("rejects an unsupported content type with 415 and no external request", async () => {
    const h = setup();
    const res = await h.handler(
      new Request(ENDPOINT, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }),
    );
    expect(res.status).toBe(415);
    expect(await readJson(res)).toEqual({ error: MESSAGES.unsupportedRequest });
    expect(h.counting.requests).toHaveLength(0);
  });

  it.each([
    ["malformed JSON", "{not json"],
    ["a JSON array", "[]"],
    ["JSON null", "null"],
  ])("rejects %s with 400", async (_label, text) => {
    const h = setup();
    const res = await h.handler(rawJsonRequest(text));
    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: MESSAGES.invalidBody });
    expect(h.counting.requests).toHaveLength(0);
  });

  it.each([
    ["no repoUrl", {}],
    ["a non-string repoUrl", { repoUrl: 42 }],
    ["example that is not the boolean true", { example: "true" }],
  ])("rejects a JSON body with %s with 400", async (_label, body) => {
    const h = setup();
    const res = await h.handler(jsonRequest(body));
    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: MESSAGES.missingRepoUrl });
    expect(h.counting.requests).toHaveLength(0);
  });

  it("rejects a JSON body over the size cap with 413 even without Content-Length", async () => {
    const h = setup();
    const res = await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/" + "a".repeat(20_000) }));
    expect(res.status).toBe(413);
    expect((await readJson(res)).error).toBe(MESSAGES.tooLarge);
    expect(h.counting.requests).toHaveLength(0);
  });

  it("rejects a malformed multipart body with 400", async () => {
    const h = setup();
    const res = await h.handler(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "multipart/form-data" },
        body: "garbage",
      }),
    );
    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: MESSAGES.unsupportedRequest });
    expect(h.counting.requests).toHaveLength(0);
  });

  it("sets JSON and no-store headers on success and on rejection", async () => {
    const h = setup();
    const ok = await h.handler(uploadRequest(EMPTY_MANIFEST));
    const bad = await h.handler(jsonRequest({ repoUrl: "nope" }));
    for (const res of [ok, bad]) {
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});

// ---------------------------------------------------------------------------
// Repo URL validation (Req 1.8, 1.9)

describe("repo URL validation", () => {
  const invalidUrls = [
    "",
    "not a url",
    "http://github.com/acme/widget",
    "https://gitlab.com/acme/widget",
    "https://user:pass@github.com/acme/widget",
    "https://github.com:8080/acme/widget",
    "https://github.com/acme/widget?tab=readme",
    "https://github.com/acme/widget#readme",
    "https://github.com/acme/wid%67et",
    "https://github.com/acme/widget/tree/main",
    "https://github.com/acme",
    "https://github.com/acme/..",
    `https://github.com/acme/${"a".repeat(200)}`,
  ];

  it.each(invalidUrls)("rejects %j with the validator's reason and makes zero external requests", async (url) => {
    const expected = validateRepoUrl(url);
    if (expected.ok) throw new Error("test input must be invalid");

    const h = setup();
    const res = await h.handler(jsonRequest({ repoUrl: url }));
    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: expected.reason });
    expect(h.counting.requests).toHaveLength(0);
    expect(h.createClients).not.toHaveBeenCalled();
    expect(h.getToken).not.toHaveBeenCalled();
  });

  it("makes the Manifest_Fetch with one request and no ref parameter", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 200, body: manifestText(["alpha"]) },
      ...npmNotFoundScript(["alpha"]),
    });
    const res = await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/widget.git/" }));
    expect(res.status).toBe(200);
    expect(h.counting.count(contentsUrl("acme", "widget"), "GET")).toBe(1);
    expect(h.counting.requests.some((r) => r.url.includes("ref="))).toBe(false);
    expect(h.counting.requests.filter((r) => r.url.startsWith(API))).toHaveLength(1);

    const body = await readJson(res);
    expect(certificateNames(body)).toEqual(["alpha"]);
    expect(body.scanTime).toBe(SCAN_TIME.toISOString());
  });

  it("follows an allowed redirect within the same Manifest_Fetch (Req 2.7)", async () => {
    const h = setup({
      [contentsUrl("acme", "old")]: {
        status: 301,
        headers: { location: contentsUrl("acme", "new") },
      },
      [contentsUrl("acme", "new")]: { status: 200, body: manifestText(["alpha"]) },
      ...npmNotFoundScript(["alpha"]),
    });
    const res = await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/old" }));
    expect(res.status).toBe(200);
    expect(certificateNames(await readJson(res))).toEqual(["alpha"]);
  });

  it("sends the token only to GitHub when one is configured, and works without one", async () => {
    const script: TransportScript = {
      [contentsUrl("acme", "widget")]: { status: 200, body: manifestText(["alpha"]) },
      ...npmNotFoundScript(["alpha"]),
    };

    const withToken = setup(script, {}, "ghp_exampletoken");
    expect((await withToken.handler(jsonRequest({ repoUrl: "https://github.com/acme/widget" }))).status).toBe(200);
    const byUrl = (h: Harness, prefix: string) => h.counting.requests.filter((r) => r.url.startsWith(prefix));
    expect(byUrl(withToken, API).every((r) => r.hasAuthorization)).toBe(true);
    expect(byUrl(withToken, "https://registry.npmjs.org").some((r) => r.hasAuthorization)).toBe(false);

    clearCache();
    const withoutToken = setup(script);
    expect((await withoutToken.handler(jsonRequest({ repoUrl: "https://github.com/acme/widget" }))).status).toBe(200);
    expect(withoutToken.counting.requests.some((r) => r.hasAuthorization)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 404 disambiguation and GitHub failure messages (Req 2.2, 2.3, 2.5, 2.9, 2.11, 2.13)

describe("repository manifest fetch failures", () => {
  const REPO = "https://github.com/acme/widget";

  it("returns 'Repository not found or not public' when the repository lookup is also 404", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 404 },
      [repoUrl("acme", "widget")]: { status: 404 },
    });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: "Repository not found or not public" });
    expect(h.counting.count(contentsUrl("acme", "widget"))).toBe(1);
    expect(h.counting.count(repoUrl("acme", "widget"))).toBe(1);
  });

  it("returns 'No package.json found at the repository root' when the repository exists", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 404 },
      [repoUrl("acme", "widget")]: { status: 200, body: GITHUB_REPO_BODY("acme/widget") },
    });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(404);
    expect(await readJson(res)).toEqual({ error: "No package.json found at the repository root" });
    expect(h.counting.count(contentsUrl("acme", "widget"))).toBe(1);
    expect(h.counting.count(repoUrl("acme", "widget"))).toBe(1);
  });

  it("warms the client's alias map: a renamed repository is not looked up again", async () => {
    const h = setup({
      [contentsUrl("acme", "old-name")]: { status: 404 },
      [repoUrl("acme", "old-name")]: {
        status: 301,
        headers: { location: repoUrl("acme", "new-name") },
      },
      [repoUrl("acme", "new-name")]: { status: 200, body: GITHUB_REPO_BODY("acme/new-name") },
    });
    const res = await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/old-name" }));
    expect(res.status).toBe(404);
    expect((await readJson(res)).error).toBe(MESSAGES.noPackageJson);
    expect(h.counting.count(repoUrl("acme", "old-name"))).toBe(1);
    expect(h.counting.count(repoUrl("acme", "new-name"))).toBe(1);

    // The same per-scan client answers lookups for the old name and the new
    // name from the alias map, so no further request is sent.
    expect(h.bundles).toHaveLength(1);
    const [client] = h.bundles;
    const renamed = await client?.github.lookupRepo({ owner: "acme", repo: "new-name" });
    const original = await client?.github.lookupRepo({ owner: "acme", repo: "old-name" });
    expect(renamed?.status).toBe("ok");
    expect(original?.status).toBe("ok");
    expect(h.counting.count(repoUrl("acme", "new-name"))).toBe(1);
    expect(h.counting.count(repoUrl("acme", "old-name"))).toBe(1);
  });

  it("maps a rate-limited Manifest_Fetch to the Req 2.5 message with no fallback lookup", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: {
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
      },
    });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(429);
    const { error } = await readJson(res);
    expect(error).toBe(MESSAGES.githubRateLimited);
    expect(String(error)).toMatch(/rate limit/i);
    expect(String(error)).toMatch(/upload your package\.json/i);
    expect(h.counting.count(repoUrl("acme", "widget"))).toBe(0);
  });

  it("maps a rate-limited fallback lookup to the Req 2.5 message", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 404 },
      [repoUrl("acme", "widget")]: { status: 429 },
    });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(429);
    expect(await readJson(res)).toEqual({ error: MESSAGES.githubRateLimited });
  });

  it("maps a failed fallback lookup to the Req 2.13 message", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 404 },
      [repoUrl("acme", "widget")]: { status: 500 },
    });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(502);
    expect(await readJson(res)).toEqual({
      error: "Could not reach GitHub, try again or upload your package.json instead",
    });
  });

  it("maps too many redirects to 'GitHub redirected this repository too many times' and stops", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 301, headers: { location: contentsUrl("acme", "r1") } },
      [contentsUrl("acme", "r1")]: { status: 302, headers: { location: contentsUrl("acme", "r2") } },
      [contentsUrl("acme", "r2")]: { status: 307, headers: { location: contentsUrl("acme", "r3") } },
      [contentsUrl("acme", "r3")]: { status: 301, headers: { location: contentsUrl("acme", "r4") } },
      [contentsUrl("acme", "r4")]: { status: 200, body: EMPTY_MANIFEST },
    });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(502);
    expect(await readJson(res)).toEqual({ error: "GitHub redirected this repository too many times" });
    expect(h.counting.count(contentsUrl("acme", "r4"))).toBe(0);
    expect(h.counting.requests).toHaveLength(4);
  });

  it.each([
    ["another host", "https://evil.example.com/steal"],
    ["a plain http URL", "http://api.github.com/repos/acme/x/contents/package.json"],
    ["a URL with credentials", "https://user:pw@api.github.com/repos/acme/x/contents/package.json"],
    ["a non-default port", "https://api.github.com:8443/repos/acme/x/contents/package.json"],
  ])("maps a redirect to %s to the unsupported-location message without requesting it", async (_label, location) => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 302, headers: { location } },
    });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(502);
    expect(await readJson(res)).toEqual({
      error: "GitHub redirected this repository to an unsupported location",
    });
    expect(h.counting.requests).toHaveLength(1);
  });

  it("maps an HTTP 5xx Manifest_Fetch to the Req 2.13 message", async () => {
    const h = setup({ [contentsUrl("acme", "widget")]: { status: 503 } });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(502);
    expect(await readJson(res)).toEqual({
      error: "Could not reach GitHub, try again or upload your package.json instead",
    });
  });

  it("maps a network error to the Req 2.13 message", async () => {
    // No scripted response: the counting transport rejects, like a network failure.
    const h = setup({});
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(502);
    expect(await readJson(res)).toEqual({ error: MESSAGES.githubUnreachable });
  });

  it("maps a Manifest_Fetch that exceeds its time limit to the Req 2.13 message", async () => {
    const counting = createCountingTransport({ [contentsUrl("acme", "widget")]: { status: 200, hang: true } });
    const handler = createScanHandler({
      rateLimiter: createRateLimiter(() => START_MS),
      createClients: ({ token, signal }) => ({
        ...createClientBundle({ transport: counting.transport, token, signal }),
        github: createGithubClient(token, {
          transport: counting.transport,
          signal,
          timeoutMs: 30,
          cache: false,
        }),
      }),
      getToken: () => undefined,
      now: () => SCAN_TIME,
    });
    const res = await handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(502);
    expect(await readJson(res)).toEqual({ error: MESSAGES.githubUnreachable });
  });

  it("uses the default client factory with an injected transport", async () => {
    const counting = createCountingTransport({
      [contentsUrl("acme", "widget")]: { status: 200, body: manifestText(["alpha"]) },
      ...npmNotFoundScript(["alpha"]),
    });
    const handler = createScanHandler({
      rateLimiter: createRateLimiter(() => START_MS),
      transport: counting.transport,
      getToken: () => undefined,
      now: () => SCAN_TIME,
    });
    const res = await handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(200);
    expect(certificateNames(await readJson(res))).toEqual(["alpha"]);
  });
});

// ---------------------------------------------------------------------------
// 512 KiB limit on a fetched manifest (Req 2.4)

describe("fetched manifest size limit", () => {
  const REPO = "https://github.com/acme/widget";

  it("accepts a fetched manifest of exactly 512 KiB", async () => {
    const h = setup({ [contentsUrl("acme", "widget")]: { status: 200, body: paddedManifest(KIB_512) } });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(200);
    expect(certificateNames(await readJson(res))).toEqual([]);
  });

  it("rejects a fetched manifest one byte over 512 KiB with a message stating the limit", async () => {
    const h = setup({ [contentsUrl("acme", "widget")]: { status: 200, body: paddedManifest(KIB_512 + 1) } });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(413);
    const { error } = await readJson(res);
    expect(String(error)).toContain("512 KiB");
    expect(h.counting.requests).toHaveLength(1);
  });

  it("rejects a much larger fetched manifest the same way", async () => {
    const h = setup({ [contentsUrl("acme", "widget")]: { status: 200, body: paddedManifest(KIB_512 * 4) } });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(413);
    expect(String((await readJson(res)).error)).toContain("512 KiB");
  });

  it("parses a fetched manifest with the upload rules (Req 2.6)", async () => {
    const h = setup({ [contentsUrl("acme", "widget")]: { status: 200, body: "{broken" } });
    const res = await h.handler(jsonRequest({ repoUrl: REPO }));
    expect(res.status).toBe(422);
    expect(await readJson(res)).toEqual({ error: "package.json is not valid JSON" });
  });
});

// ---------------------------------------------------------------------------
// Upload validation (Req 3.1, 3.2, 3.3, 3.4, 3.5)

describe("manifest upload", () => {
  it("scans a valid upload and passes its text to the parser", async () => {
    const h = setup(npmNotFoundScript(["alpha", "beta"]));
    const res = await h.handler(uploadRequest(manifestText(["alpha"], ["beta"])));
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(certificateNames(body).sort()).toEqual(["alpha", "beta"]);
    expect(body.scanTime).toBe(SCAN_TIME.toISOString());
    // An upload never touches GitHub.
    expect(h.counting.requests.some((r) => r.url.startsWith(API))).toBe(false);
  });

  it("rejects an empty file with 'The uploaded file is empty' and makes no external request", async () => {
    const h = setup();
    const res = await h.handler(uploadRequest(new Uint8Array(0)));
    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: "The uploaded file is empty" });
    expect(h.counting.requests).toHaveLength(0);
    expect(h.createClients).not.toHaveBeenCalled();
  });

  it("rejects a file that is not valid UTF-8 with a plain-text reason", async () => {
    const h = setup();
    const res = await h.handler(uploadRequest(new Uint8Array([0x7b, 0xff, 0xfe, 0x80, 0x7d])));
    expect(res.status).toBe(400);
    expect(String((await readJson(res)).error)).toContain("UTF-8");
    expect(h.counting.requests).toHaveLength(0);
  });

  it("accepts a file of exactly 512 KiB", async () => {
    const h = setup();
    const res = await h.handler(uploadRequest(paddedManifest(KIB_512)));
    expect(res.status).toBe(200);
  });

  it("rejects a file one byte over 512 KiB with a message stating the limit", async () => {
    const h = setup();
    const res = await h.handler(uploadRequest(paddedManifest(KIB_512 + 1)));
    expect(res.status).toBe(413);
    expect(String((await readJson(res)).error)).toContain("512 KiB");
    expect(h.counting.requests).toHaveLength(0);
    expect(h.createClients).not.toHaveBeenCalled();
  });

  it("rejects a request body far over the limit without needing a Content-Length", async () => {
    const h = setup();
    // A hand-built multipart string body carries no Content-Length header, so
    // only the streamed byte count can stop it.
    const boundary = "test-boundary";
    const body =
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="package.json"\r\n` +
      `Content-Type: application/json\r\n\r\n${paddedManifest(KIB_512 * 4)}\r\n--${boundary}--\r\n`;
    const res = await h.handler(
      new Request(ENDPOINT, {
        method: "POST",
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
        body,
      }),
    );
    expect(res.status).toBe(413);
    expect(await readJson(res)).toEqual({ error: MESSAGES.tooLarge });
    expect(h.counting.requests).toHaveLength(0);
  });

  it("rejects an oversized declared Content-Length before reading the body", async () => {
    const h = setup();
    const res = await h.handler(
      new Request(ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "multipart/form-data; boundary=x",
          "content-length": String(10 * 1024 * 1024),
        },
        body: "tiny",
      }),
    );
    expect(res.status).toBe(413);
    expect(String((await readJson(res)).error)).toContain("512 KiB");
    expect(h.counting.requests).toHaveLength(0);
  });

  it("rejects a multipart request without a file field", async () => {
    const h = setup();
    const res = await h.handler(uploadRequest(null));
    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: MESSAGES.missingFile });
  });

  it("rejects a file field that is plain text rather than a file", async () => {
    const h = setup();
    const form = new FormData();
    form.append("file", EMPTY_MANIFEST);
    const res = await h.handler(new Request(ENDPOINT, { method: "POST", body: form }));
    expect(res.status).toBe(400);
    expect(await readJson(res)).toEqual({ error: MESSAGES.missingFile });
  });

  it.each([
    ["invalid JSON", "{nope", "package.json is not valid JSON"],
    ["a non-object top level", "[1,2]", "package.json must be a JSON object"],
    ["a non-object dependencies field", '{"dependencies":[]}', '"dependencies" must be a JSON object'],
  ])("returns the parser's error for %s with 422", async (_label, text, reason) => {
    const h = setup();
    const res = await h.handler(uploadRequest(text));
    expect(res.status).toBe(422);
    expect(await readJson(res)).toEqual({ error: reason });
    expect(h.counting.requests).toHaveLength(0);
    expect(h.createClients).not.toHaveBeenCalled();
  });

  it("reports rejected entries in the result instead of failing the scan", async () => {
    const h = setup(npmNotFoundScript(["alpha"]));
    const res = await h.handler(
      uploadRequest(JSON.stringify({ dependencies: { alpha: "^1.0.0", "Not Valid!": "1.0.0", beta: 3 } })),
    );
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(certificateNames(body)).toEqual(["alpha"]);
    expect(Array.isArray(body.rejected) ? body.rejected : []).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// 300-dependency limit (Req 4.10)

describe("dependency limit", () => {
  it("scans a manifest with exactly 300 dependencies", async () => {
    const names = numberedNames(MAX_DEPENDENCIES);
    const h = setup(npmNotFoundScript(names));
    const res = await h.handler(uploadRequest(manifestText(names)));
    expect(res.status).toBe(200);
    expect(certificateNames(await readJson(res))).toHaveLength(300);
  });

  it("rejects a manifest with 301 dependencies with 422 and makes no external request", async () => {
    const names = numberedNames(MAX_DEPENDENCIES + 1);
    const h = setup(npmNotFoundScript(names));
    const res = await h.handler(uploadRequest(manifestText(names)));
    expect(res.status).toBe(422);
    const { error } = await readJson(res);
    expect(error).toBe(MESSAGES.tooManyDependencies);
    expect(String(error)).toContain("300");
    expect(h.counting.requests).toHaveLength(0);
    expect(h.createClients).not.toHaveBeenCalled();
  });

  it("counts dependencies split across dependencies and devDependencies", async () => {
    const names = numberedNames(MAX_DEPENDENCIES + 1);
    const h = setup(npmNotFoundScript(names));
    const res = await h.handler(uploadRequest(manifestText(names.slice(0, 150), names.slice(150))));
    expect(res.status).toBe(422);
    expect((await readJson(res)).error).toBe(MESSAGES.tooManyDependencies);
  });

  it("counts a package declared in both fields once", async () => {
    const names = numberedNames(MAX_DEPENDENCIES);
    const h = setup(npmNotFoundScript(names));
    const res = await h.handler(uploadRequest(manifestText(names, names)));
    expect(res.status).toBe(200);
    expect(certificateNames(await readJson(res))).toHaveLength(300);
  });

  it("applies the limit to a fetched repository manifest after the single Manifest_Fetch", async () => {
    const names = numberedNames(MAX_DEPENDENCIES + 1);
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 200, body: manifestText(names) },
      ...npmNotFoundScript(names),
    });
    const res = await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/widget" }));
    expect(res.status).toBe(422);
    expect((await readJson(res)).error).toBe(MESSAGES.tooManyDependencies);
    expect(h.counting.requests).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Haunted example (Req 18.2, 18.5)

describe("haunted example", () => {
  it("ignores every other field in the body and reads only the bundled manifest", async () => {
    const loadHauntedManifest = vi.fn(async () => manifestText(["safe-pkg"]));
    const h = setup(
      {
        ...npmNotFoundScript(["safe-pkg", "evil"]),
        [contentsUrl("acme", "widget")]: { status: 200, body: manifestText(["evil"]) },
      },
      { loadHauntedManifest },
    );
    const res = await h.handler(
      jsonRequest({
        example: true,
        repoUrl: "https://github.com/acme/widget",
        manifest: manifestText(["evil"]),
        path: "../../etc/passwd",
        file: "/etc/passwd",
      }),
    );
    expect(res.status).toBe(200);
    expect(loadHauntedManifest).toHaveBeenCalledTimes(1);
    expect(loadHauntedManifest).toHaveBeenCalledWith();
    expect(certificateNames(await readJson(res))).toEqual(["safe-pkg"]);
    expect(h.counting.requests.some((r) => r.url.startsWith(API))).toBe(false);
    expect(h.counting.requests.some((r) => r.url.includes("evil"))).toBe(false);
  });

  it("treats an invalid repoUrl next to example:true as a haunted request", async () => {
    const h = setup({}, { loadHauntedManifest: async () => EMPTY_MANIFEST });
    const res = await h.handler(jsonRequest({ example: true, repoUrl: "not a url" }));
    expect(res.status).toBe(200);
  });

  it("scans the bundled lib/haunted-example.json through the upload pipeline by default", async () => {
    const names = [
      "request", "left-pad", "node-uuid", "querystring", "ip", "har-validator", "lodash", "minimist",
      "express", "moment", "axios", "react", "zod", "tslint", "node-sass",
    ];
    const h = setup(npmNotFoundScript(names));
    const res = await h.handler(jsonRequest({ example: true }));
    expect(res.status).toBe(200);
    const body = await readJson(res);
    expect(certificateNames(body).sort()).toEqual([...names].sort());
    expect(h.counting.requests.some((r) => r.url.startsWith(API))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Unexpected errors (Req 14.7)

describe("unexpected errors", () => {
  const SECRET = "ghp_supersecrettoken123";

  it("returns the generic message when client creation throws, with no stack or secret", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const handler = createScanHandler({
      rateLimiter: createRateLimiter(() => START_MS),
      createClients: () => {
        throw new Error(`boom with ${SECRET}`);
      },
      getToken: () => SECRET,
      now: () => SCAN_TIME,
    });
    const res = await handler(jsonRequest({ repoUrl: "https://github.com/acme/widget" }));
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "Something went wrong while scanning, please try again" });
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("boom");
    expect(text).not.toMatch(/\bat\s.*\(/);
    for (const spy of [log, error, warn]) expect(spy).not.toHaveBeenCalled();
  });

  it("returns the generic message when the scan itself throws", async () => {
    const h = setup(npmNotFoundScript(["alpha"]), {
      now: () => {
        throw new Error(`clock failure ${SECRET}`);
      },
    });
    const res = await h.handler(uploadRequest(manifestText(["alpha"])));
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: MESSAGES.unexpected });
    expect(text).not.toContain(SECRET);
  });

  it("returns the generic message when the haunted manifest cannot be read", async () => {
    const h = setup(
      {},
      {
        loadHauntedManifest: async () => {
          throw new Error("ENOENT: no such file C:\\secret\\path");
        },
      },
    );
    const res = await h.handler(jsonRequest({ example: true }));
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: MESSAGES.unexpected });
    expect(text).not.toContain("ENOENT");
  });
});

// ---------------------------------------------------------------------------
// Nothing retained (Req 3.6, 13.6)

describe("no retained state", () => {
  it("keeps no upload or Scan_Result between requests on the same handler", async () => {
    const first = ["marker-first-aaa"];
    const second = ["marker-second-bbb"];
    const h = setup(npmNotFoundScript([...first, ...second]));

    const a = await h.handler(uploadRequest(manifestText(first)));
    const aText = await a.text();
    expect(aText).toContain("marker-first-aaa");

    const b = await h.handler(uploadRequest(manifestText(second)));
    const bText = await b.text();
    expect(certificateNames(JSON.parse(bText) as Record<string, unknown>)).toEqual(second);
    expect(bText).not.toContain("marker-first-aaa");

    // An empty follow-up request gets an empty result, not an earlier one.
    const c = await h.handler(uploadRequest(EMPTY_MANIFEST));
    const cText = await c.text();
    expect(certificateNames(JSON.parse(cText) as Record<string, unknown>)).toEqual([]);
    expect(cText).not.toContain("marker-");
  });

  it("creates a new client bundle for every scan", async () => {
    const h = setup({
      [contentsUrl("acme", "widget")]: { status: 404 },
      [repoUrl("acme", "widget")]: { status: 404 },
    });
    await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/widget" }));
    clearCache();
    await h.handler(jsonRequest({ repoUrl: "https://github.com/acme/widget" }));
    expect(h.createClients).toHaveBeenCalledTimes(2);
    expect(h.bundles[0]).not.toBe(h.bundles[1]);
  });

  it("leaves only external API responses in the server cache, never a manifest or result", async () => {
    const h = setup(npmNotFoundScript(["marker-cache-ccc"]));
    const res = await h.handler(uploadRequest(manifestText(["marker-cache-ccc"])));
    expect(res.status).toBe(200);

    expect(cacheGet("npm:packument:marker-cache-ccc")).toEqual({ status: "not_found" });
    expect(cacheGet("scan")).toBeUndefined();
    expect(cacheGet("manifest")).toBeUndefined();
  });
});
