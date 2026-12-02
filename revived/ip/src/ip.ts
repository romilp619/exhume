import { Buffer } from "node:buffer";
import os from "node:os";

/** Anything that supports indexed numeric assignment (Buffer, Uint8Array, number[], plain object). */
export interface IndexableBuffer {
  [index: number]: number;
}

/** The object returned by `subnet` and `cidrSubnet`. */
export interface Subnet {
  networkAddress: string;
  firstAddress: string;
  lastAddress: string;
  broadcastAddress: string;
  subnetMask: string;
  subnetMaskLength: number;
  numHosts: number;
  length: number;
  contains(other: string): boolean;
}

/** The module object: the 20 public functions of ip@2.0.1. */
export interface IpModule {
  toBuffer<T extends IndexableBuffer = Buffer>(ip: string, buff?: T | null, offset?: number): T;
  toString(buff: Buffer | ArrayLike<number> | string, offset?: number, length?: number): string | never[];
  isV4Format(ip: unknown): boolean;
  isV6Format(ip: unknown): boolean;
  fromPrefixLen(prefixlen?: number | string | null, family?: unknown): string;
  mask(addr: string, mask: string): string;
  cidr(cidrString: string): string;
  subnet(addr: string, mask: string): Subnet;
  cidrSubnet(cidrString: string): Subnet;
  not(addr: string): string;
  or(a: string, b: string): string;
  isEqual(a: string, b: string): boolean;
  isPrivate(addr: string | number): boolean;
  isPublic(addr: string | number): boolean;
  isLoopback(addr: string | number): boolean;
  loopback(family?: unknown): string;
  address(name?: string, family?: unknown): string | undefined;
  toLong(ip: string): number;
  fromLong(ipl: number): string;
  normalizeToLong(addr: string): number;
}

interface InterfaceDetails {
  address: string;
  family: unknown;
}

interface ToBufferReceiver {
  isV4Format(ip: unknown): boolean;
  isV6Format(ip: unknown): boolean;
  toBuffer(ip: string): Buffer;
}

const ipModule = {} as IpModule;

/*
 * The original is sloppy-mode CommonJS: an assignment that fails (a primitive target, a frozen
 * or read-only property) is silently ignored there, while strict-mode code throws a TypeError.
 * This helper keeps the sloppy outcome: it never throws for a failed write, and it lets errors
 * from setters propagate as they do in the original.
 */
function sloppySet(target: unknown, key: PropertyKey, value: unknown): void {
  if ((typeof target === "object" && target !== null) || typeof target === "function") {
    Reflect.set(target, key, value);
  }
}

/*
 * `toBuffer` is the only export that reads `this` (this.isV4Format, this.isV6Format,
 * this.toBuffer). The original is sloppy-mode CommonJS, where a detached or null-receiver
 * call sees `globalThis` as `this`, so the failure is "this.isV4Format is not a function".
 * This port is strict-mode code, where `this` would be undefined and the message would
 * differ. The wrapper below restores the sloppy-mode receiver and keeps `this.` in the
 * implementation so that V8 words the error exactly like the original.
 */
function toBufferImpl(
  this: ToBufferReceiver,
  ip: string,
  buff?: IndexableBuffer | null,
  offset?: number,
): IndexableBuffer {
  let pos = ~~(offset as number);

  let result: IndexableBuffer | undefined;

  if (this.isV4Format(ip)) {
    const target: IndexableBuffer = buff || Buffer.alloc(pos + 4);
    result = target;
    ip.split(/\./g).map((byte) => {
      sloppySet(target, pos++, parseInt(byte, 10) & 0xff);
    });
  } else if (this.isV6Format(ip)) {
    const sections = ip.split(":", 8);

    let i;
    for (i = 0; i < sections.length; i++) {
      const isv4 = this.isV4Format(sections[i]);
      let v4Buffer: Buffer | undefined;

      if (isv4) {
        v4Buffer = this.toBuffer(sections[i]!);
        sections[i] = v4Buffer.slice(0, 2).toString("hex");
      }

      if (v4Buffer && ++i < 8) {
        sections.splice(i, 0, v4Buffer.slice(2, 4).toString("hex"));
      }
    }

    if (sections[0] === "") {
      while (sections.length < 8) sections.unshift("0");
    } else if (sections[sections.length - 1] === "") {
      while (sections.length < 8) sections.push("0");
    } else if (sections.length < 8) {
      for (i = 0; i < sections.length && sections[i] !== ""; i++);
      const argv: [number, number, ...string[]] = [i, 1];
      for (i = 9 - sections.length; i > 0; i--) {
        argv.push("0");
      }
      sections.splice(...argv);
    }

    result = buff || Buffer.alloc(pos + 16);
    for (i = 0; i < sections.length; i++) {
      const word = parseInt(sections[i]!, 16);
      sloppySet(result, pos++, (word >> 8) & 0xff);
      sloppySet(result, pos++, word & 0xff);
    }
  }

  if (!result) {
    throw Error(`Invalid ip address: ${ip}`);
  }

  return result;
}

