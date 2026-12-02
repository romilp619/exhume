/**
 * Differential_Tests for the revived ip package (original ip@2.0.1 through the Original_Alias
 * `original-ip`, compared with both revived entry points).
 *
 * This file holds the metamorphic property for CVE-2024-29415 (Property 34) and the equivalence
 * properties of every export except the host-dependent `address` (Property 35, covered for
 * `address` by test/address.test.ts).
 */
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as revivedEsm from "../dist/index.js";
import { changedByCve2024_29415, matchesAnyChange, referenceOutcome } from "./change-predicates.js";
import { type Outcome, captureOutcome, describeOutcome, differenceMessage, outcomesEqual } from "./compare.js";
import { differentialProperty } from "./report.js";

type IpFunction = (...args: unknown[]) => unknown;
type Entry = "CJS" | "ESM";

const require = createRequire(import.meta.url);
const originalIp = require("original-ip") as Record<string, IpFunction>;
const revivedCjs = require("../dist/index.cjs") as Record<string, IpFunction>;
const revivedEntries: ReadonlyArray<readonly [Entry, Record<string, IpFunction>]> = [
  ["CJS", revivedCjs],
  ["ESM", revivedEsm as unknown as Record<string, IpFunction>],
];

const CLASSIFIERS = ["isPublic", "isPrivate", "isLoopback"] as const;

// ---------------------------------------------------------------------------------------------
// Generators for non-canonical address spellings
// ---------------------------------------------------------------------------------------------

/** Octet values, biased towards the boundaries of loopback and private ranges. */
const octetArbitrary = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(0, 1, 2, 10, 16, 31, 127, 128, 168, 169, 172, 192, 254, 255) },
  { weight: 2, arbitrary: fc.integer({ min: 0, max: 255 }) },
);

/** A 32-bit address biased towards loopback, private, link-local, and unspecified ranges. */
const addressLongArbitrary: fc.Arbitrary<number> = fc.oneof(
  { weight: 2, arbitrary: fc.tuple(fc.constant(127), octetArbitrary, octetArbitrary, octetArbitrary) },
  { weight: 2, arbitrary: fc.tuple(fc.constant(10), octetArbitrary, octetArbitrary, octetArbitrary) },
  { weight: 2, arbitrary: fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), octetArbitrary, octetArbitrary) },
  { weight: 2, arbitrary: fc.tuple(fc.constant(192), fc.constant(168), octetArbitrary, octetArbitrary) },
  { weight: 1, arbitrary: fc.tuple(fc.constant(169), fc.constant(254), octetArbitrary, octetArbitrary) },
  { weight: 1, arbitrary: fc.tuple(fc.constant(0), octetArbitrary, octetArbitrary, octetArbitrary) },
  { weight: 2, arbitrary: fc.tuple(octetArbitrary, octetArbitrary, octetArbitrary, octetArbitrary) },
).map(([a, b, c, d]) => ((a * 256 + b) * 256 + c) * 256 + d);

type NumberStyle = "decimal" | "hex-lower" | "hex-upper" | "octal" | "padded-decimal" | "padded-octal";
const numberStyleArbitrary = fc.constantFrom<NumberStyle>(
  "decimal",
  "hex-lower",
  "hex-upper",
  "octal",
  "padded-decimal",
  "padded-octal",
);

function renderNumber(value: number, style: NumberStyle, padding: number): string {
  const zeros = "0".repeat(padding);
  switch (style) {
    case "decimal":
      return String(value);
    case "hex-lower":
      return `0x${zeros}${value.toString(16)}`;
    case "hex-upper":
      return `0X${zeros}${value.toString(16).toUpperCase()}`;
    case "octal":
      return `0${value.toString(8)}`;
    case "padded-decimal":
      return `${zeros}${value}`;
    case "padded-octal":
      return `0${zeros}${value.toString(8)}`;
  }
}

const paddingArbitrary = fc.integer({ min: 0, max: 3 });

/** Dotted spellings with 1 to 4 parts, each part in decimal, hexadecimal, or octal form. */
const dottedArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    addressLongArbitrary,
    fc.integer({ min: 1, max: 4 }),
    fc.array(fc.tuple(numberStyleArbitrary, paddingArbitrary), { minLength: 4, maxLength: 4 }),
  )
  .map(([address, partCount, styles]) => {
    // The last part covers the remaining bytes, as in inet_aton: a.b, a.b.c, a.b.c.d.
    const bytes = [(address >>> 24) & 255, (address >>> 16) & 255, (address >>> 8) & 255, address & 255];
    const leading = bytes.slice(0, partCount - 1);
    let last = 0;
    for (const byte of bytes.slice(partCount - 1)) last = last * 256 + byte;
    return [...leading, last]
      .map((value, index) => renderNumber(value, styles[index]![0], styles[index]![1]))
      .join(".");
  });

/** Single-integer spellings in decimal, hexadecimal, and octal form, with optional padding. */
const integerFormArbitrary: fc.Arbitrary<string> = fc
  .tuple(addressLongArbitrary, numberStyleArbitrary, paddingArbitrary)
  .map(([address, style, padding]) => renderNumber(address, style, padding));

