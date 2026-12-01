/**
 * Fixture_Transport: serves the recorded Haunted_Example_Fixture through the
 * production `Transport` seam (Req 18.8, 18.9). Test-only; no network access.
 *
 * ## Fixture file format
 *
 * The fixture is one JSON file, `lib/__fixtures__/haunted-example/responses.json`,
 * written by `scripts/record-haunted-fixture.ts` (task 22.2):
 *
 * ```json
 * {
 *   "captureTime": "2026-11-30T12:00:00.000Z",
 *   "responses": {
 *     "GET https://registry.npmjs.org/left-pad": {
 *       "status": 200,
 *       "headers": { "content-type": "application/json" },
 *       "body": { "name": "left-pad" }
 *     },
 *     "GET https://api.github.com/repos/stevemao/left-pad": {
 *       "status": 301,
 *       "headers": { "location": "https://api.github.com/repos/left-pad/left-pad" }
 *     },
 *     "POST https://api.osv.dev/v1/query": { "status": 200, "body": { "vulns": [] } }
 *   }
 * }
 * ```
 *
 * - `captureTime`: ISO 8601 instant of the recording (1 Dec 2026). It is the
 *   Scan_Time for the haunted verdict test (Req 18.10).
 * - `responses`: keyed by `"METHOD URL"` (upper-case method, exact request URL,
 *   see `requestKey`). Each entry has:
 *   - `status`: HTTP status code (200..599). Redirects keep their own status.
 *   - `headers` (optional): header name to value. Includes `location` for
 *     redirects. Never contains `Authorization` or a token.
 *   - `body` (optional): a JSON value, served as its `JSON.stringify` text.
 *   - `bodyText` (optional): a raw string body, served as-is. Use it only for a
 *     non-JSON body. `body` and `bodyText` are mutually exclusive; with neither,
 *     the response has no body.
 *
 * ## OSV request keys
 *
 * OSV is a `POST` whose body names the package and version, but the key holds
 * only method and URL, so every OSV query has the same key. The recorder
 * therefore appends the request body after the URL for requests that carry one:
 * `"POST https://api.osv.dev/v1/query {json}"` (see `requestKey`). The transport
 * applies the same rule, using the exact `init.body` string.
 *
 * ## Missing requests
 *
 * An unrecorded request throws an error naming the method and URL. The API
 * clients catch transport errors and turn them into an `error` result, so the
 * throw alone would not fail a test. The transport also records each miss in
 * `missing`, and `assertNoMissingRequests()` throws if any occurred. Tests that
 * scan the fixture call it after the scan.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Transport } from "@/lib/clients/http";

export type FixtureResponse = {
  status: number;
  headers?: Record<string, string>;
  /** A JSON value, served as its `JSON.stringify` text. */
  body?: unknown;
  /** A raw string body, served as-is. Mutually exclusive with `body`. */
  bodyText?: string;
};

export type HauntedFixture = {
  /** ISO 8601 instant of the recording. */
  captureTime: string;
  /** Keyed by `requestKey(method, url, body)`. */
  responses: Readonly<Record<string, FixtureResponse>>;
};

export type FixtureTransport = {
  /** The injectable transport. */
  transport: Transport;
  /** Every request seen so far, in order, as `requestKey` strings. */
  readonly requests: readonly string[];
  /** Keys of requests that were not in the fixture, in order. */
  readonly missing: readonly string[];
  /** Throws an error naming every missing request, if there were any. */
  assertNoMissingRequests: () => void;
};

/** Path of the recorded fixture file, next to this module. */
export const HAUNTED_FIXTURE_PATH: string = fileURLToPath(
  new URL("./responses.json", import.meta.url),
);

/**
 * Builds the lookup key for a request: `"METHOD URL"`, with the request body
 * appended after a space when the request has a string body (OSV queries).
 */
