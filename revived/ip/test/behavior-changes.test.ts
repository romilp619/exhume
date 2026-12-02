/**
 * Behavior_Change example tests for CVE-2024-29415: one test per input in
 * behavior-changes.json, plus the explicit outcomes of Requirement 10.3 to 10.6.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as revivedEsm from "../dist/index.js";
import { canonicalAddress, changedByCve2024_29415, matchesAnyChange, referenceOutcome } from "./change-predicates.js";
import { captureOutcome } from "./compare.js";

type IpFunction = (...args: unknown[]) => unknown;
type Entry = "CJS" | "ESM";

const require = createRequire(import.meta.url);
const originalIp = require("original-ip") as Record<string, IpFunction>;
const revivedCjs = require("../dist/index.cjs") as Record<string, IpFunction>;
const revivedEntries: ReadonlyArray<readonly [Entry, Record<string, IpFunction>]> = [
  ["CJS", revivedCjs],
  ["ESM", revivedEsm as unknown as Record<string, IpFunction>],
];

type ManifestChange = {
  cve: string;
  function: string;
  exampleInputs: unknown[];
  originalOutput: unknown;
  revivedOutput: unknown;
};

function isManifestChange(value: unknown): value is ManifestChange {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["cve"] === "string" &&
    typeof record["function"] === "string" &&
    Array.isArray(record["exampleInputs"]) &&
    "originalOutput" in record &&
    "revivedOutput" in record
  );
}

function readManifest(): ManifestChange[] {
  const path = fileURLToPath(new URL("../behavior-changes.json", import.meta.url));
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  const changes = (parsed as { behaviorChanges?: unknown }).behaviorChanges;
  if (!Array.isArray(changes) || !changes.every(isManifestChange)) {
    throw new Error("behavior-changes.json has no valid behaviorChanges list");
  }
  return changes;
}

function call(target: Record<string, IpFunction>, fn: string, args: readonly unknown[]) {
  const target_fn = target[fn];
  if (target_fn === undefined) throw new Error(`missing export ${fn}`);
  return captureOutcome(() => target_fn(...args));
}

const manifest = readManifest();

describe("behavior-changes.json, one test per manifest input", () => {
  it("lists CVE-2024-29415 with 6 inputs for each of the 3 functions", () => {
    expect(manifest).toHaveLength(18);
    expect(new Set(manifest.map((change) => change.cve))).toEqual(new Set(["CVE-2024-29415"]));
    for (const fn of ["isLoopback", "isPrivate", "isPublic"]) {
      expect(manifest.filter((change) => change.function === fn)).toHaveLength(6);
    }
  });

  for (const change of manifest) {
    const label = `${change.function}(${change.exampleInputs.map((input) => JSON.stringify(input)).join(", ")})`;

    it(`${label}: original returns ${String(change.originalOutput)}`, () => {
      expect(call(originalIp, change.function, change.exampleInputs)).toEqual({ returned: change.originalOutput });
    });

    for (const [entry, revived] of revivedEntries) {
      it(`${label}: revived ${entry} returns ${String(change.revivedOutput)}`, () => {
        expect(call(revived, change.function, change.exampleInputs)).toEqual({ returned: change.revivedOutput });
      });
    }

    it(`${label}: revived output equals the original on the canonical form`, () => {
      expect(referenceOutcome(change.function, change.exampleInputs[0])).toEqual({ returned: change.revivedOutput });
    });

    it(`${label}: Change_Predicate matches exactly when the output changed`, () => {
      const changed = change.originalOutput !== change.revivedOutput;
      expect(changedByCve2024_29415(change.function, change.exampleInputs[0])).toBe(changed);
      expect(matchesAnyChange(change.function, change.exampleInputs)).toBe(changed);
    });
  }
});

type Triple = { isLoopback: boolean; isPrivate: boolean; isPublic: boolean };

/** Requirement 10.3 to 10.6, with the original's answers and the canonical form. */
const explicitCases: ReadonlyArray<{
  requirement: string;
  input: string;
  canonical: string;
  original: Triple;
  revived: Triple;
}> = [
  {
    requirement: "10.3",
    input: "127.1",
    canonical: "127.0.0.1",
    original: { isLoopback: false, isPrivate: false, isPublic: true },
    revived: { isLoopback: true, isPrivate: true, isPublic: false },
  },
  {
    // ip@2.0.1 already answers this one correctly (literal 0x7f. prefix match, Quirk Q76).
    requirement: "10.3",
    input: "0x7f.1",
    canonical: "127.0.0.1",
    original: { isLoopback: true, isPrivate: true, isPublic: false },
    revived: { isLoopback: true, isPrivate: true, isPublic: false },
  },
  {
    requirement: "10.4",
    input: "012.1.2.3",
    canonical: "10.1.2.3",
    original: { isLoopback: false, isPrivate: false, isPublic: true },
    revived: { isLoopback: false, isPrivate: true, isPublic: false },
  },
  {
    requirement: "10.5",
    input: "01200034567",
    canonical: "10.0.57.119",
    original: { isLoopback: false, isPrivate: false, isPublic: true },
    revived: { isLoopback: false, isPrivate: true, isPublic: false },
  },
  {
    requirement: "10.6",
    input: "000:0:0000::01",
    canonical: "::1",
    original: { isLoopback: false, isPrivate: false, isPublic: true },
    revived: { isLoopback: true, isPrivate: true, isPublic: false },
  },
  {
    requirement: "10.6",
    input: "::fFFf:127.0.0.1",
    canonical: "::ffff:127.0.0.1",
    original: { isLoopback: false, isPrivate: false, isPublic: true },
    revived: { isLoopback: true, isPrivate: true, isPublic: false },
  },
];

