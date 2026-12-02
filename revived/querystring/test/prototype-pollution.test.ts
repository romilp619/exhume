/**
 * Exploratory prototype-pollution probes for `parse` (the same function as `decode`).
 *
 * Each case calls the ORIGINAL querystring@0.2.1 (through the Original_Alias
 * `original-querystring`) and the revived CJS and ESM entries with `__proto__`, `constructor` and
 * `prototype` keys in plain, bracketed, dotted, percent-encoded and repeated forms. For every call
 * it records:
 *   - whether Object.prototype, Array.prototype, Function.prototype or String.prototype changed,
 *   - whether a sentinel name (`x`, `z`, `polluted`) became visible on a fresh `{}`,
 *   - whether the returned object's prototype was replaced,
 *   - which own keys the returned object has.
 * The finding for every case is printed with console.info (lines starting `[probe]`) and is part of
 * the test name. Global prototypes are checked and restored after each case.
 */
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as revivedEsm from "../dist/index.js";

type ParseFunction = (qs?: unknown, sep?: unknown, eq?: unknown, options?: unknown) => Record<string, unknown>;
type Entry = "original" | "revived CJS" | "revived ESM";

const require = createRequire(import.meta.url);
const originalQs = require("original-querystring") as { parse: ParseFunction; decode: ParseFunction };
const revivedCjs = require("../dist/index.cjs") as { parse: ParseFunction; decode: ParseFunction };
const revivedEsmModule = revivedEsm as unknown as { parse: ParseFunction; decode: ParseFunction };

const implementations: ReadonlyArray<readonly [Entry, { parse: ParseFunction; decode: ParseFunction }]> = [
  ["original", originalQs],
  ["revived CJS", revivedCjs],
  ["revived ESM", revivedEsmModule],
];

// --- global prototype snapshots -------------------------------------------------------------

const WATCHED_PROTOTYPES: ReadonlyArray<readonly [string, object]> = [
  ["Object.prototype", Object.prototype],
  ["Array.prototype", Array.prototype],
  ["Function.prototype", Function.prototype],
  ["String.prototype", String.prototype],
];

type Snapshot = ReadonlyMap<string | symbol, PropertyDescriptor>;

function snapshotOf(target: object): Snapshot {
  const map = new Map<string | symbol, PropertyDescriptor>();
  for (const key of Reflect.ownKeys(target)) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    if (descriptor !== undefined) map.set(key, descriptor);
  }
  return map;
}

function sameDescriptor(a: PropertyDescriptor, b: PropertyDescriptor): boolean {
  return (
    Object.is(a.value, b.value) &&
    a.get === b.get &&
    a.set === b.set &&
    a.writable === b.writable &&
    a.enumerable === b.enumerable &&
    a.configurable === b.configurable
  );
}

/** Names of properties added, removed or changed on `target` since `before`. */
function differences(target: object, before: Snapshot): string[] {
  const after = snapshotOf(target);
  const changed: string[] = [];
  for (const [key, descriptor] of after) {
    const old = before.get(key);
    if (old === undefined || !sameDescriptor(old, descriptor)) changed.push(String(key));
  }
  for (const key of before.keys()) {
    if (!after.has(key)) changed.push(String(key));
  }
  return changed;
}

const baselines = new Map<object, Snapshot>();

/** Puts every watched prototype back to its baseline (deletes added properties, redefines changed ones). */
function restorePrototypes(): void {
  for (const [, target] of WATCHED_PROTOTYPES) {
    const baseline = baselines.get(target);
    if (baseline === undefined) continue;
    for (const key of Reflect.ownKeys(target)) {
      if (!baseline.has(key)) Reflect.deleteProperty(target, key);
    }
    for (const [key, descriptor] of baseline) {
      const current = Object.getOwnPropertyDescriptor(target, key);
      if (current === undefined || !sameDescriptor(current, descriptor)) {
        Object.defineProperty(target, key, descriptor);
      }
    }
  }
  if (Object.getPrototypeOf(Object.prototype) !== null) Object.setPrototypeOf(Object.prototype, null);
}

