/**
 * Differential_Tests for the revived querystring package.
 *
 * Feature: resurrection, Property 36: Revived querystring parse matches the original
 * Validates: Requirements 11.6, 5.2, 5.3, 5.4, 5.9
 *
 * `parse` and `decode` are the same function object in querystring@0.2.1 (`index.js:3`). Each
 * generated call is run against the original (through the Original_Alias `original-querystring`)
 * and against the revived CJS entry (`../dist/index.cjs`) and ESM entry (`../dist/index.js`), for
 * both `parse` and `decode`. Every mutable argument is rebuilt from a plain-data spec for each
 * call, so no call can affect another.
 *
 * Generated inputs: well-formed and malformed percent-encoding, delimiters (`sep`, `eq`) that are
 * strings, falsy values, numbers, regular expressions, arrays, objects and Symbols, `maxKeys`
 * values (0, negatives, NaN, Infinity, fractions, non-numbers), `options` that carry an ignored
 * `decodeURIComponent`, and non-string `qs` values.
 *
 * Outcomes are compared as: equal returned values (own keys in order, descriptors, prototype,
 * `Object.is` on primitives) or an Identical_Error (same name, message and constructor). No
 * Change_Predicate matches yet (`changedByDocumentedChange` is always false).
 */
import { createRequire } from "node:module";
import { inspect } from "node:util";
import fc from "fast-check";
import { expect, it } from "vitest";
import revivedEsmDefault, * as revivedEsm from "../dist/index.js";
import { matchesAnyChange } from "./change-predicates";
import { differentialProperty } from "./report";

type ParseFunction = (qs?: unknown, sep?: unknown, eq?: unknown, options?: unknown) => unknown;
type QuerystringLike = { parse: ParseFunction; decode: ParseFunction };
type FunctionName = "parse" | "decode";

const require = createRequire(import.meta.url);
const originalQs = require("original-querystring") as QuerystringLike;
const revivedCjs = require("../dist/index.cjs") as QuerystringLike;
const revivedEsmModule = revivedEsm as unknown as QuerystringLike;

const FUNCTION_NAMES: readonly FunctionName[] = ["parse", "decode"];
const REVIVED_ENTRIES: ReadonlyArray<readonly [string, QuerystringLike]> = [
  ["revived CJS", revivedCjs],
  ["revived ESM", revivedEsmModule],
];

// --- plain-data specs of argument values ----------------------------------------------------

type PrimitiveValue = undefined | null | boolean | number | string | bigint;

type ValueSpec =
  | { kind: "primitive"; value: PrimitiveValue }
  | { kind: "symbol"; description: string }
  | { kind: "array"; items: ValueSpec[] }
  | { kind: "object"; entries: Array<[string, ValueSpec]> }
  | { kind: "regexp"; source: string; flags: string }
  | { kind: "stringObject"; value: string }
  | { kind: "toStringObject"; text: string }
  | { kind: "function" };

type OptionsSpec =
  | { kind: "value"; value: ValueSpec }
  | {
      kind: "object";
      /** `undefined` means the property is absent. */
      maxKeys: ValueSpec | undefined;
      decodeFn: "absent" | "returns" | "throws" | "nonfunction";
    }
  | { kind: "flip"; first: ValueSpec; second: ValueSpec };

type CallSpec = {
  qs: ValueSpec;
  sep: ValueSpec;
  eq: ValueSpec;
  options: OptionsSpec;
  /** How many of the four arguments are passed (0 to 4). */
  argc: number;
};

type Counters = { decodeFnCalls: number; maxKeysReads: number };

