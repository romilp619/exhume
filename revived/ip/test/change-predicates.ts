/**
 * Change_Predicates for the revived ip package, implemented from the rule in RESURRECTION.md
 * ("Change predicates"). Pure apart from calls to the original ip@2.0.1 through the
 * Original_Alias `original-ip`. Never calls the Revived_Package.
 */
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import { type Outcome, captureOutcome, outcomesAgreeOnNameAndMessage } from "./compare.js";

type IpFunction = (...args: unknown[]) => unknown;

const originalIp = createRequire(import.meta.url)("original-ip") as Record<string, IpFunction>;

/** The functions that CVE-2024-29415 changed. */
export const CVE_2024_29415_FUNCTIONS: readonly string[] = ["isLoopback", "isPrivate", "isPublic"];

const MAX_IPV6_TEXT_LENGTH = 45;
const IPV6_CHARACTERS = /^[0-9a-f:.]+$/i;
const HEX_GROUP = /^[0-9a-f]{1,4}$/i;
const DOTTED_DECIMAL_TAIL = /^(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$/;

/**
 * Rule 3: parses strict IPv6 text into eight 16-bit groups, or returns undefined when the
 * text is not strict IPv6 text.
 */
function parseStrictIPv6(text: string): number[] | undefined {
  if (text.length > MAX_IPV6_TEXT_LENGTH || !IPV6_CHARACTERS.test(text)) return undefined;

  // An optional dotted decimal tail counts as two groups.
  let groupsText = text;
  const tail = text.slice(text.lastIndexOf(":") + 1);
  if (tail.includes(".")) {
    const match = DOTTED_DECIMAL_TAIL.exec(tail);
    if (match === null) return undefined;
    const octets = match.slice(1, 5).map((octet) => Number(octet));
    if (octets.some((octet) => octet > 255)) return undefined;
    const high = (octets[0]! * 256 + octets[1]!).toString(16);
    const low = (octets[2]! * 256 + octets[3]!).toString(16);
    groupsText = `${text.slice(0, text.length - tail.length)}${high}:${low}`;
  }
  if (groupsText.includes(".")) return undefined;

  const sides = groupsText.split("::");
  if (sides.length > 2) return undefined;

  let words: string[];
  if (sides.length === 1) {
    words = groupsText.split(":");
    if (words.length !== 8) return undefined;
  } else {
    const before = sides[0] === "" ? [] : sides[0]!.split(":");
    const after = sides[1] === "" ? [] : sides[1]!.split(":");
    const missing = 8 - before.length - after.length;
    // "::" must stand for at least one group.
    if (missing < 1) return undefined;
    words = [...before, ...Array.from({ length: missing }, () => "0"), ...after];
  }

  if (!words.every((word) => HEX_GROUP.test(word))) return undefined;
  return words.map((word) => parseInt(word, 16));
}

/** Rule 4: canonical text of a parsed IPv6 address. */
function formatIPv6(groups: readonly number[]): string {
  const bytes = Buffer.alloc(16);
  groups.forEach((group, index) => bytes.writeUInt16BE(group, index * 2));

  const isMapped = bytes.subarray(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (isMapped) return `::ffff:${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
  return originalIp["toString"]!(bytes) as string;
}

/**
 * `canonicalAddress` from RESURRECTION.md, rules 1 to 4. Returns the canonical text of the
 * address a string denotes, or the input as given when it has no canonical form.
 */
export function canonicalAddress(addr: unknown): unknown {
  // Rule 1.
  if (typeof addr !== "string") return addr;

  // Rule 2.
  if (!addr.includes(":")) {
    const long = originalIp["normalizeToLong"]!(addr) as number;
    return long >= 0 ? (originalIp["fromLong"]!(long) as string) : addr;
  }

  // Rules 3 and 4.
  const groups = parseStrictIPv6(addr);
  return groups === undefined ? addr : formatIPv6(groups);
}

/** The outcome of the original `fn` on `addr`. */
export function originalOutcome(fn: string, addr: unknown): Outcome {
  const original = originalIp[fn];
  if (original === undefined) throw new Error(`original-ip has no export ${fn}`);
  return captureOutcome(() => original(addr));
}

/**
 * Reference output of the Behavior_Change class: the original's outcome for the canonical form
 * of the address.
 */
export function referenceOutcome(fn: string, addr: unknown): Outcome {
  return originalOutcome(fn, canonicalAddress(addr));
}

/**
 * Change_Predicate for CVE-2024-29415. True exactly when `fn` is `isLoopback`, `isPrivate` or
 * `isPublic`, `addr` is a string that has a canonical form, and the original `fn` answers
 * differently for `addr` than for its canonical form (compared as a returned value, or a thrown
 * error as name and message).
 */
export function changedByCve2024_29415(fn: string, addr: unknown): boolean {
  if (!CVE_2024_29415_FUNCTIONS.includes(fn)) return false;
  if (typeof addr !== "string") return false;
  const canonical = canonicalAddress(addr);
  if (typeof canonical !== "string") return false;
  return !outcomesAgreeOnNameAndMessage(originalOutcome(fn, addr), originalOutcome(fn, canonical));
}

/** True when any Change_Predicate matches a call of the export `fn` with `args`. */
export function matchesAnyChange(fn: string, args: readonly unknown[]): boolean {
  return changedByCve2024_29415(fn, args[0]);
}