/** The 8 groups of an IPv6 address, biased towards zero groups and the special prefixes. */
const ipv6GroupsArbitrary: fc.Arbitrary<number[]> = fc
  .tuple(
    fc.constantFrom<"loopback" | "unspecified" | "link-local" | "unique-local" | "mapped" | "any">(
      "loopback",
      "unspecified",
      "link-local",
      "unique-local",
      "mapped",
      "any",
    ),
    fc.array(fc.oneof({ weight: 3, arbitrary: fc.constant(0) }, { weight: 2, arbitrary: fc.integer({ min: 0, max: 0xffff }) }), {
      minLength: 8,
      maxLength: 8,
    }),
    fc.integer({ min: 0, max: 0x3ff }),
    fc.integer({ min: 0xfc00, max: 0xfdff }),
  )
  .map(([kind, random, linkLocalSuffix, uniqueLocal]) => {
    switch (kind) {
      case "loopback":
        return [0, 0, 0, 0, 0, 0, 0, 1];
      case "unspecified":
        return [0, 0, 0, 0, 0, 0, 0, 0];
      case "link-local":
        return [0xfe80 + (linkLocalSuffix & 0x3f), ...random.slice(1)];
      case "unique-local":
        return [uniqueLocal, ...random.slice(1)];
      case "mapped":
        return [0, 0, 0, 0, 0, 0xffff, random[6]!, random[7]!];
      case "any":
        return random;
    }
  });

type IPv6Spelling = {
  groups: number[];
  padded: boolean[];
  upper: boolean;
  compressStart: number;
  compressLength: number;
};

/** Zero-padded, mixed-case, and `::`-compressed spellings of an IPv6 address. */
const ipv6Arbitrary: fc.Arbitrary<string> = fc
  .record<IPv6Spelling>({
    groups: ipv6GroupsArbitrary,
    padded: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
    upper: fc.boolean(),
    compressStart: fc.integer({ min: 0, max: 8 }),
    compressLength: fc.integer({ min: 0, max: 8 }),
  })
  .map(({ groups, padded, upper, compressStart, compressLength }) => {
    const words = groups.map((group, index) => {
      const hex = group.toString(16);
      const text = padded[index]! ? hex.padStart(4, "0") : hex;
      return upper ? text.toUpperCase() : text;
    });
    // Compress only a run of zero groups, otherwise the text would name another address.
    let length = 0;
    while (
      length < compressLength &&
      compressStart + length < 8 &&
      groups[compressStart + length] === 0
    ) {
      length += 1;
    }
    if (length === 0) return words.join(":");
    return `${words.slice(0, compressStart).join(":")}::${words.slice(compressStart + length).join(":")}`;
  });

