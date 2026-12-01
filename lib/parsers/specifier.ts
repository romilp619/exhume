// Pure specifier handling: classification, version resolution, specifier selection.
// No I/O, no imports from app/, components/, or React.

import * as semver from "semver";
import type { Dependency } from "../types";

export type SpecifierClass = "registry" | "non-registry";

/** Non-registry forms, checked in order. The first match names the type.
 *  Anything else is a Registry_Specifier: a semver version, a semver range,
 *  or a dist-tag (an invalid range is still registry; it just resolves to null). */
const NON_REGISTRY_FORMS: ReadonlyArray<{
  label: string;
  test: (s: string) => boolean;
}> = [
  { label: "git URL", test: (s) => /^git(\+[a-z0-9]+)?:/i.test(s) || /^git@/i.test(s) },
  { label: "URL", test: (s) => /^https?:/i.test(s) },
  { label: "file path", test: (s) => /^file:/i.test(s) },
  { label: "linked path", test: (s) => /^link:/i.test(s) },
  { label: "workspace reference", test: (s) => /^workspace:/i.test(s) },
  { label: "npm alias", test: (s) => /^npm:/i.test(s) },
  { label: "GitHub shorthand", test: (s) => /^github:/i.test(s) },
  // `ssh://...` or any other `scheme:` prefix.
  { label: "URL", test: (s) => /^[a-z][a-z0-9+.-]*:/i.test(s) },
  // Bare filesystem paths. `~1.2.3` is a range, so only `~/` is a path.
  { label: "file path", test: (s) => /^(\.{1,2}\/|\/|~\/|\.\.?$)/.test(s) },
  // `owner/repo` and `owner/repo#ref`. Semver ranges and dist-tags never contain `/`.
  { label: "GitHub shorthand", test: (s) => s.includes("/") },
];

function nonRegistryLabel(specifier: string): string | null {
  const s = specifier.trim();
  for (const form of NON_REGISTRY_FORMS) {
    if (form.test(s)) return form.label;
  }
  return null;
}

/** Registry_Specifier = semver version, semver range, or dist-tag.
 *  git+, http(s):, file:, link:, workspace:, and GitHub shorthand are non-registry.
 *  Total: never throws. */
export function classifySpecifier(specifier: string): SpecifierClass {
  if (typeof specifier !== "string") return "registry";
  return nonRegistryLabel(specifier) === null ? "registry" : "non-registry";
}

/** Plain-text name of the specifier type, for Unscanned_Dependency reasons
 *  (for example "git URL", "workspace reference", "GitHub shorthand").
 *  Returns "registry specifier" for a Registry_Specifier. Total: never throws. */
export function specifierTypeLabel(specifier: string): string {
  if (typeof specifier !== "string") return "registry specifier";
  return nonRegistryLabel(specifier) ?? "registry specifier";
}

/** Highest published version satisfying the specifier, or null if none match.
 *  A dist-tag resolves through `distTags` and must name a published version.
 *  Returns null for an invalid range. Total: never throws. */
export function resolveVersion(
  specifier: string,
  publishedVersions: string[],
  distTags: Record<string, string>,
): string | null {
  try {
    if (typeof specifier !== "string" || !Array.isArray(publishedVersions)) {
      return null;
    }
    const spec = specifier.trim();
    if (nonRegistryLabel(spec) !== null) return null;

    const published = publishedVersions.filter(
      (v): v is string => typeof v === "string",
    );

    // Same precedence as npm: a valid version or range wins over a dist-tag name.
    if (semver.validRange(spec) !== null) {
      return semver.maxSatisfying(published, spec);
    }

    if (
      distTags !== null &&
      typeof distTags === "object" &&
      Object.hasOwn(distTags, spec)
    ) {
      const target = distTags[spec];
      if (typeof target === "string" && published.includes(target)) {
        return target;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** The specifier the scan resolves a Dependency from: the `runtime` specifier
 *  when it is a Registry_Specifier, otherwise the `dev` one. Returns null when
 *  the Dependency has no Registry_Specifier, which makes it an Unscanned_Dependency. */
export function selectSpecifier(dependency: Dependency): string | null {
  const { runtime, dev } = dependency.specifiers;
  if (runtime !== undefined && classifySpecifier(runtime) === "registry") {
    return runtime;
  }
  if (dev !== undefined && classifySpecifier(dev) === "registry") {
    return dev;
  }
  return null;
}
