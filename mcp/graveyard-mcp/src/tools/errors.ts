/**
 * Result helpers and the error channel shared by every tool.
 *
 * The SDK returns a thrown exception's message as result text, so every handler
 * body is wrapped in `guardTool`. A guarded failure carries only the fixed
 * `UNEXPECTED_MESSAGE`: never the exception message, stack, upstream body, or a path.
 */

/** Shown when a handler throws. Fixed text, so nothing from the exception can leak. */
export const UNEXPECTED_MESSAGE = "Something went wrong while scanning, please try again";

/** Shown when the shared Tool_Limiter rejects a network tool call. */
export const RATE_LIMITED_MESSAGE = "Too many scans, try again in a minute";

/** Shown by the offline tools when the bundled registry could not be parsed. */
export const REGISTRY_UNAVAILABLE_MESSAGE = "The revived registry is unavailable";

/** A validation or pipeline failure: one plain-text message. */
export type ToolError = { message: string };

/** The MCP text result every tool returns. */
export type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

/** True for a `ToolError`, as returned by the pure input mappers. */
export function isToolError(value: unknown): value is ToolError {
  if (typeof value !== "object" || value === null) return false;
  const message = (value as { message?: unknown }).message;
  return typeof message === "string";
}

/** An error result: one text item with the message and `isError: true`. */
export function toolError(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/** A success result holding one JSON document. */
export function jsonResult(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

/** A success result holding a plain statement (not an error). */
export function textResult(text: string): ToolResult {
  return { content: [{ type: "text", text }] };
}

/**
 * Wraps a handler so a thrown value (or a rejected promise) becomes
 * `toolError(UNEXPECTED_MESSAGE)`. The caught value is never read.
 */
export function guardTool<A extends unknown[]>(
  handler: (...args: A) => ToolResult | Promise<ToolResult>,
): (...args: A) => Promise<ToolResult> {
  return async (...args: A): Promise<ToolResult> => {
    try {
      return await handler(...args);
    } catch {
      return toolError(UNEXPECTED_MESSAGE);
    }
  };
}