/** IPv4-mapped IPv6 spellings: dotted tail or hexadecimal groups, mixed case, extra zero groups. */
const ipv4MappedArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    addressLongArbitrary,
    fc.constantFrom("::ffff:", "::FFFF:", "::fFFf:", "0:0:0:0:0:ffff:", "0000:0000:0000:0000:0000:ffff:", "0:0:0:0:0:FFFF:", "::0:ffff:", "0::ffff:"),
    fc.constantFrom<"dotted" | "hex" | "hex-padded" | "hex-upper">("dotted", "hex", "hex-padded", "hex-upper"),
    fc.boolean(),
  )
  .map(([address, prefix, tail, zeroPaddedOctet]) => {
    const bytes = [(address >>> 24) & 255, (address >>> 16) & 255, (address >>> 8) & 255, address & 255];
    const high = (bytes[0]! << 8) | bytes[1]!;
    const low = (bytes[2]! << 8) | bytes[3]!;
    switch (tail) {
      case "dotted":
        // A leading zero in an octet makes the tail non-strict: no canonical form, original behavior.
        return `${prefix}${zeroPaddedOctet ? `0${bytes[0]}` : bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
      case "hex":
        return `${prefix}${high.toString(16)}:${low.toString(16)}`;
      case "hex-padded":
        return `${prefix}${high.toString(16).padStart(4, "0")}:${low.toString(16).padStart(4, "0")}`;
      case "hex-upper":
        return `${prefix}${high.toString(16).toUpperCase()}:${low.toString(16).toUpperCase()}`;
    }
  });

/** Spellings that have no canonical form, so both versions keep the original result or error. */
const noCanonicalFormArbitrary: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    "localhost",
    "1.2.3.4.5",
    "::1 ",
    "127.0.0.1abc",
    "0b1111111000000000000000000000001",
    "fe80:",
    "::127.0.0.1",
    "::ffff:127.1",
    "",
  ),
  fc.string({ maxLength: 20 }),
);

const nonCanonicalAddressArbitrary: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: dottedArbitrary },
  { weight: 2, arbitrary: integerFormArbitrary },
  { weight: 3, arbitrary: ipv6Arbitrary },
  { weight: 3, arbitrary: ipv4MappedArbitrary },
  { weight: 1, arbitrary: noCanonicalFormArbitrary },
);

// ---------------------------------------------------------------------------------------------
// Property
// ---------------------------------------------------------------------------------------------

function callOutcome(target: Record<string, IpFunction>, fn: string, addr: string) {
  const target_fn = target[fn];
  if (target_fn === undefined) throw new Error(`missing export ${fn}`);
  return captureOutcome(() => target_fn(addr));
}

// Feature: resurrection, Property 34: Non-canonical addresses classify like their canonical resolved form (metamorphic)
// Validates: Requirements 10.7, 10.10, 5.5
differentialProperty(
  "isPublic/isPrivate/isLoopback classify non-canonical addresses like their canonical resolved form (CJS and ESM)",
  nonCanonicalAddressArbitrary,
  (addr) => {
    const input = fc.stringify(addr);
    for (const fn of CLASSIFIERS) {
      const original = callOutcome(originalIp, fn, addr);
      // Reference output for inputs in the Behavior_Change class: the original on the canonical form.
      // Otherwise: the original on the raw input.
      const changed = changedByCve2024_29415(fn, addr);
      const expected = changed ? referenceOutcome(fn, addr) : original;

      for (const [entry, revived] of revivedEntries) {
        const actual = callOutcome(revived, fn, addr);
        if (!outcomesEqual(expected, actual)) {
          throw new Error(
            `${fn}: ${changed ? "input matches changedByCve2024_29415, expected the original on its canonical form" : "input outside changedByCve2024_29415, expected the original's outcome"}. ` +
              differenceMessage(entry, input, expected, actual),
          );
        }
      }
    }
  },
  2000,
);

// =============================================================================================
// Property 35: the revived ip is identical to the original off the change class
// =============================================================================================

const EXPECTED_EXPORT_NAMES: readonly string[] = [
  "address",
  "cidr",
  "cidrSubnet",
  "fromLong",
  "fromPrefixLen",
  "isEqual",
  "isLoopback",
  "isPrivate",
  "isPublic",
  "isV4Format",
  "isV6Format",
  "loopback",
  "mask",
  "normalizeToLong",
  "not",
  "or",
  "subnet",
  "toBuffer",
  "toLong",
  "toString",
];

const PROPERTY_RUNS = 1500;

type Mode = "method" | "detached";
type Target = Record<string, IpFunction>;
type Invoke = (target: Target, args: unknown[]) => unknown;

const modeArbitrary: fc.Arbitrary<Mode> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Mode>("method") },
  { weight: 1, arbitrary: fc.constant<Mode>("detached") },
);

function exportOf(target: Target, fn: string): IpFunction {
  const found = target[fn];
  if (found === undefined) throw new Error(`missing export ${fn}`);
  return found;
}

function invokeFor(fn: string, mode: Mode): Invoke {
  if (mode === "method") return (target, args) => exportOf(target, fn)(...args);
  // Detached call: the function is taken off the module and called without a receiver.
  return (target, args) => {
    const detached = exportOf(target, fn);
    return detached(...args);
  };
}

// ---------------------------------------------------------------------------------------------
// Comparison harness
// ---------------------------------------------------------------------------------------------

type CallRecord = { outcome: Outcome; after: unknown };

const SUBNET_PROBES: readonly unknown[] = [
  "192.168.1.130",
  "192.168.1.200",
  "1.2.3.4",
  "1.2.3.5",
  "10.0.0.1",
  "255.255.255.255",
  "0.0.0.0",
  "::1",
  "::ffff:1.2.3.4",
  "abc",
  "",
  undefined,
  5,
];

/**
 * The Subnet_Object carries a fresh `contains` closure on every call, so two equal results never
 * share it by reference. Replace it with its name, arity, and its answers on probe addresses.
 */
function normalizeReturned(value: unknown, probes: readonly unknown[]): unknown {
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<string, unknown>;
  const contains = record["contains"];
  if (typeof contains !== "function") return value;
  const probe = contains as (other: unknown) => unknown;
  const normalized: Record<string, unknown> = {
    "[keys]": Object.keys(record),
    "[plain]": Object.getPrototypeOf(value) === Object.prototype,
  };
  for (const key of Object.keys(record)) {
    normalized[key] =
      key === "contains"
        ? {
            name: contains.name,
            length: contains.length,
            answers: probes.map((other) => describeOutcome(captureOutcome(() => probe(other)))),
          }
        : record[key];
  }
  return normalized;
}

/** State of an argument after the call, for the functions that write into their arguments. */
function snapshotArg(arg: unknown): unknown {
  if (ArrayBuffer.isView(arg)) {
    return {
      view: Object.prototype.toString.call(arg),
      bytes: Array.from(new Uint8Array(arg.buffer, arg.byteOffset, arg.byteLength)),
    };
  }
  if (Array.isArray(arg)) return { array: [...arg] as unknown[], keys: Object.keys(arg), frozen: Object.isFrozen(arg) };
  if (typeof arg === "object" && arg !== null) return { object: { ...(arg as Record<string, unknown>) } };
  return arg;
}

function runCall(target: Target, invoke: Invoke, makeArgs: () => unknown[]): CallRecord {
  const args = makeArgs();
  const probes = [...SUBNET_PROBES, ...args.filter((arg): arg is string => typeof arg === "string")];
  const raw = captureOutcome(() => invoke(target, args));
  const outcome: Outcome = "returned" in raw ? { returned: normalizeReturned(raw.returned, probes) } : raw;
  return { outcome, after: args.map(snapshotArg) };
}

function describeInput(input: unknown): string {
  try {
    return fc.stringify(input);
  } catch {
    return String(input);
  }
}

function describeAfter(after: unknown): string {
  try {
    return JSON.stringify(after) ?? String(after);
  } catch {
    return String(after);
  }
}

/**
 * Asserts that both revived entries behave like the original on freshly built arguments:
 * equal returned values (deep equality), an Identical_Error, and the same state of the arguments
 * afterwards. Inputs in the Behavior_Change class (`matchesAnyChange`) must match the reference
 * output, the original on the canonical form. A difference throws with the input and both outputs.
 */
function assertEquivalent(fn: string, invoke: Invoke, makeArgs: () => unknown[], input: unknown): void {
  const original = runCall(originalIp, invoke, makeArgs);
  const args = makeArgs();
  const changed = matchesAnyChange(fn, args);
  const expected: CallRecord = changed ? { outcome: referenceOutcome(fn, args[0]), after: original.after } : original;
  const text = describeInput(input);

  for (const [entry, revived] of revivedEntries) {
    const actual = runCall(revived, invoke, makeArgs);
    const sameOutcome = outcomesEqual(expected.outcome, actual.outcome);
    const sameAfter = isDeepStrictEqual(expected.after, actual.after);
    if (!sameOutcome || !sameAfter) {
      const reason = changed
        ? `${fn}: input matches the change class, expected the original on its canonical form. `
        : `${fn}: input outside the change class, expected the original's outcome. `;
      throw new Error(
        `${reason}${differenceMessage(entry, text, expected.outcome, actual.outcome)}` +
          (sameAfter
            ? ""
            : `; arguments afterwards: original ${describeAfter(expected.after)}, revived ${describeAfter(actual.after)}`),
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Generators for the inputs of Property 35
// ---------------------------------------------------------------------------------------------

function quad(value: number): string {
  return `${(value >>> 24) & 255}.${(value >>> 16) & 255}.${(value >>> 8) & 255}.${value & 255}`;
}

/** Netmask for `bits` leading one bits, IPv4 dotted decimal. */
function prefixMask4(bits: number): string {
  return quad(bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0);
}

/** Netmask for `bits` leading one bits, IPv6 text with 8 groups (not compressed). */
function prefixMask6(bits: number): string {
  const groups: string[] = [];
  for (let group = 0; group < 8; group++) {
    const ones = Math.min(16, Math.max(0, bits - 16 * group));
    groups.push((ones === 0 ? 0 : (0xffff << (16 - ones)) & 0xffff).toString(16));
  }
  return groups.join(":");
}

/** Values that are not addresses: wrong types and the numeric edge cases. Never mutated by ip. */
const otherValueArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.constantFrom<unknown>(
      undefined,
      null,
      true,
      false,
      0,
      -0,
      1,
      -1,
      1.5,
      NaN,
      Infinity,
      -Infinity,
      1234,
      2130706433,
      4294967296,
      10n,
      2130706433n,
      {},
      [],
      ["1.2.3.4"],
      ["127.0.0.1"],
      ["::1"],
      [127],
      { toString: () => "1.2.3.4" },
      { toString: () => "127.0.0.1" },
      Object.create(null) as object,
      Symbol("x"),
      Buffer.from("127.0.0.1"),
      Buffer.from([1, 2, 3, 4]),
      new Uint8Array(4),
      "",
    ),
  },
  { weight: 1, arbitrary: fc.double() },
  { weight: 1, arbitrary: fc.integer() },
  { weight: 1, arbitrary: fc.bigInt() },
  { weight: 1, arbitrary: fc.boolean() },
);

const QUIRK_STRINGS: readonly string[] = [
  "",
  ":",
  "::",
  ":::",
  "::::",
  "1",
  "a",
  "abc",
  "12345",
  "1::2::3",
  "1:2:3",
  "1:2",
  "1:",
  ":1",
  "12345::",
  "1:2:3:4:5:6:7",
  "1:2:3:4:5:6:7:8",
  "1:2:3:4:5:6:7:8:",
  "1:2:3:4:5:6:7:8::",
  "1:2:3:4:5:6:7:8:9",
  "::1:2:3:4:5:6:7:8",
  "1.2.3.4:1.2.3.4",
  "1:2:3:4:5:6:7:1.2.3.4",
  "1.2.3.4:1",
  ":1.2.3.4",
  "256.1.1.1",
  "01.02.03.04",
  "999.999.999.999",
  "1.2.3",
  "1.2.3.4.5",
  "127.1",
  "127.0.0",
  "0x7f.1",
  "0X7F.1",
  "0177.0.0.1",
  "::ffff:1.2.3.4",
  "::ffff:127.0.0.1",
  "::ffff:10.0.0.1",
  "::1",
  "fe80::1",
  "FE80::1",
  "fe80::2",
  "fe80:",
  "fc00:",
  "fd00::1",
  " 1.2.3.4",
  "1.2.3.4\n",
  "\n1.2.3.4",
  "1.2.3.4a",
  "127.0.0.1abc",
  "0x",
  "0xzz",
  "08",
  "00",
  "0",
  "1..2",
  ".",
  "4294967295",
  "4294967296",
  "0xffffffff",
  "0xffffffff",
  "0x100000000",
  "0377.0377.0377.0377",
  "-1",
  "1e3",
  "1e9",
  "localhost",
  "1.2.3.4/24",
];

const QUIRK_ALPHABET: readonly string[] = [..."0123456789abcdefABCDEFxgz:./- \n"];

/** Strings that sit at the edges of the loose IPv4 and IPv6 format tests. */
const quirkStringArbitrary: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...QUIRK_STRINGS) },
  { weight: 4, arbitrary: fc.array(fc.constantFrom(...QUIRK_ALPHABET), { maxLength: 24 }).map((chars) => chars.join("")) },
  { weight: 2, arbitrary: fc.string({ maxLength: 30 }) },
);

