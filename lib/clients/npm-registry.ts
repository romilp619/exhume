/**
 * Npm_Client: the npm registry packument and the npm weekly-downloads API.
 *
 * - `parsePackument` is pure and total. It narrows unknown JSON into `NpmMetadata`
 *   and never reads inherited properties, so keys such as `__proto__` are inert.
 * - `fetchNpmMetadata` and `fetchWeeklyDownloads` go through `fetchJson` (timeout,
 *   TTL cache, typed failures). Names are URL-encoded; cache keys are built from
 *   the source and name only (Req 5.5, 10.8).
 */

import type { Fetched, NpmMetadata, VersionDeprecation } from "@/lib/types";
import { fetchJson, type Transport } from "@/lib/clients/http";
import { isDotSegment, encodePathSegment } from "@/lib/clients/url-encode";
import { extractGithubRepo } from "@/lib/parsers/npm-repository";

const REGISTRY_BASE = "https://registry.npmjs.org/";
const DOWNLOADS_BASE = "https://api.npmjs.org/downloads/point/last-week/";

/**
 * Time limit for a packument request, longer than the 5 s default.
 *
 * Sized for the largest packuments. The `next` packument is about 31 MB, which
 * takes about 31 s at roughly 1 MB/s. On a typical connection (several MB/s) it
 * finishes well inside 30 s, and the limit stays a fixed cap so a stalled
 * transfer is still reported as `timeout`. Only packument requests use it; the
 * downloads API keeps the 5 s default.
 */
export const PACKUMENT_TIMEOUT_MS = 30_000;

/** `time` keys that are not version publish times. */
const NON_VERSION_TIME_KEYS: ReadonlySet<string> = new Set(["created", "modified"]);

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Own, non-prototype keys of a parsed JSON object. `__proto__` is never returned. */
function safeKeys(record: UnknownRecord): string[] {
  return Object.keys(record).filter((key) => key !== "__proto__");
}

/** Reads an own property only; undefined for absent keys and for `__proto__`. */
function ownValue(record: UnknownRecord, key: string): unknown {
  if (key === "__proto__" || !Object.prototype.hasOwnProperty.call(record, key)) {
    return undefined;
  }
  return record[key];
}

function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function isPublishTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function readDeprecation(versionDocument: unknown): VersionDeprecation {
  if (isRecord(versionDocument)) {
    const deprecated = ownValue(versionDocument, "deprecated");
    // An empty string means "not deprecated" (Req 7.9, 7.10).
    if (typeof deprecated === "string" && deprecated.length > 0) {
      return { deprecated: true, message: deprecated };
    }
  }
  return { deprecated: false, message: null };
}

/**
 * Pure and total: never throws. Returns `null` when `raw` is not a JSON object,
 * otherwise the metadata with every missing section reported as empty or `null`.
 *
 * - `lastPublish` is the latest publish time among the `time` entries other than
 *   `created` and `modified` (Req 7.1).
 * - `latestVersion` is the `latest` dist-tag when it names a known version (Req 7.8).
 * - `deprecationByVersion` has one entry per version; an empty `deprecated`
 *   string means not deprecated (Req 7.9, 7.10).
 * - `repoRef` comes from `extractGithubRepo(raw.repository)` (Req 7.5, 7.6).
 */
