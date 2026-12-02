/**
 * `list_revived`: every package in the Revived_Registry, in registry order.
 *
 * Offline tool: it reads the in-memory registry only. It never touches the
 * Tool_Limiter and never creates a client, so it makes zero network requests.
 * Field names match the registry's `RevivalEntry` (and so `check_revival`).
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CveFixed, RevivedRegistry } from "@/lib/revived/types";
import type { ToolContext } from "../tool-context";
import {
  REGISTRY_UNAVAILABLE_MESSAGE,
  guardTool,
  jsonResult,
  toolError,
} from "./errors";
import type { ToolResult } from "./errors";

/** Shown when the registry holds no entries. */
export const NO_REVIVED_MESSAGE = "No packages have been revived yet";

/** The subset of a Revival_Entry that `list_revived` returns. */
export type ListRevivedView = {
  package: string;
  originalVersion: string;
  revivedVersion: string;
  publishedName: string;
  properties: number;
  totalInputs: number;
  cvesFixed: CveFixed[];
  testedAt: string;
};

export type ListRevivedResult = {
  count: number;
  entries: ListRevivedView[];
  message?: string;
};

/** Pure: the count and every entry's declared fields, in registry order. */
export function shapeListRevived(registry: RevivedRegistry): ListRevivedResult {
  const entries: ListRevivedView[] = registry.entries.map((e) => ({
    package: e.package,
    originalVersion: e.originalVersion,
    revivedVersion: e.revivedVersion,
    publishedName: e.publishedName,
    properties: e.properties,
    totalInputs: e.totalInputs,
    cvesFixed: e.cvesFixed.map((c) => ({ id: c.id, summary: c.summary })),
    testedAt: e.testedAt,
  }));
  const count = entries.length;
  return count === 0 ? { count, entries, message: NO_REVIVED_MESSAGE } : { count, entries };
}

const listRevivedSchema = z.object({}).strict();

/** Registers `list_revived` on the server. */
export function register(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    "list_revived",
    {
      description:
        "List every package Exhume has revived, with its original and revived versions, published name, " +
        "property-test counts, CVEs fixed, and the date it was tested. Reads the bundled registry only; makes no network request.",
      inputSchema: listRevivedSchema,
    },
    guardTool((): ToolResult => {
      if (ctx.registry === null) return toolError(REGISTRY_UNAVAILABLE_MESSAGE);
      return jsonResult(shapeListRevived(ctx.registry));
    }),
  );
}