ipModule.toBuffer = function (this: unknown, ip: string, buff?: IndexableBuffer | null, offset?: number) {
  return toBufferImpl.call((this ?? globalThis) as ToBufferReceiver, ip, buff, offset);
} as IpModule["toBuffer"];

ipModule.toString = function (buff: Buffer | ArrayLike<number> | string, offset?: number, length?: number) {
  offset = ~~(offset as number);
  length = length || buff.length - offset;

  let result: string | never[] = [];
  if (length === 4) {
    // IPv4
    const octets: unknown[] = [];
    for (let i = 0; i < length; i++) {
      octets.push(buff[offset + i]);
    }
    result = octets.join(".");
  } else if (length === 16) {
    // IPv6
    const groups: string[] = [];
    for (let i = 0; i < length; i += 2) {
      groups.push((buff as Buffer).readUInt16BE(offset + i).toString(16));
    }
    result = groups.join(":");
    result = result.replace(/(^|:)0(:0)*:0(:|$)/, "$1::$3");
    result = result.replace(/:{3,4}/, "::");
  }

  return result;
};

const ipv4Regex = /^(\d{1,3}\.){3,3}\d{1,3}$/;
const ipv6Regex = /^(::)?(((\d{1,3}\.){3}(\d{1,3}){1})?([0-9a-f]){0,4}:{0,2}){1,8}(::)?$/i;

ipModule.isV4Format = function (ip: unknown) {
  return ipv4Regex.test(ip as string);
};

ipModule.isV6Format = function (ip: unknown) {
  return ipv6Regex.test(ip as string);
};

function _normalizeFamily(family: unknown): string {
  if (family === 4) {
    return "ipv4";
  }
  if (family === 6) {
    return "ipv6";
  }
  return family ? (family as string).toLowerCase() : "ipv4";
}

ipModule.fromPrefixLen = function (prefixlen?: number | string | null, family?: unknown) {
  let plen = prefixlen as number;
  let familyName: string;
  if (plen > 32) {
    familyName = "ipv6";
  } else {
    familyName = _normalizeFamily(family);
  }

  let len = 4;
  if (familyName === "ipv6") {
    len = 16;
  }
  const buff = Buffer.alloc(len);

  for (let i = 0, n = buff.length; i < n; ++i) {
    let bits = 8;
    if (plen < 8) {
      bits = plen;
    }
    plen -= bits;

    buff[i] = ~(0xff >> bits) & 0xff;
  }

  return ipModule.toString(buff) as string;
};

ipModule.mask = function (addr: string, mask: string) {
  const addrBuff = ipModule.toBuffer(addr);
  const maskBuff = ipModule.toBuffer(mask);

  const result = Buffer.alloc(Math.max(addrBuff.length, maskBuff.length));

  // Same protocol - do bitwise and
  let i = 0;
  if (addrBuff.length === maskBuff.length) {
    for (i = 0; i < addrBuff.length; i++) {
      result[i] = addrBuff[i]! & maskBuff[i]!;
    }
  } else if (maskBuff.length === 4) {
    // IPv6 address and IPv4 mask
    // (Mask low bits)
    for (i = 0; i < maskBuff.length; i++) {
      result[i] = addrBuff[addrBuff.length - 4 + i]! & maskBuff[i]!;
    }
  } else {
    // IPv6 mask and IPv4 addr
    for (i = 0; i < result.length - 6; i++) {
      result[i] = 0;
    }

    // ::ffff:ipv4
    result[10] = 0xff;
    result[11] = 0xff;
    for (i = 0; i < addrBuff.length; i++) {
      result[i + 12] = addrBuff[i]! & maskBuff[i + 12]!;
    }
    i += 12;
  }
  for (; i < result.length; i++) {
    result[i] = 0;
  }

  return ipModule.toString(result) as string;
};

ipModule.cidr = function (cidrString: string) {
  const cidrParts = cidrString.split("/");

  const addr = cidrParts[0]!;
  if (cidrParts.length !== 2) {
    throw new Error(`invalid CIDR subnet: ${addr}`);
  }

  const mask = ipModule.fromPrefixLen(parseInt(cidrParts[1]!, 10));

  return ipModule.mask(addr, mask);
};

