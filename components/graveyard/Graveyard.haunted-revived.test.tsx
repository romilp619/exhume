// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createHauntedFixtureTransport } from "@/lib/__fixtures__/haunted-example/transport";
import { createClientBundle } from "@/lib/clients/bundle";
import { clearCache } from "@/lib/clients/cache";
import type { Transport } from "@/lib/clients/http";
import { parseManifest } from "@/lib/parsers/package-json";
import { matchRevival, parseRegistry } from "@/lib/revived/registry";
import { buildGraveSummary } from "@/lib/revived/summary";
import type { RevivalEntry, RevivedRegistry } from "@/lib/revived/types";
import { runScan } from "@/lib/scan";
import type { ScanResult, Verdict } from "@/lib/types";
import { Graveyard } from "./Graveyard";

// Requirements 20.10, 20.11, 20.12, 20.13
// Scans the Haunted_Example_Manifest against the Haunted_Example_Fixture at the stored
// capture time, then renders Graveyard with the committed Revived_Registry. The test fails
// when the certificate of `ip` or `querystring` is missing, failing, or for a different
// original version.
//
// This file runs in the node environment (docblock above) and not in jsdom: the fixture
// transport builds its file path with `new URL(..., import.meta.url)`, which the web
// transform used for jsdom tests rewrites into a localhost URL. Graveyard is rendered to
// static markup and parsed with JSDOM so Testing Library queries can read it.

const LIB_DIR = join(__dirname, "..", "..", "lib");

/** The certified original versions the haunted example must resolve to (Req 20.11). */
const REVIVED_ORIGINAL_VERSIONS: Readonly<Record<string, string>> = {
  ip: "2.0.1",
  querystring: "0.2.1",
};

/** Verdicts of the non-revived dependencies (Req 20.10, graveyard-scan Req 18.11-18.13). */
const OTHER_VERDICTS: Readonly<Record<string, Verdict>> = {
  request: "dead",
  "left-pad": "dead",
  "node-uuid": "dead",
  "har-validator": "dead",
  tslint: "dead",
  "node-sass": "dead",
  lodash: "at-risk",
  minimist: "at-risk",
  express: "at-risk",
  moment: "at-risk",
  axios: "at-risk",
  react: "healthy",
  zod: "healthy",
};

const VERDICT_LABEL: Readonly<Record<Verdict, string>> = {
  dead: "Dead",
  "at-risk": "At risk",
  unknown: "Unknown - data unavailable",
  healthy: "Healthy",
};

// `jsdom` ships no type declarations and the repo has no @types/jsdom, so the one member
// used here is typed locally. The module name is a constant, not user input.
type JsdomModule = {
  JSDOM: new (html: string) => { window: { document: { body: HTMLElement } } };
};
const JSDOM_MODULE = "jsdom";
let JSDOM: JsdomModule["JSDOM"];

function renderGraveyard(result: ScanResult, registry: RevivedRegistry): HTMLElement {
  const html = renderToStaticMarkup(<Graveyard result={result} registry={registry} />);
  return new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body;
}

function statValue(page: HTMLElement, label: string): string {
  const summary = within(page).getByRole("region", { name: "Scan summary" });
  const term = within(summary).getByText(label);
  return term.nextElementSibling?.textContent ?? "";
}

function graves(page: HTMLElement): HTMLElement[] {
  return within(within(page).getByRole("region", { name: "Dependencies" })).getAllByRole("button");
}

function graveNamed(page: HTMLElement, name: string): HTMLElement {
  return within(within(page).getByRole("region", { name: "Dependencies" })).getByRole("button", {
    name,
  });
}

function entryFor(registry: RevivedRegistry, name: string): RevivalEntry | undefined {
  return registry.entries.find((entry) => entry.package === name);
}