function buildValue(spec: ValueSpec): unknown {
  switch (spec.kind) {
    case "primitive":
      return spec.value;
    case "symbol":
      return Symbol(spec.description);
    case "array":
      return spec.items.map(buildValue);
    case "object": {
      const result: Record<string, unknown> = {};
      for (const [key, value] of spec.entries) {
        Object.defineProperty(result, key, {
          value: buildValue(value),
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
      return result;
    }
    case "regexp":
      return new RegExp(spec.source, spec.flags);
    case "stringObject":
      return new String(spec.value);
    case "toStringObject": {
      const text = spec.text;
      return {
        toString(): string {
          return text;
        },
      };
    }
    case "function":
      return () => 1;
  }
}

function buildOptions(spec: OptionsSpec, counters: Counters): unknown {
  switch (spec.kind) {
    case "value":
      return buildValue(spec.value);
    case "object": {
      const options: Record<string, unknown> = {};
      if (spec.maxKeys !== undefined) options["maxKeys"] = buildValue(spec.maxKeys);
      if (spec.decodeFn === "returns") {
        options["decodeURIComponent"] = (): string => {
          counters.decodeFnCalls += 1;
          return "X";
        };
      } else if (spec.decodeFn === "throws") {
        options["decodeURIComponent"] = (): never => {
          counters.decodeFnCalls += 1;
          throw new Error("decodeURIComponent option must be ignored");
        };
      } else if (spec.decodeFn === "nonfunction") {
        options["decodeURIComponent"] = "not a function";
      }
      return options;
    }
    case "flip": {
      const { first, second } = spec;
      return {
        get maxKeys(): unknown {
          counters.maxKeysReads += 1;
          return buildValue(counters.maxKeysReads === 1 ? first : second);
        },
      };
    }
  }
}

function buildArgs(spec: CallSpec, counters: Counters): unknown[] {
  const all = [
    buildValue(spec.qs),
    buildValue(spec.sep),
    buildValue(spec.eq),
    buildOptions(spec.options, counters),
  ];
  return all.slice(0, spec.argc);
}

// --- outcomes and comparison ----------------------------------------------------------------

type Outcome =
  | { tag: "returned"; value: unknown; counters: Counters }
  | { tag: "threw"; error: unknown; counters: Counters };

function runCase(spec: CallSpec, fnName: FunctionName, implementation: QuerystringLike): Outcome {
  const counters: Counters = { decodeFnCalls: 0, maxKeysReads: 0 };
  const args = buildArgs(spec, counters);
  const fn = implementation[fnName];
  try {
    const value = fn(...args);
    return { tag: "returned", value, counters };
  } catch (error: unknown) {
    return { tag: "threw", error, counters };
  }
}

function isObjectLike(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function sameValueDeep(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!isObjectLike(a) || !isObjectLike(b)) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Reflect.ownKeys(a);
  const keysB = Reflect.ownKeys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    if (keysA[i] !== keysB[i]) return false;
  }
  for (const key of keysA) {
    const descA = Object.getOwnPropertyDescriptor(a, key);
    const descB = Object.getOwnPropertyDescriptor(b, key);
    if (descA === undefined || descB === undefined) return false;
    if (
      descA.enumerable !== descB.enumerable ||
      descA.writable !== descB.writable ||
      descA.configurable !== descB.configurable ||
      descA.get !== descB.get ||
      descA.set !== descB.set
    ) {
      return false;
    }
    if (!sameValueDeep(descA.value, descB.value)) return false;
  }
  return true;
}

/** Identical_Error: both threw values with the same name, message and constructor. */
function identicalError(a: unknown, b: unknown): boolean {
  if (!isObjectLike(a) || !isObjectLike(b)) return Object.is(a, b);
  const errA = a as { name?: unknown; message?: unknown; constructor?: unknown };
  const errB = b as { name?: unknown; message?: unknown; constructor?: unknown };
  return (
    Object.is(errA.name, errB.name) &&
    Object.is(errA.message, errB.message) &&
    errA.constructor === errB.constructor
  );
}

function sameOutcome(expected: Outcome, actual: Outcome): boolean {
  if (
    expected.counters.decodeFnCalls !== actual.counters.decodeFnCalls ||
    expected.counters.maxKeysReads !== actual.counters.maxKeysReads
  ) {
    return false;
  }
  if (expected.tag === "returned" && actual.tag === "returned") {
    return sameValueDeep(expected.value, actual.value);
  }
  if (expected.tag === "threw" && actual.tag === "threw") {
    return identicalError(expected.error, actual.error);
  }
  return false;
}

function describeOutcome(outcome: Outcome): string {
  const observed = `observed=${JSON.stringify(outcome.counters)}`;
  if (outcome.tag === "returned") {
    const proto = isObjectLike(outcome.value)
      ? Object.getPrototypeOf(outcome.value) === Object.prototype
        ? "Object.prototype"
        : "other prototype"
      : "n/a";
    return `returned ${inspect(outcome.value, { depth: 6, breakLength: Infinity })} (prototype: ${proto}; ${observed})`;
  }
  const error = outcome.error;
  if (isObjectLike(error)) {
    const { name, message, constructor } = error as {
      name?: unknown;
      message?: unknown;
      constructor?: { name?: unknown };
    };
    return `threw ${String(constructor?.name)} {name: ${inspect(name)}, message: ${inspect(message)}} (${observed})`;
  }
  return `threw ${inspect(error)} (${observed})`;
}

function checkCase(spec: CallSpec): void {
  for (const fnName of FUNCTION_NAMES) {
    const probe: Counters = { decodeFnCalls: 0, maxKeysReads: 0 };
    if (matchesAnyChange(fnName, buildArgs(spec, probe))) {
      // No reference output is defined for any Behavior_Change class yet.
      throw new Error(
        `A Change_Predicate matched ${fnName}(${fc.stringify(spec)}) but no reference output is wired in this test`,
      );
    }
    const expected = runCase(spec, fnName, originalQs);
    for (const [entryName, implementation] of REVIVED_ENTRIES) {
      const actual = runCase(spec, fnName, implementation);
      if (!sameOutcome(expected, actual)) {
        throw new Error(
          `${entryName} ${fnName} differs from the original.\n` +
            `input: ${fc.stringify(spec)}\n` +
            `original: ${describeOutcome(expected)}\n` +
            `${entryName}: ${describeOutcome(actual)}`,
        );
      }
    }
  }
}

// --- generators -----------------------------------------------------------------------------

const prim = (value: PrimitiveValue): ValueSpec => ({ kind: "primitive", value });

const numberArb: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(
    NaN,
    -0,
    0,
    Infinity,
    -Infinity,
    1,
    -1,
    2,
    3,
    0.5,
    1.5,
    999,
    1000,
    1001,
    1000.9,
    Number.MAX_SAFE_INTEGER,
    Number.MIN_VALUE,
  ),
  fc.integer({ min: -5, max: 1205 }),
  fc.double(),
);

const numberSpecArb: fc.Arbitrary<ValueSpec> = numberArb.map(prim);

const VALID_ESCAPES = [
  "%41",
  "%61",
  "%20",
  "%2B",
  "%2b",
  "%3D",
  "%26",
  "%3B",
  "%25",
  "%C3%A9",
  "%E2%82%AC",
  "%F0%9F%98%80",
  "%00",
  "%7F",
  "%F4%8F%BF%BF",
  "%5F%5Fproto%5F%5F",
];
const MALFORMED_ESCAPES = [
  "%",
  "%zz",
  "%4",
  "%E0%A4%A",
  "%FF",
  "%C0%80",
  "%ED%A0%80",
  "%u0041",
  "%%",
  "%G1",
  "%F4%90%80%80",
  "%C3",
  "%E0%80%80",
];
const STRUCTURE = ["&", "=", ";", ":", "+", " ", "?", "#", "/", ".", "[", "]", "&&", "==", "=>", "::", "%3D1"];
const NAMES = [
  "a",
  "b",
  "c",
  "0",
  "1",
  "2",
  "10",
  "x",
  "k",
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "hasOwnProperty",
  "valueOf",
  "__defineGetter__",
  "",
  "é",
  "😀",
  "\uD800",
  "\u0000",
];

/** Any token, including malformed percent-escapes at a low weight. */
const tokenArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(...NAMES) },
  { weight: 4, arbitrary: fc.constantFrom(...VALID_ESCAPES) },
  { weight: 1, arbitrary: fc.constantFrom(...MALFORMED_ESCAPES) },
  { weight: 8, arbitrary: fc.constantFrom(...STRUCTURE) },
  { weight: 2, arbitrary: fc.string({ maxLength: 4 }) },
  { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 4 }) },
);

/** Free-form query strings made of tokens. */
const tokenQsArb: fc.Arbitrary<string> = fc
  .array(tokenArb, { maxLength: 20 })
  .map((tokens) => tokens.join(""));

/** Key or value text that is mostly well formed. */
const textPieceArb: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      { weight: 8, arbitrary: fc.constantFrom(...NAMES) },
      { weight: 5, arbitrary: fc.constantFrom(...VALID_ESCAPES) },
      { weight: 2, arbitrary: fc.constant("+") },
      { weight: 1, arbitrary: fc.constantFrom(...MALFORMED_ESCAPES) },
    ),
    { maxLength: 3 },
  )
  .map((parts) => parts.join(""));

/** `key=value` pairs joined by `sepText`. A null value means no `eq` in the segment. */
function pairsQs(
  pairs: ReadonlyArray<readonly [string, string | null]>,
  sepText: string,
  eqText: string,
): string {
  return pairs.map(([k, v]) => (v === null ? k : `${k}${eqText}${v}`)).join(sepText);
}

const pairsArb: fc.Arbitrary<Array<[string, string | null]>> = fc.array(
  fc.tuple(textPieceArb, fc.option(textPieceArb, { nil: null })),
  { maxLength: 8 },
);

const SEP_TEXTS = ["&", ";", "&&", "+", ":", "%26", "a", "1", "__proto__", "=", ","] as const;
const EQ_TEXTS = ["=", ":", "=>", "::", "%3D", "+", " ", "a", "1", ";"] as const;

const stringQsArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: tokenQsArb },
  {
    weight: 4,
    arbitrary: fc.tuple(pairsArb).map(([pairs]) => pairsQs(pairs, "&", "=")),
  },
  { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 30 }) },
  { weight: 1, arbitrary: fc.string({ unit: "grapheme", maxLength: 12 }) },
);

const regexpSpecArb: fc.Arbitrary<ValueSpec> = fc
  .constantFrom(
    { source: ";", flags: "" },
    { source: "&", flags: "g" },
    { source: "[&;]", flags: "" },
    { source: "(&)", flags: "" },
    { source: "=", flags: "" },
    { source: "", flags: "" },
    { source: "\\+", flags: "" },
    { source: "%", flags: "y" },
    { source: "a|b", flags: "i" },
  )
  .map((r): ValueSpec => ({ kind: "regexp", source: r.source, flags: r.flags }));

