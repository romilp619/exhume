import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import {
  createCountingTransport,
  type CountingTransport,
  type RecordedRequest,
  type ScriptedResponse,
} from "@/lib/clients/counting-transport";
import {
  createGithubClient,
  isAllowedGithubUrl,
  MAX_REDIRECTS,
  type ManifestFetchResult,
} from "@/lib/clients/github";
import type { Fetched, GithubRepo, RepoRef } from "@/lib/types";

const NUM_RUNS = 100;
const API = "https://api.github.com";

// ---------------------------------------------------------------------------
// Shared helpers (reused by the Property 24 and 26 tests added to this file)
// ---------------------------------------------------------------------------

type RedirectStatus = 301 | 302 | 307;
type ChainKind = "lookup" | "manifest";

const CHAIN_KINDS: readonly ChainKind[] = ["lookup", "manifest"];

const MANIFEST_TEXT = '{"name":"revived","dependencies":{}}';

const repoRef: fc.Arbitrary<RepoRef> = fc.record({
  owner: fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/),
  repo: fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/),
});

function startUrl(kind: ChainKind, ref: RepoRef): string {
  const base = `${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
  return kind === "lookup" ? base : `${base}/contents/package.json`;
}

function okResponse(kind: ChainKind, ref: RepoRef): ScriptedResponse {
  return kind === "lookup"
    ? {
        status: 200,
        body: {
          archived: false,
          pushed_at: "2024-01-02T03:04:05Z",
          full_name: `${ref.owner}/${ref.repo}`,
        },
      }
    : { status: 200, body: MANIFEST_TEXT };
}

type ChainRun = {
  lookup?: Fetched<GithubRepo>;
  manifest?: ManifestFetchResult;
  transport: CountingTransport;
};

/** Runs one GitHub_Request_Chain with a fresh client, a fresh cache, and the counting transport. */
async function runChain(
  kind: ChainKind,
  ref: RepoRef,
  script: Record<string, ScriptedResponse>,
  token?: string,
): Promise<ChainRun> {
  clearCache();
  const transport = createCountingTransport(script);
  const client = createGithubClient(token, { transport: transport.transport, cache: false });
  return kind === "lookup"
    ? { lookup: await client.lookupRepo(ref), transport }
    : { manifest: await client.fetchRootManifest(ref), transport };
}

function requestedUrls(requests: readonly RecordedRequest[]): string[] {
  return requests.map((r) => r.url);
}

// ---------------------------------------------------------------------------
// Generators for isAllowedGithubUrl
// ---------------------------------------------------------------------------

const SCHEMES = ["https", "http", "ftp", "wss", "ws"] as const;
const HOSTS = [
  "api.github.com",
  "API.GITHUB.COM",
  "Api.GitHub.com",
  "github.com",
  "api.github.com.evil.example",
  "evil.example",
  "api.github.com.",
  "sub.api.github.com",
  "api-github.com",
  "xapi.github.com",
  "127.0.0.1",
  "localhost",
] as const;
const PORTS = [undefined, 443, 80, 8443, 8080, 0, 65535] as const;
const CREDENTIALS = ["", "user@", "user:pass@", ":pass@", "a%40b:c@"] as const;
const URL_PATHS = ["", "/", "/repos/a/b", "/repos/a/b/contents/package.json", "/repos/a/b?x=1#frag"] as const;

type UrlParts = {
  scheme: (typeof SCHEMES)[number];
  host: (typeof HOSTS)[number];
  port: (typeof PORTS)[number];
  credentials: (typeof CREDENTIALS)[number];
  path: (typeof URL_PATHS)[number];
};

const urlParts: fc.Arbitrary<UrlParts> = fc.record({
  scheme: fc.constantFrom(...SCHEMES),
  host: fc.constantFrom(...HOSTS),
  port: fc.constantFrom(...PORTS),
  credentials: fc.constantFrom(...CREDENTIALS),
  path: fc.constantFrom(...URL_PATHS),
});

function buildUrl(p: UrlParts): string {
  const port = p.port === undefined ? "" : `:${p.port}`;
  return `${p.scheme}://${p.credentials}${p.host}${port}${p.path}`;
}