describe("haunted example with the committed Revived_Registry (Req 20.10-20.13)", () => {
  let result: ScanResult;
  let registry: RevivedRegistry;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    // Any use of the global fetch would be a live network request.
    globalThis.fetch = vi.fn(() => {
      throw new Error("Live network request attempted in haunted revived render test");
    }) as unknown as typeof fetch;

    clearCache();

    JSDOM = ((await import(JSDOM_MODULE)) as JsdomModule).JSDOM;

    registry = parseRegistry(readFileSync(join(LIB_DIR, "revived", "registry.generated.json"), "utf8"));

    const parsed = parseManifest(readFileSync(join(LIB_DIR, "haunted-example.json"), "utf8"));
    if (!parsed.ok) throw new Error(`haunted-example.json failed to parse: ${parsed.reason}`);

    const fixture = createHauntedFixtureTransport();
    const clients = createClientBundle({ transport: fixture.transport });
    result = await runScan(parsed.manifest, {
      deadlineMs: 10_000,
      scanTime: new Date(fixture.fixture.captureTime),
      clients,
    });
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  describe("committed Revived_Registry (Req 20.11, 20.13)", () => {
    for (const [name, originalVersion] of Object.entries(REVIVED_ORIGINAL_VERSIONS)) {
      it(`has a Revival_Entry for ${name} with original version ${originalVersion}`, () => {
        const entry = entryFor(registry, name);
        expect(
          entry,
          `Revived_Registry has no Revival_Entry for "${name}" (certificate missing or failing); expected original version ${originalVersion}`,
        ).toBeDefined();
        expect(
          entry?.originalVersion,
          `Revived_Registry entry for "${name}" is for original version ${entry?.originalVersion}, expected ${originalVersion}`,
        ).toBe(originalVersion);
      });
    }
  });

  describe("scan of the Haunted_Example_Manifest (Req 20.10)", () => {
    it("scans all 15 dependencies with nothing unscanned or rejected", () => {
      expect(result.certificates).toHaveLength(15);
      expect(result.unscanned).toEqual([]);
      expect(result.rejected).toEqual([]);
    });

    it("returns the verdict dead for ip and querystring, resolved to the certified versions", () => {
      for (const [name, originalVersion] of Object.entries(REVIVED_ORIGINAL_VERSIONS)) {
        const certificate = result.certificates.find((c) => c.name === name);
        expect(certificate, `scan result has no certificate for "${name}"`).toBeDefined();
        expect(certificate?.verdict, `${name} verdict`).toBe("dead");
        expect(certificate?.resolvedVersion, `${name} resolved version`).toBe(originalVersion);
      }
    });

    it("matches both revived packages in the committed registry", () => {
      for (const name of Object.keys(REVIVED_ORIGINAL_VERSIONS)) {
        const certificate = result.certificates.find((c) => c.name === name);
        const match =
          certificate === undefined
            ? null
            : matchRevival(registry, certificate.name, certificate.resolvedVersion);
        expect(
          match,
          `no Revival_Entry matches ${name}@${certificate?.resolvedVersion ?? "(not scanned)"} in the Revived_Registry`,
        ).not.toBeNull();
      }
    });
  });

  describe("rendered Graveyard (Req 20.11, 20.12)", () => {
    it("renders a Revived_Grave for ip and querystring", () => {
      const page = renderGraveyard(result, registry);
      for (const name of Object.keys(REVIVED_ORIGINAL_VERSIONS)) {
        const grave = graveNamed(page, `${name} Revived`);
        expect(grave, `${name} grave`).toHaveAttribute("data-grave-state", "revived");
        // The theme never replaces plain text: the label and the original verdict stay in the text.
        expect(within(grave).getByText("Revived")).toBeDefined();
        expect(within(grave).getByText("Original verdict: Dead")).toBeDefined();
      }
    });

    it("renders no other Revived_Grave", () => {
      const page = renderGraveyard(result, registry);
      const revived = graves(page).filter(
        (button) => button.getAttribute("data-grave-state") === "revived",
      );
      expect(revived.map((button) => button.getAttribute("aria-label")).sort()).toEqual([
        "ip Revived",
        "querystring Revived",
      ]);
    });

    it("keeps the verdict of every other dependency", () => {
      const page = renderGraveyard(result, registry);
      expect(Object.keys(OTHER_VERDICTS)).toHaveLength(13);
      for (const [name, verdict] of Object.entries(OTHER_VERDICTS)) {
        const grave = graveNamed(page, `${name}, ${VERDICT_LABEL[verdict]}`);
        expect(grave, `${name} grave`).toHaveAttribute("data-verdict", verdict);
        expect(grave, `${name} grave`).not.toHaveAttribute("data-grave-state");
      }
    });

    it("renders 15 Graves: 2 revived, 6 dead, 5 at-risk, 2 healthy", () => {
      const page = renderGraveyard(result, registry);
      const buttons = graves(page);
      expect(buttons).toHaveLength(15);
      const plain = (verdict: Verdict) =>
        buttons.filter(
          (button) =>
            button.getAttribute("data-grave-state") === null &&
            button.getAttribute("data-verdict") === verdict,
        ).length;
      expect(
        buttons.filter((button) => button.getAttribute("data-grave-state") === "revived"),
      ).toHaveLength(2);
      expect(plain("dead")).toBe(6);
      expect(plain("at-risk")).toBe(5);
      expect(plain("healthy")).toBe(2);
    });

    it("shows Summary_Bar totals of 15 total, 6 dead, 5 at-risk, 2 revived, and no Unscanned stat", () => {
      const page = renderGraveyard(result, registry);
      expect(statValue(page, "Dependencies")).toBe("15");
      expect(statValue(page, "Dead")).toBe("6");
      expect(statValue(page, "At risk")).toBe("5");
      expect(statValue(page, "Revived")).toBe("2");
      // The Summary_Bar renders the Unscanned stat only when it is above 0, so 0 unscanned
      // means the stat is absent. It has no Healthy stat; Healthy is asserted on the Graves
      // above and on the summary totals below.
      expect(
        within(within(page).getByRole("region", { name: "Scan summary" })).queryByText("Unscanned"),
      ).toBeNull();
    });

    it("counts 2 healthy and 0 unscanned in the totals the Summary_Bar renders from", () => {
      const summary = buildGraveSummary(result.certificates, result.unscanned, registry);
      expect(summary).toMatchObject({
        totalDependencies: 15,
        dead: 6,
        atRisk: 5,
        healthy: 2,
        revived: 2,
        unscanned: 0,
      });
    });
  });
});

