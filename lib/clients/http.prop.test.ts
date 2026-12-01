import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";

import { clearCache } from "@/lib/clients/cache";
import { fetchJson, type Transport } from "@/lib/clients/http";
import type { Fetched } from "@/lib/types";

const NUM_RUNS = 100;

/** Statuses a `Response` can be constructed with, minus the null-body ones handled separately. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const jsonText: fc.Arbitrary<string> = fc.jsonValue().map((value) => JSON.stringify(value));

const invalidJsonText: fc.Arbitrary<string> = fc.string({ maxLength: 40 }).filter((text) => {
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
});

/** Values for the `x-ratelimit-remaining` header: absent, meaningful, or arbitrary printable text. */
const rateLimitHeader: fc.Arbitrary<string | null> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<string | null>(null) },
  {
    weight: 4,
    arbitrary: fc.constantFrom<string | null>("0", " 0 ", "1", "00", "-1", "", "abc", "100"),
  },
  { weight: 2, arbitrary: fc.string({ unit: "grapheme-ascii", maxLength: 8 }) },
);

type Scenario =
  | { kind: "http"; status: number; header: string | null; body: "json"; text: string }
  | { kind: "http"; status: number; header: string | null; body: "invalid"; text: string }
  | { kind: "throw"; thrown: "error" | "string" | "number" | "undefined" | "null" | "plain"; sync: boolean }
  | { kind: "throw_abort_name"; name: "AbortError" | "TimeoutError"; sync: boolean }
  | { kind: "throw_hostile" }
  | { kind: "bad_response"; value: "undefined" | "null" | "string" | "empty_object" }
  | { kind: "hang_until_timeout"; timeoutMs: number }
  | { kind: "caller_abort_midflight" }
  | { kind: "caller_abort_then_plain_error" }
  | { kind: "pre_aborted" }
  | { kind: "body_abort"; timeoutMs: number };

const httpScenario: fc.Arbitrary<Scenario> = fc.oneof(
  fc.record({
    kind: fc.constant("http" as const),
    status: fc.integer({ min: 200, max: 599 }),
    header: rateLimitHeader,
    body: fc.constant("json" as const),
    text: jsonText,
  }),
  fc.record({
    kind: fc.constant("http" as const),
    status: fc.integer({ min: 200, max: 599 }),
    header: rateLimitHeader,
    body: fc.constant("invalid" as const),
    text: invalidJsonText,
  }),
  // The statuses the mapping singles out, weighted so every run set exercises them.
  fc.record({
    kind: fc.constant("http" as const),
    status: fc.constantFrom(200, 403, 404, 429, 500, 502, 503),
    header: rateLimitHeader,
    body: fc.constant("json" as const),
    text: jsonText,
  }),
);

const scenario: fc.Arbitrary<Scenario> = fc.oneof(
  { weight: 5, arbitrary: httpScenario },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("throw" as const),
      thrown: fc.constantFrom("error", "string", "number", "undefined", "null", "plain"),
      sync: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("throw_abort_name" as const),
      name: fc.constantFrom("AbortError" as const, "TimeoutError" as const),
      sync: fc.boolean(),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Scenario>({ kind: "throw_hostile" }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("bad_response" as const),
      value: fc.constantFrom("undefined", "null", "string", "empty_object"),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("hang_until_timeout" as const),
      timeoutMs: fc.integer({ min: 1, max: 5 }),
    }),
  },
  { weight: 1, arbitrary: fc.constant<Scenario>({ kind: "caller_abort_midflight" }) },
  { weight: 1, arbitrary: fc.constant<Scenario>({ kind: "caller_abort_then_plain_error" }) },
  { weight: 1, arbitrary: fc.constant<Scenario>({ kind: "pre_aborted" }) },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("body_abort" as const),
      timeoutMs: fc.integer({ min: 1, max: 5 }),
    }),
  },
);

function abortError(): DOMException {
  return new DOMException("The operation was aborted", "AbortError");
}

/** A promise that rejects with an AbortError as soon as `signal` aborts. */
function pendingUntilAbort(signal: AbortSignal | null | undefined): Promise<never> {
  return new Promise<never>((_, reject) => {
    if (signal === null || signal === undefined) return;
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    signal.addEventListener("abort", () => reject(abortError()), { once: true });
  });
}

function thrownValue(kind: "error" | "string" | "number" | "undefined" | "null" | "plain"): unknown {
  switch (kind) {
    case "error":
      return new Error("boom");
    case "string":
      return "boom";
    case "number":
      return 42;
    case "undefined":
      return undefined;
    case "null":
      return null;
    case "plain":
      return { name: "SomethingElse", message: "boom" };
  }
}

function throwing(value: unknown, sync: boolean): Transport {
  if (sync) {
    return () => {
      throw value;
    };
  }
  return () => Promise.reject(value);
}

type Built = {
  transport: Transport;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Whether the transport is expected to be invoked at all. */
  expectCall: boolean;
  expected: Fetched<unknown>;
};