const canonicalQuadArbitrary: fc.Arbitrary<string> = addressLongArbitrary.map(quad);

/** Addresses in the families of Property 34, plus canonical forms and the format-test quirks. */
const validishAddressArbitrary: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: canonicalQuadArbitrary },
  { weight: 3, arbitrary: ipv6Arbitrary },
  { weight: 3, arbitrary: ipv4MappedArbitrary },
  { weight: 2, arbitrary: dottedArbitrary },
  { weight: 1, arbitrary: integerFormArbitrary },
  { weight: 2, arbitrary: quirkStringArbitrary },
);

/** Address families of Property 34, quirk strings, canonical forms, and values of other types. */
const addressLikeArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 5, arbitrary: nonCanonicalAddressArbitrary },
  { weight: 3, arbitrary: quirkStringArbitrary },
  { weight: 2, arbitrary: canonicalQuadArbitrary },
  { weight: 2, arbitrary: ipv6Arbitrary },
  { weight: 3, arbitrary: otherValueArbitrary },
);

const maskArbitrary: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 32 }).map(prefixMask4) },
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 128 }).map(prefixMask6) },
  { weight: 3, arbitrary: validishAddressArbitrary },
);

function withOthers(base: fc.Arbitrary<unknown>): fc.Arbitrary<unknown> {
  return fc.oneof({ weight: 9, arbitrary: base }, { weight: 1, arbitrary: otherValueArbitrary });
}

