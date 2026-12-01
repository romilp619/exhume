import { beforeEach, describe, expect, it } from "vitest";
import { clearCache } from "./cache";
import { createCountingTransport } from "./counting-transport";
import type { TransportScript } from "./counting-transport";
import { createGithubClient, isAllowedGithubUrl } from "./github";
import type { Transport } from "./http";
import { MAX_UPLOAD_BYTES } from "@/lib/validation/upload";

describe("isAllowedGithubUrl", () => {
  it.each([
    "https://api.github.com/repos/left-pad/left-pad",
    "https://api.github.com",
    "https://API.GITHUB.COM/repos/a/b",
    "https://api.github.com:443/repos/a/b",
    "https://api.github.com/repositories/123?x=1#frag",
  ])("allows %s", (url) => {
    expect(isAllowedGithubUrl(url)).toBe(true);
  });

  it.each([
    "http://api.github.com/repos/a/b",
    "https://github.com/a/b",
    "https://api.github.com.evil.com/repos/a/b",
    "https://evil.com/api.github.com",
    "https://api.github.com./repos/a/b",
    "https://sub.api.github.com/repos/a/b",
    "https://api.github.com:8443/repos/a/b",
    "https://api.github.com:80/repos/a/b",
    "https://user@api.github.com/repos/a/b",
    "https://user:pass@api.github.com/repos/a/b",
    "https://:pass@api.github.com/repos/a/b",
    "https://evil.com@api.github.com.evil.com/",
    "ftp://api.github.com/",
    "//api.github.com/repos/a/b",
    "/repos/a/b",
    "",
    "not a url",
  ])("rejects %s", (url) => {
    expect(isAllowedGithubUrl(url)).toBe(false);
  });

  it("returns false instead of throwing for non-string input", () => {
    expect(isAllowedGithubUrl(undefined as unknown as string)).toBe(false);
  });
});