const primitiveSpecArb: fc.Arbitrary<ValueSpec> = fc.oneof(
  fc.constantFrom<PrimitiveValue>(undefined, null, true, false, "", "x", "&", "=", ";"),
  numberArb,
  fc.bigInt({ min: -3n, max: 3n }),
  fc.string({ maxLength: 4 }),
).map(prim);

const symbolSpecArb: fc.Arbitrary<ValueSpec> = fc
  .constantFrom("", "s", "split")
  .map((description): ValueSpec => ({ kind: "symbol", description }));

const stringArraySpecArb: fc.Arbitrary<ValueSpec> = fc
  .array(
    fc.oneof(
      fc.constantFrom(";", "&", "=", "a=1", "k=v&b=2", "").map(prim),
      numberSpecArb,
      fc.constantFrom<PrimitiveValue>(undefined, null).map(prim),
    ),
    { maxLength: 3 },
  )
  .map((items): ValueSpec => ({ kind: "array", items }));

const objectSpecArb: fc.Arbitrary<ValueSpec> = fc
  .array(
    fc.tuple(fc.constantFrom("a", "maxKeys", "toString", "0", "decodeURIComponent"), primitiveSpecArb),
    { maxLength: 3 },
  )
  .map((entries): ValueSpec => ({ kind: "object", entries }));

const stringObjectSpecArb: fc.Arbitrary<ValueSpec> = stringQsArb.map(
  (value): ValueSpec => ({ kind: "stringObject", value }),
);

const toStringObjectSpecArb: fc.Arbitrary<ValueSpec> = fc
  .constantFrom(";", "&", "=", ":", "1", "", "%26", "a")
  .map((text): ValueSpec => ({ kind: "toStringObject", text }));

const functionSpecArb: fc.Arbitrary<ValueSpec> = fc.constant<ValueSpec>({ kind: "function" });

/** Values of any type, for the arguments that the original treats as opaque. */
const oddValueArb: fc.Arbitrary<ValueSpec> = fc.oneof(
  { weight: 5, arbitrary: primitiveSpecArb },
  { weight: 1, arbitrary: symbolSpecArb },
  { weight: 2, arbitrary: stringArraySpecArb },
  { weight: 2, arbitrary: objectSpecArb },
  { weight: 1, arbitrary: stringObjectSpecArb },
  { weight: 1, arbitrary: functionSpecArb },
  { weight: 2, arbitrary: regexpSpecArb },
  { weight: 1, arbitrary: toStringObjectSpecArb },
);

/** `qs`: mostly strings, sometimes any other value (which returns `{}`). */
const qsSpecArb: fc.Arbitrary<ValueSpec> = fc.oneof(
  { weight: 8, arbitrary: stringQsArb.map(prim) },
  { weight: 2, arbitrary: oddValueArb },
);

/** `sep` and `eq`: strings, falsy values, and any other type that split/indexOf accept. */
function delimiterSpecArb(texts: readonly string[]): fc.Arbitrary<ValueSpec> {
  return fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom(...texts, "").map(prim) },
    { weight: 2, arbitrary: fc.string({ maxLength: 3 }).map(prim) },
    { weight: 3, arbitrary: fc.constantFrom<PrimitiveValue>(undefined, null, 0, false, "", true, 1, NaN).map(prim) },
    { weight: 3, arbitrary: oddValueArb },
  );
}

const maxKeysSpecArb: fc.Arbitrary<ValueSpec> = fc.oneof(
  { weight: 8, arbitrary: numberSpecArb },
  { weight: 2, arbitrary: oddValueArb },
);

const optionsObjectArb: fc.Arbitrary<OptionsSpec> = fc.record({
  kind: fc.constant("object" as const),
  maxKeys: fc.option(maxKeysSpecArb, { nil: undefined }),
  decodeFn: fc.constantFrom("absent", "returns", "throws", "nonfunction"),
});

const optionsSpecArb: fc.Arbitrary<OptionsSpec> = fc.oneof(
  { weight: 3, arbitrary: oddValueArb.map((value): OptionsSpec => ({ kind: "value", value })) },
  { weight: 8, arbitrary: optionsObjectArb },
  {
    weight: 1,
    arbitrary: fc
      .tuple(maxKeysSpecArb, maxKeysSpecArb)
      .map(([first, second]): OptionsSpec => ({ kind: "flip", first, second })),
  },
);

const argcArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 8, arbitrary: fc.constant(4) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 3 }) },
);

/** Family 1: free-form `qs` with arbitrary `sep`, `eq` and `options`. */
const generalCaseArb: fc.Arbitrary<CallSpec> = fc.record({
  qs: qsSpecArb,
  sep: delimiterSpecArb(SEP_TEXTS),
  eq: delimiterSpecArb(EQ_TEXTS),
  options: optionsSpecArb,
  argc: argcArb,
});

/** Family 2: `qs` built with the same `sep` and `eq` text that is passed, so splits take effect. */
const delimitedCaseArb: fc.Arbitrary<CallSpec> = fc
  .tuple(
    pairsArb,
    fc.constantFrom(...SEP_TEXTS),
    fc.constantFrom(...EQ_TEXTS),
    optionsSpecArb,
    fc.boolean(),
    fc.boolean(),
  )
  .map(([pairs, sepText, eqText, options, defaultSep, defaultEq]): CallSpec => ({
    qs: prim(pairsQs(pairs, sepText, eqText)),
    sep: prim(defaultSep && sepText === "&" ? undefined : sepText),
    eq: prim(defaultEq && eqText === "=" ? undefined : eqText),
    options,
    argc: 4,
  }));

/** Family 3: many pairs around the 1000 pair default, with generated `maxKeys`. */
const bulkCaseArb: fc.Arbitrary<CallSpec> = fc
  .tuple(
    fc.oneof(fc.constantFrom(0, 1, 2, 3, 999, 1000, 1001, 1002), fc.integer({ min: 0, max: 1205 })),
    fc.boolean(),
    fc.oneof(
      { weight: 6, arbitrary: optionsObjectArb },
      { weight: 1, arbitrary: fc.constant<OptionsSpec>({ kind: "value", value: prim(undefined) }) },
    ),
  )
  .map(([count, repeatKeys, options]): CallSpec => {
    const pieces: string[] = [];
    for (let i = 0; i < count; i += 1) pieces.push(repeatKeys ? `k${i % 7}=${i}` : `k${i}=${i}`);
    return { qs: prim(pieces.join("&")), sep: prim(undefined), eq: prim(undefined), options, argc: 4 };
  });

const callSpecArb: fc.Arbitrary<CallSpec> = fc.oneof(
  { weight: 6, arbitrary: generalCaseArb },
  { weight: 4, arbitrary: delimitedCaseArb },
  { weight: 1, arbitrary: bulkCaseArb },
);

// --- property -------------------------------------------------------------------------------

// Feature: resurrection, Property 36: Revived querystring parse matches the original
// Validates: Requirements 11.6, 5.2, 5.3, 5.4, 5.9
differentialProperty(
  "querystring parse/decode: revived CJS and ESM entries match the original (value, key order, prototype, or Identical_Error)",
  callSpecArb,
  checkCase,
  2000,
);

