/**
 * `death_certificate`: network tool that scans one package at a version, range, or
 * dist-tag and returns its full Death_Certificate, the Grave_State, the matching
 * revival entry (or null), and the scan's data gaps.
 *
 * The pure mapper and shaper carry the logic; `register` only wires them to the SDK
 * through `runNetworkCall`, which owns the rate limit, the per-call client bundle,
 * and the Scan_Deadline timer.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { classifySpecifier } from "@/lib/parsers/specifier";
import { matchRevival, resolveGraveState } from "@/lib/revived/registry";
import type { GraveState, RevivalEntry, RevivedRegistry } from "@/lib/revived/types";
import { runScan } from "@/lib/scan";
import type { DataGap, DeathCertificate, DependencyManifest, ScanResult } from "@/lib/types";
import { validatePackageName } from "@/lib/validation/package-name";
import type { ToolContext } from "../tool-context";
import { UNEXPECTED_MESSAGE, jsonResult, toolError, type ToolError } from "./errors";
import { runNetworkCall } from "./network-call";

/** Longest version, range, or dist-tag the tool accepts. */
export const MAX_VERSION_LENGTH = 256;

export const REGISTRY_VERSION_MESSAGE =
  "A version, range, or dist-tag from the npm registry is required";

export type DeathCertificateRequest = { name: string; version: string };

/**
 * Maps raw tool arguments to a validated request or a one-line `ToolError`.
 * Total: never throws, for any input.
 */
export function mapDeathCertificate(args: unknown): DeathCertificateRequest | ToolError {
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

  if (
    version.length === 0 ||
    version.length > MAX_VERSION_LENGTH ||
    classifySpecifier(version) !== "registry"
  ) {
    return { message: REGISTRY_VERSION_MESSAGE };
  }
  return { name, version };
}

export type FullCertificateResult = {
  /** Every field unchanged from the Scan_Engine, including a null `resolvedVersion`. */
  certificate: DeathCertificate;
  graveState: GraveState;
  revival: RevivalEntry | null;
  dataGaps: DataGap[];
};

/**
 * Shapes a one-dependency scan result. Pure. Throws only when the result holds no
 * certificate, which a validated request cannot produce; callers run it under `guardTool`.
 */
export function shapeDeathCertificate(
  result: ScanResult,
  registry: RevivedRegistry,
): FullCertificateResult {
  const certificate = result.certificates[0];
  if (certificate === undefined) throw new Error("scan returned no certificate");
  const revival = matchRevival(registry, certificate.name, certificate.resolvedVersion);
  return {
    certificate,
    graveState: resolveGraveState(certificate.verdict, revival),
    revival,
    dataGaps: result.dataGaps,
  };
}

export const DEATH_CERTIFICATE_DESCRIPTION =
  "Scan one npm package at a version, range, or dist-tag and return its full death certificate: " +
  "verdict, dead score and reasons, every known vulnerability (id, severity, summary, fixed " +
  "version), deprecation and archive status, the grave state, the matching Exhume revival if " +
  "any, and which data sources were incomplete. `verdict` and `graveState` can be `unknown` when " +
  "the npm lookup failed or the package was not found; `deadScore` is then not a health score. " +
  "Makes network requests and shares a rate limit with scan_manifest.";

/** Registers `death_certificate`. A null `ctx.registry` is treated as an empty registry. */
export function register(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "death_certificate",
    {
      description: DEATH_CERTIFICATE_DESCRIPTION,
      inputSchema: { name: z.string(), version: z.string() },
    },
    (args: unknown) =>
      runNetworkCall(ctx, args, mapDeathCertificate, async (request, clients, startDeadline) => {
        const manifest: DependencyManifest = {
          dependencies: [{ name: request.name, specifiers: { runtime: request.version } }],
          rejected: [],
        };
        // The token is already inside `clients`; `runScan` ignores `token` when `clients` is given.
        startDeadline();
        const result = await runScan(manifest, {
          deadlineMs: ctx.deadlineMs,
          scanTime: ctx.now(),
          clients,
        });
        if (result.certificates.length === 0) return toolError(UNEXPECTED_MESSAGE);
        const registry: RevivedRegistry = ctx.registry ?? { entries: [] };
        return jsonResult(shapeDeathCertificate(result, registry));
      }),
  );
}
