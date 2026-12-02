import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

// The workspace root is resolved from this file's URL (src -> graveyard-mcp -> mcp -> root),
// never from the current directory.
const HOOK_PATH = fileURLToPath(
  new URL("../../../.kiro/hooks/dependency-watchdog.json", import.meta.url),
);

interface HookFile {
  hooks: Array<{ name: string; trigger: string; matcher?: string }>;
}

function loadMatcher(): RegExp {
  const parsed = JSON.parse(readFileSync(HOOK_PATH, "utf8")) as HookFile;
  const hook = parsed.hooks.find((h) => h.name === "Dependency watchdog");
  if (hook === undefined || typeof hook.matcher !== "string") {
    throw new Error("Dependency watchdog hook has no matcher");
  }
  return new RegExp(hook.matcher);
}

const matcher = loadMatcher();

// A path segment: no separators, never "." or "..", never the workspace folder name.
const SEGMENT_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._- ";
const arbSegment = fc
  .array(fc.constantFrom(...SEGMENT_CHARS.split("")), { minLength: 1, maxLength: 12 })
  .map((chars) => chars.join(""))
  .filter((s) => s !== "." && s !== ".." && s.trim() !== "" && s !== "exhume");

// Same, but "exhume" is allowed (used where only a relative path is built).
const arbFolder = fc.oneof(arbSegment, fc.constant("exhume"));

const arbSep = fc.constantFrom("/", "\\");
const arbDrive = fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""));

// Absolute prefix up to and including the final separator before the last directory.
// Drive-letter or leading-separator form, one or more directory segments, mixed separators.
const arbAbsoluteParent = fc
  .tuple(
    fc.oneof(
      fc.tuple(arbDrive, arbSep).map(([d, s]) => `${d}:${s}`),
      arbSep,
    ),
    fc.array(fc.tuple(arbSegment, arbSep), { minLength: 1, maxLength: 4 }),
  )
  .map(([head, parts]) => head + parts.map(([seg, sep]) => seg + sep).join(""));

// Absolute path to the workspace root package.json, ending in exhume/package.json.
const arbAbsoluteRoot = fc
  .tuple(arbAbsoluteParent, arbSep)
  .map(([parent, sep]) => `${parent}exhume${sep}package.json`);

// Relative nested directory chain of one or more segments.
const arbRelativeDirs = (sep: fc.Arbitrary<string>) =>
  fc
    .array(fc.tuple(arbFolder, sep), { minLength: 1, maxLength: 4 })
    .map((parts) => parts.map(([seg, s]) => seg + s).join(""));

const LOOKALIKE_NAMES = [
  "package.json.bak",
  "my-package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "package.json5",
  "Package.json",
  "PACKAGE.JSON",
  "package.jsonx",
  "xpackage.json",
  "package-json",
  "package.json ",
  " package.json",
];

const arbLookalikeName = fc.oneof(
  fc.constantFrom(...LOOKALIKE_NAMES),
  fc.stringMatching(/^[A-Za-z0-9._-]{1,8}$/).map((p) => `${p}package.json`).filter((n) => n !== "package.json"),
  fc.stringMatching(/^[A-Za-z0-9._-]{1,8}$/).map((s) => `package.json${s}`),
);

const RUNS = { numRuns: 150 };

// Feature: graveyard-mcp, Property 8: Watchdog matcher matches only the root package.json
// Validates: Requirements 12.2, 12.3

