import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadEnvLocal } from "./env-loader";

// Every test uses a fresh temp directory and its own env object, so the real
// `.env.local` and `process.env` are never read or changed.

const TOKEN = "ghp_unit_test_token_value";

describe("loadEnvLocal", () => {
  let dir: string;
  let stdoutSpy: ReturnType<typeof vi.spyOn>;
  let stderrSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "exhume-env-loader-"));
    stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  });

  function expectNoOutput(): void {
    expect(stdoutSpy).not.toHaveBeenCalled();
    expect(stderrSpy).not.toHaveBeenCalled();
  }

  it("loads variables from .env.local into the given env", () => {
    writeFileSync(
      path.join(dir, ".env.local"),
      `GITHUB_TOKEN=${TOKEN}\nOTHER="quoted value"\n`,
    );
    const env: Record<string, string | undefined> = {};

    loadEnvLocal(dir, env);

    expect(env.GITHUB_TOKEN).toBe(TOKEN);
    expect(env.OTHER).toBe("quoted value");
    expectNoOutput();
  });

  it("starts with no token when .env.local does not exist", () => {
    const env: Record<string, string | undefined> = {};

    expect(() => loadEnvLocal(dir, env)).not.toThrow();

    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(Object.keys(env)).toHaveLength(0);
    expectNoOutput();
  });

  it("starts with no token when the workspace root itself does not exist", () => {
    const env: Record<string, string | undefined> = {};

    expect(() => loadEnvLocal(path.join(dir, "missing", "nested"), env)).not.toThrow();

    expect(env.GITHUB_TOKEN).toBeUndefined();
    expectNoOutput();
  });

  it("ignores an unreadable .env.local (a directory in its place)", () => {
    mkdirSync(path.join(dir, ".env.local"));
    const env: Record<string, string | undefined> = { KEEP: "1" };

    expect(() => loadEnvLocal(dir, env)).not.toThrow();

    expect(env).toEqual({ KEEP: "1" });
    expectNoOutput();
  });

  it("keeps an already-set GITHUB_TOKEN and still adds absent variables", () => {
    writeFileSync(
      path.join(dir, ".env.local"),
      `GITHUB_TOKEN=${TOKEN}\nEXTRA=from-file\n`,
    );
    const env: Record<string, string | undefined> = { GITHUB_TOKEN: "already-set" };

    loadEnvLocal(dir, env);

    expect(env.GITHUB_TOKEN).toBe("already-set");
    expect(env.EXTRA).toBe("from-file");
    expectNoOutput();
  });

  it("keeps an already-set empty-string variable", () => {
    writeFileSync(path.join(dir, ".env.local"), `GITHUB_TOKEN=${TOKEN}\n`);
    const env: Record<string, string | undefined> = { GITHUB_TOKEN: "" };

    loadEnvLocal(dir, env);

    expect(env.GITHUB_TOKEN).toBe("");
    expectNoOutput();
  });

  it("does not touch process.env when given an explicit env", () => {
    const key = "EXHUME_ENV_LOADER_UNIT_TEST_KEY";
    writeFileSync(path.join(dir, ".env.local"), `${key}=value\n`);
    const env: Record<string, string | undefined> = {};

    loadEnvLocal(dir, env);

    expect(env[key]).toBe("value");
    expect(process.env[key]).toBeUndefined();
  });

  it("writes nothing to stdout or stderr, and never prints the token", () => {
    writeFileSync(path.join(dir, ".env.local"), `GITHUB_TOKEN=${TOKEN}\n`);

    loadEnvLocal(dir, {});
    loadEnvLocal(path.join(dir, "missing"), {});

    expect(stdoutSpy).not.toHaveBeenCalled();
    expect(stderrSpy).not.toHaveBeenCalled();
  });
});
