import { inspect } from "node:util";

import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cacheGet, cacheSet, clearCache } from "@/lib/clients/cache";
import { createGithubClient } from "@/lib/clients/github";
import { fetchJson, type Transport } from "@/lib/clients/http";
import { createNpmClient } from "@/lib/clients/npm-registry";
import { fetchVulnerabilities } from "@/lib/clients/osv";
import { getGithubToken } from "@/lib/env";

// Spy on the cache so every key the clients read or write can be observed.
// The wrappers delegate to the real implementation, so caching still works.
vi.mock("@/lib/clients/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/clients/cache")>();
  return {
    ...actual,
    cacheGet: vi.fn(actual.cacheGet),
    cacheSet: vi.fn(actual.cacheSet),
  };
});

const NUM_RUNS = 100;
const SHORT_TIMEOUT_MS = 15;

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/**
 * A GitHub-token-shaped secret. The `_` and the upper-case/digit mix cannot occur
 * in any generated package name, owner, repo, or version, so a hit is a real leak.
 */
const tokenArb: fc.Arbitrary<string> = fc
  .stringMatching(/^[A-Za-z0-9]{36}$/)
  .map((body) => `ghp_${body}`);

const pkgNameArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/);
const versionArb = fc.stringMatching(/^[0-9]{1,2}\.[0-9]{1,2}\.[0-9]{1,2}$/);
const ownerArb = fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/);

type Behavior =
  | { kind: "ok" }
  | { kind: "status"; status: 401 | 403 | 404 | 429 | 500 | 503; rateLimitZero: boolean }
  | { kind: "badJson" }
  | { kind: "wrongShape" }
  | { kind: "networkError" }
  | { kind: "abortError" }
  | { kind: "hang" }
  | { kind: "redirect"; target: "allowed" | "evil" | "loop" };

const behaviorArb: fc.Arbitrary<Behavior> = fc.oneof(
  { weight: 3, arbitrary: fc.constant<Behavior>({ kind: "ok" }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("status" as const),
      status: fc.constantFrom(401, 403, 404, 429, 500, 503),
      rateLimitZero: fc.boolean(),
    }),
  },
  fc.constant<Behavior>({ kind: "badJson" }),
  fc.constant<Behavior>({ kind: "wrongShape" }),
  fc.constant<Behavior>({ kind: "networkError" }),
  fc.constant<Behavior>({ kind: "abortError" }),
  fc.constant<Behavior>({ kind: "hang" }),
  fc.record({
    kind: fc.constant("redirect" as const),
    target: fc.constantFrom("allowed", "evil", "loop"),
  }),
);

type Scenario = {
  token: string;
  name: string;
  version: string;
  owner: string;
  repo: string;
  github: Behavior;
  manifest: Behavior;
  npm: Behavior;
  downloads: Behavior;
  osv: Behavior;
  direct: Behavior;
};

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  token: tokenArb,
  name: pkgNameArb,
  version: versionArb,
  owner: ownerArb,
  repo: ownerArb,
  github: behaviorArb,
  manifest: behaviorArb,
  npm: behaviorArb,
  downloads: behaviorArb,
  osv: behaviorArb,
  direct: behaviorArb,
});

// ---------------------------------------------------------------------------
// Scripted transport
// ---------------------------------------------------------------------------

type Seen = { url: string; authorization: string | null };

