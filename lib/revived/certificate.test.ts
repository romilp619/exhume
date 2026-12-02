import { describe, expect, it } from "vitest";
import {
  buildCertificate,
  CERTIFICATE_FIELDS,
  CERTIFICATE_ROOT_FIELD,
  checkResurrectionRecord,
  parseBehaviorChangeManifest,
  parseCertificate,
  printCertificate,
} from "./certificate";
import type { BuildInputs } from "./certificate";
import { checkCrewLog } from "./crew-log";
import type { CrewLogEntry, EquivalenceCertificate } from "./types";

const VALID: EquivalenceCertificate = {
  schemaVersion: 1,
  package: "ip",
  originalVersion: "2.0.1",
  revivedVersion: "1.0.0",
  properties: 3,
  totalInputs: 3000,
  passed: true,
  cvesFixed: [{ id: "CVE-2024-29415", summary: "Non-canonical addresses misclassified" }],
  behaviorChanges: [
    {
      cve: "CVE-2024-29415",
      function: "isLoopback",
      exampleInputs: ["127.1"],
      originalOutput: false,
      revivedOutput: true,
    },
  ],
  testedAt: "2026-12-01T10:20:30.000Z",
  gitCommit: "0123456789abcdef0123456789abcdef01234567",
  workingTreeClean: true,
  crew: [
    { agent: "Archaeologist", firstEntryDate: "2026-11-28" },
    { agent: "Surgeon", firstEntryDate: "2026-11-29" },
    { agent: "Exorcist", firstEntryDate: "2026-11-30" },
    { agent: "Witness", firstEntryDate: "2026-12-01" },
  ],
  failureReasons: [],
};

function withField(field: string, value: unknown): string {
  return JSON.stringify({ ...VALID, [field]: value });
}

function errorField(text: string): string | null {
  const result = parseCertificate(text);
  return result.ok ? null : result.error.field;
}

describe("printCertificate", () => {
  it("prints the fixed field order with two-space indentation and a trailing newline", () => {
    const text = printCertificate(VALID);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.startsWith('{\n  "schemaVersion": 1,\n  "package": "ip",')).toBe(true);
    expect(Object.keys(JSON.parse(text) as object)).toEqual([...CERTIFICATE_FIELDS]);
  });

  it("prints the same text regardless of the input object's key order", () => {
    const shuffled = Object.fromEntries(
      Object.entries(VALID).reverse(),
    ) as EquivalenceCertificate;
    expect(printCertificate(shuffled)).toBe(printCertificate(VALID));
  });
});

