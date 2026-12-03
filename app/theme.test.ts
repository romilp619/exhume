import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Repository and CSS constraints for the moonlit-graveyard-ui feature.
 *
 * Validates: Requirements 1.2, 1.3, 1.4, 3.2, 9.1
 */

const ROOT = path.resolve(import.meta.dirname, "..");

// --- Pre-feature snapshot -------------------------------------------------
// Recorded from the repository state before this feature:
//   git ls-files public components   (image extensions only)
//   git show HEAD:package.json       (dependencies / devDependencies)

/** Image files tracked under `public/` and `components/` before the feature. */
const PRE_FEATURE_IMAGE_FILES: readonly string[] = [];

/** Root `package.json` `dependencies` names before the feature. */
const PRE_FEATURE_DEPENDENCIES: readonly string[] = ["next", "react", "react-dom", "semver"];

/** Root `package.json` `devDependencies` names before the feature. */
const PRE_FEATURE_DEV_DEPENDENCIES: readonly string[] = [
  "@tailwindcss/postcss",
  "@testing-library/jest-dom",
  "@testing-library/react",
  "@testing-library/user-event",
  "@types/node",
  "@types/react",
  "@types/react-dom",
  "@types/semver",
  "fast-check",
  "jsdom",
  "postcss",
  "tailwindcss",
  "tsx",
  "typescript",
  "vitest",
];

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".svg",
  ".ico",
  ".bmp",
  ".tif",
  ".tiff",
  ".apng",
  ".heic",
  ".heif",
  ".jxl",
]);

// --- Helpers --------------------------------------------------------------

function readText(relativePath: string): string {
  return readFileSync(path.join(ROOT, relativePath), "utf8");
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Recursively lists files under `dir` (relative to ROOT, forward slashes). */
function listFiles(dir: string): string[] {
  const absolute = path.join(ROOT, dir);
  let entries: string[];
  try {
    entries = readdirSync(absolute);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry === "node_modules") continue;
    const relative = `${dir}/${entry}`;
    if (statSync(path.join(ROOT, relative)).isDirectory()) {
      files.push(...listFiles(relative));
    } else {
      files.push(relative);
    }
  }
  return files;
}

function imageFilesUnder(dir: string): string[] {
  return listFiles(dir)
    .filter((file) => IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase()))
    .sort();
}

/** Value of a custom property declaration such as `--animate-fog-drift`. */
function declarationValue(css: string, property: string): string {
  const match = new RegExp(`${property}\\s*:\\s*([^;]+);`).exec(css);
  if (!match?.[1]) throw new Error(`Declaration ${property} not found in globals.css`);
  return match[1].trim();
}

interface AnimationShorthand {
  durationMs: number;
  iterationCount: string | undefined;
}

/** Reads duration (first time token) and iteration count from an `animation` shorthand. */
function parseAnimation(value: string): AnimationShorthand {
  // Drop timing-function arguments so their numbers are not read as iteration counts.
  const tokens = value
    .replace(/(?:cubic-bezier|steps|linear)\([^)]*\)/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const timeToken = tokens.find((token) => /^\d*\.?\d+m?s$/.test(token));
  if (!timeToken) throw new Error(`No duration in animation value: ${value}`);
  const durationMs = timeToken.endsWith("ms")
    ? Number.parseFloat(timeToken)
    : Number.parseFloat(timeToken) * 1000;
  const iterationCount = tokens.find((token) => token === "infinite" || /^\d+(?:\.\d+)?$/.test(token));
  return { durationMs, iterationCount };
}

/** Bodies of every rule whose selector list contains a bare `body` selector. */
function bodyRuleBodies(css: string): string[] {
  const bodies: string[] = [];
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = rulePattern.exec(css)) !== null) {
    const selectors = (match[1] ?? "").split(",").map((selector) => selector.trim());
    if (selectors.includes("body")) bodies.push(match[2] ?? "");
  }
  return bodies;
}

// --- Tests ----------------------------------------------------------------

describe("globals.css theme constraints", () => {
  const rawCss = readText("app/globals.css");
  const css = stripCssComments(rawCss);

  it("drifts the fog for at least 20 seconds per cycle (Req 3.2)", () => {
    const { durationMs } = parseAnimation(declarationValue(css, "--animate-fog-drift"));
    expect(durationMs).toBeGreaterThanOrEqual(20_000);
  });

  it("plays the rise animation once, between 400 and 1200 ms (Req 9.1)", () => {
    const { durationMs, iterationCount } = parseAnimation(declarationValue(css, "--animate-grave-rise"));
    expect(durationMs).toBeGreaterThanOrEqual(400);
    expect(durationMs).toBeLessThanOrEqual(1200);
    expect(iterationCount).toBe("1");
  });

  it("uses no repeating- gradient anywhere (Req 1.4)", () => {
    expect(css).not.toMatch(/repeating-(?:linear|radial|conic)-gradient/i);
    expect(css).not.toMatch(/repeating-/i);
  });

  it("sets no background image on body (Req 1.4)", () => {
    const bodies = bodyRuleBodies(css);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body).not.toMatch(/background-image\s*:/i);
      expect(body).not.toMatch(/background\s*:[^;]*(?:url\(|gradient\()/i);
    }
  });
});

describe("repository constraints", () => {
  it("adds no image files under public/ or components/ (Req 1.2)", () => {
    const found = [...imageFilesUnder("public"), ...imageFilesUnder("components")];
    expect(found).toEqual([...PRE_FEATURE_IMAGE_FILES].sort());
  });

  it("keeps the root package.json dependency names unchanged (Req 1.3)", () => {
    const pkg = JSON.parse(readText("package.json")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual([...PRE_FEATURE_DEPENDENCIES].sort());
    expect(Object.keys(pkg.devDependencies ?? {}).sort()).toEqual([...PRE_FEATURE_DEV_DEPENDENCIES].sort());
  });
});
