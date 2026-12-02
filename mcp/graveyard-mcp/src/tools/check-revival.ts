/**
 * `check_revival`: offline tool that looks up one package at an exact version in
 * the bundled Revived_Registry and returns the revival entry with its install
 * snippet. Makes no network request and never touches the Tool_Limiter.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as semver from "semver";
import { z } from "zod";
import { buildInstallSnippet } from "@/lib/revived/install-snippet";
import { matchRevival } from "@/lib/revived/registry";
import type {
  BehaviorChange,
  CrewContribution,
  CveFixed,
  InstallSnippet,
  RevivalEntry,
  RevivedRegistry,
} from "@/lib/revived/types";
import { validatePackageName } from "@/lib/validation/package-name";
import type { ToolContext } from "../tool-context";
import {
  REGISTRY_UNAVAILABLE_MESSAGE,
  guardTool,
  isToolError,
  jsonResult,
  toolError,
  type ToolError,
} from "./errors";

/** True iff `v` is a valid semver version equal to its own normalized form. */
export function isExactVersion(v: string): boolean {
  return typeof v === "string" && semver.valid(v) === v;
}

export type CheckRevivalRequest = { name: string; version: string };

export const EXACT_VERSION_MESSAGE = "An exact version is required, for example 1.3.0";

/**
 * Maps raw tool arguments to a validated request or a one-line `ToolError`.
 * Total: never throws, for any input.
 */
export function mapCheckRevival(args: unknown): CheckRevivalRequest | ToolError {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return { message: "Arguments must be an object with name and version strings" };
  }
  const record = args as Record<string, unknown>;
  const name = Object.hasOwn(record, "name") ? record.name : undefined;
  const version = Object.hasOwn(record, "version") ? record.version : undefined;
  if (typeof name !== "string") return { message: "name must be a string" };
  if (typeof version !== "string") return { message: "version must be a string" };

  const valid = validatePackageName(name);
  if (!valid.ok) return { message: valid.reason };
  if (!isExactVersion(version)) return { message: EXACT_VERSION_MESSAGE };
  return { name, version };
}

/** The revival entry fields returned to the client, named as in `RevivalEntry`. */
export type RevivalEntryView = {
  package: string;
  originalVersion: string;
  revivedVersion: string;
  publishedName: string;
  properties: number;
  totalInputs: number;
  cvesFixed: CveFixed[];
  behaviorChanges: BehaviorChange[];
  crew: CrewContribution[];
  testedAt: string;
  gitCommit: string;
};

export type CheckRevivalResult =
  | { revived: true; entry: RevivalEntryView; install: InstallSnippet }
  | { revived: false; message: string };

function toEntryView(entry: RevivalEntry): RevivalEntryView {
  return {
    package: entry.package,
    originalVersion: entry.originalVersion,
    revivedVersion: entry.revivedVersion,
    publishedName: entry.publishedName,
    properties: entry.properties,
    totalInputs: entry.totalInputs,
    cvesFixed: entry.cvesFixed,
    behaviorChanges: entry.behaviorChanges,
    crew: entry.crew,
    testedAt: entry.testedAt,
    gitCommit: entry.gitCommit,
  };
}

/** Looks the package up with `matchRevival`. Pure. */
export function shapeCheckRevival(
  registry: RevivedRegistry,
  name: string,
  version: string,
): CheckRevivalResult {
  const entry = matchRevival(registry, name, version);
  if (entry === null) {
    return { revived: false, message: `No revival available for ${name}@${version}` };
  }
  return { revived: true, entry: toEntryView(entry), install: buildInstallSnippet(entry) };
}

export const CHECK_REVIVAL_DESCRIPTION =
  "Check whether Exhume has revived a package at an exact version. Returns the revival entry " +
  "(versions, tested properties, CVEs fixed, behavior changes) and the install snippet, or " +
  "states that no revival is available. Makes no network request.";

/** Registers `check_revival`. Offline: uses only `ctx.registry`. */
export function register(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "check_revival",
    {
      description: CHECK_REVIVAL_DESCRIPTION,
      inputSchema: { name: z.string(), version: z.string() },
    },
    guardTool((args: unknown) => {
      if (ctx.registry === null) return toolError(REGISTRY_UNAVAILABLE_MESSAGE);
      const request = mapCheckRevival(args);
      if (isToolError(request)) return toolError(request.message);
      return jsonResult(shapeCheckRevival(ctx.registry, request.name, request.version));
    }),
  );
}