describe("parseCertificate", () => {
  it("parses printed text back to an equal certificate", () => {
    expect(parseCertificate(printCertificate(VALID))).toEqual({ ok: true, certificate: VALID });
  });

  it("keeps an own __proto__ key in behavior-change values without touching prototypes", () => {
    const value = JSON.parse('{"__proto__": {"polluted": true}, "a": 1}') as unknown;
    const cert: EquivalenceCertificate = {
      ...VALID,
      behaviorChanges: [
        { cve: "CVE-1", function: "parse", exampleInputs: [value], originalOutput: value, revivedOutput: {} },
      ],
    };
    const result = parseCertificate(printCertificate(cert));
    expect(result).toEqual({ ok: true, certificate: cert });
    if (!result.ok) return;
    const input = result.certificate.behaviorChanges[0]?.exampleInputs[0] as object;
    expect(Object.hasOwn(input, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(input)).toBe(Object.prototype);
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it("returns a root error for non-JSON and non-object text", () => {
    expect(errorField("not json")).toBe(CERTIFICATE_ROOT_FIELD);
    expect(errorField("[]")).toBe(CERTIFICATE_ROOT_FIELD);
    expect(errorField("null")).toBe(CERTIFICATE_ROOT_FIELD);
  });

  it("names schemaVersion for any value other than the integer 1", () => {
    expect(errorField(withField("schemaVersion", 2))).toBe("schemaVersion");
    expect(errorField(withField("schemaVersion", "1"))).toBe("schemaVersion");
  });

  it("names the first offending field in declared order", () => {
    const text = JSON.stringify({ ...VALID, properties: -1, gitCommit: "abc" });
    expect(errorField(text)).toBe("properties");
    const { revivedVersion: _omitted, ...missing } = VALID;
    expect(errorField(JSON.stringify(missing))).toBe("revivedVersion");
  });

  it("rejects out-of-range and mistyped values", () => {
    expect(errorField(withField("package", "Not Valid"))).toBe("package");
    expect(errorField(withField("totalInputs", 1.5))).toBe("totalInputs");
    expect(errorField(withField("passed", "true"))).toBe("passed");
    expect(errorField(withField("cvesFixed", [{ id: "" , summary: "" }]))).toBe("cvesFixed");
    expect(errorField(withField("behaviorChanges", [{ cve: "CVE-1", function: "f", exampleInputs: [] }]))).toBe(
      "behaviorChanges",
    );
    expect(errorField(withField("testedAt", "2026-12-01"))).toBe("testedAt");
    expect(errorField(withField("testedAt", "2026-02-30T00:00:00Z"))).toBe("testedAt");
    expect(errorField(withField("gitCommit", "g".repeat(40)))).toBe("gitCommit");
    expect(errorField(withField("workingTreeClean", 1))).toBe("workingTreeClean");
  });

  it("names failureReasons when passed and failureReasons disagree", () => {
    expect(
      errorField(JSON.stringify({ ...VALID, failureReasons: [{ code: "no-inputs", detail: "x" }] })),
    ).toBe("failureReasons");
    expect(errorField(JSON.stringify({ ...VALID, passed: false }))).toBe("failureReasons");
    expect(
      errorField(
        JSON.stringify({ ...VALID, passed: false, failureReasons: [{ code: "unknown", detail: "x" }] }),
      ),
    ).toBe("failureReasons");
  });

  it("names crew for an unknown agent, a bad date, a repeat, or a broken Crew_Order", () => {
    expect(errorField(withField("crew", [{ agent: "Necromancer", firstEntryDate: "2026-12-01" }]))).toBe("crew");
    expect(errorField(withField("crew", [{ agent: "Surgeon", firstEntryDate: "2026-02-30" }]))).toBe("crew");
    expect(
      errorField(
        withField("crew", [
          { agent: "Surgeon", firstEntryDate: "2026-12-01" },
          { agent: "Surgeon", firstEntryDate: "2026-12-01" },
        ]),
      ),
    ).toBe("crew");
    expect(
      errorField(
        withField("crew", [
          { agent: "Witness", firstEntryDate: "2026-12-01" },
          { agent: "Surgeon", firstEntryDate: "2026-12-01" },
        ]),
      ),
    ).toBe("crew");
    expect(errorField(withField("crew", []))).toBeNull();
  });

  it("never throws on odd input", () => {
    for (const text of ["", "{", '{"__proto__": 1}', '"x"', "1e999", "{\"schemaVersion\":1}"]) {
      expect(() => parseCertificate(text)).not.toThrow();
    }
    expect(() => parseCertificate(undefined as unknown as string)).not.toThrow();
  });
});

function crewEntry(agent: CrewLogEntry["agent"], date: string): CrewLogEntry {
  return { agent, date, inputs: ["a.md"], outputs: ["b.md"], summary: "did work" };
}

const FULL_CREW: CrewLogEntry[] = [
  crewEntry("Archaeologist", "2026-11-28"),
  crewEntry("Surgeon", "2026-11-29"),
  crewEntry("Exorcist", "2026-11-30"),
  crewEntry("Witness", "2026-12-01"),
  crewEntry("Exorcist", "2026-12-02"),
];

function inputs(overrides: Partial<BuildInputs> = {}): BuildInputs {
  const crewEntries = overrides.crewEntries ?? FULL_CREW;
  return {
    runReport: {
      completed: true,
      properties: [
        { name: "isPublic", runs: 1000, passed: true },
        { name: "toLong", runs: 1500, passed: true },
      ],
    },
    crewEntries,
    crewCheck: checkCrewLog(crewEntries),
    crewLogReadable: true,
    recordFindings: [],
    cvesFixed: VALID.cvesFixed,
    behaviorChanges: VALID.behaviorChanges,
    meta: {
      package: "ip",
      originalVersion: "2.0.1",
      revivedVersion: "1.0.0",
      testedAt: VALID.testedAt,
      gitCommit: VALID.gitCommit,
      workingTreeClean: true,
    },
    ...overrides,
  };
}

function built(overrides: Partial<BuildInputs> = {}): EquivalenceCertificate {
  const result = buildCertificate(inputs(overrides));
  if (!result.ok) throw new Error(`unexpected build error: ${result.error.message}`);
  return result.certificate;
}

describe("buildCertificate", () => {
  it("builds a passing certificate whose printed form parses back", () => {
    const cert = built();
    expect(cert.properties).toBe(2);
    expect(cert.totalInputs).toBe(2500);
    expect(cert.passed).toBe(true);
    expect(cert.failureReasons).toEqual([]);
    expect(cert.crew).toEqual(VALID.crew);
    expect(parseCertificate(printCertificate(cert))).toEqual({ ok: true, certificate: cert });
  });

  it("emits run-incomplete and one property-failed per failing property", () => {
    const cert = built({
      runReport: {
        completed: false,
        properties: [
          { name: "a", runs: 10, passed: false },
          { name: "b", runs: 10, passed: true },
          { name: "c", runs: 10, passed: false },
        ],
      },
    });
    expect(cert.passed).toBe(false);
    expect(cert.failureReasons.map((r) => r.code)).toEqual([
      "run-incomplete",
      "property-failed",
      "property-failed",
    ]);
    expect(cert.failureReasons[1]?.detail).toContain("a");
    expect(cert.failureReasons[2]?.detail).toContain("c");
    expect(parseCertificate(printCertificate(cert)).ok).toBe(true);
  });

  it("emits no-properties and no-inputs for an empty report", () => {
    const cert = built({ runReport: { completed: true, properties: [] } });
    expect(cert.failureReasons.map((r) => r.code)).toEqual(["no-properties", "no-inputs"]);
  });

  it("emits one record-mismatch per finding", () => {
    const cert = built({ recordFindings: [{ item: "CVE-2024-29415" }, { item: "isLoopback 127.1" }] });
    expect(cert.failureReasons).toEqual([
      { code: "record-mismatch", detail: "RESURRECTION.md does not mention CVE-2024-29415" },
      { code: "record-mismatch", detail: "RESURRECTION.md does not mention isLoopback 127.1" },
    ]);
  });

  it("emits crew-log-missing with an empty crew when the log is unreadable", () => {
    const cert = built({ crewLogReadable: false, crewEntries: [], crewCheck: { ok: true } });
    expect(cert.crew).toEqual([]);
    expect(cert.failureReasons.map((r) => r.code)).toEqual(["crew-log-missing"]);
  });

  it("names every agent and pair from the Crew_Log_Problems", () => {
    const entries = [crewEntry("Surgeon", "2026-11-29"), crewEntry("Archaeologist", "2026-11-30")];
    const cert = built({ crewEntries: entries, crewCheck: checkCrewLog(entries) });
    expect(cert.passed).toBe(false);
    expect(cert.crew).toEqual([
      { agent: "Archaeologist", firstEntryDate: "2026-11-30" },
      { agent: "Surgeon", firstEntryDate: "2026-11-29" },
    ]);
    const codes = cert.failureReasons.map((r) => r.code);
    expect(codes).toEqual(["crew-log-missing-agent", "crew-log-missing-agent", "crew-log-out-of-order"]);
    expect(cert.failureReasons[0]?.detail).toContain("Exorcist");
    expect(cert.failureReasons[1]?.detail).toContain("Witness");
    expect(cert.failureReasons[2]?.detail).toContain("Archaeologist");
    expect(cert.failureReasons[2]?.detail).toContain("Surgeon");
  });

  it("returns a typed error naming the property for a bad run count", () => {
    for (const runs of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = buildCertificate(
        inputs({
          runReport: {
            completed: true,
            properties: [
              { name: "ok", runs: 1, passed: true },
              { name: "bad", runs, passed: true },
            ],
          },
        }),
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.property).toBe("bad");
    }
  });

  it("is deterministic and never throws on malformed input", () => {
    expect(buildCertificate(inputs())).toEqual(buildCertificate(inputs()));
    expect(() => buildCertificate(null as unknown as BuildInputs)).not.toThrow();
    expect(buildCertificate(null as unknown as BuildInputs).ok).toBe(false);
  });
});

describe("parseBehaviorChangeManifest", () => {
  const MANIFEST = {
    cvesFixed: VALID.cvesFixed,
    behaviorChanges: [
      ...VALID.behaviorChanges,
      {
        cve: "CVE-2024-29415",
        function: "isPublic",
        exampleInputs: ["::fFFf:127.0.0.1"],
        originalOutput: { throws: { name: "TypeError", message: "bad" } },
        revivedOutput: false,
      },
    ],
  };

  it("parses the documented Exorcist format", () => {
    const result = parseBehaviorChangeManifest(`${JSON.stringify(MANIFEST, null, 2)}\n`);
    expect(result).toEqual({ ok: true, manifest: MANIFEST });
  });

  it("accepts an advisory-review manifest with empty lists", () => {
    expect(parseBehaviorChangeManifest('{"cvesFixed":[],"behaviorChanges":[]}')).toEqual({
      ok: true,
      manifest: { cvesFixed: [], behaviorChanges: [] },
    });
  });

  it("returns a typed error naming the root for non-JSON or non-object text", () => {
    for (const text of ["", "not json", "[]", "null", '"x"']) {
      const result = parseBehaviorChangeManifest(text);
      expect(result.ok ? null : result.error.field).toBe(CERTIFICATE_ROOT_FIELD);
    }
  });

  it("names the first offending field", () => {
    const field = (value: unknown): string | null => {
      const result = parseBehaviorChangeManifest(JSON.stringify(value));
      return result.ok ? null : result.error.field;
    };
    expect(field({ behaviorChanges: [] })).toBe("cvesFixed");
    expect(field({ cvesFixed: [{ id: "", summary: "s" }], behaviorChanges: "x" })).toBe("cvesFixed");
    expect(field({ cvesFixed: [] })).toBe("behaviorChanges");
    expect(field({ cvesFixed: [], behaviorChanges: [{ cve: "C", function: "f", exampleInputs: "127.1" }] })).toBe(
      "behaviorChanges",
    );
  });

  it("keeps an own __proto__ key in example inputs without touching prototypes", () => {
    const text = '{"cvesFixed":[],"behaviorChanges":[{"cve":"C","function":"parse","exampleInputs":[{"__proto__":{"polluted":1}}],"originalOutput":null,"revivedOutput":null}]}';
    const result = parseBehaviorChangeManifest(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const input = result.manifest.behaviorChanges[0]?.exampleInputs[0] as object;
    expect(Object.hasOwn(input, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(input)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("checkResurrectionRecord", () => {
  const manifest = {
    cvesFixed: [{ id: "CVE-2024-29415", summary: "s" }],
    behaviorChanges: [
      {
        cve: "CVE-2024-29415",
        function: "isLoopback",
        exampleInputs: ["127.1"],
        originalOutput: false,
        revivedOutput: true,
      },
    ],
  };
  const record = [
    "## CVEs fixed",
    "- CVE-2024-29415: fixes isLoopback",
    "## Behavior changes",
    '- CVE-2024-29415, `isLoopback`, inputs `["127.1"]`: original `false`, revived `true`',
  ].join("\r\n");

  it("returns no finding when every item appears", () => {
    expect(checkResurrectionRecord(manifest, record)).toEqual([]);
  });

  it("returns one finding for a missing example input, naming the JSON list", () => {
    const findings = checkResurrectionRecord(manifest, record.replace('`["127.1"]`', "127.1"));
    expect(findings).toEqual([
      { item: 'behaviorChanges[0] (isLoopback for CVE-2024-29415): example inputs ["127.1"]' },
    ]);
  });

  it("returns one finding per missing CVE id and one per incomplete behavior change", () => {
    const findings = checkResurrectionRecord(manifest, "nothing here");
    expect(findings).toEqual([
      { item: 'CVE id "CVE-2024-29415"' },
      {
        item: 'behaviorChanges[0] (isLoopback for CVE-2024-29415): CVE id "CVE-2024-29415", function name "isLoopback", example inputs ["127.1"]',
      },
    ]);
  });

  it("feeds record-mismatch Failure_Reasons through the builder", () => {
    const recordFindings = checkResurrectionRecord(manifest, "nothing here");
    const reasons = built({ recordFindings }).failureReasons.filter((r) => r.code === "record-mismatch");
    expect(reasons).toHaveLength(2);
  });
});

// Task 5.16: one explicit test per Failure_Reason code (Req 9.9), plus the
// negative run count (Req 9.5) and schemaVersion 2 (Req 7.9) errors.
describe("Failure_Reason codes", () => {
  const PASSING_RUN = {
    completed: true,
    properties: [
      { name: "isPublic", runs: 1000, passed: true },
      { name: "toLong", runs: 1500, passed: true },
    ],
  };

  function codes(cert: EquivalenceCertificate): string[] {
    return cert.failureReasons.map((r) => r.code);
  }

  function count(cert: EquivalenceCertificate, code: string): number {
    return codes(cert).filter((c) => c === code).length;
  }

  function expectFailingAndParseable(cert: EquivalenceCertificate): void {
    expect(cert.passed).toBe(false);
    expect(parseCertificate(printCertificate(cert))).toEqual({ ok: true, certificate: cert });
  }

  it("run-incomplete: emitted once when the test run did not complete", () => {
    const cert = built({ runReport: { ...PASSING_RUN, completed: false } });
    expectFailingAndParseable(cert);
    expect(codes(cert)).toEqual(["run-incomplete"]);
  });

  it("no-properties: emitted once when the Run_Report has no properties", () => {
    const cert = built({ runReport: { completed: true, properties: [] } });
    expectFailingAndParseable(cert);
    expect(count(cert, "no-properties")).toBe(1);
  });

  it("property-failed: emitted once per failing property, naming it", () => {
    const cert = built({
      runReport: {
        completed: true,
        properties: [
          { name: "isPublic", runs: 1000, passed: false },
          { name: "toLong", runs: 1000, passed: true },
          { name: "isLoopback", runs: 1000, passed: false },
        ],
      },
    });
    expectFailingAndParseable(cert);
    expect(codes(cert)).toEqual(["property-failed", "property-failed"]);
    expect(cert.failureReasons[0]?.detail).toContain("isPublic");
    expect(cert.failureReasons[1]?.detail).toContain("isLoopback");
  });

  it("no-inputs: emitted once when every property ran zero inputs", () => {
    const cert = built({
      runReport: { completed: true, properties: [{ name: "isPublic", runs: 0, passed: true }] },
    });
    expectFailingAndParseable(cert);
    expect(cert.totalInputs).toBe(0);
    expect(codes(cert)).toEqual(["no-inputs"]);
  });

  it("record-mismatch: emitted once per Resurrection_Record finding", () => {
    const cert = built({ recordFindings: [{ item: 'CVE id "CVE-2024-29415"' }] });
    expectFailingAndParseable(cert);
    expect(codes(cert)).toEqual(["record-mismatch"]);
    expect(cert.failureReasons[0]?.detail).toContain("CVE-2024-29415");
  });

  it("crew-log-missing: emitted once when the Crew_Log cannot be read", () => {
    const cert = built({ crewLogReadable: false, crewEntries: [], crewCheck: { ok: true } });
    expectFailingAndParseable(cert);
    expect(cert.crew).toEqual([]);
    expect(codes(cert)).toEqual(["crew-log-missing"]);
  });

  it("crew-log-missing-agent: emitted once per absent agent, naming it", () => {
    const entries = FULL_CREW.filter((e) => e.agent !== "Witness");
    const cert = built({ crewEntries: entries, crewCheck: checkCrewLog(entries) });
    expectFailingAndParseable(cert);
    expect(codes(cert)).toEqual(["crew-log-missing-agent"]);
    expect(cert.failureReasons[0]?.detail).toContain("Witness");
  });

  it("crew-log-out-of-order: emitted once per out-of-order pair, naming both agents", () => {
    const entries = [
      crewEntry("Archaeologist", "2026-11-28"),
      crewEntry("Exorcist", "2026-11-29"),
      crewEntry("Surgeon", "2026-11-30"),
      crewEntry("Witness", "2026-12-01"),
    ];
    const cert = built({ crewEntries: entries, crewCheck: checkCrewLog(entries) });
    expectFailingAndParseable(cert);
    expect(codes(cert)).toEqual(["crew-log-out-of-order"]);
    expect(cert.failureReasons[0]?.detail).toContain("Surgeon");
    expect(cert.failureReasons[0]?.detail).toContain("Exorcist");
  });

  it("negative run count: returns a typed build error naming the property", () => {
    const result = buildCertificate(
      inputs({
        runReport: {
          completed: true,
          properties: [
            { name: "isPublic", runs: 1000, passed: true },
            { name: "toLong", runs: -1, passed: true },
          ],
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.property).toBe("toLong");
    expect(result.error.message).toContain("toLong");
  });

  it("schemaVersion 2: returns a typed parse error naming schemaVersion", () => {
    const result = parseCertificate(printCertificate({ ...VALID, schemaVersion: 2 as unknown as 1 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.field).toBe("schemaVersion");
  });
});