/** The four conditions of the allowlist, stated independently of the implementation. */
function expectedAllowed(p: UrlParts): boolean {
  return (
    p.scheme === "https" &&
    p.host.toLowerCase() === "api.github.com" &&
    (p.port === undefined || p.port === 443) &&
    p.credentials === ""
  );
}

// ---------------------------------------------------------------------------
// Generators for redirect chains
// ---------------------------------------------------------------------------

const redirectStatus: fc.Arbitrary<RedirectStatus> = fc.constantFrom<RedirectStatus>(301, 302, 307);

/** Ways an allowed `Location` can be written; all resolve to an `https://api.github.com` URL. */
type HopForm = "absolute" | "absolute-port-443" | "root-relative" | "path-relative";

type Hop = { status: RedirectStatus; form: HopForm };

const hop: fc.Arbitrary<Hop> = fc.record({
  status: redirectStatus,
  form: fc.constantFrom<HopForm>("absolute", "absolute-port-443", "root-relative", "path-relative"),
});

function hopLocation(index: number, form: HopForm): string {
  switch (form) {
    case "absolute":
      return `${API}/repos/hop-${index}/r`;
    case "absolute-port-443":
      return `${API}:443/repos/hop-${index}/r`;
    case "root-relative":
      return `/repos/hop-${index}/r`;
    case "path-relative":
      return `hop-${index}/r`;
  }
}

/** Locations that fail `isAllowedGithubUrl` after resolution. */
const BAD_LOCATIONS = [
  "http://api.github.com/repos/evil/x",
  "https://evil.example/repos/x",
  "https://api.github.com:8443/repos/x",
  "https://api.github.com:80/repos/x",
  "https://user:pw@api.github.com/repos/x",
  "https://:pw@api.github.com/repos/x",
  "https://api.github.com.evil.example/repos/x",
  "https://api.github.com./repos/x",
  "https://sub.api.github.com/repos/x",
  "https://github.com/evil/x",
  "ftp://api.github.com/repos/x",
  "//evil.example/repos/x",
  "http://127.0.0.1/repos/x",
] as const;

/** How the chain ends once every allowed hop has been followed. */
type End =
  | { kind: "ok" }
  | { kind: "not_found" }
  /** A Redirect_Status without a `Location` is a final response, not a redirect. */
  | { kind: "redirect-without-location"; status: RedirectStatus }
  /** A `Location` on a status that is not a Redirect_Status must not be followed. */
  | { kind: "location-on-other-status"; status: 200 | 303 | 308 }
  /** A Redirect_Status whose `Location` fails the allowlist. */
  | { kind: "bad-location"; status: RedirectStatus; location: (typeof BAD_LOCATIONS)[number] };

const end: fc.Arbitrary<End> = fc.oneof(
  fc.constant<End>({ kind: "ok" }),
  fc.constant<End>({ kind: "not_found" }),
  redirectStatus.map((status): End => ({ kind: "redirect-without-location", status })),
  fc
    .constantFrom<200 | 303 | 308>(200, 303, 308)
    .map((status): End => ({ kind: "location-on-other-status", status })),
  { weight: 3, arbitrary: fc.record({
      kind: fc.constant("bad-location" as const),
      status: redirectStatus,
      location: fc.constantFrom(...BAD_LOCATIONS),
    }) },
);

type ChainSpec = { ref: RepoRef; hops: Hop[]; end: End };

const chainSpec: fc.Arbitrary<ChainSpec> = fc.record({
  ref: repoRef,
  hops: fc.array(hop, { minLength: 0, maxLength: 6 }),
  end,
});

type BuiltChain = {
  script: Record<string, ScriptedResponse>;
  /** `urls[i]` is the URL reached after `i` followed redirects; `urls[0]` is the start URL. */
  urls: string[];
  /** Resolved URL of a disallowed `Location`, when the chain ends with one. */
  forbiddenUrl: string | undefined;
  /** Resolved URL of a `Location` on a non-redirect response, which must never be requested. */
  neverFollowedUrl: string | undefined;
};