export function requestKey(method: string, url: string, body?: string | null): string {
  const base = `${method.toUpperCase()} ${url}`;
  return body === undefined || body === null || body === "" ? base : `${base} ${body}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates the parsed fixture file and returns it typed. Throws on a bad shape. */
export function parseHauntedFixture(raw: unknown): HauntedFixture {
  if (!isRecord(raw)) throw new Error("Haunted_Example_Fixture: expected a JSON object");
  const { captureTime, responses } = raw;
  if (typeof captureTime !== "string" || Number.isNaN(Date.parse(captureTime))) {
    throw new Error("Haunted_Example_Fixture: captureTime must be an ISO 8601 string");
  }
  if (!isRecord(responses)) {
    throw new Error("Haunted_Example_Fixture: responses must be an object");
  }
  for (const [key, entry] of Object.entries(responses)) {
    if (!isRecord(entry)) {
      throw new Error(`Haunted_Example_Fixture: response for "${key}" must be an object`);
    }
    const { status, headers, body, bodyText } = entry;
    if (!Number.isInteger(status) || (status as number) < 200 || (status as number) > 599) {
      throw new Error(`Haunted_Example_Fixture: response for "${key}" has an invalid status`);
    }
    if (headers !== undefined) {
      if (!isRecord(headers) || !Object.values(headers).every((v) => typeof v === "string")) {
        throw new Error(`Haunted_Example_Fixture: response for "${key}" has invalid headers`);
      }
    }
    if (bodyText !== undefined && typeof bodyText !== "string") {
      throw new Error(`Haunted_Example_Fixture: response for "${key}" has an invalid bodyText`);
    }
    if (body !== undefined && bodyText !== undefined) {
      throw new Error(`Haunted_Example_Fixture: response for "${key}" has both body and bodyText`);
    }
  }
  return { captureTime, responses: responses as Record<string, FixtureResponse> };
}

/** Reads and validates `responses.json`. Fails if the fixture has not been recorded yet. */
export function loadHauntedFixture(path: string = HAUNTED_FIXTURE_PATH): HauntedFixture {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(
      `Haunted_Example_Fixture not found at ${path}. Run scripts/record-haunted-fixture.ts to record it.`,
    );
  }
  return parseHauntedFixture(JSON.parse(text) as unknown);
}

const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([204, 205, 304]);

function buildResponse(recorded: FixtureResponse): Response {
  const headers = new Headers(recorded.headers);
  let payload: string | null = null;
  if (!NULL_BODY_STATUSES.has(recorded.status)) {
    if (recorded.bodyText !== undefined) {
      payload = recorded.bodyText;
    } else if (recorded.body !== undefined) {
      payload = JSON.stringify(recorded.body);
      if (!headers.has("content-type")) headers.set("content-type", "application/json");
    }
  }
  return new Response(payload, { status: recorded.status, headers });
}

/**
 * Creates a transport that serves `fixture`. Redirect responses are returned
 * as recorded (status and `Location`), so the client's own redirect policy
 * decides whether to follow them. Request headers, including any
 * `Authorization`, are ignored.
 */
export function createFixtureTransport(fixture: HauntedFixture): FixtureTransport {
  const requests: string[] = [];
  const missing: string[] = [];

  const transport: Transport = async (input, init) => {
    const signal = init?.signal;
    if (signal?.aborted) {
      throw (
        signal.reason ?? new DOMException("The operation was aborted.", "AbortError")
      );
    }

    const method = (init?.method ?? "GET").toUpperCase();
    const url = String(input);
    const body = typeof init?.body === "string" ? init.body : undefined;
    const key = requestKey(method, url, body);
    requests.push(key);

    const recorded = Object.prototype.hasOwnProperty.call(fixture.responses, key)
      ? fixture.responses[key]
      : undefined;
    if (recorded === undefined) {
      missing.push(key);
      throw new Error(
        `Fixture_Transport: no recorded response for ${method} ${url}` +
          (body !== undefined ? ` with body ${body}` : ""),
      );
    }
    return buildResponse(recorded);
  };

  return {
    transport,
    requests,
    missing,
    assertNoMissingRequests: () => {
      if (missing.length > 0) {
        throw new Error(
          `Fixture_Transport: ${missing.length} unrecorded request(s): ${missing.join("; ")}`,
        );
      }
    },
  };
}

/** Loads `responses.json` and returns a transport that serves it. */
export function createHauntedFixtureTransport(
  path: string = HAUNTED_FIXTURE_PATH,
): FixtureTransport & { fixture: HauntedFixture } {
  const fixture = loadHauntedFixture(path);
  return { ...createFixtureTransport(fixture), fixture };
}
