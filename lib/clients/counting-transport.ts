/**
 * Test helper: a scripted, request-recording stand-in for global `fetch`.
 *
 * It has the shape of `fetch` so it can be injected into `fetchJson` and the
 * API clients. It never touches the network. Each request is recorded (method,
 * URL, whether it carried `Authorization`) so tests can count requests and
 * check token scoping. Redirect responses (301/302/303/307/308 with a
 * `Location` header) are returned as-is under `redirect: "manual"`, so the
 * caller's redirect policy decides whether to follow them.
 */

export type Transport = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type ScriptedResponse = {
  status: number;
  headers?: Record<string, string>;
  /** Objects are JSON-encoded; strings are sent as-is; omitted means no body. */
  body?: unknown;
  /** Delay before resolving. Aborting the request during the delay rejects. */
  delayMs?: number;
  /** Never resolve; only an abort settles the request. */
  hang?: boolean;
};

/**
 * One response, or a sequence consumed one per request. The last entry of a
 * sequence repeats once the sequence is exhausted.
 */
export type ScriptEntry = ScriptedResponse | readonly ScriptedResponse[];

/**
 * Keys are either an exact URL (`https://api.github.com/repos/a/b`) or
 * `"METHOD URL"` (`"POST https://api.osv.dev/v1/query"`). A method-qualified
 * key wins over a bare URL key.
 */
export type TransportScript = Readonly<Record<string, ScriptEntry>>;

export type RecordedRequest = {
  method: string;
  url: string;
  hasAuthorization: boolean;
};

export type CountingTransport = {
  transport: Transport;
  /** Every request seen so far, in order, including redirect hops. */
  readonly requests: readonly RecordedRequest[];
  /** Number of requests to `url`, optionally restricted to one method. */
  count: (url: string, method?: string) => number;
  /** Clear recorded requests and restart every scripted sequence. */
  reset: () => void;
};

export type CountingTransportOptions = {
  /** Give up following redirects under `redirect: "follow"` after this many hops. */
  maxFollowHops?: number;
};

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);
const DEFAULT_MAX_FOLLOW_HOPS = 20;

function isSequence(entry: ScriptEntry): entry is readonly ScriptedResponse[] {
  return Array.isArray(entry);
}

function buildResponse(scripted: ScriptedResponse): Response {
  const headers = new Headers(scripted.headers);
  const { body } = scripted;
  let payload: string | null = null;
  if (NULL_BODY_STATUSES.has(scripted.status) || body === undefined) {
    payload = null;
  } else if (typeof body === "string") {
    payload = body;
  } else {
    payload = JSON.stringify(body);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
  }
  return new Response(payload, { status: scripted.status, headers });
}

function abortReason(signal: AbortSignal): unknown {
  return (
    signal.reason ?? new DOMException("The operation was aborted.", "AbortError")
  );
}

/** Resolves after `ms` (or never when `ms` is undefined); rejects on abort. */
function wait(ms: number | undefined, signal: AbortSignal | null | undefined) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      reject(abortReason(signal as AbortSignal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (ms === undefined) return;
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
  });
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

export function createCountingTransport(
  script: TransportScript,
  options: CountingTransportOptions = {},
): CountingTransport {
  const maxFollowHops = options.maxFollowHops ?? DEFAULT_MAX_FOLLOW_HOPS;
  const requests: RecordedRequest[] = [];
  const served = new Map<string, number>();

  const lookup = (
    method: string,
    url: string,
  ): { key: string; scripted: ScriptedResponse } | undefined => {
    for (const key of [`${method} ${url}`, url]) {
      if (!Object.prototype.hasOwnProperty.call(script, key)) continue;
      const entry = script[key];
      if (!isSequence(entry)) return { key, scripted: entry };
      const index = Math.min(served.get(key) ?? 0, entry.length - 1);
      served.set(key, (served.get(key) ?? 0) + 1);
      const scripted = entry[index];
      if (scripted !== undefined) return { key, scripted };
    }
    return undefined;
  };

  /** One request, no redirect handling. */
  const single = async (
    url: string,
    method: string,
    init: RequestInit | undefined,
    headers: Headers,
  ): Promise<Response> => {
    const signal = init?.signal;
    if (signal?.aborted) throw abortReason(signal);

    requests.push({ method, url, hasAuthorization: headers.has("authorization") });

    const hit = lookup(method, url);
    if (!hit) {
      throw new Error(`counting-transport: no scripted response for ${method} ${url}`);
    }
    const { scripted } = hit;

    if (scripted.hang) {
      await wait(undefined, signal);
    } else if (scripted.delayMs !== undefined && scripted.delayMs > 0) {
      await wait(scripted.delayMs, signal);
    } else if (signal?.aborted) {
      throw abortReason(signal);
    }
    return buildResponse(scripted);
  };

  const transport: Transport = async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const redirectMode = init?.redirect ?? "follow";
    let url = String(input);
    let headers = new Headers(init?.headers);
    let currentMethod = method;

    for (let hop = 0; ; hop++) {
      const response = await single(url, currentMethod, init, headers);
      const location = response.headers.get("location");
      if (
        redirectMode === "manual" ||
        !REDIRECT_STATUSES.has(response.status) ||
        location === null
      ) {
        return response;
      }
      if (redirectMode === "error") {
        throw new TypeError("fetch failed: unexpected redirect");
      }
      if (hop >= maxFollowHops) {
        throw new TypeError("fetch failed: too many redirects");
      }
      let next: string;
      try {
        next = new URL(location, url).href;
      } catch {
        throw new TypeError("fetch failed: invalid redirect location");
      }
      // Like real fetch, never forward credentials across origins.
      if (!sameOrigin(url, next)) {
        headers = new Headers(headers);
        headers.delete("authorization");
      }
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          currentMethod === "POST")
      ) {
        currentMethod = "GET";
      }
      url = next;
    }
  };

  return {
    transport,
    requests,
    count: (url, method) =>
      requests.filter(
        (r) => r.url === url && (method === undefined || r.method === method.toUpperCase()),
      ).length,
    reset: () => {
      requests.length = 0;
      served.clear();
    },
  };
}