function buildChain(kind: ChainKind, spec: ChainSpec): BuiltChain {
  const script: Record<string, ScriptedResponse> = {};
  const urls: string[] = [startUrl(kind, spec.ref)];

  spec.hops.forEach((h, index) => {
    const current = urls[index] as string;
    const location = hopLocation(index, h.form);
    script[current] = { status: h.status, headers: { location } };
    urls.push(new URL(location, current).href);
  });

  const last = urls[urls.length - 1] as string;
  let forbiddenUrl: string | undefined;
  let neverFollowedUrl: string | undefined;

  switch (spec.end.kind) {
    case "ok":
      script[last] = okResponse(kind, spec.ref);
      break;
    case "not_found":
      script[last] = { status: 404 };
      break;
    case "redirect-without-location":
      script[last] = { status: spec.end.status };
      break;
    case "location-on-other-status": {
      const location = `${API}/repos/never-followed/r`;
      neverFollowedUrl = new URL(location, last).href;
      script[last] =
        spec.end.status === 200
          ? { ...okResponse(kind, spec.ref), headers: { location } }
          : { status: spec.end.status, headers: { location } };
      break;
    }
    case "bad-location": {
      script[last] = { status: spec.end.status, headers: { location: spec.end.location } };
      forbiddenUrl = new URL(spec.end.location, last).href;
      // Scripted so that a violation is observable as a successful response, not a transport error.
      script[forbiddenUrl] = okResponse(kind, spec.ref);
      break;
    }
  }
  return { script, urls, forbiddenUrl, neverFollowedUrl };
}

type StopKind = "too_many_redirects" | "unsupported_redirect";

type Expectation = {
  /** URLs the client may request, in order. */
  requested: string[];
  /** Stop reasons the policy permits; empty when the chain reaches a final response. */
  stops: StopKind[];
  /** The final response class when the chain is not stopped by the policy. */
  final: "ok" | "not_found" | "failure";
};

/**
 * Expected behaviour of the GitHub_Redirect_Policy, derived from the spec alone:
 * follow at most MAX_REDIRECTS allowed redirects, and never request a
 * disallowed Location or the redirect after the limit.
 */
function expectation(spec: ChainSpec, built: BuiltChain): Expectation {
  const hopCount = spec.hops.length;

  // More allowed redirects than the limit: stop on the response that would exceed it.
  if (hopCount > MAX_REDIRECTS) {
    return {
      requested: built.urls.slice(0, MAX_REDIRECTS + 1),
      stops: ["too_many_redirects"],
      final: "failure",
    };
  }

  const requested = built.urls.slice(0, hopCount + 1);
  switch (spec.end.kind) {
    case "bad-location":
      // At exactly the hop limit, the disallowed Location also exceeds the budget;
      // the spec fixes no order between the two stops, so either is accepted.
      return {
        requested,
        stops: hopCount === MAX_REDIRECTS ? ["unsupported_redirect", "too_many_redirects"] : ["unsupported_redirect"],
        final: "failure",
      };
    case "ok":
      return { requested, stops: [], final: "ok" };
    case "location-on-other-status":
      return { requested, stops: [], final: spec.end.status === 200 ? "ok" : "failure" };
    case "not_found":
      return { requested, stops: [], final: "not_found" };
    case "redirect-without-location":
      return { requested, stops: [], final: "failure" };
  }
}