ipModule.subnet = function (addr: string, mask: string): Subnet {
  const networkAddress = ipModule.toLong(ipModule.mask(addr, mask));

  // Calculate the mask's length.
  const maskBuffer = ipModule.toBuffer(mask);
  let maskLength = 0;

  for (let i = 0; i < maskBuffer.length; i++) {
    if (maskBuffer[i] === 0xff) {
      maskLength += 8;
    } else {
      let octet = maskBuffer[i]! & 0xff;
      while (octet) {
        octet = (octet << 1) & 0xff;
        maskLength++;
      }
    }
  }

  const numberOfAddresses = 2 ** (32 - maskLength);

  return {
    networkAddress: ipModule.fromLong(networkAddress),
    firstAddress: numberOfAddresses <= 2
      ? ipModule.fromLong(networkAddress)
      : ipModule.fromLong(networkAddress + 1),
    lastAddress: numberOfAddresses <= 2
      ? ipModule.fromLong(networkAddress + numberOfAddresses - 1)
      : ipModule.fromLong(networkAddress + numberOfAddresses - 2),
    broadcastAddress: ipModule.fromLong(networkAddress + numberOfAddresses - 1),
    subnetMask: mask,
    subnetMaskLength: maskLength,
    numHosts: numberOfAddresses <= 2
      ? numberOfAddresses : numberOfAddresses - 2,
    length: numberOfAddresses,
    contains(other: string) {
      return networkAddress === ipModule.toLong(ipModule.mask(other, mask));
    },
  };
};

ipModule.cidrSubnet = function (cidrString: string) {
  const cidrParts = cidrString.split("/");

  const addr = cidrParts[0]!;
  if (cidrParts.length !== 2) {
    throw new Error(`invalid CIDR subnet: ${addr}`);
  }

  const mask = ipModule.fromPrefixLen(parseInt(cidrParts[1]!, 10));

  return ipModule.subnet(addr, mask);
};

ipModule.not = function (addr: string) {
  const buff = ipModule.toBuffer(addr);
  for (let i = 0; i < buff.length; i++) {
    buff[i] = 0xff ^ buff[i]!;
  }
  return ipModule.toString(buff) as string;
};

ipModule.or = function (a: string, b: string) {
  const aBuff = ipModule.toBuffer(a);
  const bBuff = ipModule.toBuffer(b);

  // same protocol
  if (aBuff.length === bBuff.length) {
    for (let i = 0; i < aBuff.length; ++i) {
      aBuff[i] |= bBuff[i]!;
    }
    return ipModule.toString(aBuff) as string;

  // mixed protocols
  }
  let buff = aBuff;
  let other = bBuff;
  if (bBuff.length > aBuff.length) {
    buff = bBuff;
    other = aBuff;
  }

  const offset = buff.length - other.length;
  for (let i = offset; i < buff.length; ++i) {
    buff[i] |= other[i - offset]!;
  }

  return ipModule.toString(buff) as string;
};

ipModule.isEqual = function (a: string, b: string) {
  let aBuff = ipModule.toBuffer(a);
  let bBuff = ipModule.toBuffer(b);

  // Same protocol
  if (aBuff.length === bBuff.length) {
    for (let i = 0; i < aBuff.length; i++) {
      if (aBuff[i] !== bBuff[i]) return false;
    }
    return true;
  }

  // Swap
  if (bBuff.length === 4) {
    const t = bBuff;
    bBuff = aBuff;
    aBuff = t;
  }

  // a - IPv4, b - IPv6
  for (let i = 0; i < 10; i++) {
    if (bBuff[i] !== 0) return false;
  }

  const word = bBuff.readUInt16BE(10);
  if (word !== 0 && word !== 0xffff) return false;

  for (let i = 0; i < 4; i++) {
    if (aBuff[i] !== bBuff[i + 12]) return false;
  }

  return true;
};

/*
 * CVE-2024-29415 (GHSA-2p57-rm9w-gvfp): non-canonical spellings of loopback and private
 * addresses were classified as public. `canonicalAddress` resolves such a spelling to the
 * canonical text of the address it denotes. `isLoopback` and `isPrivate` run their original
 * checks on that canonical text, so they answer exactly as the original does for the canonical
 * form. `isPublic` is `!isPrivate` and follows. Only string primitives are canonicalized.
 *
 * - Without ':' the string is an IPv4 spelling. When `normalizeToLong` accepts it (decimal,
 *   hexadecimal and octal parts, 1 to 4 parts, a single 32-bit integer) the canonical text is
 *   `fromLong(normalizeToLong(s))`, a dotted decimal quad.
 * - With ':' the string is canonical only when it is strict IPv6 text (at most one '::', 1 to 4
 *   hex digits per group, an optional dotted decimal tail). The canonical text is `::ffff:a.b.c.d`
 *   for an IPv4-mapped address, otherwise the lowercase, zero-compressed text that `toString`
 *   produces for the same 16 bytes.
 * - Every other string has no canonical form, and is classified as given.
 */