function okResponse(url: string): Response {
  const { hostname, pathname } = new URL(url);
  let body: unknown;
  if (hostname === "api.osv.dev") {
    body = { vulns: [{ id: "GHSA-aaaa-bbbb-cccc", summary: "A flaw", affected: [] }] };
  } else if (hostname === "registry.npmjs.org") {
    body = {
      "dist-tags": { latest: "1.0.0" },
      time: { "1.0.0": "2020-01-01T00:00:00.000Z" },
      versions: { "1.0.0": {} },
      maintainers: [{ name: "someone" }],
    };
  } else if (hostname === "api.npmjs.org") {
    body = { downloads: 42 };
  } else if (pathname.endsWith("/contents/package.json")) {
    return new Response('{"name":"revived","dependencies":{}}', { status: 200 });
  } else if (hostname === "api.github.com") {
    body = { archived: false, pushed_at: "2024-01-02T03:04:05Z", full_name: "o/r" };
  } else {
    body = { ok: true };
  }
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function redirectTo(location: string): Response {
  return new Response(null, { status: 302, headers: { location } });
}

/**
 * A transport that plays one Behavior. Failure paths deliberately put the
 * request's Authorization header into the thrown error message, the way a real
 * HTTP stack can, so the clients must not pass that text on.
 */
function createScenarioTransport(behavior: Behavior): { transport: Transport; seen: Seen[] } {
  const seen: Seen[] = [];

  const transport: Transport = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const authorization = headers.get("authorization");
    seen.push({ url, authorization });
    const hop = seen.length - 1;

    switch (behavior.kind) {
      case "ok":
        return okResponse(url);
      case "status": {
        const responseHeaders: Record<string, string> = behavior.rateLimitZero
          ? { "x-ratelimit-remaining": "0" }
          : {};
        return new Response(JSON.stringify({ message: "nope" }), {
          status: behavior.status,
          headers: responseHeaders,
        });
      }
      case "badJson":
        return new Response("not json {", { status: 200 });
      case "wrongShape":
        return new Response("[1,2,3]", { status: 200 });
      case "networkError":
        throw new TypeError(`fetch failed (authorization: ${authorization ?? "none"})`, {
          cause: new Error(`ECONNRESET ${JSON.stringify([...headers.entries()])}`),
        });
      case "abortError":
        throw new DOMException(`aborted (authorization: ${authorization ?? "none"})`, "AbortError");
      case "hang":
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      case "redirect":
        if (behavior.target === "loop") return redirectTo("https://api.github.com/repos/loop/loop");
        if (hop === 0) {
          return redirectTo(
            behavior.target === "allowed"
              ? "https://api.github.com/repos/moved/moved"
              : "https://evil.example/steal",
          );
        }
        return okResponse(url);
    }
  };

  return { transport, seen };
}

// ---------------------------------------------------------------------------
// Observation helpers
// ---------------------------------------------------------------------------

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug", "trace", "dir"] as const;

