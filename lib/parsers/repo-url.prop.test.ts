import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { canonicalRepoUrl, validateRepoUrl } from "@/lib/parsers/repo-url";

const NUM_RUNS = 100;

const ALNUM = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
const REPO_CHARS = [...ALNUM, ".", "_", "-"];

const alnumString = (minLength: number, maxLength: number): fc.Arbitrary<string> =>
  fc.array(fc.constantFrom(...ALNUM), { minLength, maxLength }).map((chars) => chars.join(""));

/** Valid owner: 1 to 39 letters/digits, with single hyphens that neither start nor end the name. */
const validOwner: fc.Arbitrary<string> = fc.oneof(
  alnumString(1, 39),
  fc
    .array(alnumString(1, 8), { minLength: 1, maxLength: 4 })
    .map((parts) => parts.join("-")),
);

/**
 * Valid repo name: 1 to 100 characters of letters, digits, ".", "_", "-".
 * Excludes "." and "..", and any name still ending in ".git" after the optional
 * suffix is stripped (rejected by design).
 */
const validRepo: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...REPO_CHARS), { minLength: 1, maxLength: 100 })
  .map((chars) => chars.join(""))
  .filter((repo) => repo !== "." && repo !== ".." && !repo.endsWith(".git"));

describe("repo-url properties", () => {
  // Feature: graveyard-scan, Property 1: Well-formed GitHub URLs are accepted with the right owner and repo
  it("Property 1: Well-formed GitHub URLs are accepted with the right owner and repo", () => {
    // **Validates: Requirements 1.1**
    fc.assert(
      fc.property(
        validOwner,
        validRepo,
        fc.boolean(),
        fc.boolean(),
        (owner, repo, withGitSuffix, withTrailingSlash) => {
          const url = `https://github.com/${owner}/${repo}${withGitSuffix ? ".git" : ""}${
            withTrailingSlash ? "/" : ""
          }`;
          const result = validateRepoUrl(url);
          expect(result).toEqual({ ok: true, ref: { owner, repo } });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 2: Component rules decide acceptance
  it("Property 2: Component rules decide acceptance", () => {
    // **Validates: Requirements 1.2, 1.3, 1.4**

    /** Owner candidates: mostly valid, otherwise arbitrary strings that break one or more owner rules. */
    const rawOwner: fc.Arbitrary<string> = fc
      .array(fc.constantFrom(...ALNUM, "-", "-", "_", ".", "é"), { minLength: 0, maxLength: 45 })
      .map((chars) => chars.join(""));
    const ownerCandidate = fc.oneof(
      { weight: 3, arbitrary: validOwner },
      { weight: 2, arbitrary: rawOwner },
      { weight: 1, arbitrary: fc.constantFrom("-a", "a-", "a--b", "", "a_b", "é") },
      { weight: 1, arbitrary: fc.constantFrom("a", "A-b", "0") },
    );

    /** Repo candidates: mostly valid, otherwise strings that break one or more repo rules. */
    const rawRepo: fc.Arbitrary<string> = fc
      .array(fc.constantFrom(...REPO_CHARS, "!", "~", "+", "é"), { minLength: 0, maxLength: 105 })
      .map((chars) => chars.join(""))
      .filter((repo) => !repo.endsWith(".git"));
    const repoCandidate = fc.oneof(
      { weight: 3, arbitrary: validRepo },
      { weight: 2, arbitrary: rawRepo },
      { weight: 1, arbitrary: fc.constantFrom(".", "..", "", "...", "a.b", "_", "-") },
    );

    // Each disallowed component is absent most of the time, so accepted URLs stay common.
    const withDefault = (absent: string, present: string[]): fc.Arbitrary<string> =>
      fc.oneof(
        { weight: 6, arbitrary: fc.constant(absent) },
        { weight: 1, arbitrary: fc.constantFrom(...present) },
      );

    const schemeArb = withDefault("https", ["http", "ftp", "git", "ssh", "HTTPS"]);
    const hostArb = withDefault("github.com", [
      "gitlab.com",
      "www.github.com",
      "github.com.evil.com",
      "evilgithub.com",
      "localhost",
    ]);
    const credentialsArb = withDefault("", ["user@", "user:pw@", ":@"]);
    const portArb = withDefault("", [":443", ":8080", ":"]);
    const percentArb = withDefault("", ["%2e", "%41", "%"]);
    const extraArb = withDefault("", ["/tree/main", "/extra", "/a/b"]);
    const queryArb = withDefault("", ["?a=b", "?"]);
    const fragmentArb = withDefault("", ["#readme", "#"]);

    let accepted = 0;
    let rejected = 0;

    fc.assert(
      fc.property(
        fc.record({
          scheme: schemeArb,
          host: hostArb,
          credentials: credentialsArb,
          port: portArb,
          owner: ownerCandidate,
          repo: repoCandidate,
          percent: percentArb,
          gitSuffix: fc.boolean(),
          slash: fc.boolean(),
          extra: extraArb,
          query: queryArb,
          fragment: fragmentArb,
        }),
        (c) => {
          const url =
            `${c.scheme}://${c.credentials}${c.host}${c.port}/${c.owner}/${c.repo}${c.percent}` +
            `${c.gitSuffix ? ".git" : ""}${c.slash ? "/" : ""}${c.extra}${c.query}${c.fragment}`;
          // The overall length cap is a different rule (Requirement 1.5).
          fc.pre(url.length <= 200);

          const ownerOk = c.owner.length >= 1 && c.owner.length <= 39 && /^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(c.owner);
          const repoOk =
            c.repo.length >= 1 &&
            c.repo.length <= 100 &&
            /^[A-Za-z0-9._-]+$/.test(c.repo) &&
            c.repo !== "." &&
            c.repo !== "..";
          const componentsOk =
            c.scheme === "https" &&
            c.host === "github.com" &&
            c.credentials === "" &&
            c.port === "" &&
            c.percent === "" &&
            c.extra === "" &&
            c.query === "" &&
            c.fragment === "";
          const shouldAccept = ownerOk && repoOk && componentsOk;

          const result = validateRepoUrl(url);
          if (shouldAccept) {
            accepted += 1;
            expect(result).toEqual({ ok: true, ref: { owner: c.owner, repo: c.repo } });
          } else {
            rejected += 1;
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(typeof result.reason).toBe("string");
              expect(result.reason.trim().length).toBeGreaterThan(0);
            }
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );

    // Both outcomes were exercised, so the property is not vacuous.
    expect(accepted).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
  });

  // Feature: graveyard-scan, Property 3: Canonical round-trip
  it("Property 3: Canonical round-trip", () => {
    // **Validates: Requirements 1.7**
    fc.assert(
      fc.property(
        validOwner,
        validRepo,
        fc.boolean(),
        fc.boolean(),
        (owner, repo, withGitSuffix, withTrailingSlash) => {
          const url = `https://github.com/${owner}/${repo}${withGitSuffix ? ".git" : ""}${
            withTrailingSlash ? "/" : ""
          }`;
          const first = validateRepoUrl(url);
          expect(first.ok).toBe(true);
          if (!first.ok) return;

          const canonical = canonicalRepoUrl(first.ref);
          expect(canonical).toBe(`https://github.com/${first.ref.owner}/${first.ref.repo}`);

          const second = validateRepoUrl(canonical);
          expect(second).toEqual({ ok: true, ref: first.ref });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 4: Validator totality
  it("Property 4: Validator totality", () => {
    // **Validates: Requirements 1.6, 1.5**
    const expectWellFormedResult = (input: string): void => {
      const result = validateRepoUrl(input); // a throw here fails the property
      if (result.ok) {
        expect(typeof result.ref.owner).toBe("string");
        expect(typeof result.ref.repo).toBe("string");
      } else {
        expect(typeof result.reason).toBe("string");
        expect(result.reason.trim().length).toBeGreaterThan(0);
      }
    };

    // Arbitrary strings: any UTF-16 code unit (including lone surrogates and control
    // characters), grapheme-based Unicode, and URL-shaped noise.
    const arbitraryString = fc.oneof(
      fc.string({ unit: "binary", maxLength: 300 }),
      fc.string({ unit: "grapheme", maxLength: 300 }),
      fc
        .array(fc.constantFrom("https://", "github.com", "/", ".git", "@", ":", "?", "#", "%", "..", "a", "-"), {
          maxLength: 40,
        })
        .map((parts) => parts.join("")),
    );

    fc.assert(
      fc.property(arbitraryString, (input) => {
        expectWellFormedResult(input);
        if (input.length > 200) {
          expect(validateRepoUrl(input).ok).toBe(false);
        }
      }),
      { numRuns: NUM_RUNS },
    );

    // Inputs longer than 200 characters are rejected, including ones that start as a valid URL.
    const longInput = fc.oneof(
      fc.string({ unit: "binary", minLength: 201, maxLength: 400 }),
      fc
        .tuple(validOwner, validRepo, fc.string({ unit: "binary-ascii", minLength: 1, maxLength: 200 }))
        .map(([owner, repo, padding]) => `https://github.com/${owner}/${repo}${padding}`.padEnd(201, "/")),
    );

    fc.assert(
      fc.property(longInput, (input) => {
        fc.pre(input.length > 200);
        expectWellFormedResult(input);
        expect(validateRepoUrl(input).ok).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