// ==============================================================================================
// stringify / encode
//
// Feature: resurrection, Property 37: Revived querystring stringify matches the original
// Validates: Requirements 11.7, 5.2, 5.4, 5.9
//
// `stringify` and `encode` are the same function object in querystring@0.2.1 (`index.js:4`). Each
// generated call runs against the original (Original_Alias `original-querystring`) and against the
// revived CJS and ESM entries, for both names. Every argument is rebuilt from a plain-data spec per
// call. Besides the returned string or thrown error, each run records an event log (getter reads,
// `toString` calls, proxy traps, in order), so the number and order of host-visible reads must
// match too.
// ==============================================================================================

type EncodeFunction = (obj?: unknown, sep?: unknown, eq?: unknown, name?: unknown) => unknown;
type EncodeLike = { stringify: EncodeFunction; encode: EncodeFunction };
type EncodeName = "stringify" | "encode";

const originalEnc = originalQs as unknown as EncodeLike;
const ENCODE_NAMES: readonly EncodeName[] = ["stringify", "encode"];
const ENCODE_ENTRIES: ReadonlyArray<readonly [string, EncodeLike]> = [
  ["revived CJS", revivedCjs as unknown as EncodeLike],
  ["revived ESM", revivedEsmModule as unknown as EncodeLike],
];

type EValue =
  | { kind: "prim"; value: PrimitiveValue }
  | { kind: "symbol"; description: string }
  | { kind: "function" }
  | { kind: "date"; time: number }
  | { kind: "stringObject"; value: string }
  | { kind: "numberObject"; value: number }
  | { kind: "booleanObject"; value: boolean }
  | { kind: "toStringObject"; text: string | null } // null: toString throws
  | { kind: "array"; items: Array<EValue | "hole"> }
  | { kind: "object"; entries: EEntry[] };

type EntryMode = "data" | "getter" | "throwingGetter" | "flipGetter" | "nonEnumerable" | "symbolKey";

type EEntry = { key: string; mode: EntryMode; value: EValue; second: EValue };

type ETop =
  | { kind: "value"; value: EValue }
  | { kind: "nullProto"; entries: EEntry[] }
  | { kind: "inherited"; own: EEntry[]; inherited: EEntry[] }
  | { kind: "proxy"; entries: EEntry[]; trap: "none" | "log" | "throwOwnKeys" }
  | { kind: "buffer"; bytes: number[] }
  | { kind: "map" }
  | { kind: "setWithProps"; entries: EEntry[] };

type EncodeCallSpec = {
  obj: ETop;
  sep: EValue;
  eq: EValue;
  name: EValue;
  /** How many of the four arguments are passed (0 to 4). */
  argc: number;
};

type EncodeEvents = string[];

function buildEValue(spec: EValue, events: EncodeEvents): unknown {
  switch (spec.kind) {
    case "prim":
      return spec.value;
    case "symbol":
      return Symbol(spec.description);
    case "function":
      return () => 1;
    case "date":
      return new Date(spec.time);
    case "stringObject":
      return new String(spec.value);
    case "numberObject":
      return new Number(spec.value);
    case "booleanObject":
      return new Boolean(spec.value);
    case "toStringObject": {
      const text = spec.text;
      return {
        toString(): string {
          events.push("toString");
          if (text === null) throw new RangeError("toString threw");
          return text;
        },
      };
    }
    case "array": {
      const result: unknown[] = new Array<unknown>(spec.items.length);
      spec.items.forEach((item, index) => {
        if (item !== "hole") result[index] = buildEValue(item, events);
      });
      return result;
    }
    case "object":
      return buildEntries({}, spec.entries, events);
  }
}

function buildEntries<T extends object>(target: T, entries: readonly EEntry[], events: EncodeEvents): T {
  for (const entry of entries) {
    const { key, mode } = entry;
    switch (mode) {
      case "data":
        Object.defineProperty(target, key, {
          value: buildEValue(entry.value, events),
          writable: true,
          enumerable: true,
          configurable: true,
        });
        break;
      case "nonEnumerable":
        Object.defineProperty(target, key, {
          value: buildEValue(entry.value, events),
          writable: true,
          enumerable: false,
          configurable: true,
        });
        break;
      case "symbolKey":
        Object.defineProperty(target, Symbol(key), {
          value: buildEValue(entry.value, events),
          writable: true,
          enumerable: true,
          configurable: true,
        });
        break;
      case "getter":
        Object.defineProperty(target, key, {
          get(): unknown {
            events.push(`get:${key}`);
            return buildEValue(entry.value, events);
          },
          enumerable: true,
          configurable: true,
        });
        break;
      case "throwingGetter":
        Object.defineProperty(target, key, {
          get(): never {
            events.push(`get:${key}`);
            throw new SyntaxError("getter threw");
          },
          enumerable: true,
          configurable: true,
        });
        break;
      case "flipGetter": {
        let reads = 0;
        Object.defineProperty(target, key, {
          get(): unknown {
            reads += 1;
            events.push(`get:${key}#${reads}`);
            return buildEValue(reads === 1 ? entry.value : entry.second, events);
          },
          enumerable: true,
          configurable: true,
        });
        break;
      }
    }
  }
  return target;
}

function buildETop(spec: ETop, events: EncodeEvents): unknown {
  switch (spec.kind) {
    case "value":
      return buildEValue(spec.value, events);
    case "nullProto":
      return buildEntries(Object.create(null) as object, spec.entries, events);
    case "inherited": {
      const proto = buildEntries({}, spec.inherited, events);
      return buildEntries(Object.create(proto) as object, spec.own, events);
    }
    case "proxy": {
      const target = buildEntries({}, spec.entries, events);
      if (spec.trap === "none") return new Proxy(target, {});
      if (spec.trap === "throwOwnKeys") {
        return new Proxy(target, {
          ownKeys(): never {
            events.push("ownKeys");
            throw new EvalError("ownKeys trap threw");
          },
        });
      }
      return new Proxy(target, {
        ownKeys(t): ArrayLike<string | symbol> {
          events.push("ownKeys");
          return Reflect.ownKeys(t);
        },
        getOwnPropertyDescriptor(t, key): PropertyDescriptor | undefined {
          events.push(`gopd:${String(key)}`);
          return Reflect.getOwnPropertyDescriptor(t, key);
        },
        get(t, key, receiver): unknown {
          events.push(`proxyget:${String(key)}`);
          return Reflect.get(t, key, receiver) as unknown;
        },
      });
    }
    case "buffer":
      return Buffer.from(spec.bytes);
    case "map":
      return new Map([["a", 1]]);
    case "setWithProps":
      return buildEntries(new Set([1]), spec.entries, events);
  }
}

type EncodeOutcome =
  | { tag: "returned"; value: unknown; events: EncodeEvents }
  | { tag: "threw"; error: unknown; events: EncodeEvents };

function buildEncodeArgs(spec: EncodeCallSpec, events: EncodeEvents): unknown[] {
  const all = [
    buildETop(spec.obj, events),
    buildEValue(spec.sep, events),
    buildEValue(spec.eq, events),
    buildEValue(spec.name, events),
  ];
  return all.slice(0, spec.argc);
}

function runEncodeCase(spec: EncodeCallSpec, fnName: EncodeName, implementation: EncodeLike): EncodeOutcome {
  const events: EncodeEvents = [];
  const args = buildEncodeArgs(spec, events);
  const fn = implementation[fnName];
  try {
    const value = fn(...args);
    return { tag: "returned", value, events };
  } catch (error: unknown) {
    return { tag: "threw", error, events };
  }
}