/** Spellings of one IPv4 address as IPv4 text and as IPv6 text, so `isEqual` sees equal pairs. */
const sameAddressPairArbitrary: fc.Arbitrary<[string, string]> = fc
  .tuple(
    addressLongArbitrary,
    fc.constantFrom("::ffff:", "::", "0:0:0:0:0:ffff:", "0:0:0:0:0:0:", "::1:", "::ffff:0:", "0000:0::FFFF:", "::fffe:"),
    fc.boolean(),
  )
  .map(([address, prefix, upper]) => {
    const high = (address >>> 16).toString(16);
    const low = (address & 0xffff).toString(16);
    const v6 = `${prefix}${high}:${low}`;
    return [quad(address), upper ? v6.toUpperCase() : v6];
  });

const prefixTextArbitrary: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: -5, max: 140 }).map(String) },
  {
    weight: 4,
    arbitrary: fc.constantFrom("abc", "", "24abc", " 24", "24.9", "+24", "0x10", "1e1", "064", "-1", "033", "9999999999999999999", "0", "32", "33", "128", "129"),
  },
);

/** CIDR strings, near-CIDR strings, objects with a `split` method, and other values. */
const cidrInputArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 8, arbitrary: fc.tuple(validishAddressArbitrary, prefixTextArbitrary).map(([addr, prefix]) => `${addr}/${prefix}`) },
  { weight: 1, arbitrary: validishAddressArbitrary },
  { weight: 1, arbitrary: fc.tuple(validishAddressArbitrary, prefixTextArbitrary, prefixTextArbitrary).map(([a, p, q]) => `${a}/${p}/${q}`) },
  { weight: 1, arbitrary: quirkStringArbitrary },
  {
    weight: 1,
    arbitrary: fc.constantFrom<unknown>(
      { split: () => ["1.2.3.4", "24"] },
      { split: () => ["1.2.3.4"] },
      { split: () => ["::1", "128", "x"] },
    ),
  },
  { weight: 1, arbitrary: otherValueArbitrary },
);

const familyArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.constantFrom<unknown>(
      undefined,
      4,
      6,
      "ipv4",
      "ipv6",
      "IPv4",
      "IPv6",
      "IPV6",
      "foo",
      "",
      "ipv 4",
      null,
      0,
      false,
      5,
      true,
      5n,
      {},
      ["ipv6"],
      Symbol("family"),
    ),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 6 }) },
  { weight: 1, arbitrary: fc.integer({ min: -2, max: 8 }) },
);

const prefixLengthArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: -5, max: 140 }) },
  {
    weight: 3,
    arbitrary: fc.constantFrom<unknown>(undefined, null, NaN, Infinity, -Infinity, "abc", "24", "", " ", 1.5, 7.5, 32.5, -0, true, false, {}, [], [24], 2 ** 31, 10n),
  },
  { weight: 1, arbitrary: fc.double() },
  { weight: 1, arbitrary: fc.integer().map(String) },
);

// ---------------------------------------------------------------------------------------------
// Export set and shape
// ---------------------------------------------------------------------------------------------

