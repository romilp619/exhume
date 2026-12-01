import { describe, expect, it } from "vitest";
import { canonicalRepoUrl, validateRepoUrl } from "./repo-url";

const PREFIX = "https://github.com/";

function expectRejected(input: string, reasonPattern: RegExp): void {
  const result = validateRepoUrl(input);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).toMatch(reasonPattern);
  }
}

describe("validateRepoUrl: accepted forms", () => {
  it("accepts a plain URL", () => {
    expect(validateRepoUrl("https://github.com/left-pad/left-pad")).toEqual({
      ok: true,
      ref: { owner: "left-pad", repo: "left-pad" },
    });
  });

  it.each([
    ["https://github.com/owner/repo.git", "a .git suffix"],
    ["https://github.com/owner/repo/", "a trailing slash"],
    ["https://github.com/owner/repo.git/", "a .git/ suffix"],
  ])("accepts %s (%s) and returns the bare repo name", (input) => {
    expect(validateRepoUrl(input)).toEqual({
      ok: true,
      ref: { owner: "owner", repo: "repo" },
    });
  });

  it("round-trips through canonicalRepoUrl", () => {
    const result = validateRepoUrl("https://github.com/owner/repo.git/");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(canonicalRepoUrl(result.ref)).toBe("https://github.com/owner/repo");
    }
  });
});

describe("validateRepoUrl: 200 vs 201 character boundary", () => {
  // The longest valid URL is far below 200 characters (owner 39 + repo 100),
  // so a 200-character input must fail on the repository name, not on length.
  const urlOfLength = (length: number): string =>
    `${PREFIX}a/${"r".repeat(length - PREFIX.length - 2)}`;

  it("builds inputs of exactly 200 and 201 characters", () => {
    expect(urlOfLength(200)).toHaveLength(200);
    expect(urlOfLength(201)).toHaveLength(201);
  });

  it("does not reject a 200-character input for its length", () => {
    const result = validateRepoUrl(urlOfLength(200));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).not.toMatch(/longer than 200/);
      expect(result.reason).toMatch(/repository name/);
    }
  });

  it("rejects a 201-character input for its length", () => {
    expectRejected(urlOfLength(201), /longer than 200 characters/);
  });

  it("applies the length check before any other check", () => {
    expectRejected(`http://example.com/${"x".repeat(200)}`, /longer than 200 characters/);
  });
});

describe("validateRepoUrl: .git suffix handling", () => {
  it("strips one .git before a trailing slash", () => {
    const result = validateRepoUrl("https://github.com/owner/repo.git/");
    expect(result).toEqual({ ok: true, ref: { owner: "owner", repo: "repo" } });
  });

  it("rejects a repo that still ends in .git after stripping", () => {
    expectRejected("https://github.com/owner/repo.git.git", /must not end in "\.git"/);
  });

  it("rejects a double trailing slash", () => {
    expect(validateRepoUrl("https://github.com/owner/repo//").ok).toBe(false);
  });

  it("rejects a bare .git repository name", () => {
    expect(validateRepoUrl("https://github.com/owner/.git").ok).toBe(false);
  });
});

describe("validateRepoUrl: disallowed components", () => {
  it("rejects a port", () => {
    expectRejected("https://github.com:443/owner/repo", /port/);
  });

  it("rejects credentials", () => {
    expectRejected("https://user@github.com/owner/repo", /credentials/);
    expectRejected("https://user:pass@github.com/owner/repo", /credentials/);
  });

  it("rejects credentials that disguise the real host", () => {
    expectRejected("https://github.com@evil.com/owner/repo", /credentials/);
  });

  it("rejects a query string", () => {
    expectRejected("https://github.com/owner/repo?tab=readme", /query/);
  });

  it("rejects a fragment", () => {
    expectRejected("https://github.com/owner/repo#readme", /fragment/);
  });

  it("rejects percent-encoded dots", () => {
    expectRejected("https://github.com/owner/%2e%2e", /percent-encoded/);
    expectRejected("https://github.com/owner/repo%2e", /percent-encoded/);
    expectRejected("https://github.com/%2E%2E/repo", /percent-encoded/);
  });

  it("rejects extra path segments such as /tree/main", () => {
    expectRejected("https://github.com/owner/repo/tree/main", /path segments/);
  });

  it("rejects path traversal", () => {
    expect(validateRepoUrl("https://github.com/owner/..").ok).toBe(false);
    expect(validateRepoUrl("https://github.com/../repo").ok).toBe(false);
    expect(validateRepoUrl("https://github.com/owner/../other").ok).toBe(false);
  });
});

describe("validateRepoUrl: scheme and host", () => {
  it("rejects http", () => {
    expectRejected("http://github.com/owner/repo", /https/);
  });

  it("rejects a missing scheme", () => {
    expectRejected("github.com/owner/repo", /https:\/\/github\.com\//);
  });

  it("rejects other hosts, including lookalikes and subdomains", () => {
    expectRejected("https://gitlab.com/owner/repo", /github\.com/);
    expectRejected("https://github.com.evil.com/owner/repo", /github\.com/);
    expectRejected("https://www.github.com/owner/repo", /github\.com/);
  });

  it("rejects an empty string and whitespace", () => {
    expectRejected("", /empty/);
    expectRejected("https://github.com/owner/repo ", /whitespace/);
    expectRejected("https://github.com/owner/re\npo", /whitespace/);
  });

  it("rejects missing owner or repo", () => {
    expect(validateRepoUrl("https://github.com").ok).toBe(false);
    expect(validateRepoUrl("https://github.com/").ok).toBe(false);
    expect(validateRepoUrl("https://github.com/owner").ok).toBe(false);
    expect(validateRepoUrl("https://github.com//repo").ok).toBe(false);
  });
});

describe("validateRepoUrl: owner and repo rules", () => {
  it("accepts a 39-character owner and rejects 40", () => {
    expect(validateRepoUrl(`${PREFIX}${"a".repeat(39)}/repo`).ok).toBe(true);
    expect(validateRepoUrl(`${PREFIX}${"a".repeat(40)}/repo`).ok).toBe(false);
  });

  it("accepts a 100-character repo and rejects 101", () => {
    expect(validateRepoUrl(`${PREFIX}owner/${"r".repeat(100)}`).ok).toBe(true);
    expect(validateRepoUrl(`${PREFIX}owner/${"r".repeat(101)}`).ok).toBe(false);
  });

  it("rejects owners with leading, trailing, or doubled hyphens", () => {
    expect(validateRepoUrl(`${PREFIX}-owner/repo`).ok).toBe(false);
    expect(validateRepoUrl(`${PREFIX}owner-/repo`).ok).toBe(false);
    expect(validateRepoUrl(`${PREFIX}ow--ner/repo`).ok).toBe(false);
    expect(validateRepoUrl(`${PREFIX}ow-ner/repo`).ok).toBe(true);
  });

  it("allows dots, underscores, and hyphens in repo names", () => {
    expect(validateRepoUrl(`${PREFIX}owner/my.repo_name-1`).ok).toBe(true);
  });

  it("rejects repo names that are . or ..", () => {
    expect(validateRepoUrl(`${PREFIX}owner/.`).ok).toBe(false);
    expect(validateRepoUrl(`${PREFIX}owner/..`).ok).toBe(false);
  });
});