function sameEncodeOutcome(expected: EncodeOutcome, actual: EncodeOutcome): boolean {
  if (
    expected.events.length !== actual.events.length ||
    expected.events.some((event, index) => event !== actual.events[index])
  ) {
    return false;
  }
  if (expected.tag === "returned" && actual.tag === "returned") {
    return sameValueDeep(expected.value, actual.value);
  }
  if (expected.tag === "threw" && actual.tag === "threw") {
    return identicalError(expected.error, actual.error);
  }
  return false;
}

function describeEncodeOutcome(outcome: EncodeOutcome): string {
  const events = `events=${JSON.stringify(outcome.events)}`;
  if (outcome.tag === "returned") {
    return `returned ${inspect(outcome.value, { depth: 4, breakLength: Infinity })} (${events})`;
  }
  const error = outcome.error;
  if (isObjectLike(error)) {
    const { name, message, constructor } = error as {
      name?: unknown;
      message?: unknown;
      constructor?: { name?: unknown };
    };
    return `threw ${String(constructor?.name)} {name: ${inspect(name)}, message: ${inspect(message)}} (${events})`;
  }
  return `threw ${inspect(error)} (${events})`;
}

function checkEncodeCase(spec: EncodeCallSpec): void {
  for (const fnName of ENCODE_NAMES) {
    if (matchesAnyChange(fnName, buildEncodeArgs(spec, []))) {
      throw new Error(
        `A Change_Predicate matched ${fnName}(${fc.stringify(spec)}) but no reference output is wired in this test`,
      );
    }
    const expected = runEncodeCase(spec, fnName, originalEnc);
    for (const [entryName, implementation] of ENCODE_ENTRIES) {
      const actual = runEncodeCase(spec, fnName, implementation);
      if (!sameEncodeOutcome(expected, actual)) {
        throw new Error(
          `${entryName} ${fnName} differs from the original.\n` +
            `input: ${fc.stringify(spec)}\n` +
            `original: ${describeEncodeOutcome(expected)}\n` +
            `${entryName}: ${describeEncodeOutcome(actual)}`,
        );
      }
    }
  }
}

// --- stringify generators -------------------------------------------------------------------

const eprim = (value: PrimitiveValue): EValue => ({ kind: "prim", value });

const SPECIAL_TEXTS = [
  "",
  " ",
  "abc",
  "a b",
  "!'()*~-_.",
  "é😀 &=+/?#%",
  "a b&c=d",
  "%41",
  "%",
  "\n\t",
  "\u0000",
  "ÿ",
  "\uFFFF",
  "\uD83D\uDE00",
];
const LONE_SURROGATES = ["\uD800", "\uDBFF", "\uDC00", "\uDFFF", "a\uD800", "\uD800b", "\uDC00\uD800", "x\uD83D"];

/** Strings: mostly well formed, with lone surrogates (URIError) and special characters. */
const encodeStringArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(...NAMES, ...SPECIAL_TEXTS) },
  { weight: 2, arbitrary: fc.constantFrom(...LONE_SURROGATES) },
  { weight: 2, arbitrary: fc.string({ maxLength: 6 }) },
  { weight: 2, arbitrary: fc.string({ unit: "grapheme", maxLength: 6 }) },
  { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 6 }) },
  { weight: 1, arbitrary: fc.array(tokenArb, { maxLength: 6 }).map((tokens) => tokens.join("")) },
);

const encodeLeafArb: fc.Arbitrary<EValue> = fc.oneof(
  { weight: 8, arbitrary: encodeStringArb.map(eprim) },
  { weight: 6, arbitrary: numberArb.map(eprim) },
  { weight: 2, arbitrary: fc.boolean().map(eprim) },
  { weight: 2, arbitrary: fc.constantFrom<PrimitiveValue>(undefined, null).map(eprim) },
  { weight: 1, arbitrary: fc.bigInt({ min: -3n, max: 1n << 70n }).map(eprim) },
  {
    weight: 1,
    arbitrary: fc.constantFrom("", "s", "k").map((description): EValue => ({ kind: "symbol", description })),
  },
  { weight: 1, arbitrary: fc.constant<EValue>({ kind: "function" }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(0, 1e12, NaN).map((time): EValue => ({ kind: "date", time })),
  },
  { weight: 1, arbitrary: encodeStringArb.map((value): EValue => ({ kind: "stringObject", value })) },
  { weight: 1, arbitrary: fc.double().map((value): EValue => ({ kind: "numberObject", value })) },
  { weight: 1, arbitrary: fc.boolean().map((value): EValue => ({ kind: "booleanObject", value })) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom<string | null>("x", "1", "", null)
      .map((text): EValue => ({ kind: "toStringObject", text })),
  },
);

const entryModeArb: fc.Arbitrary<EntryMode> = fc.oneof(
  { weight: 12, arbitrary: fc.constant<EntryMode>("data") },
  { weight: 2, arbitrary: fc.constant<EntryMode>("getter") },
  { weight: 1, arbitrary: fc.constant<EntryMode>("throwingGetter") },
  { weight: 1, arbitrary: fc.constant<EntryMode>("flipGetter") },
  { weight: 1, arbitrary: fc.constant<EntryMode>("nonEnumerable") },
  { weight: 1, arbitrary: fc.constant<EntryMode>("symbolKey") },
);

const encodeKeyArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(...NAMES) },
  { weight: 2, arbitrary: fc.constantFrom("b", "a", "10", "2", "-1", "1.5", "a b&c=d", "é😀", "!'()*~-_.", "%41") },
  { weight: 1, arbitrary: fc.constantFrom(...LONE_SURROGATES) },
  { weight: 2, arbitrary: fc.string({ maxLength: 4 }) },
  { weight: 1, arbitrary: fc.nat({ max: 12 }).map(String) },
);

function arrayOf(inner: fc.Arbitrary<EValue>): fc.Arbitrary<EValue> {
  return fc
    .array(fc.oneof({ weight: 8, arbitrary: inner }, { weight: 1, arbitrary: fc.constant("hole" as const) }), {
      maxLength: 4,
    })
    .map((items): EValue => ({ kind: "array", items }));
}

function entriesOf(inner: fc.Arbitrary<EValue>, maxLength: number): fc.Arbitrary<EEntry[]> {
  return fc.array(
    fc.record({ key: encodeKeyArb, mode: entryModeArb, value: inner, second: inner }),
    { maxLength },
  );
}

function objectOf(inner: fc.Arbitrary<EValue>): fc.Arbitrary<EValue> {
  return entriesOf(inner, 3).map((entries): EValue => ({ kind: "object", entries }));
}

/** Values nested up to two levels deep: leaves, arrays (with holes) and plain objects. */
const nestedOneArb: fc.Arbitrary<EValue> = fc.oneof(
  { weight: 6, arbitrary: encodeLeafArb },
  { weight: 3, arbitrary: arrayOf(encodeLeafArb) },
  { weight: 1, arbitrary: objectOf(encodeLeafArb) },
);
const nestedTwoArb: fc.Arbitrary<EValue> = fc.oneof(
  { weight: 5, arbitrary: nestedOneArb },
  { weight: 2, arbitrary: arrayOf(nestedOneArb) },
  { weight: 1, arbitrary: objectOf(nestedOneArb) },
);

