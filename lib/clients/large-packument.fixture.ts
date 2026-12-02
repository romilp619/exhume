/**
 * Test fixture: a valid npm packument padded to a target size at test time.
 *
 * Nothing large is committed. `buildLargePackument` generates the document in
 * memory, so a 31 MB document (the size of the real `next` packument) costs
 * nothing in the repository. The shape matches what `parsePackument` reads:
 * `versions`, `time`, `dist-tags`, `maintainers`, and a `repository` on
 * github.com.
 */

import type { RepoRef } from "@/lib/types";

export type LargePackumentOptions = {
  /** Package name written into the document. */
  name: string;
  /** Number of versions to publish (at least 1). Versions are `1.0.0` .. `1.0.<n-1>`. */
  versions: number;
  /** Target size of the JSON serialization in bytes. Never smaller than the unpadded document. */
  bytesApprox: number;
  /** Overrides the default `https://github.com/<fixtureRepoRef(name)>` repository URL. */
  repositoryUrl?: string;
};

export type FixturePackument = {
  name: string;
  "dist-tags": { latest: string };
  versions: Record<string, { name: string; version: string; description: string; readme: string }>;
  time: Record<string, string>;
  maintainers: Array<{ name: string; email: string }>;
  repository: { type: "git"; url: string };
};

/** The GitHub repository a fixture packument for `name` points at. Always passes the repo URL validator. */
export function fixtureRepoRef(name: string): RepoRef {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return { owner: "exhume-fixtures", repo: slug === "" ? "pkg" : slug };
}

const FIRST_PUBLISH_MS = Date.UTC(2025, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Version strings published by the fixture, oldest first. */
export function fixtureVersions(count: number): string[] {
  const total = Math.max(1, Math.floor(count));
  return Array.from({ length: total }, (_, index) => `1.0.${index}`);
}

function buildDocument(options: LargePackumentOptions, padding: number[]): FixturePackument {
  const versionNames = fixtureVersions(options.versions);
  const repo = fixtureRepoRef(options.name);
  const repositoryUrl =
    options.repositoryUrl ?? `https://github.com/${repo.owner}/${repo.repo}`;

  const versions: FixturePackument["versions"] = {};
  const time: Record<string, string> = {
    created: new Date(FIRST_PUBLISH_MS).toISOString(),
  };
  versionNames.forEach((version, index) => {
    versions[version] = {
      name: options.name,
      version,
      description: `${options.name} fixture release ${version}`,
      readme: "x".repeat(padding[index] ?? 0),
    };
    time[version] = new Date(FIRST_PUBLISH_MS + index * DAY_MS).toISOString();
  });
  time["modified"] = new Date(FIRST_PUBLISH_MS + versionNames.length * DAY_MS).toISOString();

  return {
    name: options.name,
    "dist-tags": { latest: versionNames[versionNames.length - 1] as string },
    versions,
    time,
    maintainers: [
      { name: "fixture-a", email: "a@example.invalid" },
      { name: "fixture-b", email: "b@example.invalid" },
    ],
    repository: { type: "git", url: repositoryUrl },
  };
}

/**
 * Builds a packument whose JSON serialization is `bytesApprox` bytes long
 * (exactly, when the unpadded document is smaller than that). The padding is
 * ASCII text spread evenly over the `readme` of every version, so one byte is
 * one character and the size is predictable.
 */
export function buildLargePackument(options: LargePackumentOptions): FixturePackument {
  const count = Math.max(1, Math.floor(options.versions));
  const unpadded = buildDocument(options, new Array<number>(count).fill(0));
  const baseBytes = JSON.stringify(unpadded).length;
  const extra = Math.max(0, Math.floor(options.bytesApprox) - baseBytes);

  const each = Math.floor(extra / count);
  const remainder = extra - each * count;
  const padding = Array.from({ length: count }, (_, index) => each + (index === 0 ? remainder : 0));
  return buildDocument(options, padding);
}