describe("Property 35: export set of the revived entry points", () => {
  it("the original exports exactly the 20 names of the Reverse_Spec", () => {
    expect(Object.keys(originalIp).sort()).toEqual([...EXPECTED_EXPORT_NAMES]);
  });

  it("CJS entry: exactly the 20 export names, all functions, no default or __esModule", () => {
    expect(Object.keys(revivedCjs).sort()).toEqual([...EXPECTED_EXPORT_NAMES]);
    expect(Object.getOwnPropertyNames(revivedCjs).sort()).toEqual([...EXPECTED_EXPORT_NAMES]);
    expect(Object.getPrototypeOf(revivedCjs)).toBe(Object.prototype);
    expect(revivedCjs["default"]).toBeUndefined();
    expect(revivedCjs["__esModule"]).toBeUndefined();
    for (const name of EXPECTED_EXPORT_NAMES) expect(typeof revivedCjs[name]).toBe("function");
  });

  it("ESM entry: exactly the 20 named exports plus default, with default carrying the same functions", () => {
    const esm = revivedEsm as unknown as Record<string, unknown>;
    expect(Object.keys(esm).filter((name) => name !== "default").sort()).toEqual([...EXPECTED_EXPORT_NAMES]);
    const defaultExport = esm["default"] as Record<string, unknown>;
    expect(typeof defaultExport).toBe("object");
    expect(Object.keys(defaultExport).sort()).toEqual([...EXPECTED_EXPORT_NAMES]);
    for (const name of EXPECTED_EXPORT_NAMES) {
      expect(typeof esm[name]).toBe("function");
      expect(defaultExport[name]).toBe(esm[name]);
    }
  });

  it("every export has the same arity and name as the original (CJS and ESM)", () => {
    for (const [entry, revived] of revivedEntries) {
      for (const name of EXPECTED_EXPORT_NAMES) {
        const original = exportOf(originalIp, name);
        const actual = exportOf(revived, name);
        expect({ entry, name, length: actual.length, fnName: actual.name }).toEqual({
          entry,
          name,
          length: original.length,
          fnName: original.name,
        });
      }
    }
  });

  it("String(module) behaves like the original (the toString export shadows Object.prototype.toString)", () => {
    const original = captureOutcome(() => String(originalIp));
    for (const [entry, revived] of revivedEntries) {
      const actual = captureOutcome(() => String(revived));
      expect(outcomesEqual(original, actual), `${entry}: ${describeOutcome(original)} vs ${describeOutcome(actual)}`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// toBuffer
// ---------------------------------------------------------------------------------------------

type BuffSpec =
  | { kind: "none" }
  | { kind: "value"; value: unknown }
  | { kind: "buffer"; length: number; fill: number }
  | { kind: "uint8"; length: number; fill: number }
  | { kind: "array"; values: number[] }
  | { kind: "frozen-array"; values: number[] }
  | { kind: "object" };

function buildBuff(spec: BuffSpec): unknown {
  switch (spec.kind) {
    case "none":
      return undefined;
    case "value":
      return spec.value;
    case "buffer":
      return Buffer.alloc(spec.length, spec.fill);
    case "uint8":
      return new Uint8Array(spec.length).fill(spec.fill);
    case "array":
      return [...spec.values];
    case "frozen-array":
      return Object.freeze([...spec.values]);
    case "object":
      return {};
  }
}

const sizedBufferArbitrary = fc.record({ length: fc.integer({ min: 0, max: 24 }), fill: fc.integer({ min: 0, max: 255 }) });

const buffSpecArbitrary: fc.Arbitrary<BuffSpec> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<BuffSpec>({ kind: "none" }) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom<unknown>(null, 0, "", false, NaN, "abc", 5, true)
      .map((value): BuffSpec => ({ kind: "value", value })),
  },
  { weight: 3, arbitrary: sizedBufferArbitrary.map((size): BuffSpec => ({ kind: "buffer", ...size })) },
  { weight: 1, arbitrary: sizedBufferArbitrary.map((size): BuffSpec => ({ kind: "uint8", ...size })) },
  {
    weight: 2,
    arbitrary: fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 20 }).map((values): BuffSpec => ({ kind: "array", values })),
  },
  {
    weight: 1,
    arbitrary: fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 6 }).map((values): BuffSpec => ({ kind: "frozen-array", values })),
  },
  { weight: 1, arbitrary: fc.constant<BuffSpec>({ kind: "object" }) },
);

/** Offsets: coerced with `~~`. No value may make the allocation huge. */
const offsetArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 3, arbitrary: fc.constant(undefined) },
  { weight: 6, arbitrary: fc.integer({ min: -8, max: 40 }) },
  {
    weight: 3,
    arbitrary: fc.constantFrom<unknown>(null, NaN, Infinity, -Infinity, -0, "3", "abc", "", 1.7, -1.7, 2 ** 31, 2 ** 32, 2 ** 32 + 1, true, false, {}, [], [2]),
  },
);

const toBufferIpArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 3, arbitrary: validishAddressArbitrary },
  { weight: 2, arbitrary: nonCanonicalAddressArbitrary },
  { weight: 1, arbitrary: otherValueArbitrary },
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "toBuffer returns the same buffer, written bytes, or Identical_Error for any ip, buff, and offset (CJS and ESM)",
  fc.record({ mode: modeArbitrary, ip: toBufferIpArbitrary, buff: buffSpecArbitrary, offset: offsetArbitrary }),
  (input) =>
    assertEquivalent("toBuffer", invokeFor("toBuffer", input.mode), () => [input.ip, buildBuff(input.buff), input.offset], input),
  PROPERTY_RUNS,
);

type ReceiverKind = "self" | "undefined" | "null" | "empty" | "number" | "string" | "v4-always" | "v6-always" | "module-copy";

function buildReceiver(kind: ReceiverKind, target: Target): unknown {
  switch (kind) {
    case "self":
      return target;
    case "undefined":
      return undefined;
    case "null":
      return null;
    case "empty":
      return {};
    case "number":
      return 5;
    case "string":
      return "ip";
    case "v4-always":
      return { isV4Format: () => true };
    case "v6-always":
      return { isV4Format: () => false, isV6Format: () => true };
    case "module-copy":
      return {
        isV4Format: exportOf(target, "isV4Format"),
        isV6Format: exportOf(target, "isV6Format"),
        toBuffer: exportOf(target, "toBuffer"),
      };
  }
}

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "toBuffer reads this.isV4Format, this.isV6Format, and this.toBuffer from its receiver like the original (CJS and ESM)",
  fc.record({
    receiver: fc.constantFrom<ReceiverKind>("self", "undefined", "null", "empty", "number", "string", "v4-always", "v6-always", "module-copy"),
    ip: toBufferIpArbitrary,
    buff: buffSpecArbitrary,
    offset: offsetArbitrary,
  }),
  (input) => {
    const invoke: Invoke = (target, args) =>
      exportOf(target, "toBuffer").call(buildReceiver(input.receiver, target), ...args);
    assertEquivalent("toBuffer", invoke, () => [input.ip, buildBuff(input.buff), input.offset], input);
  },
  PROPERTY_RUNS,
);

// ---------------------------------------------------------------------------------------------
// toString
// ---------------------------------------------------------------------------------------------