const topEntriesArb: fc.Arbitrary<EEntry[]> = entriesOf(nestedTwoArb, 6);

const encodeTopArb: fc.Arbitrary<ETop> = fc.oneof(
  { weight: 12, arbitrary: topEntriesArb.map((entries): ETop => ({ kind: "value", value: { kind: "object", entries } })) },
  { weight: 2, arbitrary: arrayOf(nestedOneArb).map((value): ETop => ({ kind: "value", value })) },
  { weight: 5, arbitrary: nestedTwoArb.map((value): ETop => ({ kind: "value", value })) },
  { weight: 1, arbitrary: topEntriesArb.map((entries): ETop => ({ kind: "nullProto", entries })) },
  {
    weight: 1,
    arbitrary: fc
      .tuple(entriesOf(nestedOneArb, 3), entriesOf(nestedOneArb, 3))
      .map(([own, inherited]): ETop => ({ kind: "inherited", own, inherited })),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(entriesOf(nestedOneArb, 3), fc.constantFrom<"none" | "log" | "throwOwnKeys">("none", "log", "throwOwnKeys"))
      .map(([entries, trap]): ETop => ({ kind: "proxy", entries, trap })),
  },
  {
    weight: 1,
    arbitrary: fc.array(fc.nat({ max: 255 }), { maxLength: 5 }).map((bytes): ETop => ({ kind: "buffer", bytes })),
  },
  { weight: 1, arbitrary: fc.constant<ETop>({ kind: "map" }) },
  { weight: 1, arbitrary: entriesOf(nestedOneArb, 2).map((entries): ETop => ({ kind: "setWithProps", entries })) },
);

/** `sep` and `eq`: strings, falsy values, and values that are coerced by concatenation or join. */
function encodeDelimiterArb(texts: readonly string[]): fc.Arbitrary<EValue> {
  return fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom(...texts, "").map(eprim) },
    { weight: 2, arbitrary: encodeStringArb.map(eprim) },
    {
      weight: 3,
      arbitrary: fc.constantFrom<PrimitiveValue>(undefined, null, 0, false, "", true, 1, 2, NaN, -0, 1n).map(eprim),
    },
    { weight: 1, arbitrary: numberArb.map(eprim) },
    { weight: 1, arbitrary: fc.constantFrom("", "s").map((description): EValue => ({ kind: "symbol", description })) },
    { weight: 1, arbitrary: fc.constant<EValue>({ kind: "function" }) },
    { weight: 1, arbitrary: arrayOf(encodeLeafArb) },
    { weight: 1, arbitrary: objectOf(encodeLeafArb) },
    {
      weight: 2,
      arbitrary: fc
        .constantFrom<string | null>("&", ";", "=", ":", "", "x", null)
        .map((text): EValue => ({ kind: "toStringObject", text })),
    },
  );
}

/** `name`: used only when `obj` is not an object, so keep it mostly string-like. */
const encodeNameArb: fc.Arbitrary<EValue> = fc.oneof(
  { weight: 8, arbitrary: encodeStringArb.map(eprim) },
  { weight: 1, arbitrary: fc.constantFrom("n", "n m", "a=b&c", "\uD800").map(eprim) },
  { weight: 3, arbitrary: fc.constantFrom<PrimitiveValue>(undefined, null, 0, false, "", true, 5, NaN, Infinity, 0n, 7n).map(eprim) },
  { weight: 1, arbitrary: numberArb.map(eprim) },
  { weight: 1, arbitrary: fc.constantFrom("", "s").map((description): EValue => ({ kind: "symbol", description })) },
  { weight: 1, arbitrary: fc.constant<EValue>({ kind: "function" }) },
  { weight: 1, arbitrary: nestedOneArb },
);

/** Non-object `obj` values (the `name` path): every primitive type, functions and symbols. */
const nonObjectTopArb: fc.Arbitrary<ETop> = fc
  .oneof(
    { weight: 6, arbitrary: encodeStringArb.map(eprim) },
    { weight: 3, arbitrary: numberArb.map(eprim) },
    { weight: 1, arbitrary: fc.boolean().map(eprim) },
    { weight: 1, arbitrary: fc.constantFrom<PrimitiveValue>(undefined, null).map(eprim) },
    { weight: 1, arbitrary: fc.bigInt({ min: -3n, max: 1n << 70n }).map(eprim) },
    { weight: 1, arbitrary: fc.constantFrom("", "s").map((description): EValue => ({ kind: "symbol", description })) },
    { weight: 1, arbitrary: fc.constant<EValue>({ kind: "function" }) },
  )
  .map((value): ETop => ({ kind: "value", value }));

const encodeArgcArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 8, arbitrary: fc.constant(4) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 3 }) },
);

/** Family 1: object-like `obj` with generated `sep` and `eq`. */
const encodeObjectCaseArb: fc.Arbitrary<EncodeCallSpec> = fc.record({
  obj: encodeTopArb,
  sep: encodeDelimiterArb(SEP_TEXTS),
  eq: encodeDelimiterArb(EQ_TEXTS),
  name: encodeNameArb,
  argc: encodeArgcArb,
});

/** Family 2: non-object `obj` with `name`, so the name path (and `name` coercion) is exercised. */
const encodeNameCaseArb: fc.Arbitrary<EncodeCallSpec> = fc.record({
  obj: nonObjectTopArb,
  sep: encodeDelimiterArb(SEP_TEXTS),
  eq: encodeDelimiterArb(EQ_TEXTS),
  name: encodeNameArb,
  argc: encodeArgcArb,
});

/** Family 3: plain string-or-number values with plain delimiters, so the success path dominates. */
const encodeWellFormedCaseArb: fc.Arbitrary<EncodeCallSpec> = fc
  .tuple(
    fc.array(
      fc.tuple(
        fc.constantFrom("a", "b", "c", "x y", "k&v", "é", "10", "2", ""),
        fc.oneof(
          fc.constantFrom(...SPECIAL_TEXTS).map(eprim),
          fc.integer({ min: -3, max: 3 }).map(eprim),
          arrayOf(fc.oneof(fc.constantFrom(...SPECIAL_TEXTS).map(eprim), fc.integer({ min: 0, max: 3 }).map(eprim))),
        ),
      ),
      { maxLength: 5 },
    ),
    fc.constantFrom(...SEP_TEXTS),
    fc.constantFrom(...EQ_TEXTS),
    fc.boolean(),
    fc.boolean(),
  )
  .map(([pairs, sepText, eqText, defaultSep, defaultEq]): EncodeCallSpec => ({
    obj: {
      kind: "value",
      value: {
        kind: "object",
        entries: pairs.map(([key, value]): EEntry => ({ key, mode: "data", value, second: value })),
      },
    },
    sep: eprim(defaultSep && sepText === "&" ? undefined : sepText),
    eq: eprim(defaultEq && eqText === "=" ? undefined : eqText),
    name: eprim(undefined),
    argc: 4,
  }));

const encodeCallSpecArb: fc.Arbitrary<EncodeCallSpec> = fc.oneof(
  { weight: 6, arbitrary: encodeObjectCaseArb },
  { weight: 3, arbitrary: encodeNameCaseArb },
  { weight: 3, arbitrary: encodeWellFormedCaseArb },
);