describe("GithubClient smoke tests", () => {
  const API = "https://api.github.com";
  const repoBody = (fullName: string) => ({
    archived: false,
    pushed_at: "2024-01-02T03:04:05Z",
    full_name: fullName,
  });

  beforeEach(() => clearCache());

  it("follows a rename redirect, sends the token on every allowed hop, and dedupes by full_name", async () => {
    const ct = createCountingTransport({
      [`${API}/repos/stevemao/left-pad`]: {
        status: 301,
        headers: { location: `${API}/repos/left-pad/left-pad` },
      },
      [`${API}/repos/left-pad/left-pad`]: { status: 200, body: repoBody("left-pad/left-pad") },
    });
    const client = createGithubClient("tok", { transport: ct.transport });

    const first = await client.lookupRepo({ owner: "stevemao", repo: "left-pad" });
    const second = await client.lookupRepo({ owner: "Left-Pad", repo: "left-pad" });

    expect(first).toEqual({
      status: "ok",
      data: { archived: false, pushedAt: "2024-01-02T03:04:05Z", fullName: "left-pad/left-pad" },
    });
    expect(second).toEqual(first);
    expect(ct.requests).toHaveLength(2);
    expect(ct.requests.every((r) => r.hasAuthorization)).toBe(true);
  });

  it("never requests a disallowed Location and maps it to error", async () => {
    const ct = createCountingTransport({
      [`${API}/repos/a/b`]: { status: 302, headers: { location: "https://evil.example/x" } },
    });
    const client = createGithubClient("tok", { transport: ct.transport });
    expect(await client.lookupRepo({ owner: "a", repo: "b" })).toEqual({ status: "error" });
    expect(ct.requests).toHaveLength(1);
  });

  it("stops after 3 redirects", async () => {
    const hop = (n: number) =>
      n === 0 ? `${API}/repos/a/r0/contents/package.json` : `${API}/repos/a/r${n}`;
    const ct = createCountingTransport({
      [hop(0)]: { status: 301, headers: { location: hop(1) } },
      [hop(1)]: { status: 301, headers: { location: hop(2) } },
      [hop(2)]: { status: 301, headers: { location: hop(3) } },
      [hop(3)]: { status: 301, headers: { location: hop(4) } },
      [hop(4)]: { status: 200, body: repoBody("a/r4") },
    });
    const client = createGithubClient(undefined, { transport: ct.transport });
    expect(await client.fetchRootManifest({ owner: "a", repo: "r0" })).toEqual({
      status: "too_many_redirects",
    });
    expect(ct.requests).toHaveLength(4);
    expect(ct.requests.some((r) => r.hasAuthorization)).toBe(false);
  });

  it("maps the manifest outcomes and marks the client rate-limited", async () => {
    const ct = createCountingTransport({
      [`${API}/repos/a/ok/contents/package.json`]: { status: 200, body: '{"name":"x"}' },
      [`${API}/repos/a/missing/contents/package.json`]: { status: 404 },
      [`${API}/repos/a/down/contents/package.json`]: { status: 502 },
      [`${API}/repos/a/limited/contents/package.json`]: {
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
      },
    });
    const client = createGithubClient(undefined, { transport: ct.transport });
    expect(await client.fetchRootManifest({ owner: "a", repo: "ok" })).toEqual({
      status: "ok",
      text: '{"name":"x"}',
    });
    expect(await client.fetchRootManifest({ owner: "a", repo: "missing" })).toEqual({
      status: "not_found",
    });
    expect(await client.fetchRootManifest({ owner: "a", repo: "down" })).toEqual({
      status: "unreachable",
    });
    expect(await client.fetchRootManifest({ owner: "a", repo: "limited" })).toEqual({
      status: "rate_limited",
    });
    const before = ct.requests.length;
    expect(await client.lookupRepo({ owner: "a", repo: "other" })).toEqual({
      status: "rate_limited",
    });
    expect(ct.requests).toHaveLength(before);
  });

  it("returns a prefix longer than 512 KiB for an oversized manifest", async () => {
    const ct = createCountingTransport({
      [`${API}/repos/a/big/contents/package.json`]: {
        status: 200,
        body: "x".repeat(MAX_UPLOAD_BYTES + 5000),
      },
    });
    const client = createGithubClient(undefined, { transport: ct.transport });
    const result = await client.fetchRootManifest({ owner: "a", repo: "big" });
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.text.length).toBe(MAX_UPLOAD_BYTES + 1);
  });

  it("maps a repo 404 to not_found and a hung chain to timeout", async () => {
    const ct = createCountingTransport({
      [`${API}/repos/a/gone`]: { status: 404 },
      [`${API}/repos/a/slow`]: { status: 200, hang: true },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, timeoutMs: 50 });
    expect(await client.lookupRepo({ owner: "a", repo: "gone" })).toEqual({ status: "not_found" });
    expect(await client.lookupRepo({ owner: "a", repo: "slow" })).toEqual({ status: "timeout" });
  });
});

// ---------------------------------------------------------------------------
// Extended unit tests (task 15.7)
// ---------------------------------------------------------------------------

const API = "https://api.github.com";
const repoUrl = (owner: string, repo: string) => `${API}/repos/${owner}/${repo}`;
const manifestUrl = (owner: string, repo: string) => `${repoUrl(owner, repo)}/contents/package.json`;
const repoJson = (fullName: string) => ({
  archived: false,
  pushed_at: "2024-01-02T03:04:05Z",
  full_name: fullName,
});
const redirectTo = (status: number, location: string) => ({
  status,
  headers: { location },
});

