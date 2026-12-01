import type {
  Dependency,
  DependencyKind,
  DependencyManifest,
  RejectedEntry,
} from "../types";
import { validatePackageName } from "../validation/package-name";

export type ParseResult =
  | { ok: true; manifest: DependencyManifest }
  | { ok: false; reason: string };

/** The package.json fields read, in processing order, with their kind. */
const FIELDS: ReadonlyArray<{ field: string; kind: DependencyKind }> = [
  { field: "dependencies", kind: "runtime" },
  { field: "devDependencies", kind: "dev" },
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Parses raw package.json text into a Dependency_Manifest, or a parse error.
 *
 * Total: never throws, for any input. Only own entries of `dependencies` and
 * `devDependencies` are read, and results are accumulated in `Map`s, so keys
 * such as `__proto__` cannot reach any prototype.
 *
 * Every unique package name across both fields yields exactly one outcome: a
 * Dependency, or a Rejected_Entry when no valid entry exists for that name
 * (Req 4.9). A name declared in both fields becomes one Dependency that records
 * both kinds and both specifiers (Req 4.7). If a name has a valid string
 * specifier under one kind and a non-string value under the other, the valid
 * declaration is kept and the invalid one is dropped.
 */
export function parseManifest(text: string): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "package.json is not valid JSON" };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, reason: "package.json must be a JSON object" };
  }

  // Shape-check every present field before reading any entry.
  const tables: Array<{
    kind: DependencyKind;
    entries: Array<[string, unknown]>;
  }> = [];
  for (const { field, kind } of FIELDS) {
    if (!hasOwn(parsed, field)) continue;
    const value = parsed[field];
    if (!isPlainObject(value)) {
      return { ok: false, reason: `"${field}" must be a JSON object` };
    }
    tables.push({ kind, entries: Object.entries(value) });
  }

  const valid = new Map<string, Partial<Record<DependencyKind, string>>>();
  const rejectedByName = new Map<string, string>();

  for (const { kind, entries } of tables) {
    const field = kind === "runtime" ? "dependencies" : "devDependencies";
    for (const [name, specifier] of entries) {
      const nameCheck = validatePackageName(name);
      if (!nameCheck.ok) {
        if (!rejectedByName.has(name)) {
          rejectedByName.set(name, `Invalid package name: ${nameCheck.reason}`);
        }
        continue;
      }
      if (typeof specifier !== "string") {
        if (!rejectedByName.has(name)) {
          rejectedByName.set(
            name,
            `Version specifier in ${field} must be a string`,
          );
        }
        continue;
      }
      const specifiers = valid.get(name) ?? {};
      specifiers[kind] = specifier;
      valid.set(name, specifiers);
    }
  }

  const dependencies: Dependency[] = [];
  for (const [name, specifiers] of valid) {
    dependencies.push({ name, specifiers });
  }

  const rejected: RejectedEntry[] = [];
  for (const [name, reason] of rejectedByName) {
    // A name with at least one valid declaration is a Dependency, not rejected.
    if (!valid.has(name)) rejected.push({ name, reason });
  }

  return { ok: true, manifest: { dependencies, rejected } };
}
