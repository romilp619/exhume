/**
 * Differential test helper template.
 *
 * The Witness copies this file verbatim into `revived/<folder>/test/report.ts`.
 * It must stay self-contained: it imports only `fast-check`, `vitest`, and
 * `node:fs`, and nothing from `lib/`, `app/`, or `components/`, because a
 * revived package cannot import from the Exhume repository.
 *
 * Each call to `differentialProperty` declares one vitest test that runs one
 * fast-check property. When the environment variable `RESURRECTION_RUN_REPORT`
 * holds a file path (the Certifier sets it), the test appends one JSON line
 * `{"name":...,"runs":...,"passed":...}` to that file, which `parseRunReport`
 * reads back into a Run_Report (Requirement 5.8).
 */
import { appendFileSync } from "node:fs";
import fc from "fast-check";
import { it } from "vitest";

/** Minimum number of fast-check runs per differential property (Requirement 5.9). */
export const MIN_DIFFERENTIAL_RUNS = 1000;

/** Environment variable naming the JSONL file the Certifier reads. */
export const RUN_REPORT_ENV = "RESURRECTION_RUN_REPORT";

/** Per-test timeout, generous so 1,000+ runs are not cut off by vitest's 5 s default. */
const TEST_TIMEOUT_MS = 120_000;

/** One line of the run report, as read by `parseRunReport`. */
export type RunReportLine = { name: string; runs: number; passed: boolean };

function appendReportLine(line: RunReportLine): void {
  const reportPath = process.env[RUN_REPORT_ENV];
  if (reportPath === undefined || reportPath === "") return;
  appendFileSync(reportPath, `${JSON.stringify(line)}\n`, "utf8");
}

/**
 * Declares one differential property as a vitest test.
 *
 * - Runs `numRuns` fast-check iterations (default and minimum 1,000). A lower
 *   or non-integer `numRuns` throws when the property is declared, so the test
 *   file fails to load instead of silently weakening the evidence.
 * - Counts predicate invocations up to and including the first failure.
 *   Shrinking calls after a failure and runs skipped by `fc.pre` are not counted.
 * - Appends `{name, runs, passed}` to the `RESURRECTION_RUN_REPORT` file when
 *   that variable is set, whether the property passed or failed.
 * - On failure, throws an error carrying fast-check's report (seed, path, and
 *   counterexample), so vitest marks the test failed and shows the input.
 */
export function differentialProperty<T>(
  name: string,
  arbitrary: fc.Arbitrary<T>,
  predicate: (t: T) => void,
  numRuns: number = MIN_DIFFERENTIAL_RUNS,
): void {
  if (!Number.isInteger(numRuns) || numRuns < MIN_DIFFERENTIAL_RUNS) {
    throw new Error(
      `differentialProperty "${name}": numRuns must be an integer of at least ${MIN_DIFFERENTIAL_RUNS}, got ${String(numRuns)}`,
    );
  }

  it(
    name,
    () => {
      let runs = 0;
      let failureSeen = false;

      const counted = (value: T): void => {
        if (failureSeen) {
          // Shrinking phase: run the predicate so fast-check can minimize the
          // counterexample, but do not count these calls as tested inputs.
          predicate(value);
          return;
        }
        try {
          predicate(value);
          runs += 1;
        } catch (error: unknown) {
          if (fc.PreconditionFailure.isFailure(error)) throw error;
          runs += 1;
          failureSeen = true;
          throw error;
        }
      };

      let passed = false;
      let failureMessage: string | null = null;
      let failureCause: unknown = undefined;
      try {
        const details = fc.check(fc.property(arbitrary, counted), { numRuns });
        if (details.failed) {
          failureMessage = fc.defaultReportMessage(details) ?? `Property "${name}" failed`;
          failureCause = details.errorInstance ?? undefined;
        } else {
          passed = true;
        }
      } catch (error: unknown) {
        failureMessage = `Property "${name}" could not run: ${error instanceof Error ? error.message : String(error)}`;
        failureCause = error;
      } finally {
        appendReportLine({ name, runs, passed });
      }

      if (!passed) {
        throw new Error(`Differential property "${name}" failed.\n${failureMessage ?? ""}`, {
          cause: failureCause,
        });
      }
    },
    TEST_TIMEOUT_MS,
  );
}