type ToStringBuffSpec =
  | { kind: "buffer"; bytes: number[] }
  | { kind: "array"; values: number[] }
  | { kind: "uint16"; values: number[] }
  | { kind: "string"; value: string }
  | { kind: "array-like"; length: number; values: number[] }
  | { kind: "value"; value: unknown };

function buildToStringBuff(spec: ToStringBuffSpec): unknown {
  switch (spec.kind) {
    case "buffer":
      return Buffer.from(spec.bytes);
    case "array":
      return [...spec.values];
    case "uint16":
      return new Uint16Array(spec.values);
    case "string":
      return spec.value;
    case "array-like":
      return { length: spec.length, ...Object.fromEntries(spec.values.map((value, index) => [String(index), value])) };
    case "value":
      return spec.value;
  }
}

/** Bytes with many zeros, so the `::` compression of `toString` meets runs, gaps, and lone zeros. */
function zeroHeavyBytes(minLength: number, maxLength: number): fc.Arbitrary<number[]> {
  return fc.array(
    fc.oneof({ weight: 3, arbitrary: fc.constant(0) }, { weight: 2, arbitrary: fc.integer({ min: 0, max: 255 }) }),
    { minLength, maxLength },
  );
}

const toStringBuffArbitrary: fc.Arbitrary<ToStringBuffSpec> = fc.oneof(
  { weight: 3, arbitrary: zeroHeavyBytes(16, 16).map((bytes): ToStringBuffSpec => ({ kind: "buffer", bytes })) },
  { weight: 3, arbitrary: zeroHeavyBytes(4, 4).map((bytes): ToStringBuffSpec => ({ kind: "buffer", bytes })) },
  { weight: 2, arbitrary: zeroHeavyBytes(0, 24).map((bytes): ToStringBuffSpec => ({ kind: "buffer", bytes })) },
  {
    weight: 2,
    arbitrary: fc
      .array(fc.integer({ min: -300, max: 70000 }), { maxLength: 18 })
      .map((values): ToStringBuffSpec => ({ kind: "array", values })),
  },
  {
    weight: 1,
    arbitrary: fc.array(fc.integer({ min: 0, max: 70000 }), { maxLength: 6 }).map((values): ToStringBuffSpec => ({ kind: "uint16", values })),
  },
  { weight: 1, arbitrary: fc.string({ maxLength: 8 }).map((value): ToStringBuffSpec => ({ kind: "string", value })) },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.integer({ min: 0, max: 6 }), fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 6 }))
      .map(([length, values]): ToStringBuffSpec => ({ kind: "array-like", length, values })),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom<unknown>(undefined, null, 5, true, {}, "1.2.3.4")
      .map((value): ToStringBuffSpec => ({ kind: "value", value })),
  },
);

const toStringOffsetArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 3, arbitrary: fc.constant(undefined) },
  { weight: 6, arbitrary: fc.integer({ min: -3, max: 20 }) },
  { weight: 2, arbitrary: fc.constantFrom<unknown>(null, NaN, Infinity, -Infinity, -0, "2", "abc", 1.5, true, {}, [1]) },
);

const toStringLengthArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 3, arbitrary: fc.constant(undefined) },
  { weight: 4, arbitrary: fc.constantFrom<unknown>(4, 16) },
  { weight: 3, arbitrary: fc.integer({ min: -2, max: 20 }) },
  { weight: 2, arbitrary: fc.constantFrom<unknown>(0, null, NaN, "4", "16", 1.5, Infinity, true, {}) },
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "toString returns the same text, empty array, or Identical_Error for any buff, offset, and length (CJS and ESM)",
  fc.record({ mode: modeArbitrary, buff: toStringBuffArbitrary, offset: toStringOffsetArbitrary, length: toStringLengthArbitrary }),
  (input) =>
    assertEquivalent(
      "toString",
      invokeFor("toString", input.mode),
      () => [buildToStringBuff(input.buff), input.offset, input.length],
      input,
    ),
  PROPERTY_RUNS,
);

// ---------------------------------------------------------------------------------------------
// Format tests and classifiers
// ---------------------------------------------------------------------------------------------