function assertChainResult(
  kind: ChainKind,
  spec: ChainSpec,
  run: ChainRun,
  expected: Expectation,
): void {
  const stopped = expected.stops.length > 0;

  if (kind === "lookup") {
    const result = run.lookup;
    expect(result).toBeDefined();
    if (stopped || expected.final === "failure") {
      // Req 9.11, 9.12: a policy stop is recorded as `error`.
      expect(result).toEqual({ status: "error" });
    } else if (expected.final === "not_found") {
      expect(result).toEqual({ status: "not_found" });
    } else {
      expect(result).toEqual({
        status: "ok",
        data: {
          archived: false,
          pushedAt: "2024-01-02T03:04:05Z",
          fullName: `${spec.ref.owner}/${spec.ref.repo}`,
        },
      });
    }
    return;
  }

  const result = run.manifest;
  expect(result).toBeDefined();
  if (stopped) {
    // Req 2.8, 2.10 and the messages of 2.9, 2.11.
    expect(expected.stops).toContain((result as ManifestFetchResult).status);
  } else if (expected.final === "failure") {
    expect(result).toEqual({ status: "unreachable" });
  } else if (expected.final === "not_found") {
    expect(result).toEqual({ status: "not_found" });
  } else {
    expect(result).toEqual({ status: "ok", text: MANIFEST_TEXT });
  }
}

beforeEach(() => {
  clearCache();
});

// ---------------------------------------------------------------------------
// Property 25
// ---------------------------------------------------------------------------

