import { describe, expect, it } from "vitest";

import {
  classifySpecifier,
  resolveVersion,
  selectSpecifier,
  specifierTypeLabel,
} from "@/lib/parsers/specifier";
import type { Dependency } from "@/lib/types";

const PUBLISHED = ["1.0.0", "1.2.3", "1.9.0", "2.0.0", "2.1.0-beta.1", "3.0.0-next.1"];
const TAGS = { latest: "2.0.0", next: "3.0.0-next.1", ghost: "9.9.9" };

describe("classifySpecifier / specifierTypeLabel: non-registry forms (Req 6.4)", () => {
  const cases: Array<[string, string]> = [
    ["git+https://github.com/owner/repo.git", "git URL"],
    ["git+ssh://git@github.com/owner/repo.git#v1.0.0", "git URL"],
    ["git://github.com/owner/repo.git", "git URL"],
    ["https://example.com/pkg.tgz", "URL"],
    ["http://example.com/pkg.tgz", "URL"],
    ["file:../local-pkg", "file path"],
    ["link:../local-pkg", "linked path"],
    ["workspace:*", "workspace reference"],
    ["workspace:^1.0.0", "workspace reference"],
    ["owner/repo", "GitHub shorthand"],
    ["owner/repo#main", "GitHub shorthand"],
    ["github:owner/repo", "GitHub shorthand"],
  ];

  it.each(cases)("%s is non-registry and labelled %s", (specifier, label) => {
    expect(classifySpecifier(specifier)).toBe("non-registry");
    expect(specifierTypeLabel(specifier)).toBe(label);
  });

  it.each(["1.2.3", "^1.2.3", "~1.2.3", ">=1 <2", "1.x", "*", "latest", "next", "beta"])(
    "%s is a registry specifier",
    (specifier) => {
      expect(classifySpecifier(specifier)).toBe("registry");
      expect(specifierTypeLabel(specifier)).toBe("registry specifier");
    },
  );

  it("never resolves a non-registry specifier", () => {
    expect(resolveVersion("git+https://github.com/o/r.git", PUBLISHED, TAGS)).toBeNull();
    expect(resolveVersion("file:../x", PUBLISHED, TAGS)).toBeNull();
    expect(resolveVersion("owner/repo", PUBLISHED, TAGS)).toBeNull();
  });
});

describe("resolveVersion (Req 6.1, 6.5)", () => {
  it("resolves a range to the highest satisfying published version", () => {
    expect(resolveVersion("^1.0.0", PUBLISHED, TAGS)).toBe("1.9.0");
    expect(resolveVersion("~1.2.0", PUBLISHED, TAGS)).toBe("1.2.3");
    expect(resolveVersion("1.2.3", PUBLISHED, TAGS)).toBe("1.2.3");
  });

  it("returns null when no published version matches", () => {
    expect(resolveVersion("^5.0.0", PUBLISHED, TAGS)).toBeNull();
    expect(resolveVersion("^1.0.0", [], TAGS)).toBeNull();
  });

  it("resolves the dist-tags latest and next through distTags", () => {
    expect(resolveVersion("latest", PUBLISHED, TAGS)).toBe("2.0.0");
    expect(resolveVersion("next", PUBLISHED, TAGS)).toBe("3.0.0-next.1");
  });

  it("returns null for a dist-tag that is missing or names an unpublished version", () => {
    expect(resolveVersion("beta", PUBLISHED, TAGS)).toBeNull();
    expect(resolveVersion("latest", PUBLISHED, {})).toBeNull();
    expect(resolveVersion("ghost", PUBLISHED, TAGS)).toBeNull();
  });

  it("does not resolve inherited object keys as dist-tags", () => {
    expect(resolveVersion("constructor", PUBLISHED, {})).toBeNull();
    expect(resolveVersion("__proto__", PUBLISHED, {})).toBeNull();
  });

  it("returns null for an invalid range without throwing", () => {
    for (const spec of ["not a range!!", "^^1.0", ">=>1", "1.2.3.4.5", "@#$%"]) {
      expect(() => resolveVersion(spec, PUBLISHED, TAGS)).not.toThrow();
      expect(resolveVersion(spec, PUBLISHED, TAGS)).toBeNull();
    }
  });
});

describe("selectSpecifier: runtime over dev (Req 6.5)", () => {
  const dep = (specifiers: Dependency["specifiers"]): Dependency => ({ name: "pkg", specifiers });

  it("picks the runtime specifier when both kinds are declared", () => {
    expect(selectSpecifier(dep({ runtime: "^1.0.0", dev: "^2.0.0" }))).toBe("^1.0.0");
  });

  it("picks the only declared specifier", () => {
    expect(selectSpecifier(dep({ runtime: "^1.0.0" }))).toBe("^1.0.0");
    expect(selectSpecifier(dep({ dev: "latest" }))).toBe("latest");
  });

  it("falls back to dev when the runtime specifier is non-registry", () => {
    expect(selectSpecifier(dep({ runtime: "file:../x", dev: "^2.0.0" }))).toBe("^2.0.0");
  });

  it("returns null when every specifier is non-registry or none exist", () => {
    expect(selectSpecifier(dep({ runtime: "file:../x", dev: "workspace:*" }))).toBeNull();
    expect(selectSpecifier(dep({ dev: "git+https://github.com/o/r.git" }))).toBeNull();
    expect(selectSpecifier(dep({}))).toBeNull();
  });
});
