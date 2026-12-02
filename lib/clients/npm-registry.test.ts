import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCache } from "./cache";
import { createCountingTransport } from "./counting-transport";
import {
  createNpmClient,
  downloadsUrl,
  PACKUMENT_TIMEOUT_MS,
  packumentUrl,
  parsePackument,
} from "./npm-registry";

const REGISTRY = "https://registry.npmjs.org";
const DOWNLOADS = "https://api.npmjs.org/downloads/point/last-week";

const samplePackument = {
  name: "left-pad",
  "dist-tags": { latest: "1.3.0", next: "2.0.0-beta.1" },
  versions: {
    "1.0.0": { name: "left-pad", version: "1.0.0", deprecated: "use String.prototype.padStart" },
    "1.2.0": { name: "left-pad", version: "1.2.0", deprecated: "" },
    "1.3.0": { name: "left-pad", version: "1.3.0" },
  },
  time: {
    created: "2014-03-14T00:00:00.000Z",
    modified: "2030-01-01T00:00:00.000Z",
    "1.0.0": "2015-01-01T00:00:00.000Z",
    "1.2.0": "2017-06-01T12:00:00.000Z",
    "1.3.0": "2018-04-01T08:30:00.000Z",
  },
  maintainers: [{ name: "azer" }, { name: "stevemao" }, { name: "cmartin" }],
  repository: { type: "git", url: "git+https://github.com/left-pad/left-pad.git" },
};

describe("parsePackument", () => {
  it("maps a sample packument to NpmMetadata fields", () => {
    const metadata = parsePackument(samplePackument);

    expect(metadata).not.toBeNull();
    expect(metadata?.latestVersion).toBe("1.3.0");
    expect(metadata?.distTags).toEqual({ latest: "1.3.0", next: "2.0.0-beta.1" });
    expect(metadata?.versions).toEqual(["1.0.0", "1.2.0", "1.3.0"]);
    expect(metadata?.maintainerCount).toBe(3);
    expect(metadata?.repoRef).toEqual({ owner: "left-pad", repo: "left-pad" });
    expect(metadata?.publishTimes).toEqual({
      "1.0.0": "2015-01-01T00:00:00.000Z",
      "1.2.0": "2017-06-01T12:00:00.000Z",
      "1.3.0": "2018-04-01T08:30:00.000Z",
    });
  });

  it("takes lastPublish from version times only, ignoring created and modified", () => {
    expect(parsePackument(samplePackument)?.lastPublish).toBe("2018-04-01T08:30:00.000Z");
  });

  it("records per-version deprecation with the message", () => {
    const metadata = parsePackument(samplePackument);

    expect(metadata?.deprecationByVersion["1.0.0"]).toEqual({
      deprecated: true,
      message: "use String.prototype.padStart",
    });
    expect(metadata?.deprecationByVersion["1.3.0"]).toEqual({ deprecated: false, message: null });
  });

  it("treats an empty deprecated string as not deprecated", () => {
    const metadata = parsePackument(samplePackument);

    expect(metadata?.deprecationByVersion["1.2.0"]).toEqual({ deprecated: false, message: null });
  });

  it("treats a non-string deprecated value as not deprecated", () => {
    const metadata = parsePackument({
      "dist-tags": { latest: "1.0.0" },
      versions: { "1.0.0": { deprecated: true } },
    });

    expect(metadata?.deprecationByVersion["1.0.0"]).toEqual({ deprecated: false, message: null });
  });

  it("reports latestVersion as null when the latest tag is missing or names an unknown version", () => {
    expect(parsePackument({ versions: { "1.0.0": {} } })?.latestVersion).toBeNull();
    expect(
      parsePackument({ "dist-tags": { latest: "9.9.9" }, versions: { "1.0.0": {} } })
        ?.latestVersion,
    ).toBeNull();
  });

  it("returns empty or null sections for a minimal object", () => {
    expect(parsePackument({})).toEqual({
      lastPublish: null,
      publishTimes: {},
      versions: [],
      distTags: {},
      latestVersion: null,
      maintainerCount: null,
      deprecationByVersion: {},
      repoRef: null,
    });
  });

  it("returns repoRef null when the repository is not on GitHub", () => {
    const metadata = parsePackument({
      repository: { type: "git", url: "git+https://gitlab.com/o/r.git" },
    });

    expect(metadata?.repoRef).toBeNull();
  });

  it.each([null, undefined, "text", 42, [], true])("returns null for non-object input %j", (raw) => {
    expect(parsePackument(raw)).toBeNull();
  });
});

describe("URL builders", () => {
  it("builds an unscoped packument URL", () => {
    expect(packumentUrl("left-pad")).toBe(`${REGISTRY}/left-pad`);
  });

  it("URL-encodes the slash and at-sign of a scoped name", () => {
    expect(packumentUrl("@types/node")).toBe(`${REGISTRY}/%40types%2Fnode`);
    expect(downloadsUrl("@types/node")).toBe(`${DOWNLOADS}/%40types%2Fnode`);
  });

  it("builds an unscoped downloads URL", () => {
    expect(downloadsUrl("left-pad")).toBe(`${DOWNLOADS}/left-pad`);
  });
});