/** Counting transport that also records the Authorization value and init of each request. */
function recordingTransport(script: TransportScript) {
  const ct = createCountingTransport(script);
  const authorization: (string | null)[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const transport: Transport = (input, init) => {
    authorization.push(new Headers(init?.headers).get("authorization"));
    inits.push(init);
    return ct.transport(input, init);
  };
  return { ct, authorization, inits, transport };
}

describe("GithubClient authentication (Req 9.5, 9.6)", () => {
  beforeEach(() => clearCache());

  it("sends Authorization: Bearer <token> on a lookup and on a manifest fetch", async () => {
    const rec = recordingTransport({
      [repoUrl("a", "b")]: { status: 200, body: repoJson("a/b") },
      [manifestUrl("a", "b")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient("ghp_secret", { transport: rec.transport, cache: false });

    await client.lookupRepo({ owner: "a", repo: "b" });
    await client.fetchRootManifest({ owner: "a", repo: "b" });

    expect(rec.authorization).toEqual(["Bearer ghp_secret", "Bearer ghp_secret"]);
  });

  it("sends the token on every followed hop of a manifest chain", async () => {
    const rec = recordingTransport({
      [manifestUrl("old", "name")]: redirectTo(301, manifestUrl("new", "name")),
      [manifestUrl("new", "name")]: redirectTo(302, manifestUrl("newer", "name")),
      [manifestUrl("newer", "name")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient("tok", { transport: rec.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "old", repo: "name" })).toEqual({
      status: "ok",
      text: "{}",
    });
    expect(rec.authorization).toEqual(["Bearer tok", "Bearer tok", "Bearer tok"]);
  });

  it.each([
    ["undefined", undefined],
    ["an empty string", ""],
  ])("sends no Authorization header when the token is %s", async (_label, token) => {
    const rec = recordingTransport({
      [repoUrl("a", "b")]: redirectTo(301, repoUrl("c", "d")),
      [repoUrl("c", "d")]: { status: 200, body: repoJson("c/d") },
      [manifestUrl("a", "b")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient(token, { transport: rec.transport, cache: false });

    expect((await client.lookupRepo({ owner: "a", repo: "b" })).status).toBe("ok");
    expect((await client.fetchRootManifest({ owner: "a", repo: "b" })).status).toBe("ok");

    expect(rec.authorization).toEqual([null, null, null]);
    expect(rec.ct.requests.some((r) => r.hasAuthorization)).toBe(false);
  });

  it("uses manual redirects, the JSON Accept header for lookups, and the raw Accept header and no ref for manifests", async () => {
    const rec = recordingTransport({
      [repoUrl("a", "b")]: { status: 200, body: repoJson("a/b") },
      [manifestUrl("a", "b")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient(undefined, { transport: rec.transport, cache: false });

    await client.lookupRepo({ owner: "a", repo: "b" });
    await client.fetchRootManifest({ owner: "a", repo: "b" });

    expect(rec.ct.requests.map((r) => r.url)).toEqual([repoUrl("a", "b"), manifestUrl("a", "b")]);
    expect(rec.inits.map((i) => i?.redirect)).toEqual(["manual", "manual"]);
    expect(rec.inits.map((i) => new Headers(i?.headers).get("accept"))).toEqual([
      "application/vnd.github+json",
      "application/vnd.github.raw+json",
    ]);
  });
});

describe("GithubClient rate-limit exhaustion (Req 9.8, 2.5)", () => {
  beforeEach(() => clearCache());

  it.each([
    ["403 with x-ratelimit-remaining: 0", { status: 403, headers: { "x-ratelimit-remaining": "0" } }],
    ["429", { status: 429 }],
  ])("halts every later request after a lookup gets %s", async (_label, limited) => {
    const ct = createCountingTransport({
      [repoUrl("a", "first")]: limited,
      [repoUrl("a", "second")]: { status: 200, body: repoJson("a/second") },
      [manifestUrl("a", "second")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient("tok", { transport: ct.transport, cache: false });

    expect(await client.lookupRepo({ owner: "a", repo: "first" })).toEqual({
      status: "rate_limited",
    });
    expect(ct.requests).toHaveLength(1);

    expect(await client.lookupRepo({ owner: "a", repo: "second" })).toEqual({
      status: "rate_limited",
    });
    expect(await client.fetchRootManifest({ owner: "a", repo: "second" })).toEqual({
      status: "rate_limited",
    });
    expect(ct.requests).toHaveLength(1);
  });

  it("halts later lookups after a manifest fetch gets 429", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "b")]: { status: 429 },
      [repoUrl("a", "c")]: { status: 200, body: repoJson("a/c") },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "rate_limited",
    });
    expect(await client.lookupRepo({ owner: "a", repo: "c" })).toEqual({ status: "rate_limited" });
    expect(ct.requests).toHaveLength(1);
  });

  it("treats a 403 without the exhausted header as an error and keeps sending requests", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "forbidden")]: { status: 403 },
      [repoUrl("a", "plenty")]: { status: 403, headers: { "x-ratelimit-remaining": "42" } },
      [repoUrl("a", "fine")]: { status: 200, body: repoJson("a/fine") },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.lookupRepo({ owner: "a", repo: "forbidden" })).toEqual({ status: "error" });
    expect(await client.lookupRepo({ owner: "a", repo: "plenty" })).toEqual({ status: "error" });
    expect((await client.lookupRepo({ owner: "a", repo: "fine" })).status).toBe("ok");
    expect(ct.requests).toHaveLength(3);
  });

  it("keeps returning an earlier successful lookup after the limit is hit", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "good")]: { status: 200, body: repoJson("a/good") },
      [repoUrl("a", "limited")]: { status: 429 },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    const first = await client.lookupRepo({ owner: "a", repo: "good" });
    await client.lookupRepo({ owner: "a", repo: "limited" });

    expect(await client.lookupRepo({ owner: "a", repo: "good" })).toEqual(first);
    expect(ct.requests).toHaveLength(2);
  });

  it("does not cache rate_limited, and a new client (a new scan) sends requests again", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "b")]: [{ status: 429 }, { status: 200, body: repoJson("a/b") }],
    });

    const scanOne = createGithubClient(undefined, { transport: ct.transport });
    expect(await scanOne.lookupRepo({ owner: "a", repo: "b" })).toEqual({
      status: "rate_limited",
    });

    const scanTwo = createGithubClient(undefined, { transport: ct.transport });
    expect((await scanTwo.lookupRepo({ owner: "a", repo: "b" })).status).toBe("ok");
    expect(ct.count(repoUrl("a", "b"))).toBe(2);
  });
});

