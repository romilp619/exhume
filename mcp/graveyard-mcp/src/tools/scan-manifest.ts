/**
 * `scan_manifest`: network tool that scans a package.json text or a public GitHub
 * repository and returns the same verdicts as the web app, one compact certificate
 * per dependency.
 *
 * The pure input mapper and output shaper are exported separately from `register`
 * so they can be tested without the SDK.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  fetchRepoManifest,
  manifestFromBytes,
} from "@/lib/manifest-pipeline";
import { validateRepoUrl } from "@/lib/parsers/repo-url";
import { matchRevival, resolveGraveState } from "@/lib/revived/registry";
import { buildGraveSummary, type GraveSummaryTotals } from "@/lib/revived/summary";
import type { GraveState, RevivedRegistry } from "@/lib/revived/types";
import { runScan } from "@/lib/scan";
import { describeDataGap } from "@/lib/scoring/data-gap-notice";
import type {
  DataGap,
  DeathCertificate,
  DependencyManifest,
  RejectedEntry,
  RepoRef,
  ScanResult,
  Severity,
  UnscannedDependency,
  Verdict,
} from "@/lib/types";
import type { ToolContext } from "../tool-context";
import { jsonResult, toolError, type ToolError } from "./errors";
import { runNetworkCall } from "./network-call";

export const EXACTLY_ONE_MESSAGE =
  "Exactly one of a package.json text or a repository URL is required";

export type ScanManifestRequest =
  | { source: "manifest"; manifest: DependencyManifest }
  | { source: "repo"; ref: RepoRef };

/**
 * Maps raw tool arguments to a validated request or a one-line `ToolError`.
 * Total: never throws, for any input. Makes no network request: a repository
 * request is only validated here; the fetch happens in the tool body.
 */
export function mapScanManifest(args: unknown): ScanManifestRequest | ToolError {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return { message: "Arguments must be an object with a manifest or repoUrl string" };
  }
  const record = args as Record<string, unknown>;
  const manifest = Object.hasOwn(record, "manifest") ? record.manifest : undefined;
  const repoUrl = Object.hasOwn(record, "repoUrl") ? record.repoUrl : undefined;

  if (manifest !== undefined && typeof manifest !== "string") {
    return { message: "manifest must be a string" };
  }
  if (repoUrl !== undefined && typeof repoUrl !== "string") {
    return { message: "repoUrl must be a string" };
  }
  if ((manifest === undefined) === (repoUrl === undefined)) {
    return { message: EXACTLY_ONE_MESSAGE };
  }

  if (typeof manifest === "string") {
    const result = manifestFromBytes(new TextEncoder().encode(manifest));
    if (!result.ok) return { message: result.failure.message };
    return { source: "manifest", manifest: result.manifest };
  }

  const validated = validateRepoUrl(repoUrl as string);
  if (!validated.ok) return { message: validated.reason };
  return { source: "repo", ref: validated.ref };
}

export type CompactCertificate = {
  name: string;
  resolvedVersion: string | null;
  verdict: Verdict;
  graveState: GraveState;
  deadScore: number;
  verdictReason: string;
  scoreReasons: string[];
  vulnerabilities: { id: string; severity: Severity; fixedVersion: string | null }[];
};

export type ScanManifestResult = {
  scanTime: string;
  summary: GraveSummaryTotals;
  certificates: CompactCertificate[];
  unscanned: UnscannedDependency[];
  rejected: RejectedEntry[];
  dataGaps: DataGap[];
  notices: string[];
};

function toCompact(certificate: DeathCertificate, registry: RevivedRegistry): CompactCertificate {
  const match = matchRevival(registry, certificate.name, certificate.resolvedVersion);
  return {
    name: certificate.name,
    resolvedVersion: certificate.resolvedVersion,
    verdict: certificate.verdict,
    graveState: resolveGraveState(certificate.verdict, match),
    deadScore: certificate.deadScore,
    verdictReason: certificate.verdictReason,
    scoreReasons: certificate.scoreReasons,
    vulnerabilities: certificate.vulnerabilities.map((v) => ({
      id: v.id,
      severity: v.severity,
      fixedVersion: v.fixedVersion,
    })),
  };
}

/** Shapes a `ScanResult` for the client. Pure; keeps the scan's certificate order. */
export function shapeScanManifest(
  result: ScanResult,
  registry: RevivedRegistry,
): ScanManifestResult {
  return {
    scanTime: result.scanTime,
    summary: buildGraveSummary(result.certificates, result.unscanned, registry),
    certificates: result.certificates.map((c) => toCompact(c, registry)),
    unscanned: result.unscanned,
    rejected: result.rejected,
    dataGaps: result.dataGaps,
    notices: result.dataGaps.map(describeDataGap),
  };
}

export const SCAN_MANIFEST_DESCRIPTION =
  "Scan npm dependencies for dead or abandoned packages. Pass exactly one of `manifest` " +
  "(the text of a package.json) or `repoUrl` (a public https://github.com/<owner>/<repo> URL). " +
  "Returns a summary, one verdict per dependency with its reasons, vulnerability ids, " +
  "whether a revived replacement exists, and notices for any data that could not be fetched. " +
  "A dependency whose npm lookup failed or returned 404 is reported as `unknown`, never `healthy`.";

const EMPTY_REGISTRY: RevivedRegistry = { entries: [] };

/** Registers `scan_manifest`. Network tool: rate limited, one client bundle per call. */
export function register(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "scan_manifest",
    {
      description: SCAN_MANIFEST_DESCRIPTION,
      inputSchema: { manifest: z.string().optional(), repoUrl: z.string().optional() },
    },
    (args: unknown) =>
      runNetworkCall(ctx, args, mapScanManifest, async (request, clients, startDeadline) => {
        let manifest: DependencyManifest;
        if (request.source === "manifest") {
          manifest = request.manifest;
        } else {
          // The same bundle fetches the manifest and then scans, so its caches are shared.
          const fetched = await fetchRepoManifest(clients, request.ref);
          if (!fetched.ok) return toolError(fetched.failure.message);
          manifest = fetched.manifest;
        }

        startDeadline();
        const result = await runScan(manifest, {
          deadlineMs: ctx.deadlineMs,
          scanTime: ctx.now(),
          clients,
        });
        return jsonResult(shapeScanManifest(result, ctx.registry ?? EMPTY_REGISTRY));
      }),
  );
}