const singleValueArbitrary = fc.record({ mode: modeArbitrary, value: addressLikeArbitrary });

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "isV4Format returns the same boolean or Identical_Error for any value (CJS and ESM)",
  singleValueArbitrary,
  (input) => assertEquivalent("isV4Format", invokeFor("isV4Format", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "isV6Format returns the same boolean or Identical_Error for any value (CJS and ESM)",
  singleValueArbitrary,
  (input) => assertEquivalent("isV6Format", invokeFor("isV6Format", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "isPrivate equals the original, or its reference output when changedByCve2024_29415, for any value (CJS and ESM)",
  singleValueArbitrary,
  (input) => assertEquivalent("isPrivate", invokeFor("isPrivate", input.mode), () => [input.value], input),
  2000,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "isPublic equals the original, or its reference output when changedByCve2024_29415, for any value (CJS and ESM)",
  singleValueArbitrary,
  (input) => assertEquivalent("isPublic", invokeFor("isPublic", input.mode), () => [input.value], input),
  2000,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "isLoopback equals the original, or its reference output when changedByCve2024_29415, for any value (CJS and ESM)",
  singleValueArbitrary,
  (input) => assertEquivalent("isLoopback", invokeFor("isLoopback", input.mode), () => [input.value], input),
  2000,
);

// ---------------------------------------------------------------------------------------------
// fromPrefixLen and loopback
// ---------------------------------------------------------------------------------------------

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "fromPrefixLen returns the same netmask or Identical_Error for any prefix length and family (CJS and ESM)",
  fc.record({ mode: modeArbitrary, prefixlen: prefixLengthArbitrary, family: familyArbitrary }),
  (input) =>
    assertEquivalent("fromPrefixLen", invokeFor("fromPrefixLen", input.mode), () => [input.prefixlen, input.family], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "loopback returns the same address or Identical_Error for any family (CJS and ESM)",
  fc.record({ mode: modeArbitrary, family: familyArbitrary }),
  (input) => assertEquivalent("loopback", invokeFor("loopback", input.mode), () => [input.family], input),
  PROPERTY_RUNS,
);

// ---------------------------------------------------------------------------------------------
// Binary operations on addresses: mask, or, isEqual
// ---------------------------------------------------------------------------------------------

const addressMaskPairArbitrary = fc.record({
  mode: modeArbitrary,
  a: withOthers(validishAddressArbitrary),
  b: withOthers(maskArbitrary),
});

const addressPairArbitrary = fc.record({
  mode: modeArbitrary,
  a: withOthers(validishAddressArbitrary),
  b: withOthers(validishAddressArbitrary),
});

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "mask returns the same masked address or Identical_Error for any address and mask (CJS and ESM)",
  addressMaskPairArbitrary,
  (input) => assertEquivalent("mask", invokeFor("mask", input.mode), () => [input.a, input.b], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "or returns the same address or Identical_Error for any two addresses, including mixed families (CJS and ESM)",
  fc.oneof(
    { weight: 3, arbitrary: addressPairArbitrary },
    { weight: 2, arbitrary: addressMaskPairArbitrary },
  ),
  (input) => assertEquivalent("or", invokeFor("or", input.mode), () => [input.a, input.b], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "isEqual returns the same boolean or Identical_Error for any two addresses, including equal IPv4 and IPv6 spellings (CJS and ESM)",
  fc.oneof(
    { weight: 3, arbitrary: addressPairArbitrary },
    {
      weight: 3,
      arbitrary: fc
        .tuple(modeArbitrary, sameAddressPairArbitrary, fc.boolean())
        .map(([mode, [v4, v6], swap]) => ({ mode, a: swap ? v6 : v4, b: swap ? v4 : v6 }) as { mode: Mode; a: unknown; b: unknown }),
    },
    {
      weight: 1,
      arbitrary: fc
        .tuple(modeArbitrary, validishAddressArbitrary)
        .map(([mode, address]) => ({ mode, a: address, b: address }) as { mode: Mode; a: unknown; b: unknown }),
    },
  ),
  (input) => assertEquivalent("isEqual", invokeFor("isEqual", input.mode), () => [input.a, input.b], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "not returns the same complement or Identical_Error for any address (CJS and ESM)",
  fc.record({ mode: modeArbitrary, value: withOthers(validishAddressArbitrary) }),
  (input) => assertEquivalent("not", invokeFor("not", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);

// ---------------------------------------------------------------------------------------------
// CIDR, subnets, and integer conversion
// ---------------------------------------------------------------------------------------------

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "cidr returns the same network address or Identical_Error for any CIDR string or value (CJS and ESM)",
  fc.record({ mode: modeArbitrary, value: cidrInputArbitrary }),
  (input) => assertEquivalent("cidr", invokeFor("cidr", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "subnet returns the same Subnet_Object (fields, key order, contains answers) or Identical_Error (CJS and ESM)",
  fc.oneof(
    { weight: 3, arbitrary: addressMaskPairArbitrary },
    {
      weight: 3,
      arbitrary: fc.record({
        mode: modeArbitrary,
        a: validishAddressArbitrary as fc.Arbitrary<unknown>,
        b: fc.integer({ min: 0, max: 32 }).map(prefixMask4) as fc.Arbitrary<unknown>,
      }),
    },
  ),
  (input) => assertEquivalent("subnet", invokeFor("subnet", input.mode), () => [input.a, input.b], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "cidrSubnet returns the same Subnet_Object (fields, key order, contains answers) or Identical_Error (CJS and ESM)",
  fc.record({ mode: modeArbitrary, value: cidrInputArbitrary }),
  (input) => assertEquivalent("cidrSubnet", invokeFor("cidrSubnet", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "toLong returns the same integer or Identical_Error for any address or value (CJS and ESM)",
  fc.record({ mode: modeArbitrary, value: withOthers(validishAddressArbitrary) }),
  (input) => assertEquivalent("toLong", invokeFor("toLong", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);

const integerInputArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: -(2 ** 31) - 5, max: 2 ** 32 + 5 }) },
  { weight: 2, arbitrary: fc.integer({ min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER }) },
  { weight: 1, arbitrary: fc.double() },
  { weight: 1, arbitrary: fc.integer().map(String) },
  { weight: 1, arbitrary: quirkStringArbitrary },
  { weight: 2, arbitrary: otherValueArbitrary },
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "fromLong returns the same dotted decimal text or Identical_Error for any number or value (CJS and ESM)",
  fc.record({ mode: modeArbitrary, value: integerInputArbitrary }),
  (input) => assertEquivalent("fromLong", invokeFor("fromLong", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);

// Feature: resurrection, Property 35: Revived ip is identical to the original off the change class
// Validates: Requirements 10.8, 5.2, 5.3, 5.4, 5.7, 5.9
differentialProperty(
  "normalizeToLong returns the same integer or Identical_Error for decimal, hex, octal, and malformed spellings (CJS and ESM)",
  fc.record({ mode: modeArbitrary, value: addressLikeArbitrary }),
  (input) => assertEquivalent("normalizeToLong", invokeFor("normalizeToLong", input.mode), () => [input.value], input),
  PROPERTY_RUNS,
);