// Feature: resurrection, Property 37: Revived querystring stringify matches the original
// Validates: Requirements 11.7, 5.2, 5.4, 5.9
differentialProperty(
  "querystring stringify/encode: revived CJS and ESM entries match the original (string result, read order, or Identical_Error)",
  encodeCallSpecArb,
  checkEncodeCase,
  2000,
);

// ==============================================================================================
// parse∘stringify round trip, aliases and export-name sets
//
// Feature: resurrection, Property 38: Revived querystring parse∘stringify round-trips like the original
// Validates: Requirements 11.8, 11.2
//
// Objects whose values are strings, numbers, booleans, or arrays of those are passed through
// `stringify(obj, sep, eq)` and then `parse(encoded, sep, eq)` (and through the `encode` and
// `decode` aliases). The original round trip is compared with the revived round trip of each entry
// (CJS and ESM): the encoded string, the parsed object (own keys in order, descriptors, prototype),
// the stage at which an error is thrown, and the Identical_Error must all match. The mixed
// combinations (original stringify with revived parse, and revived stringify with original parse)
// must give the same outcome too. Each outcome also records whether the parsed object equals the
// canonical form of the input (`exact`), so a revived entry that round-trips exactly where the
// original does not, or the other way round, is a difference.
// ==============================================================================================

type FullLike = QuerystringLike & EncodeLike;
type RoundTripPair = readonly ["stringify" | "encode", "parse" | "decode"];

const originalFull = originalQs as unknown as FullLike;
const revivedCjsFull = revivedCjs as unknown as FullLike;
const revivedEsmFull = revivedEsmModule as unknown as FullLike;
const ROUND_TRIP_ENTRIES: ReadonlyArray<readonly [string, FullLike]> = [
  ["revived CJS", revivedCjsFull],
  ["revived ESM", revivedEsmFull],
];
const ROUND_TRIP_PAIRS: readonly RoundTripPair[] = [
  ["stringify", "parse"],
  ["encode", "decode"],
];

type RTValue =
  | { kind: "string"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean };
type RTField = RTValue | { kind: "array"; items: RTValue[] };
type RTSpec = {
  entries: Array<[string, RTField]>;
  sep: string | undefined;
  eq: string | undefined;
};

function rtRaw(value: RTValue): string | number | boolean {
  return value.value;
}

function buildRoundTripObject(spec: RTSpec): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, field] of spec.entries) {
    Object.defineProperty(result, key, {
      value: field.kind === "array" ? field.items.map(rtRaw) : rtRaw(field),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return result;
}

function rtText(value: RTValue): string {
  if (value.kind === "string") return value.value;
  if (value.kind === "boolean") return value.value ? "true" : "false";
  return Number.isFinite(value.value) ? String(value.value) : "";
}

/** The object that a lossless round trip would give: texts as strings, repeated keys as arrays. */
function canonicalRoundTrip(spec: RTSpec): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, field] of buildEntriesInKeyOrder(spec)) {
    if (key === "__proto__") continue;
    if (field.kind === "array") {
      if (field.items.length === 0) continue;
      result[key] = field.items.length === 1 ? rtText(field.items[0] as RTValue) : field.items.map(rtText);
    } else {
      result[key] = rtText(field);
    }
  }
  return result;
}

/** Entries after duplicate keys are merged (the last one wins) in the engine's own-key order. */
function buildEntriesInKeyOrder(spec: RTSpec): Array<[string, RTField]> {
  const byKey = new Map<string, RTField>();
  for (const [key, field] of spec.entries) byKey.set(key, field);
  const object = buildRoundTripObject(spec);
  return Object.keys(object).map((key): [string, RTField] => [key, byKey.get(key) as RTField]);
}

type RoundTripOutcome =
  | { tag: "stringifyThrew"; error: unknown }
  | { tag: "parseThrew"; encoded: unknown; error: unknown }
  | { tag: "ok"; encoded: unknown; parsed: unknown; exact: boolean };

function runRoundTrip(
  spec: RTSpec,
  pair: RoundTripPair,
  encoder: FullLike,
  decoder: FullLike,
): RoundTripOutcome {
  let encoded: unknown;
  try {
    encoded = encoder[pair[0]](buildRoundTripObject(spec), spec.sep, spec.eq);
  } catch (error: unknown) {
    return { tag: "stringifyThrew", error };
  }
  try {
    const parsed = decoder[pair[1]](encoded, spec.sep, spec.eq);
    return { tag: "ok", encoded, parsed, exact: sameValueDeep(parsed, canonicalRoundTrip(spec)) };
  } catch (error: unknown) {
    return { tag: "parseThrew", encoded, error };
  }
}

function sameRoundTrip(expected: RoundTripOutcome, actual: RoundTripOutcome): boolean {
  if (expected.tag === "stringifyThrew" && actual.tag === "stringifyThrew") {
    return identicalError(expected.error, actual.error);
  }
  if (expected.tag === "parseThrew" && actual.tag === "parseThrew") {
    return Object.is(expected.encoded, actual.encoded) && identicalError(expected.error, actual.error);
  }
  if (expected.tag === "ok" && actual.tag === "ok") {
    return (
      Object.is(expected.encoded, actual.encoded) &&
      expected.exact === actual.exact &&
      sameValueDeep(expected.parsed, actual.parsed)
    );
  }
  return false;
}

function describeRoundTrip(outcome: RoundTripOutcome): string {
  const show = (error: unknown): string => {
    if (!isObjectLike(error)) return inspect(error);
    const { name, message, constructor } = error as {
      name?: unknown;
      message?: unknown;
      constructor?: { name?: unknown };
    };
    return `${String(constructor?.name)} {name: ${inspect(name)}, message: ${inspect(message)}}`;
  };
  switch (outcome.tag) {
    case "stringifyThrew":
      return `stringify threw ${show(outcome.error)}`;
    case "parseThrew":
      return `stringify returned ${inspect(outcome.encoded)}, parse threw ${show(outcome.error)}`;
    case "ok":
      return (
        `stringify returned ${inspect(outcome.encoded)}, parse returned ` +
        `${inspect(outcome.parsed, { depth: 4, breakLength: Infinity })} (exact round trip: ${String(outcome.exact)})`
      );
  }
}

function checkRoundTripCase(spec: RTSpec): void {
  const encodeArgs = [buildRoundTripObject(spec), spec.sep, spec.eq];
  if (matchesAnyChange("stringify", encodeArgs) || matchesAnyChange("encode", encodeArgs)) {
    throw new Error(
      `A Change_Predicate matched stringify(${fc.stringify(spec)}) but no reference output is wired in this test`,
    );
  }
  for (const pair of ROUND_TRIP_PAIRS) {
    const expected = runRoundTrip(spec, pair, originalFull, originalFull);
    const all: Array<readonly [string, FullLike, FullLike]> = [];
    for (const [entryName, implementation] of ROUND_TRIP_ENTRIES) {
      all.push([`${entryName} ${pair[0]}+${pair[1]}`, implementation, implementation]);
      all.push([`original ${pair[0]} then ${entryName} ${pair[1]}`, originalFull, implementation]);
      all.push([`${entryName} ${pair[0]} then original ${pair[1]}`, implementation, originalFull]);
    }
    for (const [label, encoder, decoder] of all) {
      const actual = runRoundTrip(spec, pair, encoder, decoder);
      if (!sameRoundTrip(expected, actual)) {
        throw new Error(
          `${label} round trip differs from the original ${pair[0]}+${pair[1]}.\n` +
            `input: ${fc.stringify(spec)}\n` +
            `original: ${describeRoundTrip(expected)}\n` +
            `${label}: ${describeRoundTrip(actual)}`,
        );
      }
    }
  }
}

