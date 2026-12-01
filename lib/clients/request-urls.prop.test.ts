import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { createGithubClient } from "@/lib/clients/github";
import type { Transport } from "@/lib/clients/http";
import { createNpmClient, downloadsUrl, packumentUrl } from "@/lib/clients/npm-registry";
import { fetchVulnerabilities, OSV_QUERY_URL } from "@/lib/clients/osv";

const NUM_RUNS = 100;

const REGISTRY_ORIGIN = "https://registry.npmjs.org";
const DOWNLOADS_ORIGIN = "https://api.npmjs.org";
const GITHUB_ORIGIN = "https://api.github.com";

// ---------------------------------------------------------------------------
// Recording transport: never touches the network, answers every request 404.
// ---------------------------------------------------------------------------

type Recorded = { url: string; method: string; body: string | undefined };

function createRecorder(): { transport: Transport; requests: Recorded[] } {
  const requests: Recorded[] = [];
  const transport: Transport = async (input, init) => {
    requests.push({
      url: String(input),
      method: (init?.method ?? "GET").toUpperCase(),
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
  };
  return { transport, requests };
}

// ---------------------------------------------------------------------------
// Generators: names and versions packed with URL-reserved and odd characters.
// Includes lone UTF-16 surrogates, which make encodeURIComponent throw.
// ---------------------------------------------------------------------------

const NASTY_FRAGMENTS = [
  "@", "/", "%", "?", "#", " ", "..", ".", "\\", "&", "=", "+", ":", ";", "\t", "\n",
  "%2F", "%2e%2e", "%00", "@scope/name", "../", "/..", "//", "é", "日本語", "😀", "\u202e",
  "\ud800", "\udbff", "\udc00", "\udfff", "a\ud83d", "\ude00b",
] as const;

const arbFragment = fc.oneof(
  fc.constantFrom(...NASTY_FRAGMENTS),
  fc.string({ unit: "grapheme", maxLength: 6 }),
  fc.stringMatching(/^[a-z0-9._-]{1,8}$/),
);

/** Strings built from reserved characters, ordinary characters, and Unicode. */
const arbText = fc
  .array(arbFragment, { minLength: 0, maxLength: 6 })
  .map((parts) => parts.join(""));

const arbSpecialWhole = fc.constantFrom(
  "..", ".", "@", "/", "%", "?", "#", " ", "%2F", "a/b", "@a/b", "\ud800", "..\ud800", "\udc00.",
);

const arbName = fc.oneof(arbText, arbSpecialWhole, fc.stringMatching(/^@[a-z0-9-]{1,6}\/[a-z0-9-]{1,6}$/));
const arbVersion = fc.oneof(arbText, arbSpecialWhole, fc.stringMatching(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/));

// ---------------------------------------------------------------------------
// Structural checks shared by every request URL
// ---------------------------------------------------------------------------

/**
 * Asserts that `url` is `origin + expectedPath` verbatim, and that a URL parser
 * agrees: same origin, no query, no fragment, and a path that the parser does
 * not rewrite (so `.` / `..` cannot climb out of the intended path).
 */
function expectUnchangedTarget(url: string, origin: string, expectedPath: string): void {
  expect(url).toBe(`${origin}${expectedPath}`);

  const parsed = new URL(url);
  expect(parsed.origin).toBe(origin);
  expect(parsed.username).toBe("");
  expect(parsed.password).toBe("");
  expect(parsed.search).toBe("");
  expect(parsed.hash).toBe("");
  expect(parsed.pathname).toBe(expectedPath);
}

/**
 * Independent oracle for well-formedness: replaces each lone surrogate with
 * U+FFFD and keeps valid surrogate pairs.
 */
function wellFormed(text: string): string {
  return text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");
}

function isDotSegment(text: string): boolean {
  return text === "." || text === "..";
}

/** Splits a path into its segments and decodes each one. */
function decodedSegments(path: string): string[] {
  return path
    .split("/")
    .slice(1)
    .map((segment) => decodeURIComponent(segment));
}

beforeEach(() => {
  clearCache();
});

describe("request URL encoding properties", () => {
  it("Property 12: Request URLs encode names and versions", async () => {
    // Feature: graveyard-scan, Property 12: Request URLs encode names and versions
    // **Validates: Requirements 5.5**
    await fc.assert(
      fc.asyncProperty(arbName, arbVersion, arbName, arbName, async (name, version, owner, repo) => {
        clearCache();

        // --- npm packument and downloads ---------------------------------
        const npmRecorder = createRecorder();
        const npm = createNpmClient({ transport: npmRecorder.transport });
        const metadata = await npm.fetchNpmMetadata(name);
        const weekly = await npm.fetchWeeklyDownloads(name);

        if (isDotSegment(name)) {
          // A URL parser would collapse "." / ".." out of the path (even as
          // %2e), so no request is sent and the result is typed, not thrown.
          expect(npmRecorder.requests).toHaveLength(0);
          expect(metadata).toEqual({ status: "not_found" });
          expect(weekly).toEqual({ status: "not_found" });
        } else {
          expect(npmRecorder.requests).toHaveLength(2);
          const [packument, downloads] = npmRecorder.requests;
          expect(packument?.method).toBe("GET");
          expect(downloads?.method).toBe("GET");

          const encodedName = encodeURIComponent(wellFormed(name));
          expectUnchangedTarget(packument?.url ?? "", REGISTRY_ORIGIN, `/${encodedName}`);
          expectUnchangedTarget(
            downloads?.url ?? "",
            DOWNLOADS_ORIGIN,
            `/downloads/point/last-week/${encodedName}`,
          );
          // The name stays one path segment and decodes back to itself.
          expect(decodedSegments(`/${encodedName}`)).toEqual([wellFormed(name)]);
        }

        // The pure builders never throw and always encode dot segments.
        expect(() => packumentUrl(name)).not.toThrow();
        expect(() => downloadsUrl(name)).not.toThrow();
        if (name === "..") expect(packumentUrl(name)).toBe(`${REGISTRY_ORIGIN}/%2e%2e`);
        if (name === ".") expect(downloadsUrl(name)).toBe(`${DOWNLOADS_ORIGIN}/downloads/point/last-week/%2e`);

        // --- OSV: the name and version travel in the JSON body only -------
        clearCache();
        const osvRecorder = createRecorder();
        await fetchVulnerabilities(name, version, { transport: osvRecorder.transport });

        expect(osvRecorder.requests).toHaveLength(1);
        const osv = osvRecorder.requests[0];
        expect(osv?.method).toBe("POST");
        expect(osv?.url).toBe(OSV_QUERY_URL);
        const osvUrl = new URL(osv?.url ?? "");
        expect(osvUrl.origin).toBe("https://api.osv.dev");
        expect(osvUrl.pathname).toBe("/v1/query");
        expect(osvUrl.search).toBe("");
        expect(osvUrl.hash).toBe("");
        expect(JSON.parse(osv?.body ?? "null")).toEqual({
          version,
          package: { name, ecosystem: "npm" },
        });

        // --- GitHub: owner and repo are separate encoded segments ---------
        clearCache();
        const ghRecorder = createRecorder();
        const github = createGithubClient(undefined, {
          transport: ghRecorder.transport,
          cache: false,
        });
        const repoLookup = await github.lookupRepo({ owner, repo });
        const manifestResult = await github.fetchRootManifest({ owner, repo });

        if (isDotSegment(owner) || isDotSegment(repo)) {
          expect(ghRecorder.requests).toHaveLength(0);
          expect(repoLookup).toEqual({ status: "not_found" });
          expect(manifestResult).toEqual({ status: "not_found" });
        } else {
          expect(ghRecorder.requests).toHaveLength(2);
          const [lookup, manifest] = ghRecorder.requests;
          const wfOwner = wellFormed(owner);
          const wfRepo = wellFormed(repo);
          const repoPath = `/repos/${encodeURIComponent(wfOwner)}/${encodeURIComponent(wfRepo)}`;
          expectUnchangedTarget(lookup?.url ?? "", GITHUB_ORIGIN, repoPath);
          expectUnchangedTarget(
            manifest?.url ?? "",
            GITHUB_ORIGIN,
            `${repoPath}/contents/package.json`,
          );
          expect(decodedSegments(repoPath)).toEqual(["repos", wfOwner, wfRepo]);
          expect(decodedSegments(`${repoPath}/contents/package.json`)).toEqual([
            "repos",
            wfOwner,
            wfRepo,
            "contents",
            "package.json",
          ]);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