describe("Feature: graveyard-mcp, Property 8: Watchdog matcher matches only the root package.json", () => {
  it("matches the workspace-relative root package.json and the literal absolute forms of it", () => {
    expect(matcher.test("package.json")).toBe(true);
    expect(matcher.test("c:\\dev\\exhume\\package.json")).toBe(true);
    expect(matcher.test("C:/dev/exhume/package.json")).toBe(true);
    expect(matcher.test("/home/u/exhume/package.json")).toBe(true);
  });

  it("matches any absolute path (either separator) that ends in exhume/package.json", () => {
    // **Validates: Requirements 12.2**
    fc.assert(
      fc.property(arbAbsoluteRoot, (p) => {
        expect(matcher.test(p)).toBe(true);
      }),
      RUNS,
    );
  });

  it("does not match revived/<folder>/package.json, including folder = exhume", () => {
    // **Validates: Requirements 12.2, 12.3**
    fc.assert(
      fc.property(arbFolder, arbSep, arbSep, (folder, s1, s2) => {
        expect(matcher.test(`revived${s1}${folder}${s2}package.json`)).toBe(false);
        expect(matcher.test(`revived/${folder}/package.json`)).toBe(false);
      }),
      RUNS,
    );
  });

  it("does not match mcp/<folder>/package.json, including folder = exhume", () => {
    // **Validates: Requirements 12.2, 12.3**
    fc.assert(
      fc.property(arbFolder, arbSep, arbSep, (folder, s1, s2) => {
        expect(matcher.test(`mcp${s1}${folder}${s2}package.json`)).toBe(false);
        expect(matcher.test(`mcp/${folder}/package.json`)).toBe(false);
      }),
      RUNS,
    );
  });

  it("does not match any other relative nested path to a package.json", () => {
    // **Validates: Requirements 12.2, 12.3**
    fc.assert(
      fc.property(arbRelativeDirs(arbSep), (dirs) => {
        expect(matcher.test(`${dirs}package.json`)).toBe(false);
        expect(matcher.test(`./${dirs}package.json`)).toBe(false);
      }),
      RUNS,
    );
  });

  it("does not match absolute paths to nested package.json files", () => {
    // **Validates: Requirements 12.2, 12.3**
    // Nested folders are never named exhume here: the matcher is anchored on the workspace
    // folder name, so an absolute path whose last directory is literally exhume is the root form.
    fc.assert(
      fc.property(
        arbAbsoluteParent,
        arbSegment,
        arbSep,
        (parent, folder, sep) => {
          expect(matcher.test(`${parent}${folder}${sep}package.json`)).toBe(false);
          expect(matcher.test(`${parent}exhume${sep}revived${sep}${folder}${sep}package.json`)).toBe(
            false,
          );
          expect(matcher.test(`${parent}exhume${sep}mcp${sep}${folder}${sep}package.json`)).toBe(
            false,
          );
        },
      ),
      RUNS,
    );
  });

  it("does not match look-alike file names, relative or absolute", () => {
    // **Validates: Requirements 12.2, 12.3**
    fc.assert(
      fc.property(arbLookalikeName, arbAbsoluteParent, arbSep, (name, parent, sep) => {
        expect(matcher.test(name)).toBe(false);
        expect(matcher.test(`${parent}exhume${sep}${name}`)).toBe(false);
        expect(matcher.test(`${parent}${name}`)).toBe(false);
      }),
      RUNS,
    );
  });

  it("matches a path if and only if it is the root package.json (relative or absolute)", () => {
    // **Validates: Requirements 12.2, 12.3**
    const arbCandidate = fc.oneof(
      fc.constant({ path: "package.json", isRoot: true }),
      arbAbsoluteRoot.map((path) => ({ path, isRoot: true })),
      arbRelativeDirs(arbSep).map((d) => ({ path: `${d}package.json`, isRoot: false })),
      arbAbsoluteParent.chain((parent) =>
        fc.tuple(arbSegment, arbSep).map(([f, s]) => ({
          path: `${parent}${f}${s}package.json`,
          isRoot: false,
        })),
      ),
      arbLookalikeName.map((path) => ({ path, isRoot: false })),
    );
    fc.assert(
      fc.property(arbCandidate, ({ path, isRoot }) => {
        expect(matcher.test(path)).toBe(isRoot);
      }),
      RUNS,
    );
  });
});