describe("createNpmClient", () => {
  beforeEach(() => clearCache());

  it("fetches and parses a packument", async () => {
    const ct = createCountingTransport({
      [`${REGISTRY}/left-pad`]: { status: 200, body: samplePackument },
    });
    const client = createNpmClient({ transport: ct.transport });

    const result = await client.fetchNpmMetadata("left-pad");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.latestVersion).toBe("1.3.0");
      expect(result.data.maintainerCount).toBe(3);
    }
  });

  it("maps a 404 to not_found", async () => {
    const ct = createCountingTransport({
      [`${REGISTRY}/no-such-package`]: { status: 404, body: { error: "Not found" } },
    });
    const client = createNpmClient({ transport: ct.transport });

    expect(await client.fetchNpmMetadata("no-such-package")).toEqual({ status: "not_found" });
  });

  it("requests a scoped name with the encoded URL", async () => {
    const ct = createCountingTransport({
      [`${REGISTRY}/%40types%2Fnode`]: { status: 200, body: samplePackument },
    });
    const client = createNpmClient({ transport: ct.transport });

    const result = await client.fetchNpmMetadata("@types/node");

    expect(result.status).toBe("ok");
    expect(ct.requests.map((r) => r.url)).toEqual([`${REGISTRY}/%40types%2Fnode`]);
  });

  it("maps a non-object packument body to error", async () => {
    const ct = createCountingTransport({
      [`${REGISTRY}/weird`]: { status: 200, body: [1, 2, 3] },
    });
    const client = createNpmClient({ transport: ct.transport });

    expect(await client.fetchNpmMetadata("weird")).toEqual({ status: "error" });
  });

  it("maps a 500 to error and a 429 to rate_limited", async () => {
    const ct = createCountingTransport({
      [`${REGISTRY}/broken`]: { status: 500 },
      [`${REGISTRY}/busy`]: { status: 429 },
    });
    const client = createNpmClient({ transport: ct.transport });

    expect(await client.fetchNpmMetadata("broken")).toEqual({ status: "error" });
    expect(await client.fetchNpmMetadata("busy")).toEqual({ status: "rate_limited" });
  });

  it("serves a repeated packument request from the cache", async () => {
    const ct = createCountingTransport({
      [`${REGISTRY}/left-pad`]: { status: 200, body: samplePackument },
    });
    const client = createNpmClient({ transport: ct.transport });

    await client.fetchNpmMetadata("left-pad");
    await client.fetchNpmMetadata("left-pad");

    expect(ct.count(`${REGISTRY}/left-pad`)).toBe(1);
  });

  it("returns the weekly download count", async () => {
    const ct = createCountingTransport({
      [`${DOWNLOADS}/left-pad`]: { status: 200, body: { downloads: 1234, package: "left-pad" } },
    });
    const client = createNpmClient({ transport: ct.transport });

    expect(await client.fetchWeeklyDownloads("left-pad")).toEqual({ status: "ok", data: 1234 });
  });

  it("maps a downloads 404 to not_found and an error body to not_found", async () => {
    const ct = createCountingTransport({
      [`${DOWNLOADS}/gone`]: { status: 404, body: { error: "package gone not found" } },
      [`${DOWNLOADS}/odd`]: { status: 200, body: { error: "package odd not found" } },
    });
    const client = createNpmClient({ transport: ct.transport });

    expect(await client.fetchWeeklyDownloads("gone")).toEqual({ status: "not_found" });
    expect(await client.fetchWeeklyDownloads("odd")).toEqual({ status: "not_found" });
  });

  it("maps a malformed downloads body to error", async () => {
    const ct = createCountingTransport({
      [`${DOWNLOADS}/bad`]: { status: 200, body: { downloads: "many" } },
    });
    const client = createNpmClient({ transport: ct.transport });

    expect(await client.fetchWeeklyDownloads("bad")).toEqual({ status: "error" });
  });
});

describe("request time limits", () => {
  beforeEach(() => clearCache());
  afterEach(() => vi.restoreAllMocks());

  it("defines the packument time limit as 30 000 ms", () => {
    expect(PACKUMENT_TIMEOUT_MS).toBe(30_000);
  });

  it("passes 30 000 to AbortSignal.timeout for a packument request", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    const ct = createCountingTransport({
      [`${REGISTRY}/left-pad`]: { status: 200, body: samplePackument },
    });
    const client = createNpmClient({ transport: ct.transport });

    await client.fetchNpmMetadata("left-pad");

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(30_000);
  });

  it("passes 5000 to AbortSignal.timeout for a downloads request", async () => {
    const spy = vi.spyOn(AbortSignal, "timeout");
    const ct = createCountingTransport({
      [`${DOWNLOADS}/left-pad`]: { status: 200, body: { downloads: 1234 } },
    });
    const client = createNpmClient({ transport: ct.transport });

    await client.fetchWeeklyDownloads("left-pad");

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(5000);
  });

  it("caches the reduced metadata, so a repeat returns an equal result without a request", async () => {
    const ct = createCountingTransport({
      [`${REGISTRY}/left-pad`]: { status: 200, body: samplePackument },
    });
    const client = createNpmClient({ transport: ct.transport });

    const first = await client.fetchNpmMetadata("left-pad");
    const second = await client.fetchNpmMetadata("left-pad");

    expect(second).toEqual(first);
    expect(first).toEqual({ status: "ok", data: parsePackument(samplePackument) });
    expect(ct.count(`${REGISTRY}/left-pad`)).toBe(1);
  });
});