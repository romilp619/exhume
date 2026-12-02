import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it } from "vitest";

import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import { createCountingTransport, type TransportScript } from "@/lib/clients/counting-transport";
import {
  fetchRepoManifest,
  MANIFEST_MESSAGES,
  manifestFromBytes,
  MAX_DEPENDENCIES,
  SCAN_DEADLINE_MS,
  type ManifestFailureKind,
  type ManifestResult,
} from "@/lib/manifest-pipeline";
import type { RepoRef } from "@/lib/types";
import { MAX_UPLOAD_BYTES } from "@/lib/validation/upload";

const API = "https://api.github.com";
const REF: RepoRef = { owner: "acme", repo: "widget" };
const CONTENTS_URL = `${API}/repos/acme/widget/contents/package.json`;
const REPO_URL = `${API}/repos/acme/widget`;
const REPO_BODY = {
  archived: false,
  pushed_at: "2024-01-01T00:00:00Z",
  full_name: "acme/widget",
};

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

function manifestWith(count: number): string {
  const dependencies: Record<string, string> = {};
  for (let i = 0; i < count; i++) dependencies[`dep-${i}`] = "^1.0.0";
  return JSON.stringify({ dependencies });
}

function failureOf(result: ManifestResult): { kind: ManifestFailureKind; message: string } {
  if (result.ok) throw new Error("expected a failure, got a manifest");
  return result.failure;
}

async function fetchWith(script: TransportScript) {
  const counting = createCountingTransport(script);
  const clients = createClientBundle({ transport: counting.transport });
  const result = await fetchRepoManifest(clients, REF);
  return { result, counting };
}

beforeEach(() => {
  clearCache();
});

describe("constants", () => {
  it("defines the dependency cap and the scan deadline", () => {
    expect(MAX_DEPENDENCIES).toBe(300);
    expect(SCAN_DEADLINE_MS).toBe(45_000);
  });
});

describe("manifestFromBytes failures", () => {
  it("too_large: carries the 512 KiB validateUpload reason", () => {
    const failure = failureOf(manifestFromBytes(new Uint8Array(MAX_UPLOAD_BYTES + 1)));
    expect(failure).toEqual({
      kind: "too_large",
      message: "The uploaded file is larger than the 512 KiB limit",
    });
  });

  it("invalid_upload: an empty upload carries the empty-file reason", () => {
    expect(failureOf(manifestFromBytes(new Uint8Array(0)))).toEqual({
      kind: "invalid_upload",
      message: "The uploaded file is empty",
    });
  });

  it("invalid_upload: bytes that are not UTF-8 carry the UTF-8 reason", () => {
    expect(failureOf(manifestFromBytes(new Uint8Array([0xff, 0xfe, 0xfd])))).toEqual({
      kind: "invalid_upload",
      message: "The uploaded file is not valid UTF-8 text",
    });
  });

  it("invalid_manifest: carries the parseManifest reason", () => {
    expect(failureOf(manifestFromBytes(encode("{not json")))).toEqual({
      kind: "invalid_manifest",
      message: "package.json is not valid JSON",
    });
    expect(failureOf(manifestFromBytes(encode("[]")))).toEqual({
      kind: "invalid_manifest",
      message: "package.json must be a JSON object",
    });
  });

  it("too_many_dependencies: uses the fixed message", () => {
    const failure = failureOf(manifestFromBytes(encode(manifestWith(MAX_DEPENDENCIES + 1))));
    expect(failure).toEqual({
      kind: "too_many_dependencies",
      message:
        "This package.json declares more than 300 dependencies, which is over the 300-dependency limit",
    });
    expect(failure.message).toBe(MANIFEST_MESSAGES.too_many_dependencies);
  });
});

describe("Dependency_Cap boundary", () => {
  it("accepts exactly 300 dependencies", () => {
    const result = manifestFromBytes(encode(manifestWith(300)));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.dependencies).toHaveLength(300);
  });

  it("rejects 301 dependencies", () => {
    const result = manifestFromBytes(encode(manifestWith(301)));
    expect(failureOf(result).kind).toBe("too_many_dependencies");
  });
});

