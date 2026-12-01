import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { extractGithubRepo } from "@/lib/parsers/npm-repository";
import { canonicalRepoUrl, validateRepoUrl } from "@/lib/parsers/repo-url";

const NUM_RUNS = 100;

const ALNUM = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
const REPO_CHARS = [...ALNUM, ".", "_", "-"];
const LOWER_ALNUM = [..."abcdefghijklmnopqrstuvwxyz0123456789"];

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
 * Excludes "." and "..", and names ending in ".git" (rejected by the validator by design).
 */
const validRepo: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...REPO_CHARS), { minLength: 1, maxLength: 100 })
  .map((chars) => chars.join(""))
  .filter((repo) => repo !== "." && repo !== ".." && !repo.endsWith(".git"));

/** Optional `#fragment` such as `#v1.0.0`, which the extractor ignores. */
const fragment: fc.Arbitrary<string> = fc.oneof(
  fc.constant(""),
  fc
    .array(fc.constantFrom(...ALNUM, ".", "-", "_"), { minLength: 0, maxLength: 12 })
    .map((chars) => `#${chars.join("")}`),
);

/** Builds the URL text for each supported GitHub form. */
const FORMS: ReadonlyArray<(path: string) => string> = [
  (path) => `https://github.com/${path}`,
  (path) => `git+https://github.com/${path}`,
  (path) => `git://github.com/${path}`,
  (path) => `git+ssh://git@github.com/${path}`,
  (path) => `ssh://git@github.com/${path}`,
  (path) => `git@github.com:${path}`,
  (path) => `github:${path}`,
  (path) => path,
];

const formIndex = fc.integer({ min: 0, max: FORMS.length - 1 });

/** Hosts that are not `github.com`, including look-alikes. */
const otherHost: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "gitlab.com",
    "bitbucket.org",
    "gist.github.com",
    "www.github.com",
    "github.com.evil.example",
    "notgithub.com",
    "githubxcom.example",
    "github.org",
    "example.com",
  ),
  fc
    .tuple(
      fc.array(fc.constantFrom(...LOWER_ALNUM), { minLength: 1, maxLength: 12 }),
      fc.constantFrom("com", "org", "net", "io", "dev"),
    )
    .map(([label, tld]) => `${label.join("")}.${tld}`)
    .filter((host) => host !== "github.com"),
);

/** Non-GitHub URL forms for a given host and path. */
const OTHER_FORMS: ReadonlyArray<(host: string, path: string) => string> = [
  (host, path) => `https://${host}/${path}`,
  (host, path) => `git+https://${host}/${path}`,
  (host, path) => `git://${host}/${path}`,
  (host, path) => `git+ssh://git@${host}/${path}`,
  (host, path) => `ssh://git@${host}/${path}`,
  (host, path) => `git@${host}:${path}`,
  (host, path) => `http://${host}/${path}`,
];