describe("revived package whose npm lookup fails (unknown never shows as revived)", () => {
  const originalFetch = globalThis.fetch;
  const IP_PACKUMENT_URL = "https://registry.npmjs.org/ip";
  let registry: RevivedRegistry;

  beforeAll(async () => {
    globalThis.fetch = vi.fn(() => {
      throw new Error("Live network request attempted in haunted revived render test");
    }) as unknown as typeof fetch;
    JSDOM = ((await import(JSDOM_MODULE)) as JsdomModule).JSDOM;
    registry = parseRegistry(readFileSync(join(LIB_DIR, "revived", "registry.generated.json"), "utf8"));
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  /** Scans `ip@2.0.1` against the recorded fixture, optionally failing the registry request. */
  async function scanIp(failRegistry: boolean): Promise<ScanResult> {
    clearCache();
    const parsed = parseManifest(JSON.stringify({ dependencies: { ip: "2.0.1" } }));
    if (!parsed.ok) throw new Error(`manifest failed to parse: ${parsed.reason}`);
    const fixture = createHauntedFixtureTransport();
    const transport: Transport = async (input, init) =>
      failRegistry && String(input) === IP_PACKUMENT_URL
        ? new Response("unavailable", { status: 503 })
        : fixture.transport(input, init);
    return runScan(parsed.manifest, {
      deadlineMs: 10_000,
      scanTime: new Date(fixture.fixture.captureTime),
      clients: createClientBundle({ transport }),
    });
  }

  it("shows the unknown grave and no Resurrection badge when the registry request fails", async () => {
    const result = await scanIp(true);
    expect(result.certificates).toHaveLength(1);
    expect(result.certificates[0]?.verdict).toBe("unknown");
    expect(result.summary.unknown).toBe(1);

    const page = renderGraveyard(result, registry);
    const grave = graveNamed(page, "ip, Unknown - data unavailable");
    expect(grave).toHaveAttribute("data-verdict", "unknown");
    expect(grave).not.toHaveAttribute("data-grave-state");
    expect(within(page).queryByText("Resurrection available")).toBeNull();
    expect(statValue(page, "Revived")).toBe("0");
    expect(statValue(page, "Unknown (data unavailable)")).toBe("1");
  });

  it("still shows the Revived_Grave when the registry request succeeds", async () => {
    const result = await scanIp(false);
    expect(result.certificates[0]?.verdict).toBe("dead");

    const page = renderGraveyard(result, registry);
    expect(graveNamed(page, "ip Revived")).toHaveAttribute("data-grave-state", "revived");
    expect(statValue(page, "Revived")).toBe("1");
  });
});