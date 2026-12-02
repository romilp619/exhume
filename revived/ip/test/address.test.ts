/**
 * Example test for the host-dependent export `address`. It reads os.networkInterfaces(), so it is
 * excluded from generated comparisons. Here the host source is mocked identically for both
 * versions: both read the same `node:os` module object, and only its networkInterfaces is
 * replaced. The addresses are canonical, so the CVE-2024-29415 change cannot affect the result.
 */
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as revivedEsm from "../dist/index.js";
import { captureOutcome, describeOutcome, outcomesEqual, type Outcome } from "./compare.js";

type IpFunction = (...args: unknown[]) => unknown;

const require = createRequire(import.meta.url);
const os = require("node:os") as { networkInterfaces: () => unknown };
const originalIp = require("original-ip") as Record<string, IpFunction>;
const revivedCjs = require("../dist/index.cjs") as Record<string, IpFunction>;
const revivedEntries: ReadonlyArray<readonly ["CJS" | "ESM", Record<string, IpFunction>]> = [
  ["CJS", revivedCjs],
  ["ESM", revivedEsm as unknown as Record<string, IpFunction>],
];

type Details = { address: string; family: string | number; internal: boolean };
type Interfaces = Record<string, Details[]>;

/** Builds a fresh object per call, because `address` rewrites `family` on the details it reads. */
const hosts: Record<string, () => Interfaces> = {
  "loopback, private and public, string families": () => ({
    lo: [
      { address: "127.0.0.1", family: "IPv4", internal: true },
      { address: "::1", family: "IPv6", internal: true },
    ],
    eth0: [
      { address: "192.168.1.10", family: "IPv4", internal: false },
      { address: "fe80::1234", family: "IPv6", internal: false },
    ],
    eth1: [
      { address: "8.8.4.4", family: "IPv4", internal: false },
      { address: "2001:db8::1", family: "IPv6", internal: false },
    ],
  }),
  "numeric families (older Node versions)": () => ({
    eth0: [
      { address: "10.0.0.7", family: 4, internal: false },
      { address: "fd00::7", family: 6, internal: false },
    ],
    eth1: [{ address: "203.0.113.9", family: 4, internal: false }],
  }),
  "public only": () => ({
    eth0: [{ address: "198.51.100.4", family: "IPv4", internal: false }],
  }),
  "private only": () => ({
    eth0: [{ address: "172.16.5.5", family: "IPv4", internal: false }],
  }),
  "loopback only": () => ({
    lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
  }),
  "no interfaces": () => ({}),
};

const calls: ReadonlyArray<{ label: string; args: unknown[] }> = [
  { label: "address()", args: [] },
  { label: 'address("public")', args: ["public"] },
  { label: 'address("private")', args: ["private"] },
  { label: 'address("public", "ipv6")', args: ["public", "ipv6"] },
  { label: 'address("private", "ipv6")', args: ["private", "ipv6"] },
  { label: 'address(undefined, "ipv6")', args: [undefined, "ipv6"] },
  { label: "address(undefined, 6)", args: [undefined, 6] },
  { label: "address(undefined, 4)", args: [undefined, 4] },
  { label: 'address(undefined, "IPv4")', args: [undefined, "IPv4"] },
  { label: 'address("eth0")', args: ["eth0"] },
  { label: 'address("eth0", "ipv6")', args: ["eth0", "ipv6"] },
  { label: 'address("eth1", 6)', args: ["eth1", 6] },
  { label: 'address("lo")', args: ["lo"] },
  { label: 'address("missing")', args: ["missing"] },
  { label: 'address("eth0", "ipx")', args: ["eth0", "ipx"] },
  { label: 'address(undefined, "ipx")', args: [undefined, "ipx"] },
];

afterEach(() => {
  vi.restoreAllMocks();
});

function run(target: Record<string, IpFunction>, makeHost: () => Interfaces, args: unknown[]): Outcome {
  vi.spyOn(os, "networkInterfaces").mockImplementation(makeHost);
  const addressFn = target["address"];
  if (addressFn === undefined) throw new Error("missing export address");
  return captureOutcome(() => addressFn(...args));
}

describe("address on a mocked os.networkInterfaces()", () => {
  for (const [hostLabel, makeHost] of Object.entries(hosts)) {
    describe(hostLabel, () => {
      for (const { label, args } of calls) {
        for (const [entry, revived] of revivedEntries) {
          it(`${label}: revived ${entry} matches the original`, () => {
            const original = run(originalIp, makeHost, args);
            const actual = run(revived, makeHost, args);
            expect(outcomesEqual(original, actual), `original ${describeOutcome(original)}, revived ${describeOutcome(actual)}`).toBe(true);
          });
        }
      }
    });
  }

  it("returns the expected values on the first host (sanity check of the mock)", () => {
    const make = hosts["loopback, private and public, string families"]!;
    for (const target of [originalIp, revivedCjs, revivedEsm as unknown as Record<string, IpFunction>]) {
      expect(run(target, make, [])).toEqual({ returned: "192.168.1.10" });
      expect(run(target, make, ["public"])).toEqual({ returned: "192.168.1.10" });
      expect(run(target, make, ["private"])).toEqual({ returned: "8.8.4.4" });
      expect(run(target, make, ["eth1", "ipv6"])).toEqual({ returned: "2001:db8::1" });
      expect(run(target, hosts["no interfaces"]!, [])).toEqual({ returned: "127.0.0.1" });
    }
  });
});