describe("GithubClient repository 404 (Req 9.9)", () => {
  beforeEach(() => clearCache());

  it("returns not_found and sends one request for repeated and case-variant lookups", async () => {
    const ct = createCountingTransport({ [repoUrl("Gone", "Repo")]: { status: 404 } });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.lookupRepo({ owner: "Gone", repo: "Repo" })).toEqual({
      status: "not_found",
    });
    expect(await client.lookupRepo({ owner: "Gone", repo: "Repo" })).toEqual({
      status: "not_found",
    });
    expect(await client.lookupRepo({ owner: "gone", repo: "repo" })).toEqual({
      status: "not_found",
    });
    expect(ct.requests).toHaveLength(1);
  });

  it("does not stop later requests: a 404 is not rate limiting", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "gone")]: { status: 404 },
      [repoUrl("a", "here")]: { status: 200, body: repoJson("a/here") },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    await client.lookupRepo({ owner: "a", repo: "gone" });
    expect((await client.lookupRepo({ owner: "a", repo: "here" })).status).toBe("ok");
  });

  it("serves a cached not_found to a new client without a request, unless the cache is off", async () => {
    const ct = createCountingTransport({ [repoUrl("a", "gone")]: { status: 404 } });

    await createGithubClient(undefined, { transport: ct.transport }).lookupRepo({
      owner: "a",
      repo: "gone",
    });
    const cached = await createGithubClient(undefined, { transport: ct.transport }).lookupRepo({
      owner: "a",
      repo: "gone",
    });
    expect(cached).toEqual({ status: "not_found" });
    expect(ct.requests).toHaveLength(1);

    const uncached = await createGithubClient(undefined, {
      transport: ct.transport,
      cache: false,
    }).lookupRepo({ owner: "a", repo: "gone" });
    expect(uncached).toEqual({ status: "not_found" });
    expect(ct.requests).toHaveLength(2);
  });

  it("maps a 5xx, a network failure, and an unusable 200 body to error", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "five")]: { status: 503 },
      [repoUrl("a", "garbage")]: { status: 200, body: "not json" },
      [repoUrl("a", "shape")]: { status: 200, body: { archived: "yes" } },
      // `a/offline` has no scripted response: the transport throws.
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.lookupRepo({ owner: "a", repo: "five" })).toEqual({ status: "error" });
    expect(await client.lookupRepo({ owner: "a", repo: "garbage" })).toEqual({ status: "error" });
    expect(await client.lookupRepo({ owner: "a", repo: "shape" })).toEqual({ status: "error" });
    expect(await client.lookupRepo({ owner: "a", repo: "offline" })).toEqual({ status: "error" });
  });
});

