import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getGithubToken } from "./env";

describe("getGithubToken", () => {
  const original = process.env.GITHUB_TOKEN;

  beforeEach(() => {
    delete process.env.GITHUB_TOKEN;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (original === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = original;
  });

  it("returns undefined when the variable is unset", () => {
    expect(getGithubToken()).toBeUndefined();
  });

  it("returns undefined for an empty string", () => {
    process.env.GITHUB_TOKEN = "";
    expect(getGithubToken()).toBeUndefined();
  });

  it("returns undefined for a whitespace-only value", () => {
    process.env.GITHUB_TOKEN = "  \n";
    expect(getGithubToken()).toBeUndefined();
  });

  it("returns the token when set", () => {
    process.env.GITHUB_TOKEN = "ghp_exampletoken";
    expect(getGithubToken()).toBe("ghp_exampletoken");
  });

  it("trims surrounding whitespace", () => {
    process.env.GITHUB_TOKEN = " ghp_exampletoken\n";
    expect(getGithubToken()).toBe("ghp_exampletoken");
  });

  it("never writes the token to the console", () => {
    process.env.GITHUB_TOKEN = "ghp_secret_value";
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    getGithubToken();
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
