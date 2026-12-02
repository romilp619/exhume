/**
 * Registry_Builder script (Requirement 12): `npm run build-registry`.
 *
 * Reads every `revived/<folder>/certificate.json`, parses each with the
 * Certificate_Parser, builds the Revived_Registry with the pure
 * `buildRegistryWithReport`, and writes it to
 * `lib/revived/registry.generated.json` with `printRegistry` (Req 12.2). The
 * `build` script runs this before `next build` (Req 12.1).
 *
 * This module only sequences I/O. Which certificates become entries, the
 * Published_Name of each entry, and the ordering all come from the pure
 * builder (Req 12.3, 12.6, 12.7).
 *
 * Printed output (Req 12.4, 12.5):
 *
 * - a certificate that fails to parse: the folder name and the parse error;
 * - a certificate with `passed` false: the folder name and the reason;
 * - a package named by two or more certificates: the package name and the
 *   folders that carry it. None of those certificates reach the registry.
 *
 * A folder with no readable `certificate.json` is skipped with a note; it has
 * not been certified yet, which is not an error.
 *
 * Exit status: 0 when the registry file was written, including when some
 * certificates were excluded (a package that fails certification must not
 * break the app build). 1 when `revived/` cannot be listed or the registry
 * cannot be written.
 *
 * `runBuildRegistry(deps)` takes the filesystem and output as dependencies so
 * it can be tested with a fake. The module reads no environment variable
 * (Req 19.4), and the build needs neither a token nor the network (Req 19.5).
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseCertificate } from "@/lib/revived/certificate";
import { buildRegistryWithReport, compareCodePoints, printRegistry } from "@/lib/revived/registry";
import type { EquivalenceCertificate } from "@/lib/revived/types";

/** Registry file location, relative to the repository root. */
export const REGISTRY_RELATIVE_PATH = "lib/revived/registry.generated.json";

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export type BuildRegistryFileSystem = {
  /** Names of the sub-directories of `dirPath`, or null when it cannot be listed. */
  listDirectories(dirPath: string): string[] | null;
  /** File contents, or null when the file does not exist or cannot be read. */
  readText(filePath: string): string | null;
  /** Writes the file, replacing it. May throw. */
  writeText(filePath: string, text: string): void;
};

export type BuildRegistryDeps = {
  /** Absolute path of the repository root. */
  rootDir: string;
  fs: BuildRegistryFileSystem;
  out: (line: string) => void;
  err: (line: string) => void;
};

// ---------------------------------------------------------------------------
// runBuildRegistry
// ---------------------------------------------------------------------------

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs the Registry_Builder script. Returns the process exit code. */
export function runBuildRegistry(deps: BuildRegistryDeps): number {
  const revivedDir = path.join(deps.rootDir, "revived");
  const registryPath = path.join(deps.rootDir, ...REGISTRY_RELATIVE_PATH.split("/"));

  const listed = deps.fs.listDirectories(revivedDir);
  if (listed === null) {
    deps.err("Registry_Builder: cannot list revived/. No file was written.");
    return 1;
  }
  const folders = [...listed].sort(compareCodePoints);

  const certificates: EquivalenceCertificate[] = [];
  /** Folders per package name, so exclusions and duplicates can name them. */
  const foldersByPackage = new Map<string, string[]>();

  for (const folder of folders) {
    const text = deps.fs.readText(path.join(revivedDir, folder, "certificate.json"));
    if (text === null) {
      deps.out(`Skipped revived/${folder}: no readable certificate.json (not certified yet).`);
      continue;
    }
    const parsed = parseCertificate(text);
    if (!parsed.ok) {
      deps.err(
        `Excluded revived/${folder}: certificate.json does not parse (${parsed.error.field}: ${parsed.error.message}).`,
      );
      continue;
    }
    certificates.push(parsed.certificate);
    const group = foldersByPackage.get(parsed.certificate.package);
    if (group === undefined) foldersByPackage.set(parsed.certificate.package, [folder]);
    else group.push(folder);
  }

  const { registry, excluded, duplicates } = buildRegistryWithReport(certificates);

  for (const item of excluded) {
    const where = (foldersByPackage.get(item.package) ?? []).map((f) => `revived/${f}`).join(", ");
    deps.err(`Excluded ${where || item.package}: ${item.reason}.`);
  }
  for (const name of duplicates) {
    const where = (foldersByPackage.get(name) ?? []).map((f) => `revived/${f}`).join(", ");
    deps.err(`Duplicate package name ${JSON.stringify(name)} in ${where}; none of these certificates was kept.`);
  }

  try {
    deps.fs.writeText(registryPath, printRegistry(registry));
  } catch (error) {
    deps.err(`Registry_Builder: could not write ${REGISTRY_RELATIVE_PATH}: ${errorMessage(error)}`);
    return 1;
  }

  const count = registry.entries.length;
  deps.out(`Wrote ${REGISTRY_RELATIVE_PATH} with ${count} ${count === 1 ? "entry" : "entries"}.`);
  return 0;
}

// ---------------------------------------------------------------------------
// Real dependencies
// ---------------------------------------------------------------------------

const nodeFileSystem: BuildRegistryFileSystem = {
  listDirectories(dirPath) {
    try {
      return readdirSync(dirPath, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    } catch {
      return null;
    }
  },
  readText(filePath) {
    try {
      return readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
  },
  writeText(filePath, text) {
    writeFileSync(filePath, text, "utf8");
  },
};

function realDeps(): BuildRegistryDeps {
  return {
    rootDir: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    fs: nodeFileSystem,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  };
}

const isEntryPoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  try {
    process.exitCode = runBuildRegistry(realDeps());
  } catch (error) {
    console.error(`Registry_Builder failed: ${errorMessage(error)}`);
    process.exitCode = 1;
  }
}