describe("GithubClient shared deadline (Req 9.13, 2.12)", () => {
  beforeEach(() => clearCache());

  // Each hop takes 80 ms, which is under the 120 ms limit on its own; the two
  // hops together take 160 ms, so only a deadline shared across hops fires.
  const slowChain = (): TransportScript => ({
    [repoUrl("a", "old")]: { ...redirectTo(301, repoUrl("a", "new")), delayMs: 80 },
    [repoUrl("a", "new")]: { status: 200, body: repoJson("a/new"), delayMs: 80 },
    [manifestUrl("a", "old")]: { ...redirectTo(301, manifestUrl("a", "new")), delayMs: 80 },
    [manifestUrl("a", "new")]: { status: 200, body: "{}", delayMs: 80 },
  });

  it("aborts a Repo_Lookup whose redirect hops together exceed the limit, as timeout", async () => {
    const ct = createCountingTransport(slowChain());
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      timeoutMs: 120,
      cache: false,
    });

    expect(await client.lookupRepo({ owner: "a", repo: "old" })).toEqual({ status: "timeout" });
    expect(ct.requests.map((r) => r.url)).toEqual([repoUrl("a", "old"), repoUrl("a", "new")]);
  });

  it("aborts a Manifest_Fetch whose redirect hops together exceed the limit, as unreachable", async () => {
    const ct = createCountingTransport(slowChain());
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      timeoutMs: 120,
      cache: false,
    });

    expect(await client.fetchRootManifest({ owner: "a", repo: "old" })).toEqual({
      status: "unreachable",
    });
    expect(ct.requests).toHaveLength(2);
  });

  it("completes the same chains when the limit is large enough", async () => {
    const ct = createCountingTransport(slowChain());
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      timeoutMs: 2000,
      cache: false,
    });

    expect((await client.lookupRepo({ owner: "a", repo: "old" })).status).toBe("ok");
    expect(await client.fetchRootManifest({ owner: "a", repo: "old" })).toEqual({
      status: "ok",
      text: "{}",
    });
  });

  it("gives each chain its own time budget", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "one")]: { status: 200, body: repoJson("a/one"), delayMs: 80 },
      [repoUrl("a", "two")]: { status: 200, body: repoJson("a/two"), delayMs: 80 },
    });
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      timeoutMs: 120,
      cache: false,
    });

    expect((await client.lookupRepo({ owner: "a", repo: "one" })).status).toBe("ok");
    expect((await client.lookupRepo({ owner: "a", repo: "two" })).status).toBe("ok");
  });

  it("does not mark the client rate limited after a timeout", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "slow")]: { status: 200, hang: true },
      [repoUrl("a", "fast")]: { status: 200, body: repoJson("a/fast") },
    });
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      timeoutMs: 30,
      cache: false,
    });

    expect(await client.lookupRepo({ owner: "a", repo: "slow" })).toEqual({ status: "timeout" });
    expect((await client.lookupRepo({ owner: "a", repo: "fast" })).status).toBe("ok");
  });

  it("maps a hung manifest request to unreachable", async () => {
    const ct = createCountingTransport({ [manifestUrl("a", "slow")]: { status: 200, hang: true } });
    const client = createGithubClient(undefined, { transport: ct.transport, timeoutMs: 30 });

    expect(await client.fetchRootManifest({ owner: "a", repo: "slow" })).toEqual({
      status: "unreachable",
    });
  });

  it("honors a caller signal (the scan deadline) that fires mid-request", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "slow")]: { status: 200, hang: true },
      [manifestUrl("a", "slow")]: { status: 200, hang: true },
    });
    const scanDeadline = new AbortController();
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      signal: scanDeadline.signal,
      cache: false,
    });

    const lookup = client.lookupRepo({ owner: "a", repo: "slow" });
    const manifest = client.fetchRootManifest({ owner: "a", repo: "slow" });
    setTimeout(() => scanDeadline.abort(), 20);

    expect(await lookup).toEqual({ status: "timeout" });
    expect(await manifest).toEqual({ status: "unreachable" });
  });

  it("sends no request when the caller signal is already aborted", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "b")]: { status: 200, body: repoJson("a/b") },
    });
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      signal: AbortSignal.abort(),
      cache: false,
    });

    expect(await client.lookupRepo({ owner: "a", repo: "b" })).toEqual({ status: "timeout" });
    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "unreachable",
    });
    expect(ct.requests).toHaveLength(0);
  });
});