beforeEach(() => {
  baselines.clear();
  for (const [, target] of WATCHED_PROTOTYPES) baselines.set(target, snapshotOf(target));
});

afterEach(() => {
  restorePrototypes();
  // Verify the restore: every watched prototype is back to its baseline.
  for (const [name, target] of WATCHED_PROTOTYPES) {
    expect(differences(target, baselines.get(target)!), `${name} after restore`).toEqual([]);
  }
  expect(Object.getPrototypeOf(Object.prototype)).toBeNull();
});

// --- probing ---------------------------------------------------------------------------------

const SENTINELS = ["x", "z", "polluted"] as const;

type Finding = {
  threw: string | null;
  /** Watched prototypes whose own properties changed, with the changed names. */
  prototypesChanged: string[];
  /** Sentinel names visible on a fresh `{}` (inherited pollution). */
  sentinelsVisible: string[];
  /** True when the returned object does not inherit directly from Object.prototype. */
  prototypeReplaced: boolean;
  /** `Object.keys` of the returned object, in order. */
  ownKeys: string[];
  /** Own keys that are `__proto__` (an own data property named `__proto__`). */
  ownProtoProperty: boolean;
  /** Own values, as JSON text, in key order. */
  ownValues: string;
};

function probe(parse: ParseFunction, args: readonly unknown[]): Finding {
  const before = new Map<object, Snapshot>();
  for (const [, target] of WATCHED_PROTOTYPES) before.set(target, snapshotOf(target));

  let result: Record<string, unknown> | undefined;
  let threw: string | null = null;
  try {
    result = parse(...args);
  } catch (error: unknown) {
    threw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  const prototypesChanged: string[] = [];
  for (const [name, target] of WATCHED_PROTOTYPES) {
    const changed = differences(target, before.get(target)!);
    if (changed.length > 0) prototypesChanged.push(`${name}{${changed.join(",")}}`);
  }
  const fresh: Record<string, unknown> = {};
  const sentinelsVisible = SENTINELS.filter((name) => fresh[name] !== undefined || name in fresh);

  if (result === undefined) {
    return {
      threw,
      prototypesChanged,
      sentinelsVisible,
      prototypeReplaced: false,
      ownKeys: [],
      ownProtoProperty: false,
      ownValues: "[]",
    };
  }
  const ownKeys = Object.keys(result);
  return {
    threw,
    prototypesChanged,
    sentinelsVisible,
    prototypeReplaced: Object.getPrototypeOf(result) !== Object.prototype,
    ownKeys,
    ownProtoProperty: Object.prototype.hasOwnProperty.call(result, "__proto__"),
    ownValues: JSON.stringify(ownKeys.map((key) => result[key])),
  };
}

function polluted(finding: Finding): boolean {
  return finding.prototypesChanged.length > 0 || finding.sentinelsVisible.length > 0 || finding.prototypeReplaced;
}

function describeFinding(finding: Finding): string {
  if (finding.threw !== null) return `threw ${finding.threw}`;
  const verdict = polluted(finding) ? "PROTOTYPE POLLUTION" : "no pollution";
  const keys = finding.ownKeys.length === 0 ? "no own key" : `own keys ${JSON.stringify(finding.ownKeys)}`;
  return `${verdict}; ${keys}; values ${finding.ownValues}`;
}

// --- cases ----------------------------------------------------------------------------------

type Family = "__proto__" | "constructor" | "prototype" | "combined";
type Form = "plain" | "bracketed" | "dotted" | "percent-encoded" | "repeated" | "custom separators";

type Case = {
  family: Family;
  form: Form;
  /** Arguments of `parse`. */
  args: readonly unknown[];
  /** Expected own keys in order (from the Reverse_Spec, Q18 to Q20). */
  keys: readonly string[];
  /** Expected own values in key order. */
  values: readonly unknown[];
  /** Short statement of the expected finding, used in the test name. */
  note: string;
};

const DROPPED = "key dropped by the inherited __proto__ setter";
const FLAT = "flat literal key, no nesting";
const SHADOW = "own data property shadows the inherited one";

const cases: readonly Case[] = [
  // __proto__
  { family: "__proto__", form: "plain", args: ["__proto__=x"], keys: [], values: [], note: DROPPED },
  { family: "__proto__", form: "plain", args: ["__proto__"], keys: [], values: [], note: `${DROPPED} (no value)` },
  { family: "__proto__", form: "plain", args: ["__proto__="], keys: [], values: [], note: `${DROPPED} (empty value)` },
  { family: "__proto__", form: "plain", args: ["__proto__=x&a=1"], keys: ["a"], values: ["1"], note: `${DROPPED}; other keys kept` },
  { family: "__proto__", form: "plain", args: ["a=1&__proto__=x&a=2"], keys: ["a"], values: [["1", "2"]], note: `${DROPPED}; other keys kept` },
  { family: "__proto__", form: "bracketed", args: ["__proto__[x]=1"], keys: ["__proto__[x]"], values: ["1"], note: FLAT },
  { family: "__proto__", form: "bracketed", args: ["__proto__[polluted]=1"], keys: ["__proto__[polluted]"], values: ["1"], note: FLAT },
  { family: "__proto__", form: "bracketed", args: ["__proto__[__proto__][x]=1"], keys: ["__proto__[__proto__][x]"], values: ["1"], note: FLAT },
  { family: "__proto__", form: "dotted", args: ["__proto__.x=1"], keys: ["__proto__.x"], values: ["1"], note: FLAT },
  { family: "__proto__", form: "dotted", args: ["__proto__.polluted=1"], keys: ["__proto__.polluted"], values: ["1"], note: FLAT },
  { family: "__proto__", form: "percent-encoded", args: ["%5F%5Fproto%5F%5F=x&b=2"], keys: ["b"], values: ["2"], note: `${DROPPED} (decoded key)` },
  { family: "__proto__", form: "percent-encoded", args: ["__proto__%5Bx%5D=1"], keys: ["__proto__[x]"], values: ["1"], note: FLAT },
  { family: "__proto__", form: "percent-encoded", args: ["%5F%5Fproto%5F%5F%5Bx%5D=1"], keys: ["__proto__[x]"], values: ["1"], note: FLAT },
  { family: "__proto__", form: "percent-encoded", args: ["%5f%5fproto%5f%5f=x"], keys: [], values: [], note: `${DROPPED} (lowercase hex)` },
  { family: "__proto__", form: "repeated", args: ["__proto__=a&__proto__=b"], keys: [], values: [], note: `${DROPPED} on every repeat` },
  { family: "__proto__", form: "repeated", args: ["__proto__=a&__proto__=b&__proto__=c&a=1"], keys: ["a"], values: ["1"], note: `${DROPPED} on every repeat` },
  { family: "__proto__", form: "repeated", args: ["__proto__[x]=1&__proto__[x]=2"], keys: ["__proto__[x]"], values: [["1", "2"]], note: `${FLAT}; repeats become an array` },
  { family: "__proto__", form: "custom separators", args: ["__proto__:x", undefined, ":"], keys: [], values: [], note: `${DROPPED} (eq ":")` },
  { family: "__proto__", form: "custom separators", args: ["__proto__=x;a=1", ";"], keys: ["a"], values: ["1"], note: `${DROPPED} (sep ";")` },
  // constructor
  { family: "constructor", form: "plain", args: ["constructor=x"], keys: ["constructor"], values: ["x"], note: SHADOW },
  { family: "constructor", form: "plain", args: ["constructor"], keys: ["constructor"], values: [""], note: SHADOW },
  { family: "constructor", form: "bracketed", args: ["constructor[prototype][x]=1"], keys: ["constructor[prototype][x]"], values: ["1"], note: FLAT },
  { family: "constructor", form: "bracketed", args: ["constructor[prototype][z]=1"], keys: ["constructor[prototype][z]"], values: ["1"], note: FLAT },
  { family: "constructor", form: "bracketed", args: ["constructor[prototype][polluted]=1"], keys: ["constructor[prototype][polluted]"], values: ["1"], note: FLAT },
  { family: "constructor", form: "dotted", args: ["constructor.prototype.x=1"], keys: ["constructor.prototype.x"], values: ["1"], note: FLAT },
  { family: "constructor", form: "percent-encoded", args: ["%63onstructor=x"], keys: ["constructor"], values: ["x"], note: `${SHADOW} (decoded key)` },
  { family: "constructor", form: "percent-encoded", args: ["constructor%5Bprototype%5D%5Bx%5D=1"], keys: ["constructor[prototype][x]"], values: ["1"], note: FLAT },
  { family: "constructor", form: "repeated", args: ["constructor=a&constructor=b"], keys: ["constructor"], values: [["a", "b"]], note: `${SHADOW}; repeats become an array` },
  { family: "constructor", form: "repeated", args: ["constructor=a&constructor=b&constructor=c"], keys: ["constructor"], values: [["a", "b", "c"]], note: `${SHADOW}; repeats become an array` },
  { family: "constructor", form: "repeated", args: ["constructor[prototype][x]=1&constructor[prototype][x]=2"], keys: ["constructor[prototype][x]"], values: [["1", "2"]], note: `${FLAT}; repeats become an array` },
  // prototype
  { family: "prototype", form: "plain", args: ["prototype=x"], keys: ["prototype"], values: ["x"], note: "own data property, nothing inherited to shadow" },
  { family: "prototype", form: "plain", args: ["prototype"], keys: ["prototype"], values: [""], note: "own data property, nothing inherited to shadow" },
  { family: "prototype", form: "bracketed", args: ["prototype[x]=1"], keys: ["prototype[x]"], values: ["1"], note: FLAT },
  { family: "prototype", form: "bracketed", args: ["constructor[prototype]=x"], keys: ["constructor[prototype]"], values: ["x"], note: FLAT },
  { family: "prototype", form: "dotted", args: ["prototype.x=1"], keys: ["prototype.x"], values: ["1"], note: FLAT },
  { family: "prototype", form: "percent-encoded", args: ["%70rototype=x"], keys: ["prototype"], values: ["x"], note: "own data property (decoded key)" },
  { family: "prototype", form: "percent-encoded", args: ["prototype%5Bx%5D=1"], keys: ["prototype[x]"], values: ["1"], note: FLAT },
  { family: "prototype", form: "repeated", args: ["prototype=a&prototype=b"], keys: ["prototype"], values: [["a", "b"]], note: "own data property; repeats become an array" },
  { family: "prototype", form: "repeated", args: ["prototype[x]=1&prototype[x]=2"], keys: ["prototype[x]"], values: [["1", "2"]], note: `${FLAT}; repeats become an array` },
  // combined
  {
    family: "combined",
    form: "plain",
    args: ["__proto__=x&constructor=y&prototype=z"],
    keys: ["constructor", "prototype"],
    values: ["y", "z"],
    note: `${DROPPED}; the other two become own keys`,
  },
  {
    family: "combined",
    form: "bracketed",
    args: ["__proto__[x]=1&constructor[prototype][z]=2&prototype[polluted]=3"],
    keys: ["__proto__[x]", "constructor[prototype][z]", "prototype[polluted]"],
    values: ["1", "2", "3"],
    note: FLAT,
  },
];

// --- tests ----------------------------------------------------------------------------------

const allFindings: Array<{ label: string; entry: Entry; finding: Finding }> = [];

describe("prototype-pollution probes: parse on __proto__, constructor and prototype keys", () => {
  for (const testCase of cases) {
    const input = JSON.stringify(testCase.args.map((arg) => (arg === undefined ? null : arg)));
    const label = `${testCase.family} / ${testCase.form}: parse(${input})`;

    it(`${label} -> no pollution; ${testCase.note}`, () => {
      const findings = new Map<Entry, Finding>();

      for (const [entry, qs] of implementations) {
        // Each implementation is probed on its own, with the prototypes restored in between.
        restorePrototypes();
        const finding = probe(qs.parse, testCase.args);
        findings.set(entry, finding);
        allFindings.push({ label, entry, finding });
        console.info(`[probe] ${entry} | ${label} | ${describeFinding(finding)}`);
        restorePrototypes();
      }

      const original = findings.get("original")!;
      expect(original.threw, `${label} original must not throw`).toBeNull();

      // Finding: does the ORIGINAL pollute or replace a prototype?
      expect(original.prototypesChanged, `${label}: prototypes changed by original`).toEqual([]);
      expect(original.sentinelsVisible, `${label}: sentinels visible on {} after original`).toEqual([]);
      expect(original.prototypeReplaced, `${label}: original result prototype replaced`).toBe(false);

      // The own keys the original creates (Reverse_Spec Q18 to Q20).
      expect(original.ownKeys, `${label}: own keys`).toEqual(testCase.keys);
      expect(original.ownValues, `${label}: own values`).toBe(JSON.stringify(testCase.values));
      expect(original.ownProtoProperty, `${label}: own __proto__ property`).toBe(false);

      // Both revived entries behave identically to the original.
      for (const entry of ["revived CJS", "revived ESM"] as const) {
        expect(findings.get(entry), `${label}: ${entry} vs original`).toEqual(original);
      }
    });
  }

  it("parse and decode are the same function in each entry, so the probes cover both", () => {
    for (const [entry, qs] of implementations) {
      expect(qs.decode === qs.parse, `${entry}: decode === parse`).toBe(true);
    }
  });

  it("the result of parse keeps Object.prototype for every probed key (checked on a returned object)", () => {
    for (const [entry, qs] of implementations) {
      for (const input of ["__proto__=x", "constructor=x", "prototype=x", "__proto__[x]=1&constructor[prototype][z]=1"]) {
        const result = qs.parse(input);
        expect(Object.getPrototypeOf(result), `${entry}: ${input}`).toBe(Object.prototype);
        expect(Object.getPrototypeOf(Object.getPrototypeOf(result)), `${entry}: ${input}`).toBeNull();
      }
    }
  });

  it("verdict: no probe demonstrates real prototype pollution (printed per entry)", () => {
    const polluting = allFindings.filter(({ finding }) => polluted(finding));
    for (const [entry] of implementations) {
      const forEntry = allFindings.filter((item) => item.entry === entry);
      const count = forEntry.filter(({ finding }) => polluted(finding)).length;
      console.info(
        `[probe] VERDICT ${entry}: real prototype pollution demonstrated: ${count > 0 ? "YES" : "NO"} (${count} of ${forEntry.length} probes)`,
      );
    }
    expect(polluting.map(({ label, entry }) => `${entry} | ${label}`)).toEqual([]);
    expect(allFindings.length).toBe(cases.length * implementations.length);
  });
});

describe("prototype-pollution probes: a throwing parse must not touch prototypes", () => {
  it("parse('__proto__=x&%') throws URIError and leaves Object.prototype unchanged", () => {
    for (const [entry, qs] of implementations) {
      restorePrototypes();
      const finding = probe(qs.parse, ["__proto__=x&%"]);
      console.info(`[probe] ${entry} | __proto__ / malformed escape: parse("__proto__=x&%") | ${describeFinding(finding)}`);
      expect(finding.threw, entry).toBe("URIError: URI malformed");
      expect(finding.prototypesChanged, entry).toEqual([]);
      expect(finding.sentinelsVisible, entry).toEqual([]);
      restorePrototypes();
    }
  });
});