/** Builds the injected transport and the independently computed expected result. */
function build(s: Scenario): Built {
  switch (s.kind) {
    case "http": {
      const headers = new Headers();
      if (s.header !== null) headers.set("x-ratelimit-remaining", s.header);
      const body = NULL_BODY_STATUSES.has(s.status) ? null : s.text;
      const transport: Transport = () =>
        Promise.resolve(new Response(body, { status: s.status, headers }));

      let expected: Fetched<unknown>;
      if (s.status >= 200 && s.status <= 299) {
        if (body === null || s.body === "invalid") expected = { status: "error" };
        else expected = { status: "ok", data: JSON.parse(s.text) as unknown };
      } else if (s.status === 404) {
        expected = { status: "not_found" };
      } else if (s.status === 429) {
        expected = { status: "rate_limited" };
      } else if (s.status === 403 && s.header !== null && s.header.trim() === "0") {
        expected = { status: "rate_limited" };
      } else {
        expected = { status: "error" };
      }
      return { transport, expectCall: true, expected };
    }
    case "throw":
      return {
        transport: throwing(thrownValue(s.thrown), s.sync),
        expectCall: true,
        expected: { status: "error" },
      };
    case "throw_abort_name": {
      const err = new Error("named");
      err.name = s.name;
      return {
        transport: throwing(err, s.sync),
        expectCall: true,
        expected: { status: "timeout" },
      };
    }
    case "throw_hostile": {
      const hostile = {
        get name(): string {
          throw new Error("hostile getter");
        },
      };
      return {
        transport: throwing(hostile, false),
        expectCall: true,
        expected: { status: "error" },
      };
    }
    case "bad_response": {
      const value =
        s.value === "undefined"
          ? undefined
          : s.value === "null"
            ? null
            : s.value === "string"
              ? "not a response"
              : {};
      return {
        transport: (() => Promise.resolve(value)) as unknown as Transport,
        expectCall: true,
        expected: { status: "error" },
      };
    }
    case "hang_until_timeout":
      return {
        transport: (_input, init) => pendingUntilAbort(init?.signal),
        timeoutMs: s.timeoutMs,
        expectCall: true,
        expected: { status: "timeout" },
      };
    case "caller_abort_midflight": {
      const controller = new AbortController();
      return {
        transport: (_input, init) => {
          controller.abort();
          return pendingUntilAbort(init?.signal);
        },
        signal: controller.signal,
        expectCall: true,
        expected: { status: "timeout" },
      };
    }
    case "caller_abort_then_plain_error": {
      const controller = new AbortController();
      return {
        transport: () => {
          controller.abort();
          return Promise.reject(new Error("socket hang up"));
        },
        signal: controller.signal,
        expectCall: true,
        expected: { status: "timeout" },
      };
    }
    case "pre_aborted": {
      const controller = new AbortController();
      controller.abort();
      return {
        transport: () => Promise.resolve(new Response("{}", { status: 200 })),
        signal: controller.signal,
        expectCall: false,
        expected: { status: "timeout" },
      };
    }
    case "body_abort":
      return {
        transport: (_input, init) =>
          Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers(),
            json: () => pendingUntilAbort(init?.signal),
          } as unknown as Response),
        timeoutMs: s.timeoutMs,
        expectCall: true,
        expected: { status: "timeout" },
      };
  }
}

const VALID_STATUSES = new Set([
  "ok",
  "not_found",
  "rate_limited",
  "timeout",
  "error",
  "not_applicable",
]);

let runCounter = 0;

describe("http client wrapper properties", () => {
  beforeEach(() => {
    clearCache();
  });

  // Feature: graveyard-scan, Property 18: Client wrapper totality
  it("Property 18: Client wrapper totality", async () => {
    // **Validates: Requirements 10.4, 10.2, 10.3**
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        clearCache();
        const built = build(s);

        let calls = 0;
        const counting: Transport = (input, init) => {
          calls += 1;
          return built.transport(input, init);
        };

        const key = `prop18:${(runCounter += 1)}`;
        let result: Fetched<unknown>;
        try {
          result = await fetchJson<unknown>(key, "https://example.test/pkg", undefined, {
            transport: counting,
            signal: built.signal,
            timeoutMs: built.timeoutMs,
          });
        } catch (err) {
          throw new Error(`fetchJson threw for scenario ${JSON.stringify(s)}: ${String(err)}`);
        }

        // Typed Fetched result: a known status; `data` only on ok.
        expect(VALID_STATUSES.has(result.status)).toBe(true);
        if (result.status === "ok") {
          expect(Object.keys(result).sort()).toEqual(["data", "status"]);
        } else {
          expect(Object.keys(result)).toEqual(["status"]);
        }

        // The status mapping.
        expect(result).toEqual(built.expected);
        expect(calls).toBe(built.expectCall ? 1 : 0);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