export function parsePackument(raw: unknown): NpmMetadata | null {
  try {
    if (!isRecord(raw)) {
      return null;
    }

    const publishTimes: Record<string, string> = {};
    let lastPublish: string | null = null;
    let lastPublishMs = Number.NEGATIVE_INFINITY;
    const time = ownValue(raw, "time");
    if (isRecord(time)) {
      for (const version of safeKeys(time)) {
        if (NON_VERSION_TIME_KEYS.has(version)) continue;
        const published = ownValue(time, version);
        if (!isPublishTime(published)) continue;
        setOwn(publishTimes, version, published);
        const ms = Date.parse(published);
        if (ms > lastPublishMs) {
          lastPublishMs = ms;
          lastPublish = published;
        }
      }
    }

    const versions: string[] = [];
    const deprecationByVersion: Record<string, VersionDeprecation> = {};
    const versionDocuments = ownValue(raw, "versions");
    if (isRecord(versionDocuments)) {
      for (const version of safeKeys(versionDocuments)) {
        versions.push(version);
        setOwn(deprecationByVersion, version, readDeprecation(ownValue(versionDocuments, version)));
      }
    }

    const distTags: Record<string, string> = {};
    const rawDistTags = ownValue(raw, "dist-tags");
    if (isRecord(rawDistTags)) {
      for (const tag of safeKeys(rawDistTags)) {
        const target = ownValue(rawDistTags, tag);
        if (typeof target === "string") {
          setOwn(distTags, tag, target);
        }
      }
    }

    const latestTag = Object.prototype.hasOwnProperty.call(distTags, "latest")
      ? distTags["latest"]
      : undefined;
    const latestVersion =
      latestTag !== undefined && Object.prototype.hasOwnProperty.call(deprecationByVersion, latestTag)
        ? latestTag
        : null;

    const maintainers = ownValue(raw, "maintainers");
    const maintainerCount = Array.isArray(maintainers) ? maintainers.length : null;

    return {
      lastPublish,
      publishTimes,
      versions,
      distTags,
      latestVersion,
      maintainerCount,
      deprecationByVersion,
      repoRef: extractGithubRepo(ownValue(raw, "repository")),
    };
  } catch {
    return null;
  }
}

/** Pure: maps a downloads API body to a count, `not_found` for its error object, else `error`. */
function parseDownloads(raw: unknown): Fetched<number> {
  if (!isRecord(raw)) {
    return { status: "error" };
  }
  if (Object.prototype.hasOwnProperty.call(raw, "error")) {
    return { status: "not_found" };
  }
  const downloads = ownValue(raw, "downloads");
  if (typeof downloads === "number" && Number.isFinite(downloads) && downloads >= 0) {
    return { status: "ok", data: downloads };
  }
  return { status: "error" };
}

export type NpmClientOptions = {
  /** Replaces the network. Defaults to the global `fetch`. */
  transport?: Transport;
  /** Caller deadline (for example the Scan_Deadline). */
  signal?: AbortSignal;
};

export type NpmClient = {
  fetchNpmMetadata(name: string): Promise<Fetched<NpmMetadata>>;
  fetchWeeklyDownloads(name: string): Promise<Fetched<number>>;
};

/** Request URL for a packument. The name is URL-encoded (Req 5.5). */
export function packumentUrl(name: string): string {
  return `${REGISTRY_BASE}${encodePathSegment(name)}`;
}

/** Request URL for last-week downloads. The name is URL-encoded (Req 5.5). */
export function downloadsUrl(name: string): string {
  return `${DOWNLOADS_BASE}${encodePathSegment(name)}`;
}

export function createNpmClient(options: NpmClientOptions = {}): NpmClient {
  const fetchOptions = {
    ...(options.transport !== undefined ? { transport: options.transport } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };

  return {
    async fetchNpmMetadata(name) {
      // "." and ".." are never valid package names, and a URL parser would
      // collapse them out of the path, so no request is sent.
      if (isDotSegment(name)) return { status: "not_found" };
      // The packument is reduced inside fetchJson so the raw document (tens of MB
      // for the largest packages) is not held in the cache. A body that is not
      // a JSON object reduces to null and maps to `error`, as before.
      return fetchJson<NpmMetadata>(
        `npm:packument:${name}`,
        packumentUrl(name),
        { headers: { Accept: "application/json" } },
        { ...fetchOptions, timeoutMs: PACKUMENT_TIMEOUT_MS, reduce: parsePackument },
      );
    },

    async fetchWeeklyDownloads(name) {
      if (isDotSegment(name)) return { status: "not_found" };
      const result = await fetchJson<unknown>(
        `npm:downloads:${name}`,
        downloadsUrl(name),
        { headers: { Accept: "application/json" } },
        fetchOptions,
      );
      if (result.status !== "ok") {
        return { status: result.status };
      }
      return parseDownloads(result.data);
    },
  };
}

export function fetchNpmMetadata(
  name: string,
  options: NpmClientOptions = {},
): Promise<Fetched<NpmMetadata>> {
  return createNpmClient(options).fetchNpmMetadata(name);
}

export function fetchWeeklyDownloads(
  name: string,
  options: NpmClientOptions = {},
): Promise<Fetched<number>> {
  return createNpmClient(options).fetchWeeklyDownloads(name);
}
