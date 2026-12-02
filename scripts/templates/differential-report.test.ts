// Unit tests for the differential test helper template (Requirement 5.8).
//
// `differentialProperty` declares vitest tests itself, and one fixture property
// fails on purpose, so the fixture runs in a child vitest process. The child is
// started as `node <vitest.mjs> run ...` with an argument list (no shell), which
// behaves the same on Windows and POSIX.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseRunReport } from "@/lib/revived/run-report";
import { MIN_DIFFERENTIAL_RUNS, RUN_REPORT_ENV, differentialProperty } from "./differential-report";

const fixturesDir = path.join(import.meta.dirname, "__fixtures__");
const fixtureConfig = path.join(fixturesDir, "vitest.fixture.config.ts");
const vitestCli = path.join(
  path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs",
);

const PASSING = "fixture passing property";
const FAILING = "fixture failing property";

/** Runs the fixture in a child vitest process and returns the report text and exit status. */
function runFixture(reportPath: string, extraArgs: string[] = []): { text: string; status: number | null } {
  // Copy the parent env (which carries NODE_ENV), then drop the parent's vitest
  // worker variables so the child starts as a fresh run.
  const env: NodeJS.ProcessEnv = { ...process.env, [RUN_REPORT_ENV]: reportPath };
  for (const key of Object.keys(env)) {
    if (key.startsWith("VITEST")) delete env[key];
  }

  const result = spawnSync(
    process.execPath,
    [vitestCli, "run", "--config", fixtureConfig, ...extraArgs],
    { cwd: fixturesDir, env, encoding: "utf8", timeout: 90_000 },
  );
  if (result.error) throw result.error;
  return { text: readFileSync(reportPath, "utf8"), status: result.status };
}

describe("differentialProperty run report", () => {
  let dir: string;
  let reportPath: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "exhume-run-report-"));
    reportPath = path.join(dir, "run-report.jsonl");
    writeFileSync(reportPath, "", "utf8");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("records a passing and a failing property that parseRunReport reads back", () => {
    const { text, status } = runFixture(reportPath);

    expect(status).not.toBe(0);
    expect(parseRunReport(text, status)).toEqual({
      properties: [
        { name: PASSING, runs: 1500, passed: true },
        { name: FAILING, runs: 10, passed: false },
      ],
      completed: false,
    });
  }, 120_000);

  it("gives a completed report when only the passing property runs", () => {
    const { text, status } = runFixture(reportPath, ["--testNamePattern", "passing"]);

    expect(status).toBe(0);
    expect(parseRunReport(text, status)).toEqual({
      properties: [{ name: PASSING, runs: 1500, passed: true }],
      completed: true,
    });
  }, 120_000);
});

describe("differentialProperty numRuns validation", () => {
  it("rejects fewer than the minimum runs when the property is declared", () => {
    expect(MIN_DIFFERENTIAL_RUNS).toBe(1000);
    expect(() => differentialProperty("too few", fc.integer(), () => {}, 999)).toThrow(
      /numRuns must be an integer of at least 1000, got 999/,
    );
  });

  it("rejects a non-integer run count", () => {
    expect(() => differentialProperty("fractional", fc.integer(), () => {}, 1000.5)).toThrow(
      /numRuns must be an integer of at least 1000/,
    );
  });
});