describe("fetchRepoManifest", () => {
  it("returns the parsed manifest when the contents fetch succeeds, with one request", async () => {
    const { result, counting } = await fetchWith({
      [CONTENTS_URL]: { status: 200, body: manifestWith(2) },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifest.dependencies.map((d) => d.name)).toEqual(["dep-0", "dep-1"]);
    expect(counting.requests).toHaveLength(1);
  });

  it("applies the upload size limit to fetched text", async () => {
    const { result } = await fetchWith({
      [CONTENTS_URL]: { status: 200, body: "x".repeat(MAX_UPLOAD_BYTES + 10) },
    });
    expect(failureOf(result).kind).toBe("too_large");
  });

  it("repo_not_found: a contents 404 followed by a Repo_Lookup 404", async () => {
    const { result, counting } = await fetchWith({
      [CONTENTS_URL]: { status: 404 },
      [REPO_URL]: { status: 404 },
    });
    expect(failureOf(result)).toEqual({
      kind: "repo_not_found",
      message: "Repository not found or not public",
    });
    expect(counting.count(CONTENTS_URL)).toBe(1);
    expect(counting.count(REPO_URL)).toBe(1);
  });

  it("no_package_json: a contents 404 followed by a Repo_Lookup that finds the repository", async () => {
    const { result, counting } = await fetchWith({
      [CONTENTS_URL]: { status: 404 },
      [REPO_URL]: { status: 200, body: REPO_BODY },
    });
    expect(failureOf(result)).toEqual({
      kind: "no_package_json",
      message: "No package.json found at the repository root",
    });
    expect(counting.count(CONTENTS_URL)).toBe(1);
    expect(counting.count(REPO_URL)).toBe(1);
  });

  it("github_rate_limited: contents 429 makes no Repo_Lookup", async () => {
    const { result, counting } = await fetchWith({ [CONTENTS_URL]: { status: 429 } });
    expect(failureOf(result)).toEqual({
      kind: "github_rate_limited",
      message: MANIFEST_MESSAGES.github_rate_limited,
    });
    expect(failureOf(result).message).toBe(
      "GitHub rate limit reached, so the repository's package.json could not be fetched. Upload your package.json instead",
    );
    expect(counting.count(REPO_URL)).toBe(0);
  });

  it("github_rate_limited: a Repo_Lookup rate limit after a contents 404", async () => {
    const { result } = await fetchWith({
      [CONTENTS_URL]: { status: 404 },
      [REPO_URL]: { status: 403, headers: { "x-ratelimit-remaining": "0" } },
    });
    expect(failureOf(result).kind).toBe("github_rate_limited");
  });

  it("github_unreachable: contents 500", async () => {
    const { result, counting } = await fetchWith({ [CONTENTS_URL]: { status: 500 } });
    expect(failureOf(result)).toEqual({
      kind: "github_unreachable",
      message: "Could not reach GitHub, try again or upload your package.json instead",
    });
    expect(counting.count(REPO_URL)).toBe(0);
  });

  it("github_unreachable: a failed Repo_Lookup after a contents 404", async () => {
    const { result } = await fetchWith({
      [CONTENTS_URL]: { status: 404 },
      [REPO_URL]: { status: 500 },
    });
    expect(failureOf(result).kind).toBe("github_unreachable");
  });

  it("too_many_redirects: more than three redirects", async () => {
    const { result, counting } = await fetchWith({
      [CONTENTS_URL]: { status: 301, headers: { location: CONTENTS_URL } },
    });
    expect(failureOf(result)).toEqual({
      kind: "too_many_redirects",
      message: "GitHub redirected this repository too many times",
    });
    expect(counting.count(CONTENTS_URL)).toBe(4);
  });

  it("unsupported_redirect: a redirect off api.github.com is never requested", async () => {
    const { result, counting } = await fetchWith({
      [CONTENTS_URL]: { status: 301, headers: { location: "https://evil.example.com/steal" } },
    });
    expect(failureOf(result)).toEqual({
      kind: "unsupported_redirect",
      message: "GitHub redirected this repository to an unsupported location",
    });
    expect(counting.requests).toHaveLength(1);
  });
});

describe("module boundaries", () => {
  it("imports nothing from app/, components/, react, or next", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./manifest-pipeline.ts", import.meta.url)),
      "utf8",
    );
    const withoutComments = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

    const specifiers = [
      ...withoutComments.matchAll(/\bfrom\s+["']([^"']+)["']/g),
      ...withoutComments.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
      ...withoutComments.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g),
      ...withoutComments.matchAll(/^\s*import\s+["']([^"']+)["']/gm),
    ].map((m) => m[1] as string);

    expect(specifiers.length).toBeGreaterThan(0);
    const forbidden = specifiers.filter(
      (s) =>
        /^(?:@\/|(?:\.\.?\/)+)?(?:app|components)(?:\/|$)/.test(s) ||
        s === "react" ||
        s.startsWith("react/") ||
        s.startsWith("react-dom") ||
        s === "next" ||
        s.startsWith("next/"),
    );
    expect(forbidden).toEqual([]);
  });
});
