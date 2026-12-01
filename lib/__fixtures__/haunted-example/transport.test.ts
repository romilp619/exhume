import { describe, expect, it } from "vitest";

import {
  createFixtureTransport,
  requestKey,
  type HauntedFixture,
} from "./transport";

const OSV_URL = "https://api.osv.dev/v1/query";
const LODASH_QUERY = JSON.stringify({
  package: { name: "lodash", ecosystem: "npm" },
  version: "4.17.21",
});
const MINIMIST_QUERY = JSON.stringify({
  package: { name: "minimist", ecosystem: "npm" },
  version: "1.2.8",
});

const fixture: HauntedFixture = {
  captureTime: "2026-11-30T12:00:00.000Z",
  responses: {
    "GET https://registry.npmjs.org/left-pad": {
      status: 200,
      headers: { "content-type": "application/json", "x-test": "yes" },
      body: { name: "left-pad" },
    },
    "GET https://api.github.com/repos/stevemao/left-pad": {
      status: 301,
      headers: { location: "https://api.github.com/repos/left-pad/left-pad" },
    },
    "GET https://example.test/text": { status: 200, bodyText: "plain text" },
    "GET https://example.test/gone": { status: 404, body: { message: "Not Found" } },
    [requestKey("POST", OSV_URL, LODASH_QUERY)]: {
      status: 200,
      body: { vulns: [{ id: "GHSA-lodash" }] },
    },
    [requestKey("POST", OSV_URL, MINIMIST_QUERY)]: {
      status: 200,
      body: { vulns: [{ id: "GHSA-minimist" }] },
    },
  },
};

describe("Fixture_Transport: recorded requests", () => {
  it("serves a recorded response with its status, headers, and JSON body", async () => {
    const { transport, requests, missing } = createFixtureTransport(fixture);

    const response = await transport("https://registry.npmjs.org/left-pad");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("x-test")).toBe("yes");
    expect(await response.json()).toEqual({ name: "left-pad" });
    expect(requests).toEqual(["GET https://registry.npmjs.org/left-pad"]);
    expect(missing).toEqual([]);
  });

  it("serves a redirect with its status and Location header, without following it", async () => {
    const { transport, requests } = createFixtureTransport(fixture);

    const response = await transport("https://api.github.com/repos/stevemao/left-pad", {
      redirect: "manual",
    });

    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(
      "https://api.github.com/repos/left-pad/left-pad",
    );
    expect(requests).toEqual(["GET https://api.github.com/repos/stevemao/left-pad"]);
  });

  it("serves a recorded error status with its body", async () => {
    const { transport } = createFixtureTransport(fixture);

    const response = await transport("https://example.test/gone");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: "Not Found" });
  });

  it("serves bodyText as-is", async () => {
    const { transport } = createFixtureTransport(fixture);

    const response = await transport("https://example.test/text");

    expect(await response.text()).toBe("plain text");
  });

  it("treats a missing method as GET and upper-cases a lower-case method", async () => {
    const { transport } = createFixtureTransport(fixture);

    const implicit = await transport("https://registry.npmjs.org/left-pad");
    const lower = await transport("https://registry.npmjs.org/left-pad", { method: "get" });

    expect(implicit.status).toBe(200);
    expect(lower.status).toBe(200);
  });
});

describe("Fixture_Transport: unrecorded requests", () => {
  it("fails with an error naming the method and URL, and records the miss", async () => {
    const { transport, missing, requests } = createFixtureTransport(fixture);
    const url = "https://registry.npmjs.org/not-recorded";

    await expect(transport(url)).rejects.toThrow(/GET/);
    await expect(transport(url)).rejects.toThrow(url);

    expect(missing).toEqual([`GET ${url}`, `GET ${url}`]);
    expect(requests).toEqual(missing);
  });

  it("names a non-GET method in the error", async () => {
    const { transport, missing } = createFixtureTransport(fixture);
    const url = "https://example.test/other";

    await expect(transport(url, { method: "post" })).rejects.toThrow(`POST ${url}`);
    expect(missing).toEqual([`POST ${url}`]);
  });

  it("does not serve a recorded URL under a different method", async () => {
    const { transport, missing } = createFixtureTransport(fixture);
    const url = "https://registry.npmjs.org/left-pad";

    await expect(transport(url, { method: "POST" })).rejects.toThrow(`POST ${url}`);
    expect(missing).toEqual([`POST ${url}`]);
  });

  it("assertNoMissingRequests passes with no misses and names each miss otherwise", async () => {
    const { transport, assertNoMissingRequests } = createFixtureTransport(fixture);

    expect(() => assertNoMissingRequests()).not.toThrow();

    await transport("https://registry.npmjs.org/left-pad");
    expect(() => assertNoMissingRequests()).not.toThrow();

    await expect(transport("https://example.test/nope")).rejects.toThrow();
    expect(() => assertNoMissingRequests()).toThrow("GET https://example.test/nope");
  });
});

describe("Fixture_Transport: OSV POST keys include the body", () => {
  it("requestKey appends the body after method and URL", () => {
    expect(requestKey("post", OSV_URL, LODASH_QUERY)).toBe(`POST ${OSV_URL} ${LODASH_QUERY}`);
    expect(requestKey("GET", "https://example.test/x")).toBe("GET https://example.test/x");
    expect(requestKey("GET", "https://example.test/x", "")).toBe("GET https://example.test/x");
    expect(requestKey("GET", "https://example.test/x", null)).toBe("GET https://example.test/x");
  });

  it("serves different OSV bodies to the same URL with different responses", async () => {
    const { transport, requests } = createFixtureTransport(fixture);

    const lodash = await transport(OSV_URL, { method: "POST", body: LODASH_QUERY });
    const minimist = await transport(OSV_URL, { method: "POST", body: MINIMIST_QUERY });

    expect(await lodash.json()).toEqual({ vulns: [{ id: "GHSA-lodash" }] });
    expect(await minimist.json()).toEqual({ vulns: [{ id: "GHSA-minimist" }] });
    expect(requests).toEqual([
      `POST ${OSV_URL} ${LODASH_QUERY}`,
      `POST ${OSV_URL} ${MINIMIST_QUERY}`,
    ]);
  });

  it("fails for an OSV body that was not recorded, and names the body", async () => {
    const { transport, missing } = createFixtureTransport(fixture);
    const body = JSON.stringify({
      package: { name: "express", ecosystem: "npm" },
      version: "4.21.2",
    });

    await expect(transport(OSV_URL, { method: "POST", body })).rejects.toThrow(
      `POST ${OSV_URL}`,
    );
    expect(missing).toEqual([`POST ${OSV_URL} ${body}`]);
  });

  it("fails for an OSV POST sent without a body", async () => {
    const { transport, missing } = createFixtureTransport(fixture);

    await expect(transport(OSV_URL, { method: "POST" })).rejects.toThrow(`POST ${OSV_URL}`);
    expect(missing).toEqual([`POST ${OSV_URL}`]);
  });
});