describe("Property 25: Redirect policy over both chains", () => {
  // Feature: graveyard-scan, Property 25: Redirect policy — allowlist, hop limit, and allowed-hop following, over both chains
  // **Validates: Requirements 9.12, 2.10**
  it("isAllowedGithubUrl accepts exactly https + api.github.com + default port + no credentials", () => {
    fc.assert(
      fc.property(urlParts, (parts) => {
        expect(isAllowedGithubUrl(buildUrl(parts))).toBe(expectedAllowed(parts));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 25: Redirect policy — allowlist, hop limit, and allowed-hop following, over both chains
  // **Validates: Requirements 9.12, 2.10**
  it("isAllowedGithubUrl is total and only accepts URLs that parse to the allowlisted origin", () => {
    const arbitraryText = fc.oneof(
      fc.string({ maxLength: 60 }),
      fc.webUrl(),
      fc.constantFrom("", "//api.github.com/x", "/repos/a/b", "https://", "https://api.github.com\\@evil.example/"),
      urlParts.map(buildUrl),
    );
    fc.assert(
      fc.property(arbitraryText, (text) => {
        const allowed = isAllowedGithubUrl(text);
        expect(typeof allowed).toBe("boolean");
        if (allowed) {
          const parsed = new URL(text);
          expect(parsed.protocol).toBe("https:");
          expect(parsed.hostname).toBe("api.github.com");
          expect(parsed.port).toBe("");
          expect(parsed.username).toBe("");
          expect(parsed.password).toBe("");
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 25: Redirect policy — allowlist, hop limit, and allowed-hop following, over both chains
  // **Validates: Requirements 9.10, 9.11, 9.12, 9.15, 2.7, 2.8, 2.10**
  it("follows only allowed 301/302/307 hops, stops past 3 redirects or at a disallowed Location, and never requests the stopped URL (Repo_Lookup and Manifest_Fetch)", async () => {
    await fc.assert(
      fc.asyncProperty(chainSpec, async (spec) => {
        for (const kind of CHAIN_KINDS) {
          const built = buildChain(kind, spec);
          const expected = expectation(spec, built);
          const run = await runChain(kind, spec.ref, built.script);
          const urls = requestedUrls(run.transport.requests);

          // Allowed hops are followed in order, up to the limit, and nothing else is requested.
          expect(urls).toEqual(expected.requested);
          // Every request that was made passed the allowlist, and the chain used GET only.
          expect(urls.every((u) => isAllowedGithubUrl(u))).toBe(true);
          expect(run.transport.requests.every((r) => r.method === "GET")).toBe(true);
          // A disallowed Location, or a Location on a non-redirect status, is never requested.
          if (built.forbiddenUrl !== undefined) expect(urls).not.toContain(built.forbiddenUrl);
          if (built.neverFollowedUrl !== undefined) expect(urls).not.toContain(built.neverFollowedUrl);
          // At most MAX_REDIRECTS hops are followed.
          expect(urls.length).toBeLessThanOrEqual(MAX_REDIRECTS + 1);

          assertChainResult(kind, spec, run, expected);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 25: Redirect policy — allowlist, hop limit, and allowed-hop following, over both chains
  // **Validates: Requirements 9.15**
  it("applies the same policy to both chains: identical hop requests for the same redirect script", async () => {
    await fc.assert(
      fc.asyncProperty(chainSpec, async (generated) => {
        // A path-relative Location resolves against the start URL, which differs per chain,
        // so it is written root-relative here to keep the hop URLs comparable.
        const spec: ChainSpec = {
          ...generated,
          hops: generated.hops.map((h) =>
            h.form === "path-relative" ? { ...h, form: "root-relative" as const } : h,
          ),
        };
        const lookupBuilt = buildChain("lookup", spec);
        const manifestBuilt = buildChain("manifest", spec);
        const lookupRun = await runChain("lookup", spec.ref, lookupBuilt.script);
        const manifestRun = await runChain("manifest", spec.ref, manifestBuilt.script);

        // Only the first URL differs between the chains; every followed hop is the same.
        const lookupUrls = requestedUrls(lookupRun.transport.requests);
        const manifestUrls = requestedUrls(manifestRun.transport.requests);
        expect(manifestUrls.length).toBe(lookupUrls.length);
        expect(manifestUrls.slice(1)).toEqual(lookupUrls.slice(1));

        // A policy stop is `error` for the lookup exactly when it is a stop reason for the manifest.
        const manifestStatus = manifestRun.manifest?.status;
        const manifestStopped =
          manifestStatus === "too_many_redirects" || manifestStatus === "unsupported_redirect";
        if (manifestStopped) expect(lookupRun.lookup).toEqual({ status: "error" });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 26
// ---------------------------------------------------------------------------

describe("Property 26: Token scoping over both chains", () => {
  const token = fc.stringMatching(/^[A-Za-z0-9_]{8,40}$/);

  // Feature: graveyard-scan, Property 26: The token is attached only to allowlist-passing URLs
  // **Validates: Requirements 9.16**
  it("attaches Authorization exactly when the request URL passes isAllowedGithubUrl, and issues no request to a failing URL (Repo_Lookup and Manifest_Fetch)", async () => {
    await fc.assert(
      fc.asyncProperty(chainSpec, token, async (spec, githubToken) => {
        for (const kind of CHAIN_KINDS) {
          const built = buildChain(kind, spec);
          const run = await runChain(kind, spec.ref, built.script, githubToken);
          const requests = run.transport.requests;

          // The initial request is always issued; a chain never issues zero requests.
          expect(requests.length).toBeGreaterThan(0);
          for (const request of requests) {
            // No request goes to a URL that fails the allowlist, and the token rides on every one that passes.
            expect(isAllowedGithubUrl(request.url)).toBe(true);
            expect(request.hasAuthorization).toBe(isAllowedGithubUrl(request.url));
            // The token is never placed in the URL.
            expect(request.url).not.toContain(githubToken);
          }
          // A disallowed Location is never requested, with or without the token.
          if (built.forbiddenUrl !== undefined) {
            expect(requestedUrls(requests)).not.toContain(built.forbiddenUrl);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("Property 25: sanity examples", () => {
  it("follows exactly 3 redirects and stops at the 4th, for both chains", async () => {
    const spec: ChainSpec = {
      ref: { owner: "a", repo: "b" },
      hops: [
        { status: 301, form: "absolute" },
        { status: 302, form: "root-relative" },
        { status: 307, form: "absolute-port-443" },
        { status: 301, form: "path-relative" },
      ],
      end: { kind: "ok" },
    };
    for (const kind of CHAIN_KINDS) {
      const built = buildChain(kind, spec);
      const run = await runChain(kind, spec.ref, built.script);
      expect(requestedUrls(run.transport.requests)).toEqual(built.urls.slice(0, 4));
      if (kind === "lookup") expect(run.lookup).toEqual({ status: "error" });
      else expect(run.manifest).toEqual({ status: "too_many_redirects" });
    }
  });
});

// ---------------------------------------------------------------------------
// Property 24
// ---------------------------------------------------------------------------

type DedupeRepo = {
  /** The repository's current name. */
  canonical: RepoRef;
  /** A former name that redirects to `canonical`, when the repository was renamed. */
  old?: RepoRef;
  /** Redirect status used by the former name. */
  oldStatus: RedirectStatus;
};

/** Case variant of a name: 0 lower, 1 upper, 2 capitalised. */
type CaseVariant = 0 | 1 | 2;

function withVariant(ref: RepoRef, variant: CaseVariant): RepoRef {
  const apply = (s: string): string =>
    variant === 0 ? s : variant === 1 ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1);
  return { owner: apply(ref.owner), repo: apply(ref.repo) };
}

const CASE_VARIANTS: readonly CaseVariant[] = [0, 1, 2];

type LookupOp = { repo: number; useOld: boolean; variant: CaseVariant };

const dedupeModel = fc.record({
  // Distinct (case-insensitively) names; the model assigns them to current and former names.
  pool: fc.uniqueArray(repoRef, {
    minLength: 2,
    maxLength: 12,
    selector: (r) => `${r.owner}/${r.repo}`,
  }),
  renamed: fc.array(fc.record({ renamed: fc.boolean(), status: redirectStatus }), {
    minLength: 12,
    maxLength: 12,
  }),
  // Lookups issued while former names are being resolved, and afterwards.
  firstOps: fc.array(
    fc.record({
      repo: fc.nat(11),
      useOld: fc.boolean(),
      variant: fc.constantFrom<CaseVariant>(...CASE_VARIANTS),
    }),
    { maxLength: 15 },
  ),
  laterOps: fc.array(
    fc.record({
      repo: fc.nat(11),
      useOld: fc.boolean(),
      variant: fc.constantFrom<CaseVariant>(...CASE_VARIANTS),
    }),
    { minLength: 1, maxLength: 20 },
  ),
  firstConcurrent: fc.boolean(),
  laterConcurrent: fc.boolean(),
  oldVariants: fc.array(fc.constantFrom<CaseVariant>(...CASE_VARIANTS), {
    minLength: 12,
    maxLength: 12,
  }),
});

function buildDedupeRepos(
  pool: readonly RepoRef[],
  renamed: readonly { renamed: boolean; status: RedirectStatus }[],
): DedupeRepo[] {
  const repos: DedupeRepo[] = [];
  let next = 0;
  while (next < pool.length) {
    const canonical = pool[next++] as RepoRef;
    const flag = renamed[repos.length];
    const status = flag?.status ?? 301;
    if (flag?.renamed === true && next < pool.length) {
      repos.push({ canonical, old: pool[next++] as RepoRef, oldStatus: status });
    } else {
      repos.push({ canonical, oldStatus: status });
    }
  }
  return repos;
}

function dedupeData(index: number, repo: DedupeRepo): GithubRepo {
  const display = withVariant(repo.canonical, 2);
  return {
    archived: false,
    pushedAt: `2024-01-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
    fullName: `${display.owner}/${display.repo}`,
  };
}

describe("Property 24: One Repo_Lookup per repository", () => {
  // Feature: graveyard-scan, Property 24: One Repo_Lookup per repository
  // **Validates: Requirements 9.2, 9.14**
  it("performs at most one Repo_Lookup per repository for case variants, concurrent lookups, and renamed repositories", async () => {
    await fc.assert(
      fc.asyncProperty(dedupeModel, async (model) => {
        const repos = buildDedupeRepos(model.pool, model.renamed);

        // Every case variant of every name is scripted, so whichever one the client requests is served.
        // Former names redirect to the lowercase current URL; the body's `full_name` is capitalised.
        const script: Record<string, ScriptedResponse> = {};
        repos.forEach((repo, index) => {
          const canonicalUrl = startUrl("lookup", repo.canonical);
          for (const variant of CASE_VARIANTS) {
            script[startUrl("lookup", withVariant(repo.canonical, variant))] = {
              status: 200,
              body: {
                archived: false,
                pushed_at: dedupeData(index, repo).pushedAt,
                full_name: dedupeData(index, repo).fullName,
              },
            };
            if (repo.old !== undefined) {
              script[startUrl("lookup", withVariant(repo.old, variant))] = {
                status: repo.oldStatus,
                headers: { location: canonicalUrl },
              };
            }
          }
        });

        clearCache();
        const transport = createCountingTransport(script);
        const client = createGithubClient(undefined, { transport: transport.transport, cache: false });

        const touched = new Set<number>();
        const lookedUpOld = new Set<number>();

        // Runs a stage of lookups and checks every result against the repository it names.
        const runStage = async (
          ops: readonly { repo: number; useOld: boolean; variant: CaseVariant }[],
          concurrent: boolean,
        ): Promise<void> => {
          const planned = ops.map((op) => {
            const index = op.repo % repos.length;
            const repo = repos[index] as DedupeRepo;
            return { index, repo, useOld: op.useOld && repo.old !== undefined, variant: op.variant };
          });
          const run = async (p: (typeof planned)[number]): Promise<void> => {
            const name = p.useOld ? (p.repo.old as RepoRef) : p.repo.canonical;
            touched.add(p.index);
            if (p.useOld) lookedUpOld.add(p.index);
            const result = await client.lookupRepo(withVariant(name, p.variant));
            // The reused response is the repository's own, however it was named.
            expect(result).toEqual({ status: "ok", data: dedupeData(p.index, p.repo) });
          };
          if (concurrent) await Promise.all(planned.map(run));
          else for (const p of planned) await run(p);
        };

        // Stage 1: resolve every former name (so each rename redirect has completed, Req 9.14),
        // alongside lookups of repositories that were never renamed.
        const firstOps: LookupOp[] = [
          ...repos.flatMap((repo, index): LookupOp[] =>
            repo.old === undefined
              ? []
              : [{ repo: index, useOld: true, variant: model.oldVariants[index] ?? 0 }],
          ),
          ...model.firstOps
            // A current name whose former name has not been looked up yet would be a separate chain.
            .filter((op) => {
              const repo = repos[op.repo % repos.length] as DedupeRepo;
              return repo.old === undefined || op.useOld;
            }),
        ];
        await runStage(firstOps, model.firstConcurrent);

        // Stage 2: any lookups of any name, in any order, all of which must be reused.
        const requestsBeforeStage2 = transport.requests.length;
        await runStage(model.laterOps, model.laterConcurrent);

        // Repositories first named only in stage 2 are looked up once there; nothing else is requested.
        const urls = requestedUrls(transport.requests).map((u) => u.toLowerCase());
        const countOf = (ref: RepoRef): number => {
          const target = startUrl("lookup", ref).toLowerCase();
          return urls.filter((u) => u === target).length;
        };

        let expectedTotal = 0;
        repos.forEach((repo, index) => {
          if (!touched.has(index) && !lookedUpOld.has(index)) {
            expect(countOf(repo.canonical)).toBe(0);
            return;
          }
          // One chain per repository: the current URL is requested once, whichever name led there.
          expect(countOf(repo.canonical)).toBe(1);
          expectedTotal += 1;
          if (repo.old !== undefined) {
            expect(countOf(repo.old)).toBe(lookedUpOld.has(index) ? 1 : 0);
            expectedTotal += lookedUpOld.has(index) ? 1 : 0;
          }
        });
        expect(urls.length).toBe(expectedTotal);

        // Every renamed repository's current name was reached through its former name in stage 1,
        // so no stage 2 lookup of it (or of any case variant) adds a request for it.
        for (const request of transport.requests.slice(requestsBeforeStage2)) {
          const url = request.url.toLowerCase();
          const renamedIndex = repos.findIndex(
            (repo) =>
              repo.old !== undefined &&
              (url === startUrl("lookup", repo.canonical).toLowerCase() ||
                url === startUrl("lookup", repo.old).toLowerCase()),
          );
          expect(renamedIndex).toBe(-1);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