describe("GithubClient rename redirects and dedupe (Req 9.10, 9.14)", () => {
  beforeEach(() => clearCache());

  const renameScript = (status = 301): TransportScript => ({
    [repoUrl("stevemao", "left-pad")]: redirectTo(status, repoUrl("left-pad", "left-pad")),
    [repoUrl("left-pad", "left-pad")]: { status: 200, body: repoJson("left-pad/left-pad") },
  });

  it.each([301, 302, 307])("resolves stevemao/left-pad to left-pad/left-pad through a %i", async (status) => {
    const rec = recordingTransport(renameScript(status));
    const client = createGithubClient(undefined, { transport: rec.transport, cache: false });

    expect(await client.lookupRepo({ owner: "stevemao", repo: "left-pad" })).toEqual({
      status: "ok",
      data: { archived: false, pushedAt: "2024-01-02T03:04:05Z", fullName: "left-pad/left-pad" },
    });
    expect(rec.ct.requests.map((r) => r.url)).toEqual([
      repoUrl("stevemao", "left-pad"),
      repoUrl("left-pad", "left-pad"),
    ]);
    expect(rec.inits.every((i) => i?.redirect === "manual")).toBe(true);
  });

  it("reuses the redirected result for a later lookup of the full_name, case-insensitively", async () => {
    const ct = createCountingTransport(renameScript());
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    const viaRename = await client.lookupRepo({ owner: "stevemao", repo: "left-pad" });
    const direct = await client.lookupRepo({ owner: "left-pad", repo: "left-pad" });
    const upper = await client.lookupRepo({ owner: "LEFT-PAD", repo: "Left-Pad" });

    expect(direct).toEqual(viaRename);
    expect(upper).toEqual(viaRename);
    expect(ct.count(repoUrl("stevemao", "left-pad"))).toBe(1);
    expect(ct.count(repoUrl("left-pad", "left-pad"))).toBe(1);
    expect(ct.requests).toHaveLength(2);
  });

  it("shares one chain between concurrent lookups of the same repository", async () => {
    const ct = createCountingTransport(renameScript());
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    const results = await Promise.all([
      client.lookupRepo({ owner: "stevemao", repo: "left-pad" }),
      client.lookupRepo({ owner: "StevemaO", repo: "Left-Pad" }),
      client.lookupRepo({ owner: "stevemao", repo: "left-pad" }),
    ]);

    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    expect(ct.requests).toHaveLength(2);
  });

  it("keeps the alias map per client, so a second scan looks up again when the cache is off", async () => {
    const ct = createCountingTransport(renameScript());

    await createGithubClient(undefined, { transport: ct.transport, cache: false }).lookupRepo({
      owner: "stevemao",
      repo: "left-pad",
    });
    await createGithubClient(undefined, { transport: ct.transport, cache: false }).lookupRepo({
      owner: "left-pad",
      repo: "left-pad",
    });

    expect(ct.count(repoUrl("left-pad", "left-pad"))).toBe(2);
  });

  it("follows exactly 3 redirects and stops at a 4th", async () => {
    const ct = createCountingTransport({
      [repoUrl("a", "r0")]: redirectTo(301, repoUrl("a", "r1")),
      [repoUrl("a", "r1")]: redirectTo(302, repoUrl("a", "r2")),
      [repoUrl("a", "r2")]: redirectTo(307, repoUrl("a", "r3")),
      [repoUrl("a", "r3")]: { status: 200, body: repoJson("a/r3") },
      [repoUrl("b", "r0")]: redirectTo(301, repoUrl("b", "r1")),
      [repoUrl("b", "r1")]: redirectTo(301, repoUrl("b", "r2")),
      [repoUrl("b", "r2")]: redirectTo(301, repoUrl("b", "r3")),
      [repoUrl("b", "r3")]: redirectTo(301, repoUrl("b", "r4")),
      [repoUrl("b", "r4")]: { status: 200, body: repoJson("b/r4") },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect((await client.lookupRepo({ owner: "a", repo: "r0" })).status).toBe("ok");
    expect(ct.requests).toHaveLength(4);

    expect(await client.lookupRepo({ owner: "b", repo: "r0" })).toEqual({ status: "error" });
    expect(ct.requests).toHaveLength(8);
    expect(ct.count(repoUrl("b", "r4"))).toBe(0);
  });

  it.each([
    ["a downgrade to http", "http://api.github.com/repos/x/y"],
    ["another host", "https://github.com/x/y"],
    ["a look-alike host", "https://api.github.com.evil.example/repos/x/y"],
    ["another port", "https://api.github.com:8443/repos/x/y"],
    ["embedded credentials", "https://user:pw@api.github.com/repos/x/y"],
  ])("maps a redirect to %s to error without requesting it", async (_label, location) => {
    const rec = recordingTransport({
      [repoUrl("a", "b")]: redirectTo(301, location),
      [location]: { status: 200, body: repoJson("x/y") },
    });
    const client = createGithubClient("tok", { transport: rec.transport, cache: false });

    expect(await client.lookupRepo({ owner: "a", repo: "b" })).toEqual({ status: "error" });
    expect(rec.ct.requests.map((r) => r.url)).toEqual([repoUrl("a", "b")]);
  });
});

describe("GithubClient.fetchRootManifest outcomes (Req 2.7, 2.9, 2.11, 2.12, 2.13)", () => {
  beforeEach(() => clearCache());

  it("ok: returns the raw text of package.json", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "b")]: { status: 200, body: '{ "name": "x",\n  "dependencies": {} }' },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "ok",
      text: '{ "name": "x",\n  "dependencies": {} }',
    });
  });

  it("ok: follows a rename redirect to the current repository's package.json (2.7)", async () => {
    const ct = createCountingTransport({
      [manifestUrl("stevemao", "left-pad")]: redirectTo(301, manifestUrl("left-pad", "left-pad")),
      [manifestUrl("left-pad", "left-pad")]: { status: 200, body: '{"name":"left-pad"}' },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "stevemao", repo: "left-pad" })).toEqual({
      status: "ok",
      text: '{"name":"left-pad"}',
    });
    expect(ct.requests).toHaveLength(2);
  });

  it("ok: follows exactly 3 redirects", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "r0")]: redirectTo(301, manifestUrl("a", "r1")),
      [manifestUrl("a", "r1")]: redirectTo(302, manifestUrl("a", "r2")),
      [manifestUrl("a", "r2")]: redirectTo(307, manifestUrl("a", "r3")),
      [manifestUrl("a", "r3")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "r0" })).toEqual({
      status: "ok",
      text: "{}",
    });
    expect(ct.requests).toHaveLength(4);
  });

  it("ok: an empty body gives empty text", async () => {
    const ct = createCountingTransport({ [manifestUrl("a", "b")]: { status: 200 } });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "ok",
      text: "",
    });
  });

  it("not_found: a missing file or repository", async () => {
    const ct = createCountingTransport({ [manifestUrl("a", "b")]: { status: 404 } });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "not_found",
    });
  });

  it("not_found: a redirect that ends in a 404", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "old")]: redirectTo(301, manifestUrl("a", "new")),
      [manifestUrl("a", "new")]: { status: 404 },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "old" })).toEqual({
      status: "not_found",
    });
  });

  it("rate_limited: a 429 or a 403 with an exhausted limit", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "b")]: { status: 429 },
      [manifestUrl("a", "c")]: { status: 403, headers: { "x-ratelimit-remaining": "0" } },
    });

    const viaStatus = createGithubClient(undefined, { transport: ct.transport, cache: false });
    expect(await viaStatus.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "rate_limited",
    });
    const viaHeader = createGithubClient(undefined, { transport: ct.transport, cache: false });
    expect(await viaHeader.fetchRootManifest({ owner: "a", repo: "c" })).toEqual({
      status: "rate_limited",
    });
  });

  it("too_many_redirects: a 4th redirect is not requested (2.9)", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "r0")]: redirectTo(307, manifestUrl("a", "r1")),
      [manifestUrl("a", "r1")]: redirectTo(307, manifestUrl("a", "r2")),
      [manifestUrl("a", "r2")]: redirectTo(307, manifestUrl("a", "r3")),
      [manifestUrl("a", "r3")]: redirectTo(307, manifestUrl("a", "r4")),
      [manifestUrl("a", "r4")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "r0" })).toEqual({
      status: "too_many_redirects",
    });
    expect(ct.count(manifestUrl("a", "r4"))).toBe(0);
  });

  it.each([
    ["a downgrade to http", "http://api.github.com/repos/x/y/contents/package.json"],
    ["another host", "https://evil.example/repos/x/y/contents/package.json"],
    ["a look-alike host", "https://api.github.com.evil.example/package.json"],
    ["another port", "https://api.github.com:444/repos/x/y/contents/package.json"],
    ["embedded credentials", "https://user:pw@api.github.com/repos/x/y/contents/package.json"],
  ])("unsupported_redirect: %s is not requested (2.11)", async (_label, location) => {
    const rec = recordingTransport({
      [manifestUrl("a", "b")]: redirectTo(302, location),
      [location]: { status: 200, body: "{}" },
    });
    const client = createGithubClient("tok", { transport: rec.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "unsupported_redirect",
    });
    expect(rec.ct.requests.map((r) => r.url)).toEqual([manifestUrl("a", "b")]);
  });

  it("unsupported_redirect: a disallowed Location after allowed hops is not requested", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "r0")]: redirectTo(301, manifestUrl("a", "r1")),
      [manifestUrl("a", "r1")]: redirectTo(301, "https://evil.example/steal"),
      "https://evil.example/steal": { status: 200, body: "{}" },
    });
    const client = createGithubClient("tok", { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "r0" })).toEqual({
      status: "unsupported_redirect",
    });
    expect(ct.requests).toHaveLength(2);
    expect(ct.count("https://evil.example/steal")).toBe(0);
  });

  it("unreachable: a 5xx response (2.13)", async () => {
    const ct = createCountingTransport({ [manifestUrl("a", "b")]: { status: 500 } });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "unreachable",
    });
  });

  it("unreachable: a network error (2.13)", async () => {
    // No scripted response: the transport rejects.
    const ct = createCountingTransport({});
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "unreachable",
    });
  });

  it("unreachable: a 403 without an exhausted limit, and a non-followed redirect status", async () => {
    const ct = createCountingTransport({
      [manifestUrl("a", "forbidden")]: { status: 403 },
      [manifestUrl("a", "permanent")]: redirectTo(308, manifestUrl("a", "elsewhere")),
      [manifestUrl("a", "elsewhere")]: { status: 200, body: "{}" },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect(await client.fetchRootManifest({ owner: "a", repo: "forbidden" })).toEqual({
      status: "unreachable",
    });
    expect(await client.fetchRootManifest({ owner: "a", repo: "permanent" })).toEqual({
      status: "unreachable",
    });
    expect(ct.count(manifestUrl("a", "elsewhere"))).toBe(0);
  });

  it("unreachable: a timeout (2.12, 2.13)", async () => {
    const ct = createCountingTransport({ [manifestUrl("a", "b")]: { status: 200, hang: true } });
    const client = createGithubClient(undefined, {
      transport: ct.transport,
      timeoutMs: 30,
      cache: false,
    });

    expect(await client.fetchRootManifest({ owner: "a", repo: "b" })).toEqual({
      status: "unreachable",
    });
  });

  it("URL-encodes owner and repo in the request URL", async () => {
    const ct = createCountingTransport({
      [`${API}/repos/a%20b/c%2Fd/contents/package.json`]: { status: 200, body: "{}" },
    });
    const client = createGithubClient(undefined, { transport: ct.transport, cache: false });

    expect((await client.fetchRootManifest({ owner: "a b", repo: "c/d" })).status).toBe("ok");
  });
});
