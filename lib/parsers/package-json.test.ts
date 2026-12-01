import { describe, expect, it } from "vitest";

import { parseManifest } from "@/lib/parsers/package-json";

const NOT_JSON = "package.json is not valid JSON";
const NOT_OBJECT = "package.json must be a JSON object";

describe("parseManifest: invalid JSON (Req 4.2)", () => {
  it.each([
    ["empty string", ""],
    ["whitespace only", "   \n"],
    ["truncated object", '{"dependencies": {'],
    ["trailing comma", '{"dependencies": {"a": "1.0.0",}}'],
    ["single-quoted keys", "{'dependencies': {}}"],
    ["plain text", "not json at all"],
  ])("returns the exact not-valid-JSON error for %s", (_label, text) => {
    expect(parseManifest(text)).toEqual({ ok: false, reason: NOT_JSON });
  });
});

describe("parseManifest: top-level value is not an object (Req 4.3)", () => {
  it.each([
    ["array", "[]"],
    ["non-empty array", '[{"dependencies": {}}]'],
    ["string", '"package.json"'],
    ["null", "null"],
    ["number", "42"],
    ["boolean", "true"],
  ])("returns the exact must-be-an-object error for a top-level %s", (_label, text) => {
    expect(parseManifest(text)).toEqual({ ok: false, reason: NOT_OBJECT });
  });
});

describe("parseManifest: invalid dependency fields (Req 4.4)", () => {
  it('names "dependencies" when it is an array', () => {
    expect(parseManifest('{"dependencies": []}')).toEqual({
      ok: false,
      reason: '"dependencies" must be a JSON object',
    });
  });

  it('names "devDependencies" when it is an array', () => {
    expect(parseManifest('{"devDependencies": []}')).toEqual({
      ok: false,
      reason: '"devDependencies" must be a JSON object',
    });
  });

  it.each([
    ["null", "null"],
    ["string", '"^1.0.0"'],
    ["number", "1"],
    ["boolean", "false"],
  ])("rejects a %s value for dependencies", (_label, value) => {
    expect(parseManifest(`{"dependencies": ${value}}`)).toEqual({
      ok: false,
      reason: '"dependencies" must be a JSON object',
    });
  });

  it("names devDependencies when dependencies is valid but devDependencies is not", () => {
    expect(
      parseManifest('{"dependencies": {"a": "1.0.0"}, "devDependencies": "oops"}'),
    ).toEqual({ ok: false, reason: '"devDependencies" must be a JSON object' });
  });

  it("names dependencies first when both fields are invalid", () => {
    expect(parseManifest('{"dependencies": [], "devDependencies": []}')).toEqual({
      ok: false,
      reason: '"dependencies" must be a JSON object',
    });
  });
});

describe("parseManifest: manifest with no dependency fields", () => {
  it.each([
    ["empty object", "{}"],
    ["only metadata", '{"name": "app", "version": "1.0.0", "scripts": {"test": "x"}}'],
    ["only peerDependencies", '{"peerDependencies": {"react": "^18.0.0"}}'],
    ["empty dependency tables", '{"dependencies": {}, "devDependencies": {}}'],
  ])("returns an empty manifest for %s", (_label, text) => {
    expect(parseManifest(text)).toEqual({
      ok: true,
      manifest: { dependencies: [], rejected: [] },
    });
  });

  it("reads devDependencies when dependencies is absent", () => {
    expect(parseManifest('{"devDependencies": {"vitest": "^1.0.0"}}')).toEqual({
      ok: true,
      manifest: {
        dependencies: [{ name: "vitest", specifiers: { dev: "^1.0.0" } }],
        rejected: [],
      },
    });
  });
});

describe("parseManifest: __proto__ key handling", () => {
  it("rejects a __proto__ dependency name without polluting prototypes", () => {
    const result = parseManifest('{"dependencies": {"__proto__": "1.0.0", "left-pad": "1.3.0"}}');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.dependencies).toEqual([
      { name: "left-pad", specifiers: { runtime: "1.3.0" } },
    ]);
    expect(result.manifest.rejected).toHaveLength(1);
    expect(result.manifest.rejected[0].name).toBe("__proto__");
    expect(result.manifest.rejected[0].reason).toMatch(/^Invalid package name: /);

    expect(Object.getPrototypeOf(result.manifest.dependencies[0])).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)["1.3.0"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["runtime"]).toBeUndefined();
  });

  it("rejects a __proto__ name in devDependencies", () => {
    const result = parseManifest('{"devDependencies": {"__proto__": "1.0.0"}}');

    expect(result).toEqual({
      ok: true,
      manifest: {
        dependencies: [],
        rejected: [
          {
            name: "__proto__",
            reason: expect.stringMatching(/^Invalid package name: /),
          },
        ],
      },
    });
  });

  it("records a __proto__ entry with an object value as one rejected entry", () => {
    const result = parseManifest('{"dependencies": {"__proto__": {"polluted": "yes"}}}');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.dependencies).toEqual([]);
    expect(result.manifest.rejected.map((entry) => entry.name)).toEqual(["__proto__"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("ignores a top-level __proto__ key that carries dependencies", () => {
    const result = parseManifest(
      '{"__proto__": {"dependencies": {"evil": "1.0.0"}, "polluted": true}}',
    );

    expect(result).toEqual({
      ok: true,
      manifest: { dependencies: [], rejected: [] },
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).dependencies).toBeUndefined();
  });

  it("keeps names like constructor and toString while rejecting __proto__", () => {
    const result = parseManifest(
      '{"dependencies": {"__proto__": "1.0.0", "constructor": "2.0.0", "toString": "3.0.0"}}',
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.dependencies).toEqual([
      { name: "constructor", specifiers: { runtime: "2.0.0" } },
      { name: "toString", specifiers: { runtime: "3.0.0" } },
    ]);
    expect(result.manifest.rejected.map((entry) => entry.name)).toEqual(["__proto__"]);
  });

  it("does not read inherited dependency fields", () => {
    const result = parseManifest('{"name": "app"}');
    expect(result).toEqual({
      ok: true,
      manifest: { dependencies: [], rejected: [] },
    });
  });
});