// --- round-trip generators ------------------------------------------------------------------

const RT_STRINGS = [
  "",
  " ",
  "abc",
  "a b",
  "!'()*~-_.",
  "é😀 &=+/?#%",
  "a b&c=d",
  "a=b",
  "1",
  "__proto__",
  "constructor",
  "a&b",
  "k;v",
  "%41",
  "%",
  "+",
  "=",
  "&",
  ";",
  "\u0000",
] as const;
const RT_LONE_SURROGATES = ["\uD800", "\uDC00", "a\uD800", "\uDBFF\uDBFF"] as const;
const RT_KEYS = [
  "a",
  "b",
  "c",
  "0",
  "1",
  "10",
  "2",
  "",
  "x y",
  "k&v",
  "é",
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "a=b",
  "a&b",
  "%41",
] as const;

const rtStringArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom(...RT_STRINGS) },
  { weight: 4, arbitrary: fc.string({ maxLength: 6 }) },
  { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 4 }) },
  { weight: 1, arbitrary: fc.constantFrom(...RT_LONE_SURROGATES) },
);

const rtNumberArb: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(NaN, -0, 0, Infinity, -Infinity, 1, -1, 0.1, 1e21, 1e-7, 5e-324, Number.MAX_SAFE_INTEGER),
  fc.integer({ min: -1000, max: 1000 }),
  fc.double(),
);

const rtValueArb: fc.Arbitrary<RTValue> = fc.oneof(
  { weight: 5, arbitrary: rtStringArb.map((value): RTValue => ({ kind: "string", value })) },
  { weight: 3, arbitrary: rtNumberArb.map((value): RTValue => ({ kind: "number", value })) },
  { weight: 2, arbitrary: fc.boolean().map((value): RTValue => ({ kind: "boolean", value })) },
);

const rtFieldArb: fc.Arbitrary<RTField> = fc.oneof(
  { weight: 3, arbitrary: rtValueArb },
  {
    weight: 2,
    arbitrary: fc
      .array(rtValueArb, { maxLength: 4 })
      .map((items): RTField => ({ kind: "array", items })),
  },
);

const rtKeyArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom(...RT_KEYS) },
  { weight: 3, arbitrary: fc.string({ maxLength: 4 }) },
  { weight: 1, arbitrary: fc.constantFrom(...RT_LONE_SURROGATES) },
);

/** `sep` and `eq`: the default (undefined or empty), common delimiters, or short free text. */
function rtDelimiterArb(texts: readonly string[]): fc.Arbitrary<string | undefined> {
  return fc.oneof(
    { weight: 4, arbitrary: fc.constant<string | undefined>(undefined) },
    { weight: 1, arbitrary: fc.constant<string | undefined>("") },
    { weight: 6, arbitrary: fc.constantFrom<string | undefined>(...texts) },
    { weight: 2, arbitrary: fc.string({ maxLength: 2 }) },
  );
}

const roundTripSpecArb: fc.Arbitrary<RTSpec> = fc.record({
  entries: fc.array(fc.tuple(rtKeyArb, rtFieldArb), { maxLength: 6 }),
  sep: rtDelimiterArb(SEP_TEXTS),
  eq: rtDelimiterArb(EQ_TEXTS),
});

// Feature: resurrection, Property 38: Revived querystring parse∘stringify round-trips like the original
// Validates: Requirements 11.8, 11.2
differentialProperty(
  "querystring parse∘stringify round trip: revived CJS and ESM entries round-trip like the original (encoded text, parsed object, exactness, or Identical_Error)",
  roundTripSpecArb,
  checkRoundTripCase,
  2000,
);

// --- aliases and export-name sets -----------------------------------------------------------

const EXPORT_NAMES = ["decode", "encode", "parse", "stringify"];

type AliasHolder = { decode: unknown; parse: unknown; encode: unknown; stringify: unknown };

function expectAliases(label: string, holder: AliasHolder): void {
  expect(typeof holder.parse, `${label}: parse is a function`).toBe("function");
  expect(typeof holder.stringify, `${label}: stringify is a function`).toBe("function");
  expect(holder.decode === holder.parse, `${label}: decode === parse`).toBe(true);
  expect(holder.encode === holder.stringify, `${label}: encode === stringify`).toBe(true);
  expect(holder.decode === holder.encode, `${label}: decode !== encode`).toBe(false);
}

// Feature: resurrection, Property 38: Revived querystring parse∘stringify round-trips like the original
// Validates: Requirements 11.8, 11.2
it("querystring aliases: decode === parse and encode === stringify on the original, revived CJS, revived ESM, and the ESM default export", () => {
  expectAliases("original", originalQs as unknown as AliasHolder);
  expectAliases("revived CJS", revivedCjs as unknown as AliasHolder);
  expectAliases("revived ESM named exports", revivedEsmModule as unknown as AliasHolder);
  expectAliases("revived ESM default export", revivedEsmDefault as unknown as AliasHolder);

  // The named exports, the default export members and the CJS exports are the same function objects.
  const esmDefault = revivedEsmDefault as unknown as AliasHolder;
  const esmNamed = revivedEsmModule as unknown as AliasHolder;
  const cjs = revivedCjs as unknown as AliasHolder;
  for (const name of EXPORT_NAMES as Array<keyof AliasHolder>) {
    expect(esmDefault[name] === esmNamed[name], `ESM default.${name} === named ${name}`).toBe(true);
    expect(esmDefault[name], `ESM default.${name} is a function`).toBeTypeOf("function");
    expect(cjs[name], `CJS ${name} is a function`).toBeTypeOf("function");
  }
});

// Feature: resurrection, Property 38: Revived querystring parse∘stringify round-trips like the original
// Validates: Requirements 11.8, 11.2
it("querystring export-name sets: original is exactly decode, encode, parse, stringify; revived CJS the same; revived ESM adds default", () => {
  const ownNames = (value: object): string[] => Object.getOwnPropertyNames(value).sort();
  const keys = (value: object): string[] => Object.keys(value).sort();

  expect(keys(originalQs), "original Object.keys").toEqual(EXPORT_NAMES);
  expect(ownNames(originalQs), "original own property names").toEqual(EXPORT_NAMES);

  expect(keys(revivedCjs), "revived CJS Object.keys").toEqual(EXPORT_NAMES);
  expect(ownNames(revivedCjs), "revived CJS own property names").toEqual(EXPORT_NAMES);
  expect("default" in revivedCjs, "revived CJS has no default key").toBe(false);
  expect("__esModule" in revivedCjs, "revived CJS has no __esModule marker").toBe(false);

  expect(keys(revivedEsm), "revived ESM namespace keys").toEqual([...EXPORT_NAMES, "default"].sort());
  expect(keys(revivedEsmDefault), "revived ESM default export members").toEqual(EXPORT_NAMES);
  expect(ownNames(revivedEsmDefault), "revived ESM default export own property names").toEqual(EXPORT_NAMES);
});
