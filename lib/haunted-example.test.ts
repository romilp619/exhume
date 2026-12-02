import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest } from "./parsers/package-json";

// Requirement 18.3
const EXPECTED_DEPENDENCIES: Readonly<Record<string, string>> = {
  request: "2.88.2",
  "left-pad": "1.3.0",
  "node-uuid": "1.4.8",
  querystring: "0.2.1",
  ip: "2.0.1",
  "har-validator": "5.1.5",
  lodash: "4.17.15",
  minimist: "1.2.0",
  express: "4.17.1",
  moment: "2.29.1",
  axios: "0.21.0",
  react: "^19.0.0",
  zod: "^4.0.0",
};

// Requirement 18.4
const EXPECTED_DEV_DEPENDENCIES: Readonly<Record<string, string>> = {
  tslint: "6.1.3",
  "node-sass": "9.0.0",
};

const manifestText = readFileSync(
  join(__dirname, "haunted-example.json"),
  "utf8",
);

describe("haunted example manifest content (Req 18.3, 18.4)", () => {
  it("declares exactly the required dependencies and devDependencies in the raw JSON", () => {
    const raw: unknown = JSON.parse(manifestText);
    expect(raw).toMatchObject({
      dependencies: EXPECTED_DEPENDENCIES,
      devDependencies: EXPECTED_DEV_DEPENDENCIES,
    });
    const record = raw as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(record.dependencies).toStrictEqual(EXPECTED_DEPENDENCIES);
    expect(record.devDependencies).toStrictEqual(EXPECTED_DEV_DEPENDENCIES);
  });

  it("parses through parseManifest with no rejected entries", () => {
    const result = parseManifest(manifestText);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.rejected).toEqual([]);
  });

  it("parsed manifest equals exactly the required entries, with names and exact specifiers per kind", () => {
    const result = parseManifest(manifestText);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const runtime: Record<string, string> = {};
    const dev: Record<string, string> = {};
    for (const dependency of result.manifest.dependencies) {
      const { runtime: r, dev: d } = dependency.specifiers;
      if (r !== undefined) runtime[dependency.name] = r;
      if (d !== undefined) dev[dependency.name] = d;
    }

    expect(runtime).toStrictEqual(EXPECTED_DEPENDENCIES);
    expect(dev).toStrictEqual(EXPECTED_DEV_DEPENDENCIES);
  });

  it("yields 15 dependencies, each declared under exactly one kind", () => {
    const result = parseManifest(manifestText);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { dependencies } = result.manifest;
    expect(dependencies).toHaveLength(
      Object.keys(EXPECTED_DEPENDENCIES).length +
        Object.keys(EXPECTED_DEV_DEPENDENCIES).length,
    );
    expect(new Set(dependencies.map((d) => d.name)).size).toBe(
      dependencies.length,
    );
    for (const dependency of dependencies) {
      expect(Object.keys(dependency.specifiers)).toHaveLength(1);
    }
  });
});
