import { describe, expect, it } from "vitest";
import { extractGithubRepo } from "@/lib/parsers/npm-repository";

const REF = { owner: "left-pad", repo: "left-pad" };

describe("extractGithubRepo", () => {
  it.each([
    "https://github.com/left-pad/left-pad",
    "https://github.com/left-pad/left-pad.git",
    "https://github.com/left-pad/left-pad/",
    "git+https://github.com/left-pad/left-pad.git",
    "git+https://github.com/left-pad/left-pad.git#v1.3.0",
    "git://github.com/left-pad/left-pad.git",
    "git+ssh://git@github.com/left-pad/left-pad.git",
    "git@github.com:left-pad/left-pad.git",
    "github:left-pad/left-pad",
    "left-pad/left-pad",
    "left-pad/left-pad.git",
  ])("accepts %s", (url) => {
    expect(extractGithubRepo(url)).toEqual(REF);
    expect(extractGithubRepo({ type: "git", url })).toEqual(REF);
  });

  it.each([
    undefined,
    null,
    42,
    [],
    {},
    { type: "git" },
    { url: 5 },
    "",
    "   ",
    "https://gitlab.com/a/b",
    "gitlab:a/b",
    "bitbucket:a/b",
    "https://github.com.evil.com/a/b",
    "https://user:pw@github.com/a/b",
    "https://github.com/a/b/tree/main",
    "https://github.com/a",
    "https://github.com/-a/b",
    "https://github.com/a/b%2e",
    "https://github.com/a/b?x=1",
    "a/b/c",
    "just-a-name",
    `https://github.com/a/${"x".repeat(300)}`,
  ])("returns null for %j", (value) => {
    expect(extractGithubRepo(value)).toBeNull();
  });
});