const MAX_IPV6_TEXT_LENGTH = 45;
const STRICT_IPV4_TAIL = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
const HEX_GROUP = /^[0-9a-f]{1,4}$/i;

function parseStrictIPv6(text: string): number[] | undefined {
  if (text.length > MAX_IPV6_TEXT_LENGTH || !/^[0-9a-f:.]+$/i.test(text)) {
    return undefined;
  }

  let hex = text;
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const match = STRICT_IPV4_TAIL.exec(tail);
    if (!match) return undefined;
    const octets = match.slice(1).map(Number);
    if (octets.some((octet) => octet > 255)) return undefined;
    hex = `${text.slice(0, lastColon + 1)}${((octets[0]! << 8) | octets[1]!).toString(16)}:${
      ((octets[2]! << 8) | octets[3]!).toString(16)}`;
  }
  if (hex.includes(".")) return undefined;

  const gap = hex.indexOf("::");
  if (gap !== hex.lastIndexOf("::")) return undefined;

  let words: string[];
  if (gap === -1) {
    words = hex.split(":");
    if (words.length !== 8) return undefined;
  } else {
    const left = hex.slice(0, gap);
    const right = hex.slice(gap + 2);
    const leftWords = left === "" ? [] : left.split(":");
    const rightWords = right === "" ? [] : right.split(":");
    if (leftWords.length + rightWords.length > 7) return undefined;
    words = [
      ...leftWords,
      ...new Array<string>(8 - leftWords.length - rightWords.length).fill("0"),
      ...rightWords,
    ];
  }
  if (!words.every((word) => HEX_GROUP.test(word))) return undefined;
  return words.map((word) => parseInt(word, 16));
}

