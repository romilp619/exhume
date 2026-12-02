import { describe, expect, it } from "vitest";
import { parseRunReport } from "./run-report";

const passing = JSON.stringify({ name: "isPublic matches original", runs: 1000, passed: true });
const failing = JSON.stringify({ name: "toLong matches original", runs: 37, passed: false });

describe("parseRunReport", () => {
  it("reports an empty file as incomplete with no properties", () => {
    expect(parseRunReport("", 0)).toEqual({ properties: [], completed: false });
  });

  it("treats a file of only blank lines as empty", () => {
    expect(parseRunReport("\n  \r\n\n", 0)).toEqual({ properties: [], completed: false });
  });

  it("keeps one passing and one failing property in file order", () => {
    const report = parseRunReport(`${passing}\n${failing}\n`, 0);
    expect(report).toEqual({
      properties: [
        { name: "isPublic matches original", runs: 1000, passed: true },
        { name: "toLong matches original", runs: 37, passed: false },
      ],
      completed: true,
    });
  });

  it("strips one trailing \\r from CRLF lines and skips blank lines", () => {
    const report = parseRunReport(`${passing}\r\n\r\n${failing}\r\n`, 0);
    expect(report.completed).toBe(true);
    expect(report.properties.map((p) => p.name)).toEqual([
      "isPublic matches original",
      "toLong matches original",
    ]);
  });

  it("drops a malformed line, keeps the valid ones, and marks the report incomplete", () => {
    const report = parseRunReport(`${passing}\n{not json\n${failing}\n`, 0);
    expect(report.completed).toBe(false);
    expect(report.properties).toEqual([
      { name: "isPublic matches original", runs: 1000, passed: true },
      { name: "toLong matches original", runs: 37, passed: false },
    ]);
  });

  it.each([
    ["an array", "[1,2,3]"],
    ["an empty name", JSON.stringify({ name: "", runs: 1, passed: true })],
    ["a string run count", JSON.stringify({ name: "p", runs: "1000", passed: true })],
    ["a missing passed flag", JSON.stringify({ name: "p", runs: 1 })],
  ])("treats %s as a malformed line", (_label, line) => {
    expect(parseRunReport(`${passing}\n${line}\n`, 0)).toEqual({
      properties: [{ name: "isPublic matches original", runs: 1000, passed: true }],
      completed: false,
    });
  });

  it("passes a negative run count through for the Certificate_Builder to reject", () => {
    const line = JSON.stringify({ name: "p", runs: -1, passed: true });
    expect(parseRunReport(line, 0)).toEqual({
      properties: [{ name: "p", runs: -1, passed: true }],
      completed: true,
    });
  });

  it("marks the report incomplete on a non-zero exit but keeps the properties", () => {
    expect(parseRunReport(`${passing}\n${failing}\n`, 1)).toEqual({
      properties: [
        { name: "isPublic matches original", runs: 1000, passed: true },
        { name: "toLong matches original", runs: 37, passed: false },
      ],
      completed: false,
    });
  });

  it("marks the report incomplete when the process had no exit status", () => {
    expect(parseRunReport(passing, null).completed).toBe(false);
  });
});
