import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mergeEnv, parseEnvFile } from "./env-loader";

// A small shared key pool forces overlap between the two maps. It includes names
// that are special on plain objects, since the loader must treat them as data.
const POOL = [
  "GITHUB_TOKEN",
  "PATH",
  "HOME",
  "NODE_ENV",
  "A",
  "b_2",
  "__proto__",
  "constructor",
  "toString",
];

const arbKey = fc.oneof(
  fc.constantFrom(...POOL),
  fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,8}$/),
);

function toMap<V>(entries: ReadonlyArray<readonly [string, V]>): Record<string, V> {
  const map: Record<string, V> = {};
  for (const [key, value] of entries) {
    Object.defineProperty(map, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return map;
}

const arbExisting = fc
  .array(fc.tuple(arbKey, fc.option(fc.string(), { nil: undefined })), { maxLength: 12 })
  .map((entries) => toMap<string | undefined>(entries));

const arbFileMap = fc
  .array(fc.tuple(arbKey, fc.string()), { maxLength: 12 })
  .map((entries) => toMap<string>(entries));

function get(map: object, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(map, key)
    ? (map as Record<string, unknown>)[key]
    : undefined;
}

describe("Env_Loader properties", () => {
  // Feature: graveyard-mcp, Property 7: Env_Loader merge keeps existing variables
  it("mergeEnv keeps every existing value and takes file values only for absent keys", () => {
    // **Validates: Requirements 10.1, 10.2**
    fc.assert(
      fc.property(arbExisting, arbFileMap, (existing, parsed) => {
        const merged = mergeEnv(existing, parsed);

        const existingKeys = Object.keys(existing).filter((k) => existing[k] !== undefined);
        const fileKeys = Object.keys(parsed);

        // Existing values win, even when the file has the same key.
        for (const key of existingKeys) {
          expect(get(merged, key)).toBe(existing[key]);
        }
        // The file supplies only keys the existing environment does not set.
        for (const key of fileKeys) {
          if (!existingKeys.includes(key)) {
            expect(get(merged, key)).toBe(parsed[key]);
          }
        }
        // No other keys appear.
        const expected = new Set([...existingKeys, ...fileKeys]);
        expect(new Set(Object.keys(merged))).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: graveyard-mcp, Property 7: Env_Loader merge keeps existing variables
  it("mergeEnv does not modify its inputs", () => {
    // **Validates: Requirements 10.2**
    fc.assert(
      fc.property(arbExisting, arbFileMap, (existing, parsed) => {
        const existingBefore = { ...existing };
        const parsedBefore = { ...parsed };
        mergeEnv(existing, parsed);
        expect({ ...existing }).toEqual(existingBefore);
        expect({ ...parsed }).toEqual(parsedBefore);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: graveyard-mcp, Property 7: Env_Loader merge keeps existing variables
  it("parseEnvFile never throws on arbitrary strings and returns string values", () => {
    // **Validates: Requirements 10.1**
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.string({ unit: "binary" }), fc.constant("")),
        (text) => {
          const parsed = parseEnvFile(text);
          for (const key of Object.keys(parsed)) {
            expect(typeof get(parsed, key)).toBe("string");
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  // Feature: graveyard-mcp, Property 7: Env_Loader merge keeps existing variables
  it("parseEnvFile never throws on env-like multi-line text", () => {
    // **Validates: Requirements 10.1**
    const arbLine = fc.oneof(
      fc.tuple(arbKey, fc.string()).map(([k, v]) => `${k}=${v}`),
      fc.tuple(arbKey, fc.string()).map(([k, v]) => `export ${k}="${v}"`),
      fc.string().map((s) => `# ${s}`),
      fc.string(),
    );
    fc.assert(
      fc.property(
        fc.array(arbLine, { maxLength: 15 }),
        fc.constantFrom("\n", "\r\n", "\r"),
        (lines, eol) => {
          expect(() => parseEnvFile(lines.join(eol))).not.toThrow();
        },
      ),
      { numRuns: 200 },
    );
  });
});
