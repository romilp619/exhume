/**
 * Test fixture: a transport that behaves like a slow network on a virtual clock.
 *
 * Each route is served after `latencyMs` of virtual time, and the body then
 * arrives as a stream released at `bytesPerSecond`. The transport rejects with
 * an `AbortError` when `init.signal` aborts before the headers arrive, and
 * errors the body stream with the signal's reason when it aborts during the
 * transfer, as real `fetch` does.
 *
 * It records, per request: the URL, the start time, the end time, and how many
 * npm packument requests were in flight (counting itself) when it started, so
 * tests can assert concurrency and queueing delays. It never touches the
 * network and uses the global `setTimeout`, so install a virtual clock first.
 */

import type { Transport } from "@/lib/clients/http";

/** What a route's body function sees. */
export type SlowRequestInfo = {
  url: string;
  method: string;
  /** The request body when it was a string (for example the OSV query), else undefined. */
  body: string | undefined;
};

export type SlowRoute = {
  /** HTTP status. Defaults to 200. */
  status?: number;
  /** Virtual milliseconds before the response headers arrive. Defaults to 0. */
  latencyMs?: number;
  /**
   * Body transfer rate. When omitted the whole body arrives together with the
   * headers. Otherwise a chunk is released every `chunkIntervalMs`.
   */
  bytesPerSecond?: number;
  /**
   * The body: a string or bytes are sent as-is, any other value is JSON-encoded,
   * and a function is called when the headers are sent (so large documents are
   * only built for requests that are actually served).
   */
  body?: unknown;
};

export type SlowTransportOptions = {
  /**
   * Keys are an exact URL or `"METHOD URL"` (the method-qualified key wins),
   * as in `createCountingTransport`.
   */
  routes: Readonly<Record<string, SlowRoute>>;
  /** Virtual clock. Only `now()` is used. */
  clock: { now(): number };
  /** Virtual milliseconds between body chunks. Defaults to 100. */
  chunkIntervalMs?: number;
};

export type SlowRequestOutcome = "pending" | "completed" | "aborted" | "unrouted";

export type SlowRequestRecord = {
  url: string;
  method: string;
  body: string | undefined;
  /** True for requests to the npm registry (`https://registry.npmjs.org/`). */
  isPackument: boolean;
  /** Virtual time the request reached the transport. */
  startMs: number;
  /** Virtual time the response headers were sent, or null. */
  headersMs: number | null;
  /** Virtual time the body finished or the request aborted, or null while pending. */
  endMs: number | null;
  outcome: SlowRequestOutcome;
  /** Packument requests in flight when this one started, including itself when it is one. */
  packumentsInFlightAtStart: number;
};

export type SlowTransport = {
  transport: Transport;
  /** Every request seen so far, in start order. */
  readonly requests: readonly SlowRequestRecord[];
  /** Highest number of packument requests in flight at once so far. */
  readonly maxPackumentsInFlight: number;
  /** Packument requests in flight right now. */
  readonly packumentsInFlight: number;
};

const PACKUMENT_PREFIX = "https://registry.npmjs.org/";

const encoder = new TextEncoder();

function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function payloadOf(route: SlowRoute, info: SlowRequestInfo): Uint8Array {
  const raw = typeof route.body === "function" ? (route.body as (r: SlowRequestInfo) => unknown)(info) : route.body;
  if (raw === undefined) return new Uint8Array(0);
  if (raw instanceof Uint8Array) return raw;
  if (typeof raw === "string") return encoder.encode(raw);
  return encoder.encode(JSON.stringify(raw));
}

export function createSlowTransport(options: SlowTransportOptions): SlowTransport {
  const { routes, clock } = options;
  const chunkIntervalMs = options.chunkIntervalMs ?? 100;
  const requests: SlowRequestRecord[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const lookup = (method: string, url: string): SlowRoute | undefined => {
    for (const key of [`${method} ${url}`, url]) {
      if (Object.prototype.hasOwnProperty.call(routes, key)) return routes[key];
    }
    return undefined;
  };

  const transport: Transport = (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const signal = init?.signal ?? undefined;
      const info: SlowRequestInfo = {
        url,
        method,
        body: typeof init?.body === "string" ? init.body : undefined,
      };

      const isPackument = url.startsWith(PACKUMENT_PREFIX);
      if (isPackument) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
      }
      const record: SlowRequestRecord = {
        url,
        method,
        body: info.body,
        isPackument,
        startMs: clock.now(),
        headersMs: null,
        endMs: null,
        outcome: "pending",
        packumentsInFlightAtStart: inFlight,
      };
      requests.push(record);

      const timers = new Set<ReturnType<typeof setTimeout>>();
      let finished = false;
      let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;

      const schedule = (callback: () => void, ms: number): void => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          callback();
        }, ms);
        timers.add(timer);
      };

      const onAbort = (): void => {
        if (finished) return;
        finish("aborted");
        if (streamController !== undefined) {
          try {
            streamController.error(signal?.reason ?? abortError());
          } catch {
            // The stream is already closed or errored.
          }
        } else {
          reject(abortError());
        }
      };

      function finish(outcome: Exclude<SlowRequestOutcome, "pending">): void {
        if (finished) return;
        finished = true;
        record.endMs = clock.now();
        record.outcome = outcome;
        if (isPackument) inFlight -= 1;
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        signal?.removeEventListener("abort", onAbort);
      }

      if (signal?.aborted) {
        finish("aborted");
        reject(abortError());
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });

      const route = lookup(method, url);
      if (route === undefined) {
        finish("unrouted");
        reject(new Error(`slow-transport: no route for ${method} ${url}`));
        return;
      }

      schedule(() => {
        const payload = payloadOf(route, info);
        const rate = route.bytesPerSecond;
        const chunkBytes =
          rate !== undefined && Number.isFinite(rate) && rate > 0
            ? Math.max(1, Math.floor((rate * chunkIntervalMs) / 1000))
            : undefined;

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            if (chunkBytes === undefined || payload.byteLength === 0) {
              if (payload.byteLength > 0) controller.enqueue(payload);
              controller.close();
              finish("completed");
              return;
            }
            let sent = 0;
            const step = (): void => {
              const next = Math.min(payload.byteLength, sent + chunkBytes);
              controller.enqueue(payload.subarray(sent, next));
              sent = next;
              if (sent >= payload.byteLength) {
                controller.close();
                finish("completed");
              } else {
                schedule(step, chunkIntervalMs);
              }
            };
            schedule(step, chunkIntervalMs);
          },
          cancel() {
            finish("aborted");
          },
        });

        record.headersMs = clock.now();
        resolve(
          new Response(stream, {
            status: route.status ?? 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }, route.latencyMs ?? 0);
    });

  return {
    transport,
    requests,
    get maxPackumentsInFlight() {
      return maxInFlight;
    },
    get packumentsInFlight() {
      return inFlight;
    },
  };
}