describe("npm-repository properties", () => {
  // Feature: graveyard-scan, Property 15: npm repository URL extraction
  it("Property 15: every supported GitHub form yields the owner and repo as string and { type, url }", () => {
    // **Validates: Requirements 7.5, 7.6**
    fc.assert(
      fc.property(
        validOwner,
        validRepo,
        formIndex,
        fc.boolean(),
        fc.boolean(),
        fragment,
        fc.constantFrom("git", "https", undefined),
        fc.boolean(),
        (owner, repo, index, withGitSuffix, withTrailingSlash, hash, type, asObject) => {
          const path = `${owner}/${repo}${withGitSuffix ? ".git" : ""}${
            withTrailingSlash ? "/" : ""
          }`;
          const text = `${(FORMS[index] as (path: string) => string)(path)}${hash}`;
          const field = asObject ? { type, url: text } : text;

          const ref = extractGithubRepo(field);

          // Shorthand `owner/repo` has no room for a trailing slash; only the
          // prefixed forms must accept it. Shorthand with a slash may be null.
          if (index === FORMS.length - 1 && withTrailingSlash) {
            if (ref !== null) {
              expect(ref).toEqual({ owner, repo });
            }
            return;
          }
          expect(ref).toEqual({ owner, repo });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 15: npm repository URL extraction
  it("Property 15: scheme and host case do not change the extracted owner and repo", () => {
    // **Validates: Requirements 7.5**
    fc.assert(
      fc.property(validOwner, validRepo, fc.boolean(), (owner, repo, upper) => {
        const prefix = upper ? "HTTPS://GITHUB.COM/" : "Git+Https://GitHub.com/";
        expect(extractGithubRepo(`${prefix}${owner}/${repo}.git`)).toEqual({ owner, repo });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 15: npm repository URL extraction
  it("Property 15: non-github.com hosts return null", () => {
    // **Validates: Requirements 7.6**
    fc.assert(
      fc.property(
        otherHost,
        validOwner,
        validRepo,
        fc.integer({ min: 0, max: OTHER_FORMS.length - 1 }),
        fc.boolean(),
        fc.boolean(),
        (host, owner, repo, index, withGitSuffix, asObject) => {
          const text = (OTHER_FORMS[index] as (host: string, path: string) => string)(
            host,
            `${owner}/${repo}${withGitSuffix ? ".git" : ""}`,
          );
          expect(extractGithubRepo(asObject ? { type: "git", url: text } : text)).toBeNull();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 15: npm repository URL extraction
  it("Property 15: other hosted shorthands such as gitlab:owner/repo return null", () => {
    // **Validates: Requirements 7.6**
    fc.assert(
      fc.property(
        fc.constantFrom("gitlab", "bitbucket", "gist", "npm", "file", "http", "ftp"),
        validOwner,
        validRepo,
        (scheme, owner, repo) => {
          expect(extractGithubRepo(`${scheme}:${owner}/${repo}`)).toBeNull();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 15: npm repository URL extraction
  it("Property 15: absent or non-string repository values return null", () => {
    // **Validates: Requirements 7.6**
    const absent = fc.oneof(
      fc.constant(undefined),
      fc.constant(null),
      fc.integer(),
      fc.boolean(),
      fc.array(fc.string(), { maxLength: 3 }),
      fc.constant({}),
      fc.record({ type: fc.string() }),
      fc.record({ url: fc.oneof(fc.integer(), fc.constant(null), fc.array(fc.string())) }),
      fc.constant(""),
      fc.stringMatching(/^\s*$/),
    );
    fc.assert(
      fc.property(absent, (value) => {
        expect(extractGithubRepo(value)).toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 15: npm repository URL extraction
  it("Property 15: extraction is total and any result passes the Repo_URL_Validator", () => {
    // **Validates: Requirements 7.5, 7.6**
    const mixedStrings = fc.oneof(
      fc.string({ maxLength: 300 }),
      fc.string({ unit: "binary", maxLength: 300 }),
      fc
        .tuple(
          fc.constantFrom(
            "https://github.com/",
            "git+https://github.com/",
            "git://github.com/",
            "git+ssh://git@github.com/",
            "git@github.com:",
            "github:",
            "",
          ),
          fc.string({ maxLength: 120 }),
        )
        .map(([prefix, rest]) => `${prefix}${rest}`),
    );
    const input: fc.Arbitrary<unknown> = fc.oneof(
      fc.anything(),
      fc.jsonValue(),
      mixedStrings,
      mixedStrings.map((url) => ({ type: "git", url })),
      fc.record({ url: fc.anything() }),
    );

    fc.assert(
      fc.property(input, (value) => {
        let ref: ReturnType<typeof extractGithubRepo> = null;
        expect(() => {
          ref = extractGithubRepo(value);
        }).not.toThrow();

        if (ref !== null) {
          const accepted = ref as { owner: string; repo: string };
          const validated = validateRepoUrl(canonicalRepoUrl(accepted));
          expect(validated).toEqual({ ok: true, ref: accepted });
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: graveyard-scan, Property 15: npm repository URL extraction
  it("Property 15: extraction does not throw when reading the field throws", () => {
    // **Validates: Requirements 7.6**
    fc.assert(
      fc.property(fc.string(), (message) => {
        const hostile = {
          get url(): string {
            throw new Error(message);
          },
        };
        expect(extractGithubRepo(hostile)).toBeNull();
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