/** Runs `fn` with every console method spied on; returns what was printed. */
async function captureConsole<T>(fn: () => Promise<T>): Promise<{ result: T; output: string[] }> {
  const output: string[] = [];
  const spies = CONSOLE_METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push(inspect(args, { depth: null, showHidden: true }));
    }),
  );
  try {
    return { result: await fn(), output };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

/** Every key passed to the cache since the last `resetCacheSpies`. */
function observedCacheKeys(): string[] {
  return [
    ...vi.mocked(cacheGet).mock.calls.map(([key]) => key),
    ...vi.mocked(cacheSet).mock.calls.map(([key]) => key),
  ];
}

function resetCacheSpies(): void {
  vi.mocked(cacheGet).mockClear();
  vi.mocked(cacheSet).mockClear();
}

/** Both the JSON form and the full `inspect` form (which also shows non-enumerable fields). */
function render(value: unknown): string {
  let json = "";
  try {
    json = JSON.stringify(value) ?? "";
  } catch {
    json = "";
  }
  return `${json}\n${inspect(value, { depth: null, showHidden: true })}`;
}

type RunResult = {
  outcomes: unknown[];
  output: string[];
  cacheKeys: string[];
  githubFirstAuthorization: string | null;
};

async function runAllClients(s: Scenario): Promise<RunResult> {
  clearCache();
  resetCacheSpies();
  vi.stubEnv("GITHUB_TOKEN", s.token);

  try {
    const { result, output } = await captureConsole(async () => {
      const token = getGithubToken();
      const outcomes: unknown[] = [];

      // GitHub: Repo_Lookup and Manifest_Fetch, each on its own scripted transport.
      const lookupTransport = createScenarioTransport(s.github);
      const manifestTransport = createScenarioTransport(s.manifest);
      const ref = { owner: s.owner, repo: s.repo };
      outcomes.push(
        await createGithubClient(token, {
          transport: lookupTransport.transport,
          timeoutMs: SHORT_TIMEOUT_MS,
        }).lookupRepo(ref),
      );
      outcomes.push(
        await createGithubClient(token, {
          transport: manifestTransport.transport,
          timeoutMs: SHORT_TIMEOUT_MS,
        }).fetchRootManifest(ref),
      );

      // npm registry and downloads. The npm client has no per-request timeout
      // option, so a hanging transport is replaced by a network error here.
      const npmBehavior = (b: Behavior): Behavior => (b.kind === "hang" ? { kind: "networkError" } : b);
      outcomes.push(
        await createNpmClient({
          transport: createScenarioTransport(npmBehavior(s.npm)).transport,
        }).fetchNpmMetadata(s.name),
      );
      outcomes.push(
        await createNpmClient({
          transport: createScenarioTransport(npmBehavior(s.downloads)).transport,
        }).fetchWeeklyDownloads(s.name),
      );

      // OSV.
      outcomes.push(
        await fetchVulnerabilities(s.name, s.version, {
          transport: createScenarioTransport(s.osv).transport,
          timeoutMs: SHORT_TIMEOUT_MS,
        }),
      );

      // fetchJson with a caller that sends the token as a header.
      outcomes.push(
        await fetchJson(
          `direct:${s.name}@${s.version}`,
          `https://example.test/${encodeURIComponent(s.name)}`,
          { headers: { Authorization: `Bearer ${s.token}`, "X-Api-Key": s.token } },
          {
            transport: createScenarioTransport(s.direct).transport,
            timeoutMs: SHORT_TIMEOUT_MS,
          },
        ),
      );

      return { outcomes, lookupTransport };
    });

    return {
      outcomes: result.outcomes,
      output,
      cacheKeys: observedCacheKeys(),
      githubFirstAuthorization: result.lookupTransport.seen[0]?.authorization ?? null,
    };
  } finally {
    vi.unstubAllEnvs();
  }
}

function findLeaks(token: string, run: RunResult): string[] {
  const leaks: string[] = [];
  if (run.output.some((line) => line.includes(token))) leaks.push("console output");
  if (run.cacheKeys.some((key) => key.includes(token))) leaks.push("cache key");
  if (run.outcomes.some((outcome) => render(outcome).includes(token))) leaks.push("returned value");
  return leaks;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("secret handling in the clients", () => {
  beforeEach(() => {
    clearCache();
    resetCacheSpies();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    clearCache();
  });

  it("the harness detects a leak in console output, a cache key, and a returned value", async () => {
    const token = "ghp_" + "A1".repeat(18);
    const run: RunResult = {
      outcomes: [{ status: "error", note: token }],
      output: [],
      cacheKeys: [],
      githubFirstAuthorization: null,
    };
    expect(findLeaks(token, run)).toEqual(["returned value"]);

    const { output } = await captureConsole(async () => {
      console.error(new Error(`boom ${token}`));
    });
    expect(findLeaks(token, { ...run, outcomes: [], output })).toEqual(["console output"]);

    cacheSet(`github:repo:${token}`, { status: "not_found" });
    expect(
      findLeaks(token, { ...run, outcomes: [], cacheKeys: observedCacheKeys() }),
    ).toEqual(["cache key"]);
  }, 30_000);

  // Feature: graveyard-scan, Property 20: Secrets never leak into keys, logs, or errors
  // **Validates: Requirements 10.8**
  it(
    "Feature: graveyard-scan, Property 20: Secrets never leak into keys, logs, or errors",
    async () => {
      await fc.assert(
        fc.asyncProperty(scenarioArb, async (scenario) => {
          const run = await runAllClients(scenario);

          // The run must be a real test of the token: the first GitHub request carried it
          // and the cache was exercised.
          expect(run.githubFirstAuthorization).toBe(`Bearer ${scenario.token}`);
          expect(run.cacheKeys.length).toBeGreaterThan(0);

          expect(findLeaks(scenario.token, run)).toEqual([]);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    60_000,
  );
});