function triple(target: Record<string, IpFunction>, input: string): Record<keyof Triple, unknown> {
  const answer = (fn: keyof Triple) => {
    const outcome = call(target, fn, [input]);
    if (!("returned" in outcome)) throw new Error(`${fn}(${JSON.stringify(input)}) threw`);
    return outcome.returned;
  };
  return { isLoopback: answer("isLoopback"), isPrivate: answer("isPrivate"), isPublic: answer("isPublic") };
}

describe("Requirement 10.3 to 10.6 explicit outcomes", () => {
  for (const testCase of explicitCases) {
    describe(`${testCase.input} (Requirement ${testCase.requirement})`, () => {
      it("canonicalAddress resolves to the documented canonical form", () => {
        expect(canonicalAddress(testCase.input)).toBe(testCase.canonical);
      });

      it("original ip@2.0.1 answers as documented", () => {
        expect(triple(originalIp, testCase.input)).toEqual(testCase.original);
      });

      for (const [entry, revived] of revivedEntries) {
        it(`revived ${entry} answers as documented`, () => {
          expect(triple(revived, testCase.input)).toEqual(testCase.revived);
        });
      }

      it("revived answers equal the original on the canonical form", () => {
        expect(triple(originalIp, testCase.canonical)).toEqual(testCase.revived);
      });
    });
  }

  it("0x7f.1 is unchanged: original and revived agree, and no Change_Predicate matches", () => {
    for (const fn of ["isLoopback", "isPrivate", "isPublic"]) {
      expect(changedByCve2024_29415(fn, "0x7f.1")).toBe(false);
      for (const [, revived] of revivedEntries) {
        expect(call(revived, fn, ["0x7f.1"])).toEqual(call(originalIp, fn, ["0x7f.1"]));
      }
    }
  });

  it("the other five inputs match the Change_Predicate for each function that changes", () => {
    const changing: ReadonlyArray<readonly [string, string[]]> = [
      ["127.1", ["isLoopback", "isPrivate", "isPublic"]],
      ["012.1.2.3", ["isPrivate", "isPublic"]],
      ["01200034567", ["isPrivate", "isPublic"]],
      ["000:0:0000::01", ["isLoopback", "isPrivate", "isPublic"]],
      ["::fFFf:127.0.0.1", ["isLoopback", "isPrivate", "isPublic"]],
    ];
    for (const [input, functions] of changing) {
      for (const fn of ["isLoopback", "isPrivate", "isPublic"]) {
        expect(changedByCve2024_29415(fn, input), `${fn}(${input})`).toBe(functions.includes(fn));
      }
    }
  });
});

describe("documented octal-digit-string change", () => {
  const input = "00000002130706433";

  it("original reads it as decimal 2130706433, so it is loopback and private", () => {
    expect(triple(originalIp, input)).toEqual({ isLoopback: true, isPrivate: true, isPublic: false });
  });

  it("canonicalAddress reads it as octal and resolves to 17.99.141.27", () => {
    expect(canonicalAddress(input)).toBe("17.99.141.27");
  });

  for (const [entry, revived] of revivedEntries) {
    it(`revived ${entry} reads it as octal, so it is public`, () => {
      expect(triple(revived, input)).toEqual({ isLoopback: false, isPrivate: false, isPublic: true });
    });
  }

  it("the Change_Predicate matches isLoopback, isPrivate and isPublic", () => {
    for (const fn of ["isLoopback", "isPrivate", "isPublic"]) {
      expect(changedByCve2024_29415(fn, input), fn).toBe(true);
    }
  });
});

describe("inputs outside the Behavior_Change class", () => {
  it("does not match for non-strings, other functions and inputs with no canonical form", () => {
    expect(changedByCve2024_29415("isLoopback", 2130706433)).toBe(false);
    expect(changedByCve2024_29415("isLoopback", undefined)).toBe(false);
    expect(changedByCve2024_29415("toBuffer", "127.1")).toBe(false);
    expect(matchesAnyChange("toBuffer", ["127.1"])).toBe(false);
    for (const input of ["localhost", "1.2.3.4.5", "::1 ", "127.0.0.1abc", "fe80:", "::127.0.0.1", "::ffff:127.1"]) {
      for (const fn of ["isLoopback", "isPrivate", "isPublic"]) {
        expect(changedByCve2024_29415(fn, input), `${fn}(${JSON.stringify(input)})`).toBe(false);
      }
    }
  });
});
