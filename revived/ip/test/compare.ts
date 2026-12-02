/**
 * Shared comparison helpers for the ip Differential_Tests and example tests.
 * Pure apart from calling the function it is given.
 */
import { isDeepStrictEqual } from "node:util";

/** The result of one call: the returned value or the thrown value. */
export type Outcome = { returned: unknown } | { threw: unknown };

/** Runs `call` and records what it returned or threw. */
export function captureOutcome(call: () => unknown): Outcome {
  try {
    return { returned: call() };
  } catch (error: unknown) {
    return { threw: error };
  }
}

function constructorOf(value: unknown): unknown {
  return typeof value === "object" && value !== null ? Object.getPrototypeOf(value)?.constructor : undefined;
}

function nameAndMessage(value: unknown): { name: unknown; message: unknown } {
  if (typeof value !== "object" || value === null) return { name: undefined, message: undefined };
  const record = value as { name?: unknown; message?: unknown };
  return { name: record.name, message: record.message };
}

/** Identical_Error: same name, same message and same constructor (non-objects: same value). */
export function isIdenticalError(a: unknown, b: unknown): boolean {
  const isObjectA = typeof a === "object" && a !== null;
  const isObjectB = typeof b === "object" && b !== null;
  if (!isObjectA || !isObjectB) return !isObjectA && !isObjectB && Object.is(a, b);
  const left = nameAndMessage(a);
  const right = nameAndMessage(b);
  return (
    Object.is(left.name, right.name) &&
    Object.is(left.message, right.message) &&
    constructorOf(a) === constructorOf(b)
  );
}

/** Two outcomes are equal when both returned deeply equal values or both threw Identical_Errors. */
export function outcomesEqual(a: Outcome, b: Outcome): boolean {
  if ("returned" in a && "returned" in b) return isDeepStrictEqual(a.returned, b.returned);
  if ("threw" in a && "threw" in b) return isIdenticalError(a.threw, b.threw);
  return false;
}

/** Outcomes of the predicate's view: a returned value, or a thrown error as (name, message). */
export function outcomesAgreeOnNameAndMessage(a: Outcome, b: Outcome): boolean {
  if ("returned" in a && "returned" in b) return isDeepStrictEqual(a.returned, b.returned);
  if ("threw" in a && "threw" in b) {
    const left = nameAndMessage(a.threw);
    const right = nameAndMessage(b.threw);
    return Object.is(left.name, right.name) && Object.is(left.message, right.message);
  }
  return false;
}

/** Human-readable outcome for failure messages. */
export function describeOutcome(outcome: Outcome): string {
  if ("returned" in outcome) return `returned ${safeStringify(outcome.returned)}`;
  const { name, message } = nameAndMessage(outcome.threw);
  return typeof outcome.threw === "object" && outcome.threw !== null
    ? `threw ${String(name)}: ${String(message)}`
    : `threw ${safeStringify(outcome.threw)}`;
}

function safeStringify(value: unknown): string {
  try {
    return typeof value === "string" ? JSON.stringify(value) : String(JSON.stringify(value) ?? String(value));
  } catch {
    return String(value);
  }
}

/** Message for a difference between the original and one revived entry. */
export function differenceMessage(
  entry: "CJS" | "ESM",
  input: string,
  original: Outcome,
  revived: Outcome,
): string {
  return `Difference on the ${entry} entry for input ${input}: original ${describeOutcome(original)}, revived ${describeOutcome(revived)}`;
}
