import { beforeEach, describe, expect, it } from "vitest";
import { clearCache } from "./cache";
import type { Transport } from "./http";
import { fetchVulnerabilities, mapAdvisory, OSV_QUERY_URL } from "./osv";

type Captured = { url: string; method: string | undefined; headers: Headers; body: unknown };

/** A transport that records each request (with its parsed JSON body) and replies with `reply`. */
function recordingTransport(reply: unknown, status = 200) {
  const captured: Captured[] = [];
  const transport: Transport = async (input, init) => {
    const raw = init?.body;
    captured.push({
      url: String(input),
      method: init?.method,
      headers: new Headers(init?.headers),
      body: typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw,
    });
    return new Response(JSON.stringify(reply), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { transport, captured };
}

function advisory(id: string, ranges: unknown[], extra: Record<string, unknown> = {}) {
  return {
    id,
    summary: `Summary of ${id}`,
    affected: [{ package: { name: "pkg", ecosystem: "npm" }, ranges }],
    ...extra,
  };
}

const semverRange = (...events: Record<string, string>[]) => ({ type: "SEMVER", events });

describe("fetchVulnerabilities request", () => {
  beforeEach(() => clearCache());

  it("POSTs { version, package: { name, ecosystem: 'npm' } } to the OSV query endpoint (Req 8.1)", async () => {
    const { transport, captured } = recordingTransport({});

    await fetchVulnerabilities("left-pad", "1.3.0", { transport });

    expect(captured).toHaveLength(1);
    const [request] = captured;
    expect(request?.url).toBe("https://api.osv.dev/v1/query");
    expect(request?.url).toBe(OSV_QUERY_URL);
    expect(request?.method).toBe("POST");
    expect(request?.headers.get("content-type")).toBe("application/json");
    expect(request?.body).toEqual({
      version: "1.3.0",
      package: { name: "left-pad", ecosystem: "npm" },
    });
  });

  it("sends a scoped package name unchanged in the JSON body", async () => {
    const { transport, captured } = recordingTransport({});

    await fetchVulnerabilities("@scope/pkg", "2.0.0-beta.1", { transport });

    expect(captured[0]?.body).toEqual({
      version: "2.0.0-beta.1",
      package: { name: "@scope/pkg", ecosystem: "npm" },
    });
  });

  it("serves a repeated query from the cache without a second request", async () => {
    const { transport, captured } = recordingTransport({ vulns: [advisory("GHSA-1", [])] });

    const first = await fetchVulnerabilities("pkg", "1.0.0", { transport });
    const second = await fetchVulnerabilities("pkg", "1.0.0", { transport });

    expect(second).toEqual(first);
    expect(captured).toHaveLength(1);
  });
});

describe("fetchVulnerabilities response handling", () => {
  beforeEach(() => clearCache());

  it.each([
    ["an empty object", {}],
    ["an empty vulns array", { vulns: [] }],
    ["a null vulns value", { vulns: null }],
  ])("returns ok with no records for %s (Req 8.6)", async (_label, reply) => {
    const { transport } = recordingTransport(reply);

    const result = await fetchVulnerabilities("pkg", "1.0.0", { transport });

    expect(result).toEqual({ status: "ok", data: [] });
  });

  it("maps every advisory to one record and skips entries without an id (Req 8.2)", async () => {
    const { transport } = recordingTransport({
      vulns: [
        advisory("GHSA-aaaa", [semverRange({ introduced: "0" }, { fixed: "1.5.0" })], {
          database_specific: { severity: "HIGH" },
        }),
        { summary: "no id" },
        "not an object",
        advisory("GHSA-bbbb", [semverRange({ introduced: "0" })]),
      ],
    });

    const result = await fetchVulnerabilities("pkg", "1.0.0", { transport });

    expect(result).toEqual({
      status: "ok",
      data: [
        { id: "GHSA-aaaa", severity: "high", summary: "Summary of GHSA-aaaa", fixedVersion: "1.5.0" },
        { id: "GHSA-bbbb", severity: "unknown", summary: "Summary of GHSA-bbbb", fixedVersion: null },
      ],
    });
  });

  it("returns error when vulns is not an array or the body is not an object", async () => {
    const notArray = recordingTransport({ vulns: "nope" });
    expect(await fetchVulnerabilities("a", "1.0.0", { transport: notArray.transport })).toEqual({
      status: "error",
    });

    const notObject = recordingTransport([1, 2, 3]);
    expect(await fetchVulnerabilities("b", "1.0.0", { transport: notObject.transport })).toEqual({
      status: "error",
    });
  });

  it("passes failure statuses through without data", async () => {
    const limited = recordingTransport({}, 429);
    expect(await fetchVulnerabilities("a", "1.0.0", { transport: limited.transport })).toEqual({
      status: "rate_limited",
    });

    const broken = recordingTransport({}, 500);
    expect(await fetchVulnerabilities("b", "1.0.0", { transport: broken.transport })).toEqual({
      status: "error",
    });
  });
});

describe("mapAdvisory fixed version", () => {
  it("returns the fixed event of the range that contains the version (Req 8.3)", () => {
    const adv = advisory("GHSA-1", [semverRange({ introduced: "0" }, { fixed: "1.2.3" })]);

    expect(mapAdvisory(adv, "1.0.0")?.fixedVersion).toBe("1.2.3");
  });

  it("returns null when the version is already at or past the fixed event", () => {
    const adv = advisory("GHSA-1", [semverRange({ introduced: "0" }, { fixed: "1.2.3" })]);

    expect(mapAdvisory(adv, "1.2.3")?.fixedVersion).toBeNull();
    expect(mapAdvisory(adv, "2.0.0")?.fixedVersion).toBeNull();
  });

  it("returns null for an open range with no fixed event (Req 8.4)", () => {
    const adv = advisory("GHSA-1", [semverRange({ introduced: "0" })]);

    expect(mapAdvisory(adv, "3.1.4")?.fixedVersion).toBeNull();
  });

  it("returns null for a last_affected-only range that contains the version (Req 8.4)", () => {
    const adv = advisory("GHSA-1", [semverRange({ introduced: "0" }, { last_affected: "1.2.0" })]);

    expect(mapAdvisory(adv, "1.0.0")?.fixedVersion).toBeNull();
    // last_affected is inclusive, so the boundary version is still inside the range.
    expect(mapAdvisory(adv, "1.2.0")?.fixedVersion).toBeNull();
    expect(mapAdvisory(adv, "1.3.0")?.fixedVersion).toBeNull();
  });

  it("does not use last_affected as a fixed version when a fixed event also exists", () => {
    const adv = advisory("GHSA-1", [
      semverRange({ introduced: "0" }, { last_affected: "1.2.0" }, { fixed: "1.2.1" }),
    ]);

    expect(mapAdvisory(adv, "1.0.0")?.fixedVersion).toBe("1.2.1");
  });

  it("uses only the range that contains the version when several ranges exist (Req 8.3)", () => {
    const adv = advisory("GHSA-1", [
      semverRange({ introduced: "0" }, { fixed: "1.0.5" }),
      semverRange({ introduced: "2.0.0" }, { fixed: "2.4.0" }),
      semverRange({ introduced: "3.0.0" }, { fixed: "3.1.0" }),
    ]);

    expect(mapAdvisory(adv, "1.0.0")?.fixedVersion).toBe("1.0.5");
    expect(mapAdvisory(adv, "2.1.0")?.fixedVersion).toBe("2.4.0");
    expect(mapAdvisory(adv, "3.0.5")?.fixedVersion).toBe("3.1.0");
  });

  it("returns null when no range contains the version", () => {
    const adv = advisory("GHSA-1", [
      semverRange({ introduced: "0" }, { fixed: "1.0.5" }),
      semverRange({ introduced: "2.0.0" }, { fixed: "2.4.0" }),
    ]);

    expect(mapAdvisory(adv, "1.5.0")?.fixedVersion).toBeNull();
  });

  it("does not borrow a fixed version from another range when the containing range has none", () => {
    const adv = advisory("GHSA-1", [
      semverRange({ introduced: "0" }, { fixed: "1.0.5" }),
      semverRange({ introduced: "2.0.0" }, { last_affected: "2.9.0" }),
    ]);

    expect(mapAdvisory(adv, "2.1.0")?.fixedVersion).toBeNull();
  });

  it("finds the containing range across several affected entries", () => {
    const adv = {
      id: "GHSA-1",
      affected: [
        {
          package: { name: "pkg", ecosystem: "npm" },
          ranges: [semverRange({ introduced: "0" }, { fixed: "1.0.5" })],
        },
        {
          package: { name: "pkg", ecosystem: "npm" },
          ranges: [semverRange({ introduced: "2.0.0" }, { fixed: "2.4.0" })],
        },
      ],
    };

    expect(mapAdvisory(adv, "2.2.0")?.fixedVersion).toBe("2.4.0");
  });

  it("ignores affected entries from other ecosystems", () => {
    const adv = {
      id: "GHSA-1",
      affected: [
        {
          package: { name: "pkg", ecosystem: "PyPI" },
          ranges: [semverRange({ introduced: "0" }, { fixed: "9.9.9" })],
        },
      ],
    };

    expect(mapAdvisory(adv, "1.0.0")?.fixedVersion).toBeNull();
  });

  it("returns null fixedVersion when affected is missing or the version is not valid semver", () => {
    expect(mapAdvisory({ id: "GHSA-1" }, "1.0.0")?.fixedVersion).toBeNull();
    expect(
      mapAdvisory(advisory("GHSA-1", [semverRange({ introduced: "0" }, { fixed: "1.2.3" })]), "not-a-version")
        ?.fixedVersion,
    ).toBeNull();
  });
});

describe("mapAdvisory fields", () => {
  it("returns null for non-objects and for advisories without a string id", () => {
    expect(mapAdvisory(null, "1.0.0")).toBeNull();
    expect(mapAdvisory("GHSA-1", "1.0.0")).toBeNull();
    expect(mapAdvisory({ id: 5 }, "1.0.0")).toBeNull();
    expect(mapAdvisory({ id: "" }, "1.0.0")).toBeNull();
  });

  it("falls back to the first line of details when summary is missing", () => {
    const record = mapAdvisory({ id: "GHSA-1", details: "First line\nSecond line" }, "1.0.0");

    expect(record?.summary).toBe("First line");
  });
});