function formatCanonicalIPv6(groups: number[]): string {
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const high = groups[6]!;
    const low = groups[7]!;
    return `::ffff:${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
  }
  let text = groups.map((group) => group.toString(16)).join(":");
  text = text.replace(/(^|:)0(:0)*:0(:|$)/, "$1::$3");
  text = text.replace(/:{3,4}/, "::");
  return text;
}

function canonicalAddress<T>(addr: T): T | string {
  if (typeof addr !== "string") return addr;

  if (!addr.includes(":")) {
    const ipl = ipModule.normalizeToLong(addr);
    return ipl < 0 ? addr : ipModule.fromLong(ipl);
  }

  const groups = parseStrictIPv6(addr);
  return groups === undefined ? addr : formatCanonicalIPv6(groups);
}

ipModule.isPrivate = function (addr: string | number) {
  return isPrivateOnCanonical(canonicalAddress(addr));
};

function isPrivateOnCanonical(addr: string | number): boolean {
  // check loopback addresses first
  if (ipModule.isLoopback(addr)) {
    return true;
  }

  // ensure the ipv4 address is valid
  if (!ipModule.isV6Format(addr)) {
    const ipl = ipModule.normalizeToLong(addr as string);
    if (ipl < 0) {
      throw new Error("invalid ipv4 address");
    }
    // normalize the address for the private range checks that follow
    addr = ipModule.fromLong(ipl);
  }

  // check private ranges
  const text = addr as string;
  return /^(::f{4}:)?10\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/i.test(text)
    || /^(::f{4}:)?192\.168\.([0-9]{1,3})\.([0-9]{1,3})$/i.test(text)
    || /^(::f{4}:)?172\.(1[6-9]|2\d|30|31)\.([0-9]{1,3})\.([0-9]{1,3})$/i
      .test(text)
    || /^(::f{4}:)?169\.254\.([0-9]{1,3})\.([0-9]{1,3})$/i.test(text)
    || /^f[cd][0-9a-f]{2}:/i.test(text)
    || /^fe80:/i.test(text)
    || /^::1$/.test(text)
    || /^::$/.test(text);
}

ipModule.isPublic = function (addr: string | number) {
  return !ipModule.isPrivate(addr);
};

ipModule.isLoopback = function (addr: string | number) {
  return isLoopbackOnCanonical(canonicalAddress(addr));
};

function isLoopbackOnCanonical(addr: string | number): boolean {
  // If addr is an IPv4 address in long integer form (no dots and no colons), convert it
  if (!/\./.test(addr as string) && !/:/.test(addr as string)) {
    addr = ipModule.fromLong(Number(addr));
  }

  const text = addr as string;
  return /^(::f{4}:)?127\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})/
    .test(text)
    || /^0177\./.test(text)
    || /^0x7f\./i.test(text)
    || /^fe80::1$/i.test(text)
    || /^::1$/.test(text)
    || /^::$/.test(text);
}

ipModule.loopback = function (family?: unknown) {
  //
  // Default to `ipv4`
  //
  const familyName = _normalizeFamily(family);

  if (familyName !== "ipv4" && familyName !== "ipv6") {
    throw new Error("family must be ipv4 or ipv6");
  }

  return familyName === "ipv4" ? "127.0.0.1" : "fe80::1";
};

//
// ### function address (name, family)
// #### @name {string|'public'|'private'} **Optional** Name or security
//      of the network interface.
// #### @family {ipv4|ipv6} **Optional** IP family of the address (defaults
//      to ipv4).
//
// Returns the address for the network interface on the current system with
// the specified `name`:
//   * String: First `family` address of the interface.
//             If not found see `undefined`.
//   * 'public': the first public ip address of family.
//   * 'private': the first private ip address of family.
//   * undefined: First address with `ipv4` or loopback address `127.0.0.1`.
//
ipModule.address = function (name?: string, family?: unknown) {
  const interfaces = os.networkInterfaces() as unknown as Record<string, InterfaceDetails[]>;

  //
  // Default to `ipv4`
  //
  const familyName = _normalizeFamily(family);

  //
  // If a specific network interface has been named,
  // return the address.
  //
  if (name && name !== "private" && name !== "public") {
    const res = interfaces[name]!.filter((details) => {
      const itemFamily = _normalizeFamily(details.family);
      return itemFamily === familyName;
    });
    if (res.length === 0) {
      return undefined;
    }
    return res[0]!.address;
  }

  const all = Object.keys(interfaces).map((nic) => {
    //
    // Note: name will only be `public` or `private`
    // when this is called.
    //
    const addresses = interfaces[nic]!.filter((details) => {
      sloppySet(details, "family", _normalizeFamily(details.family));
      if (details.family !== familyName || ipModule.isLoopback(details.address)) {
        return false;
      } if (!name) {
        return true;
      }

      return name === "public" ? ipModule.isPrivate(details.address)
        : ipModule.isPublic(details.address);
    });

    return addresses.length ? addresses[0]!.address : undefined;
  }).filter(Boolean);

  return !all.length ? ipModule.loopback(familyName) : all[0];
};

ipModule.toLong = function (ip: string) {
  let ipl = 0;
  ip.split(".").forEach((octet) => {
    ipl <<= 8;
    ipl += parseInt(octet);
  });
  return (ipl >>> 0);
};

ipModule.fromLong = function (ipl: number) {
  return (`${ipl >>> 24}.${
    ipl >> 16 & 255}.${
    ipl >> 8 & 255}.${
    ipl & 255}`);
};

ipModule.normalizeToLong = function (addr: string) {
  const parts = addr.split(".").map((part) => {
    // Handle hexadecimal format
    if (part.startsWith("0x") || part.startsWith("0X")) {
      return parseInt(part, 16);
    }
    // Handle octal format (strictly digits 0-7 after a leading zero)
    else if (part.startsWith("0") && part !== "0" && /^[0-7]+$/.test(part)) {
      return parseInt(part, 8);
    }
    // Handle decimal format, reject invalid leading zeros
    else if (/^[1-9]\d*$/.test(part) || part === "0") {
      return parseInt(part, 10);
    }
    // Return NaN for invalid formats to indicate parsing failure
    else {
      return NaN;
    }
  });

  if (parts.some(isNaN)) return -1; // Indicate error with -1

  let val = 0;
  const n = parts.length;

  switch (n) {
  case 1:
    val = parts[0]!;
    break;
  case 2:
    if (parts[0]! > 0xff || parts[1]! > 0xffffff) return -1;
    val = (parts[0]! << 24) | (parts[1]! & 0xffffff);
    break;
  case 3:
    if (parts[0]! > 0xff || parts[1]! > 0xff || parts[2]! > 0xffff) return -1;
    val = (parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! & 0xffff);
    break;
  case 4:
    if (parts.some((part) => part > 0xff)) return -1;
    val = (parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!;
    break;
  default:
    return -1; // Error case
  }

  return val >>> 0;
};

export { ipModule };
