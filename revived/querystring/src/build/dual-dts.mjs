// Fallback build step. tsc writes dist/**/*.d.ts. This script writes a .d.cts sibling for every
// .d.ts file: same content, except that relative specifiers ending in ".js" end in ".cjs".
// Dependency-free: only node:fs and node:path. It is not published ("files": ["dist"]).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const distDir = join(packageRoot, "dist");

if (!existsSync(join(distDir, "index.d.ts"))) {
  console.error("dual-dts: dist/index.d.ts is missing; run tsc --emitDeclarationOnly first");
  process.exit(1);
}

/** @param {string} dir @returns {string[]} */
function findDeclarationFiles(dir) {
  /** @type {string[]} */
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...findDeclarationFiles(full));
    } else if (entry.endsWith(".d.ts")) {
      found.push(full);
    }
  }
  return found;
}

// Matches `from "./x.js"`, `import("./x.js")` and `import "./x.js"` with a relative specifier.
const specifier = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])(\.{1,2}\/[^"'\r\n]*?)\.js\2/g;

for (const file of findDeclarationFiles(distDir)) {
  const source = readFileSync(file, "utf8");
  const rewritten = source.replace(specifier, "$1$2$3.cjs$2");
  writeFileSync(file.slice(0, -".d.ts".length) + ".d.cts", rewritten);
}
