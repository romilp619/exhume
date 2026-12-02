import { describe, expect, it } from "vitest";
import { describeDataGap } from "@/lib/scoring/data-gap-notice";
import type { DataGap } from "@/lib/types";

function gap(
  source: DataGap["source"],
  cause: DataGap["cause"],
  affectedCount: number,
): DataGap {
  return { source, cause, affectedCount };
}

describe("describeDataGap", () => {
  it("names the GitHub rate limit and the unknown archived status", () => {
    expect(describeDataGap(gap("github", "rate_limited", 23))).toBe(
      "GitHub rate limit reached, archived status and last push date unknown for 23 packages",
    );
  });

  // One exact sentence for every source and cause pair (Req 4.6).
  const cases: Array<[DataGap["source"], DataGap["cause"], string]> = [
    ["npm", "rate_limited", "npm registry rate limit reached, publish dates, deprecation status, and maintainer count unknown for 2 packages"],
    ["npm", "timeout", "npm registry did not respond in time, publish dates, deprecation status, and maintainer count unknown for 2 packages"],
    ["npm", "error", "npm registry request failed, publish dates, deprecation status, and maintainer count unknown for 2 packages"],
    ["npm", "not_found", "npm registry package not found, publish dates, deprecation status, and maintainer count unknown for 2 packages"],
    ["downloads", "rate_limited", "npm downloads API rate limit reached, weekly downloads unknown for 2 packages"],
    ["downloads", "timeout", "npm downloads API did not respond in time, weekly downloads unknown for 2 packages"],
    ["downloads", "error", "npm downloads API request failed, weekly downloads unknown for 2 packages"],
    ["downloads", "not_found", "npm downloads API data not found, weekly downloads unknown for 2 packages"],
    ["osv", "rate_limited", "OSV.dev rate limit reached, known vulnerabilities unknown for 2 packages"],
    ["osv", "timeout", "OSV.dev did not respond in time, known vulnerabilities unknown for 2 packages"],
    ["osv", "error", "OSV.dev request failed, known vulnerabilities unknown for 2 packages"],
    ["osv", "not_found", "OSV.dev data not found, known vulnerabilities unknown for 2 packages"],
    ["github", "rate_limited", "GitHub rate limit reached, archived status and last push date unknown for 2 packages"],
    ["github", "timeout", "GitHub did not respond in time, archived status and last push date unknown for 2 packages"],
    ["github", "error", "GitHub request failed, archived status and last push date unknown for 2 packages"],
    ["github", "not_found", "GitHub repository not found, archived status and last push date unknown for 2 packages"],
  ];

  it.each(cases)("describes %s with cause %s as one sentence", (source, cause, expected) => {
    const text = describeDataGap(gap(source, cause, 2));
    expect(text).toBe(expected);
    expect(text).not.toMatch(/[\r\n]/);
  });

  it("uses the singular noun for one affected package", () => {
    expect(describeDataGap(gap("osv", "timeout", 1))).toBe(
      "OSV.dev did not respond in time, known vulnerabilities unknown for 1 package",
    );
  });

  it("uses the plural noun for zero affected packages", () => {
    expect(describeDataGap(gap("npm", "error", 0))).toMatch(/ for 0 packages$/);
  });

  it("names no token, env file, or secret", () => {
    const text = describeDataGap(gap("github", "rate_limited", 5));
    expect(text).not.toMatch(/token|env|secret/i);
  });
});
