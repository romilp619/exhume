# Reverse_Spec: ip@2.0.1

## Introduction

This document is the Reverse_Spec of the Original_Package `ip@2.0.1` (npm package `ip`, Revived_Package folder `revived/ip`). `ip` is a small utility library for IPv4 and IPv6 address strings. It converts addresses to and from `Buffer`s and 32-bit integers, applies masks and CIDR notation, compares and classifies addresses (private, public, loopback), and reads the host's network interface addresses. It has no third-party dependencies and loads only the Node built-ins `buffer` and `os`.

Source read (published tarball `https://registry.npmjs.org/ip/-/ip-2.0.1.tgz`, integrity `sha512-lJUL9imLTNi1ZfXT+DU6rBBdbiKGBuay9B6xGSPVjUeQwaH1RIGqef8RZkUtHioLmSNpPR5M4HVKJGm1j8FWVQ==`, installed with `npm install --prefix <tmpdir> ip@2.0.1` into `%TEMP%\exhume-arch-ip`, outside the repository):

- `package.json` (`main` is `lib/ip`; there is no `module`, `exports`, `browser`, `type` or `types` field; `files` is `["lib","README.md"]`).
- `lib/ip.js` (491 lines, 12141 bytes). This is the only code file. Line references below such as `lib/ip.js:61` refer to this file at this version.

Date read: 2026-12-02 (UTC). All behavior below was observed by running the installed original under Node v24.14.0 on win32, with literal inputs chosen by the Archaeologist. No code from the README or from fetched content was evaluated.

Related advisory (neutral note): OSV.dev lists `GHSA-2p57-rm9w-gvfp` (CVE-2024-29415, "ip SSRF improper categorization in isPublic") against `ip@2.0.1`. Quirks Q75 to Q92 describe how `isLoopback`, `isPrivate` and `isPublic` classify non-canonical address forms in this version. They are recorded as the original behavior. The Exorcist decides what changes.

## Glossary

- **ip**: The module object returned by `require('ip')` (the plain `exports` object of `lib/ip.js`).
- **ip.toBuffer**, **ip.toString**, **ip.isV4Format**, **ip.isV6Format**, **ip.fromPrefixLen**, **ip.mask**, **ip.cidr**, **ip.subnet**, **ip.cidrSubnet**, **ip.not**, **ip.or**, **ip.isEqual**, **ip.isPrivate**, **ip.isPublic**, **ip.isLoopback**, **ip.loopback**, **ip.address**, **ip.toLong**, **ip.fromLong**, **ip.normalizeToLong**: The function stored under that name on `ip`. Each is the system named in the EARS clauses of the matching requirement.
- **Subnet_Object**: The object returned by `ip.subnet` and `ip.cidrSubnet`, with the own enumerable keys, in this order: `networkAddress`, `firstAddress`, `lastAddress`, `broadcastAddress`, `subnetMask`, `subnetMaskLength`, `numHosts`, `length`, `contains`.
- **IPv4_Format**: The test `/^(\d{1,3}\.){3,3}\d{1,3}$/.test(String(x))` (`lib/ip.js:85`). It checks only digit counts, not the value range.
- **IPv6_Format**: The test `/^(::)?(((\d{1,3}\.){3}(\d{1,3}){1})?([0-9a-f]){0,4}:{0,2}){1,8}(::)?$/i.test(String(x))` (`lib/ip.js:86`). It accepts many strings that are not IPv6 addresses (see Q33 to Q36).
- **Family_Name**: The result of the internal function `_normalizeFamily` (`lib/ip.js:96-104`): `4` becomes `'ipv4'`, `6` becomes `'ipv6'`, any other truthy value becomes `family.toLowerCase()`, and any falsy value becomes `'ipv4'`.
- **Dotted_Quad**: A string of four decimal numbers separated by dots, such as `1.2.3.4`.
- **Interface_Fixture_F**: The fixed stand-in for `os.networkInterfaces()` used for the `ip.address` examples. It is installed by replacing `os.networkInterfaces` with a function returning:
  - `lo`: `{address:'127.0.0.1', family:'IPv4', internal:true}`, `{address:'::1', family:'IPv6', internal:true}`
  - `eth0`: `{address:'203.0.113.7', family:'IPv4'}`, `{address:'2001:db8::7', family:'IPv6'}`
  - `eth1`: `{address:'192.168.1.20', family:'IPv4'}`, `{address:'fe80::1234', family:'IPv6'}`, `{address:'fd00::20', family:'IPv6'}`
  - `eth2`: `{address:'10.0.0.5', family:'IPv4'}`
- **Host-dependent**: A result that depends on the machine the code runs on (`os.networkInterfaces()`). The Witness must test it with fixed inputs such as Interface_Fixture_F.
- **Node-version-dependent**: A result whose text comes from Node's own error messages and may differ between Node versions.
- **Quirk**: As defined in `.kiro/specs/resurrection/requirements.md`. Each Quirk has an ID `Q<n>` in the Quirks section.

## Module format and export set

### Module formats

THE module format of `ip@2.0.1` is **CJS only**. Evidence:

- `package.json` has `"main": "lib/ip"` and no `exports`, `module`, `browser` or `type` field, so Node loads `lib/ip.js` as CommonJS.
- `lib/ip.js:1` is `const ip = exports;` and every export is assigned as `ip.<name> = function ...` (lines 5, 61, 88, 92, 106, 132, 171, 184, 225, 238, 246, 274, 308, 336, 340, 355, 383, 429, 438, 445). The file has no `export` or `import` statement and no `module.exports =` assignment.
- Loading it from ESM works only through Node's CJS interop. Command `node probe5.mjs` with `import * as ns from 'ip'; import def from 'ip'` printed `Object.keys(ns).sort()` = `["default","module.exports"]` and `def === require('ip')` = `true`. There are no ESM named exports (Q3). The result is Node-version-dependent (Node v24.14.0).

### Exact export-name set

Command: `node -e "const ip=require('ip'); console.log(JSON.stringify(Object.keys(ip).sort())); console.log(Object.keys(ip).length)"`

Output:

```
["address","cidr","cidrSubnet","fromLong","fromPrefixLen","isEqual","isLoopback","isPrivate","isPublic","isV4Format","isV6Format","loopback","mask","normalizeToLong","not","or","subnet","toBuffer","toLong","toString"]
20
```

`Object.getOwnPropertyNames(require('ip')).sort()` printed the same 20 names, so there are no hidden own properties. Every export is a function.

Sorted list (20): `address`, `cidr`, `cidrSubnet`, `fromLong`, `fromPrefixLen`, `isEqual`, `isLoopback`, `isPrivate`, `isPublic`, `isV4Format`, `isV6Format`, `loopback`, `mask`, `normalizeToLong`, `not`, `or`, `subnet`, `toBuffer`, `toLong`, `toString`.

### Default export shape

- `module.exports` is the plain object `exports` (its prototype is `Object.prototype`; command `Object.getPrototypeOf(ip) === Object.prototype` printed `true`). It is not a function and has no `default` or `__esModule` property (`ip.__esModule` and `ip.default` print `undefined`).
- No two export names refer to the same function object. Command `Object.keys(ip).filter(k => Object.keys(ip).some(j => j !== k && ip[j] === ip[k]))` printed `[]`. There are no aliases.
- All 20 functions are anonymous (`ip.<name>.name === ''`). Their declared parameter counts (`Function.length`) are: `toBuffer` 3, `toString` 3, `isV4Format` 1, `isV6Format` 1, `fromPrefixLen` 2, `mask` 2, `cidr` 1, `subnet` 2, `cidrSubnet` 1, `not` 1, `or` 2, `isEqual` 2, `isPrivate` 1, `isPublic` 1, `isLoopback` 1, `loopback` 1, `address` 2, `toLong` 1, `fromLong` 1, `normalizeToLong` 1.
- The export named `toString` is an own property that shadows `Object.prototype.toString` on the module object (Q1).
- Calling convention: only `ip.toBuffer` reads `this` (it calls `this.isV4Format`, `this.isV6Format` and `this.toBuffer`, `lib/ip.js:10,15,20,24`); see Q2. Every other export calls its siblings through the module-level `ip` constant, so it works when called detached, for example `const f = ip.mask; f('1.2.3.4','255.0.0.0')` returns `'1.0.0.0'`.

## Requirements

Conventions used in the requirements:

- "Coerced to a string" means the value is passed to a regular expression `.test`, which applies `String(value)`. A `Symbol` or an object without a usable `toString` throws a `TypeError` there.
- `<ErrorType>: <message>` gives the constructor name and the exact message.
- Node-version-dependent messages are marked as such. The Witness should compare error `name` and `constructor` for those and may skip the message text.

### Requirement 1: toBuffer

**Signature:** `toBuffer(ip: string, buff?: Buffer | ArrayLike<number> | object, offset?: number): Buffer`

**Accepted input types:** `ip` must be a string that satisfies IPv4_Format or IPv6_Format. Other types that coerce to such a string are accepted by the format tests but then fail at `ip.split` (Q13). `buff` is any value that supports indexed assignment (a `Buffer`, an array, a plain object) or is falsy. `offset` is coerced with `~~offset` (`lib/ip.js:6`), so `undefined`, `null`, `NaN`, `Infinity` and `'abc'` act as `0`, strings of digits act as numbers, and fractions are truncated.

**Return value:** A `Buffer` of `offset + 4` bytes (IPv4) or `offset + 16` bytes (IPv6) with the address bytes starting at `offset`, or the `buff` argument itself when `buff` is truthy.

#### Acceptance Criteria

1. WHEN `ip` satisfies IPv4_Format, THE ip.toBuffer SHALL write `parseInt(part, 10) & 0xff` for each dot-separated part at `offset`, `offset + 1`, `offset + 2`, `offset + 3`, in that order (`lib/ip.js:10-14`).
2. WHEN `ip` satisfies IPv4_Format and `buff` is falsy, THE ip.toBuffer SHALL write into `Buffer.alloc(offset + 4)` and return it.
3. WHEN `ip` does not satisfy IPv4_Format and satisfies IPv6_Format, THE ip.toBuffer SHALL split `ip` on `':'` with a limit of 8 sections (`lib/ip.js:16`).
4. WHEN a section satisfies IPv4_Format, THE ip.toBuffer SHALL replace it with the hex of its first two bytes, and, WHEN the index after incrementing is below 8, THE ip.toBuffer SHALL insert the hex of its last two bytes after it (`lib/ip.js:19-31`).
5. WHEN the first section is `''`, THE ip.toBuffer SHALL prepend `'0'` sections until there are 8 sections. WHEN instead the last section is `''`, THE ip.toBuffer SHALL append `'0'` sections until there are 8. WHEN instead there are fewer than 8 sections, THE ip.toBuffer SHALL replace the first `''` section with `9 - n` `'0'` sections, where `n` is the section count, or append `9 - n` `'0'` sections when there is no `''` section (`lib/ip.js:33-44`).
6. THE ip.toBuffer SHALL write each section as `word = parseInt(section, 16)`, high byte `(word >> 8) & 0xff` first and low byte `word & 0xff` second, at consecutive positions from `offset`, with an unparsable section (`NaN`) written as two zero bytes (`lib/ip.js:46-51`).
7. WHEN `ip` satisfies IPv6_Format and `buff` is falsy, THE ip.toBuffer SHALL write into `Buffer.alloc(offset + 16)` and return it.
8. WHEN `buff` is truthy, THE ip.toBuffer SHALL write into `buff` without checking its type or length, and SHALL return `buff` itself (Q18, Q19).
9. THE ip.toBuffer SHALL test IPv4_Format before IPv6_Format, so a string that satisfies both is treated as IPv4.
10. IF `ip` satisfies neither IPv4_Format nor IPv6_Format, THEN THE ip.toBuffer SHALL throw an `Error` with the message `Invalid ip address: ${ip}` (Q14).
11. WHEN `ip` is `'256.1.1.1'`, THE ip.toBuffer SHALL return `<Buffer 00 01 01 01>`; it performs no range check (Q4).
12. WHEN `ip` is `'01.02.03.04'`, THE ip.toBuffer SHALL return `<Buffer 01 02 03 04>`; leading zeros are decimal (Q5).
13. WHEN `ip` is `''`, THE ip.toBuffer SHALL return 16 zero bytes (Q6).
14. WHEN `ip` is `'1'`, THE ip.toBuffer SHALL return `<Buffer 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00>`; `'a'` gives `<Buffer 00 0a ...>` followed by 14 zero bytes (Q7).
15. WHEN `ip` is `'1::2::3'`, THE ip.toBuffer SHALL return `<Buffer 00 01 00 00 00 00 00 00 00 00 00 02 00 00 00 03>`; `':::'` gives 16 zero bytes (Q8).
16. WHEN `ip` is `'12345::'`, THE ip.toBuffer SHALL return `<Buffer 23 45 00 00 00 00 00 00 00 00 00 00 00 00 00 00>` (Q9).
17. WHEN `ip` is `'1:2:3:4:5:6:7:8:'`, THE ip.toBuffer SHALL return `<Buffer 00 01 00 02 00 03 00 04 00 05 00 06 00 07 00 08>`; `'1:2:3:4:5:6:7:8::'` gives the same bytes, and `'::1:2:3:4:5:6:7:8'` gives `<Buffer 00 00 00 00 00 01 00 02 00 03 00 04 00 05 00 06>` (Q10).
18. WHEN `ip` is `'1:2:3:4:5:6:7'`, THE ip.toBuffer SHALL return `<Buffer 00 01 00 02 00 03 00 04 00 05 00 06 00 07 00 00>`; `'1:2'` gives `<Buffer 00 01 00 02 00 ...>` with 12 zero bytes after, `'1:'` gives `1::`, and `':1'` gives `::1` (Q11).
19. WHEN `ip` is `'1.2.3.4:1.2.3.4'`, THE ip.toBuffer SHALL return `<Buffer 01 02 03 04 01 02 03 04 00 00 00 00 00 00 00 00>`, and WHEN `ip` is `'1:2:3:4:5:6:7:1.2.3.4'`, THE ip.toBuffer SHALL return `<Buffer 00 01 00 02 00 03 00 04 00 05 00 06 00 07 01 02>` (Q12).
20. IF `ip` is a non-string value that coerces to a string satisfying IPv4_Format or IPv6_Format (for example `1` or `['1.2.3.4']`), THEN THE ip.toBuffer SHALL throw a `TypeError` with the message `ip.split is not a function` (Q13).
21. WHEN `offset` is `-1` and `ip` is `'1.2.3.4'`, THE ip.toBuffer SHALL return `<Buffer 02 03 04>` (Q15).
22. WHEN `offset` is the string `'3'` and `ip` is `'1.2.3.4'`, THE ip.toBuffer SHALL return `<Buffer 00 00 00 01 02 03 04>` (Q16).
23. IF `offset` is `2147483648` and `ip` is `'1.2.3.4'`, THEN THE ip.toBuffer SHALL throw a `RangeError` with the message `The value of "size" is out of range. It must be >= 0 && <= 9007199254740991. Received -2147483644` (Node-version-dependent text) (Q17).
24. WHEN `buff` is `Buffer.alloc(2)` and `ip` is `'1.2.3.4'`, THE ip.toBuffer SHALL return that buffer holding `<Buffer 01 02>`; bytes beyond its length are dropped (Q18). WHEN `buff` is `Buffer.alloc(4)` and `ip` is `'::1'`, THE ip.toBuffer SHALL return `<Buffer 00 00 00 00>` (Q18).
25. WHEN `buff` is an array `[]` and `ip` is `'1.2.3.4'`, THE ip.toBuffer SHALL return that same array holding `[1, 2, 3, 4]` (Q19).
26. WHEN `ip` is `'1:2'` and `buff` is `Buffer.alloc(20, 0xaa)`, THE ip.toBuffer SHALL write 18 bytes, so bytes 16 and 17 become `00` and the result ends with `aa aa` (Q20). WHEN `offset` is `2` and `buff` is falsy, THE ip.toBuffer SHALL return a buffer of length 18 for `'::1'` and for `'1:2'`.
27. THE ip.toBuffer SHALL read `this.isV4Format`, `this.isV6Format` and `this.toBuffer` from its call receiver, so IF it is called without the module as receiver, THEN THE ip.toBuffer SHALL throw a `TypeError` with the message `this.isV4Format is not a function` (Q2). WHEN it is called with a receiver `{isV4Format: () => true}` and `ip` `'x'`, THE ip.toBuffer SHALL then call `'x'.split` and return `<Buffer 00 00 00 00>`.
28. THE ip.toBuffer SHALL return a result that does not depend on the host.

### Requirement 2: toString

**Signature:** `toString(buff: Buffer | ArrayLike<number>, offset?: number, length?: number): string | never[]`

**Accepted input types:** `buff` is expected to be a `Buffer` of 4 or 16 bytes from `offset`. Arrays, typed arrays, strings and array-like objects work when `length` is 4. `offset` is coerced with `~~offset`. `length` is used as given when truthy (the strict comparisons `=== 4` and `=== 16` apply, so `'4'` does not match), otherwise it is `buff.length - offset`.

**Return value:** For length 4, the dotted-decimal string of the four bytes. For length 16, the IPv6 text made of eight lowercase hex groups without zero padding, where the first run of two or more all-zero groups is replaced by `::`. For any other length, the empty array `[]` (not a string).

#### Acceptance Criteria

1. THE ip.toString SHALL compute `offset = ~~offset` and `length = length || (buff.length - offset)` (`lib/ip.js:62-63`).
2. WHEN `length` is `4`, THE ip.toString SHALL return the four values `buff[offset]` to `buff[offset + 3]` joined with `'.'` (`lib/ip.js:66-71`).
3. WHEN `length` is `16`, THE ip.toString SHALL join the eight values `buff.readUInt16BE(offset + 2 * k).toString(16)` with `':'` and then apply, in order, the replacement `/(^|:)0(:0)*:0(:|$)/` with `'$1::$3'` and the replacement `/:{3,4}/` with `'::'` (`lib/ip.js:72-79`).
4. WHEN the result of criterion 3 contains several runs of two or more zero groups, THE ip.toString SHALL compress only the first run, even when a later run is longer (Q28).
5. WHEN a zero group stands alone, THE ip.toString SHALL leave it as `0` (Q29).
6. WHEN `length` is neither `4` nor `16`, THE ip.toString SHALL return the empty array `[]` (Q21).
7. WHEN `buff` is `Buffer.from([127,0,0,1])`, THE ip.toString SHALL return `'127.0.0.1'`. WHEN `buff` is 16 zero bytes, THE ip.toString SHALL return `'::'`. WHEN `buff` is `ip.toBuffer('::ffff:127.0.0.1')`, THE ip.toString SHALL return `'::ffff:7f00:1'`.
8. WHEN `buff` is `Buffer.from([1,2,3,4])`, `offset` is `0` and `length` is `0`, THE ip.toString SHALL return `'1.2.3.4'`, because `0` is falsy (Q22).
9. WHEN `buff` is `Buffer.from([1,2,3,4])`, `offset` is `0` and `length` is the string `'4'`, THE ip.toString SHALL return `[]` (Q22).
10. WHEN `buff` is `Buffer.from([1,2,3,4])`, `offset` is `2` and `length` is `4`, THE ip.toString SHALL return `'3.4..'`, and WHEN `buff` is `Buffer.alloc(3)`, `offset` is `0` and `length` is `4`, THE ip.toString SHALL return `'0.0.0.'` (Q23).
11. IF `buff` is `Buffer.from([1,2,3,4])`, `offset` is `0` and `length` is `16`, THEN THE ip.toString SHALL throw a `RangeError` with the message `The value of "offset" is out of range. It must be >= 0 and <= 2. Received 4` (Node-version-dependent text) (Q24).
12. WHEN `buff` is the string `'abcd'`, THE ip.toString SHALL return `'a.b.c.d'`; WHEN `buff` is `[127,0,0,1]`, THE ip.toString SHALL return `'127.0.0.1'`; WHEN `buff` is `new Uint16Array([256,70000,3,4])`, THE ip.toString SHALL return `'256.4464.3.4'` (Q25).
13. IF `buff` is an array of 16 numbers (so `length` is 16), THEN THE ip.toString SHALL throw a `TypeError` with the message `buff.readUInt16BE is not a function` (Q26).
14. IF `buff` is `undefined`, THEN THE ip.toString SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'length')`; IF `buff` is `null`, THEN THE ip.toString SHALL throw a `TypeError` with the message `Cannot read properties of null (reading 'length')` (Q27).
15. WHEN `buff` is `Buffer.from([1,2,3,4,5,6])` and `offset` is `4`, THE ip.toString SHALL return `[]` (Q21).
16. THE ip.toString SHALL be callable without a receiver (it reads no `this`): `const f = ip.toString; f(Buffer.from([1,2,3,4]))` returns `'1.2.3.4'`.
17. WHERE the module object is converted to a string (`String(ip)` or a template literal), THE ip.toString SHALL be called with no arguments and SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'length')` (Q1).

### Requirement 3: isV4Format

**Signature:** `isV4Format(ip: unknown): boolean`

**Accepted input types:** Any value that can be coerced to a string. Strings are tested as they are. `undefined`, `null`, numbers, booleans and objects are tested through their string form.

**Return value:** `true` when the string form matches `/^(\d{1,3}\.){3,3}\d{1,3}$/`, otherwise `false`.

#### Acceptance Criteria

1. THE ip.isV4Format SHALL return `/^(\d{1,3}\.){3,3}\d{1,3}$/.test(ip)` (`lib/ip.js:85,88-90`).
2. WHEN `ip` is `'1.2.3.4'`, THE ip.isV4Format SHALL return `true`.
3. WHEN `ip` is `'256.256.256.256'` or `'999.999.999.999'` or `'01.02.03.04'`, THE ip.isV4Format SHALL return `true` (Q30).
4. WHEN `ip` is `'1.2.3'`, `'1.2.3.4.5'`, `'127.1'`, `''`, `' 1.2.3.4'`, `'1.2.3.4\n'`, `'\n1.2.3.4'` or `'1.2.3.4a'`, THE ip.isV4Format SHALL return `false`.
5. WHEN `ip` is `undefined`, `null`, `1234`, `1.5`, `true`, `{}` or `[]`, THE ip.isV4Format SHALL return `false`.
6. WHEN `ip` is `['1.2.3.4']` or an object whose `toString()` returns `'1.2.3.4'`, THE ip.isV4Format SHALL return `true` (Q31).
7. IF `ip` is a `Symbol`, THEN THE ip.isV4Format SHALL throw a `TypeError` with the message `Cannot convert a Symbol value to a string`; IF `ip` is `Object.create(null)`, THEN THE ip.isV4Format SHALL throw a `TypeError` with the message `Cannot convert object to primitive value` (Q32).
8. WHEN called with no argument, THE ip.isV4Format SHALL return `false`.

### Requirement 4: isV6Format

**Signature:** `isV6Format(ip: unknown): boolean`

**Accepted input types:** Any value that can be coerced to a string, as for `isV4Format`.

**Return value:** `true` when the string form matches the IPv6_Format regular expression, otherwise `false`. The test is far looser than a real IPv6 syntax check.

#### Acceptance Criteria

1. THE ip.isV6Format SHALL return `/^(::)?(((\d{1,3}\.){3}(\d{1,3}){1})?([0-9a-f]){0,4}:{0,2}){1,8}(::)?$/i.test(ip)` (`lib/ip.js:86,92-94`).
2. WHEN `ip` is `'::1'`, `'::'`, `'fe80::1'`, `'1:2:3:4:5:6:7:8'`, `'ABCD'` or `'::ffff:1.2.3.4'`, THE ip.isV6Format SHALL return `true`.
3. WHEN `ip` is `''`, `':'`, `':::'`, `'::::'`, `'1'`, `'a'`, `'abc'` or `'12345'`, THE ip.isV6Format SHALL return `true` (Q33).
4. WHEN `ip` is `'1.2.3.4'`, `'999.999.999.999'`, `'256.256.256.256'`, `'012.1.2.3'` or `'01200034567'`, THE ip.isV6Format SHALL return `true` (Q34).
5. WHEN `ip` is `'1::2::3'`, `'1:2:3'`, `'1.2.3.4:1'` or `':1.2.3.4'`, THE ip.isV6Format SHALL return `true` (Q35).
6. WHEN `ip` is `1234`, `1`, `12`, `[]`, `['::1']` or `1n`, THE ip.isV6Format SHALL return `true` (Q36).
7. WHEN `ip` is `'g'`, `'x'`, `'zzzz'`, `'localhost'`, `'1:2:3:4:5:6:7:8:9'`, `'1.2.3.4.5'`, `'1.2.3'`, `'127.1'`, `'0x7f.1'`, `'0x7f'`, `' ::1'`, `'::1 '`, `'::1\n'`, `undefined`, `null`, `true`, `{}`, `NaN`, `Infinity` or `-1`, THE ip.isV6Format SHALL return `false`.
8. IF `ip` is a `Symbol`, THEN THE ip.isV6Format SHALL throw a `TypeError` with the message `Cannot convert a Symbol value to a string`.
9. WHEN called with no argument, THE ip.isV6Format SHALL return `false`.

### Requirement 5: fromPrefixLen

**Signature:** `fromPrefixLen(prefixlen: number, family?: 4 | 6 | 'ipv4' | 'ipv6' | string): string`

**Accepted input types:** `prefixlen` is used in the comparisons `prefixlen > 32` and `prefixlen < 8` and in the subtraction `prefixlen -= bits`, so numbers, numeric strings, `null`, `undefined`, `NaN` and fractions all produce a result. `family` goes through Family_Name: `4`, `6`, any string (case-insensitive) or a falsy value. A non-string, non-4, non-6 truthy value throws.

**Return value:** A string: the netmask as dotted decimal (IPv4) or as IPv6 text (via `ip.toString`).

#### Acceptance Criteria

1. WHEN `prefixlen > 32`, THE ip.fromPrefixLen SHALL set the family to `'ipv6'` regardless of `family` (`lib/ip.js:107-108`); otherwise THE ip.fromPrefixLen SHALL set the family to Family_Name(`family`) (`lib/ip.js:110`).
2. WHEN the family is `'ipv6'`, THE ip.fromPrefixLen SHALL build a 16-byte mask; otherwise THE ip.fromPrefixLen SHALL build a 4-byte mask (`lib/ip.js:113-117`).
3. THE ip.fromPrefixLen SHALL, for each byte index `i`, take `bits = prefixlen < 8 ? prefixlen : 8`, decrease `prefixlen` by `bits`, and store `~(0xff >> bits) & 0xff` in byte `i` (`lib/ip.js:119-127`).
4. THE ip.fromPrefixLen SHALL return `ip.toString(buff)` of the resulting buffer (`lib/ip.js:129`).
5. WHEN `prefixlen` is `0`, `1`, `8`, `16`, `24`, `31` or `32` and `family` is `undefined`, THE ip.fromPrefixLen SHALL return `'0.0.0.0'`, `'128.0.0.0'`, `'255.0.0.0'`, `'255.255.0.0'`, `'255.255.255.0'`, `'255.255.255.254'` or `'255.255.255.255'` respectively.
6. WHEN `prefixlen` is `33` or `64` or `128` and `family` is `undefined`, THE ip.fromPrefixLen SHALL return `'ffff:ffff:8000::'`, `'ffff:ffff:ffff:ffff::'` or `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'` respectively.
7. WHEN `prefixlen` is `0`, `24` or `100` and `family` is `'ipv6'`, THE ip.fromPrefixLen SHALL return `'::'`, `'ffff:ff00::'` or `'ffff:ffff:ffff:ffff:ffff:ffff:f000:0'` respectively. WHEN `family` is `6`, `'IPV6'` or `'IPv6'`, THE ip.fromPrefixLen SHALL behave as for `'ipv6'`.
8. WHEN `prefixlen` is `33` and `family` is `'ipv4'`, THE ip.fromPrefixLen SHALL return `'ffff:ffff:8000::'` (Q37).
9. WHEN `prefixlen` is `129` or `200`, THE ip.fromPrefixLen SHALL return `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'`; WHEN `prefixlen` is `-1` or `-100`, THE ip.fromPrefixLen SHALL return `'255.0.0.0'` (Q38).
10. WHEN `prefixlen` is `'abc'`, `undefined` or `NaN`, THE ip.fromPrefixLen SHALL return `'255.255.255.255'`; WHEN `prefixlen` is `null`, THE ip.fromPrefixLen SHALL return `'0.0.0.0'`; WHEN `prefixlen` is `'24'`, THE ip.fromPrefixLen SHALL return `'255.255.255.0'` (Q39).
11. WHEN `prefixlen` is `1.5`, `7.5` or `32.5`, THE ip.fromPrefixLen SHALL return `'128.0.0.0'`, `'254.0.0.0'` or `'ffff:ffff::'` respectively (Q40).
12. WHEN `family` is `'foo'`, `''`, `null`, `0` or `'ipv4'` and `prefixlen` is `24`, THE ip.fromPrefixLen SHALL return `'255.255.255.0'` (Q41).
13. IF `family` is `5`, `true`, `{}`, `['ipv6']` or `5n` and `prefixlen` is `24`, THEN THE ip.fromPrefixLen SHALL throw a `TypeError` with the message `family.toLowerCase is not a function` (Q42). WHEN `prefixlen` is `33`, THE ip.fromPrefixLen SHALL NOT evaluate `family` and SHALL return `'ffff:ffff:8000::'` for `family` `5` or `{}`.
14. WHEN called with no arguments, THE ip.fromPrefixLen SHALL return `'255.255.255.255'`.

### Requirement 6: mask

**Signature:** `mask(addr: string, mask: string): string`

**Accepted input types:** Both arguments are passed to `ip.toBuffer`, so each must be a string that satisfies IPv4_Format or IPv6_Format (see Requirement 1 for the strings that are accepted).

**Return value:** The masked address as a string from `ip.toString`: dotted decimal when both inputs are IPv4, IPv6 text otherwise.

#### Acceptance Criteria

1. THE ip.mask SHALL convert `addr` and `mask` with `ip.toBuffer` and allocate a zeroed result buffer of `Math.max(addr.length, mask.length)` bytes (`lib/ip.js:133-136`).
2. WHEN both buffers have the same length, THE ip.mask SHALL set `result[i] = addr[i] & mask[i]` for every index (`lib/ip.js:140-143`).
3. WHEN the buffers differ in length and `mask` has 4 bytes, THE ip.mask SHALL set `result[i] = addr[addr.length - 4 + i] & mask[i]` for `i` from 0 to 3, so the masked low four bytes of the IPv6 address are placed at the start of the result (`lib/ip.js:144-149`).
4. WHEN the buffers differ in length and `mask` has 16 bytes (so `addr` has 4), THE ip.mask SHALL set bytes 10 and 11 of the result to `0xff`, set `result[i + 12] = addr[i] & mask[i + 12]` for `i` from 0 to 3, and leave the other bytes at zero (`lib/ip.js:150-162`).
5. THE ip.mask SHALL return `ip.toString(result)` (`lib/ip.js:168`).
6. WHEN `addr` is `'192.168.1.134'` and `mask` is `'255.255.255.0'`, THE ip.mask SHALL return `'192.168.1.0'`. WHEN both are `'255.255.255.255'`, THE ip.mask SHALL return `'255.255.255.255'`. WHEN `addr` is `'1.2.3.4'` and `mask` is `'0.0.0.0'`, THE ip.mask SHALL return `'0.0.0.0'`.
7. WHEN `addr` is `'192.168.1.134'` and `mask` is `'::ffff:ff00'`, THE ip.mask SHALL return `'::ffff:c0a8:100'`; the same result occurs for `mask` `'::ffff:ffff:ff00'` (Q43).
8. WHEN `addr` is `'1.2.3.4'` and `mask` is `'::'`, `'ffff::'` or `'abc'`, THE ip.mask SHALL return `'::ffff:0:0'`; WHEN `mask` is `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'`, THE ip.mask SHALL return `'::ffff:102:304'`; WHEN `mask` is `'::ffff:255.255.0.0'`, THE ip.mask SHALL return `'::ffff:102:0'` (Q43).
9. WHEN `addr` is `'::1'` and `mask` is `'0.0.0.1'`, THE ip.mask SHALL return `'0:1::'`; WHEN `addr` is `'fe80::1234:5678'` and `mask` is `'255.255.0.0'`, THE ip.mask SHALL return `'1234::'` (Q44).
10. WHEN `addr` is `'abc'` and `mask` is `'255.255.255.0'`, THE ip.mask SHALL return `'::'` (Q45).
11. WHEN `addr` is `'2001:db8:85a3::8a2e:370:7334'` and `mask` is `'ffff:ffff:ffff:ffff::'`, THE ip.mask SHALL return `'2001:db8:85a3::'`; WHEN `mask` is `'::ffff:ffff'`, THE ip.mask SHALL return `'::370:7334'`.
12. IF `addr` or `mask` is `undefined` or `null` or a string that satisfies neither format, THEN THE ip.mask SHALL throw an `Error` with the message `Invalid ip address: <value as string>` from `ip.toBuffer` (for example `Invalid ip address: undefined`).
13. IF `addr` or `mask` is a number (for example `ip.mask(1, 2)`), THEN THE ip.mask SHALL throw a `TypeError` with the message `ip.split is not a function` (Q46).
14. THE ip.mask SHALL be callable without a receiver: `const f = ip.mask; f('1.2.3.4','255.0.0.0')` returns `'1.0.0.0'`.

### Requirement 7: cidr

**Signature:** `cidr(cidrString: string): string`

**Accepted input types:** An object with a `split(sep)` method that returns an array; in practice a string of the form `<address>/<prefix>`. Non-strings without `split` throw.

**Return value:** The network address string from `ip.mask(address, ip.fromPrefixLen(parseInt(prefix, 10)))`.

#### Acceptance Criteria

1. THE ip.cidr SHALL split `cidrString` on `'/'`, take the first part as `addr`, and IF there are not exactly two parts, THEN THE ip.cidr SHALL throw an `Error` with the message `invalid CIDR subnet: ${addr}` (`lib/ip.js:172-177`).
2. THE ip.cidr SHALL compute `mask = ip.fromPrefixLen(parseInt(cidrParts[1], 10))` with no family argument, and SHALL return `ip.mask(addr, mask)` (`lib/ip.js:179-181`).
3. WHEN `cidrString` is `'192.168.1.134/26'`, `'192.168.1.134/0'` or `'192.168.1.134/32'`, THE ip.cidr SHALL return `'192.168.1.128'`, `'0.0.0.0'` or `'192.168.1.134'` respectively.
4. WHEN `cidrString` is `'192.168.1.134/33'`, THE ip.cidr SHALL return `'::ffff:0:0'`; WHEN it is `'1.2.3.4/129'` or `'1.2.3.4/200'`, THE ip.cidr SHALL return `'::ffff:102:304'`; WHEN it is `'1.2.3.4/064'`, THE ip.cidr SHALL return `'::ffff:0:0'` (Q47).
5. WHEN `cidrString` is `'1.2.3.4/24abc'`, `'1.2.3.4/ 24'`, `'1.2.3.4/24.9'` or `'1.2.3.4/+24'`, THE ip.cidr SHALL return `'1.2.3.0'` (Q48).
6. WHEN `cidrString` is `'1.2.3.4/0x10'` or `'1.2.3.4/1e1'`, THE ip.cidr SHALL return `'0.0.0.0'` (Q49).
7. WHEN `cidrString` is `'192.168.1.134/abc'` or `'192.168.1.134/'`, THE ip.cidr SHALL return `'192.168.1.134'` (Q50).
8. WHEN `cidrString` is `'192.168.1.134/-1'`, THE ip.cidr SHALL return `'192.0.0.0'` (Q51).
9. IF `cidrString` is `'192.168.1.134'`, THEN THE ip.cidr SHALL throw an `Error` with the message `invalid CIDR subnet: 192.168.1.134`; IF it is `'192.168.1.134/24/8'`, THEN THE ip.cidr SHALL throw an `Error` with the message `invalid CIDR subnet: 192.168.1.134`; IF it is `''`, THEN THE ip.cidr SHALL throw an `Error` with the message `invalid CIDR subnet: ` (Q52).
10. WHEN `cidrString` is `'::1/128'`, `'::1/64'`, `'::1/24'`, `'fe80::1/10'` or `'::/0'`, THE ip.cidr SHALL return `'::1'`, `'::'`, `'::'`, `'::'` or `'::'` respectively; WHEN it is `'2001:db8::1/32'`, THE ip.cidr SHALL return `'0:1::'`; WHEN it is `'2001:db8::1/64'`, THE ip.cidr SHALL return `'2001:db8::'`; WHEN it is `'::ffff:1.2.3.4/120'`, THE ip.cidr SHALL return `'::ffff:102:300'` (Q53).
11. WHEN `cidrString` is `'/24'`, THE ip.cidr SHALL return `'::'`; WHEN it is `'abc/24'`, THE ip.cidr SHALL return `'::'` (Q54).
12. IF `cidrString` is `undefined`, THEN THE ip.cidr SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'split')`; IF it is `null`, THEN THE ip.cidr SHALL throw a `TypeError` with the message `Cannot read properties of null (reading 'split')`; IF it is a number or an array, THEN THE ip.cidr SHALL throw a `TypeError` with the message `cidrString.split is not a function` (Q55).
13. WHEN `cidrString` is an object `{split(){return ['1.2.3.4','24']}}`, THE ip.cidr SHALL return `'1.2.3.0'` (Q56).
14. WHEN the address part is not a valid address (for example `'1.2.3.4.5/24'`), THE ip.cidr SHALL throw the `Error` from `ip.toBuffer` with the message `Invalid ip address: 1.2.3.4.5`.
15. THE ip.cidr SHALL be callable without a receiver.

### Requirement 8: subnet

**Signature:** `subnet(addr: string, mask: string): Subnet_Object`

**Accepted input types:** `addr` and `mask` are strings accepted by `ip.toBuffer` (Requirement 1). They are not otherwise validated.

**Return value:** A Subnet_Object with `networkAddress`, `firstAddress`, `lastAddress`, `broadcastAddress` (dotted-decimal strings), `subnetMask` (the `mask` argument as given), `subnetMaskLength`, `numHosts`, `length` (numbers) and the method `contains(other: string): boolean` (name `'contains'`, one parameter).

#### Acceptance Criteria

1. THE ip.subnet SHALL compute `networkAddress = ip.toLong(ip.mask(addr, mask))` (`lib/ip.js:185`).
2. THE ip.subnet SHALL compute `subnetMaskLength` from `ip.toBuffer(mask)` by adding 8 for each byte equal to `0xff`, and for every other byte by counting the iterations of `octet = (octet << 1) & 0xff` until `octet` is `0` (`lib/ip.js:188-201`).
3. THE ip.subnet SHALL compute `numberOfAddresses = 2 ** (32 - subnetMaskLength)` (`lib/ip.js:203`).
4. THE ip.subnet SHALL return an object with these properties in this order: `networkAddress: ip.fromLong(networkAddress)`; `firstAddress`: `ip.fromLong(networkAddress)` when `numberOfAddresses <= 2`, else `ip.fromLong(networkAddress + 1)`; `lastAddress`: `ip.fromLong(networkAddress + numberOfAddresses - 1)` when `numberOfAddresses <= 2`, else `ip.fromLong(networkAddress + numberOfAddresses - 2)`; `broadcastAddress: ip.fromLong(networkAddress + numberOfAddresses - 1)`; `subnetMask: mask`; `subnetMaskLength`; `numHosts`: `numberOfAddresses` when `numberOfAddresses <= 2`, else `numberOfAddresses - 2`; `length: numberOfAddresses`; `contains` (`lib/ip.js:205-222`).
5. WHEN `addr` is `'192.168.1.134'` and `mask` is `'255.255.255.192'`, THE ip.subnet SHALL return `{networkAddress:'192.168.1.128', firstAddress:'192.168.1.129', lastAddress:'192.168.1.190', broadcastAddress:'192.168.1.191', subnetMask:'255.255.255.192', subnetMaskLength:26, numHosts:62, length:64, contains: [Function]}`.
6. WHEN `mask` is `'255.255.255.255'` and `addr` is `'192.168.1.134'`, THE ip.subnet SHALL return network, first, last and broadcast address `'192.168.1.134'`, `subnetMaskLength` 32, `numHosts` 1 and `length` 1.
7. WHEN `mask` is `'255.255.255.254'` and `addr` is `'192.168.1.134'`, THE ip.subnet SHALL return network and first address `'192.168.1.134'`, last and broadcast address `'192.168.1.135'`, `subnetMaskLength` 31, `numHosts` 2 and `length` 2.
8. WHEN `mask` is `'255.255.255.252'` and `addr` is `'192.168.1.134'`, THE ip.subnet SHALL return `networkAddress` `'192.168.1.132'`, `firstAddress` `'192.168.1.133'`, `lastAddress` `'192.168.1.134'`, `broadcastAddress` `'192.168.1.135'`, `numHosts` 2 and `length` 4.
9. WHEN `mask` is `'0.0.0.0'` and `addr` is `'192.168.1.134'`, THE ip.subnet SHALL return `networkAddress` `'0.0.0.0'`, `firstAddress` `'0.0.0.1'`, `lastAddress` `'255.255.255.254'`, `broadcastAddress` `'255.255.255.255'`, `subnetMaskLength` 0, `numHosts` 4294967294 and `length` 4294967296.
10. WHEN `mask` is `'255.0.255.0'` and `addr` is `'192.168.1.134'`, THE ip.subnet SHALL return `networkAddress` `'192.0.1.0'`, `firstAddress` `'192.0.1.1'`, `lastAddress` `'192.1.0.254'`, `broadcastAddress` `'192.1.0.255'`, `subnetMaskLength` 16, `numHosts` 65534 and `length` 65536 (Q57).
11. WHEN `mask` is `'255.255.255.1'` and `addr` is `'192.168.1.134'`, THE ip.subnet SHALL return `networkAddress`, `firstAddress`, `lastAddress` and `broadcastAddress` all `'192.168.1.0'`, `subnetMaskLength` 32, `numHosts` 1 and `length` 1 (Q58).
12. WHEN `mask` is `'0.0.0.255'` and `addr` is `'192.168.1.134'`, THE ip.subnet SHALL return `networkAddress` `'0.0.0.134'`, `firstAddress` `'0.0.0.135'`, `lastAddress` `'1.0.0.132'`, `broadcastAddress` `'1.0.0.133'`, `subnetMaskLength` 8, `numHosts` 16777214 and `length` 16777216 (Q59).
13. WHEN `addr` is `'2001:db8::1'` and `mask` is `'ffff:ffff:ffff:ffff::'`, THE ip.subnet SHALL return `networkAddress` `'0.0.7.209'`, `firstAddress` `'0.0.7.209'`, `lastAddress` `'0.0.7.208'`, `broadcastAddress` `'0.0.7.208'`, `subnetMaskLength` 64, `numHosts` `2.3283064365386963e-10` and `length` `2.3283064365386963e-10`; WHEN `mask` is `'ffff:ffff::'`, THE ip.subnet SHALL return the single address `'0.0.7.209'` with `subnetMaskLength` 32, `numHosts` 1 and `length` 1 (Q60).
14. WHEN `addr` is `'192.168.1.134'` and `mask` is `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ff00'`, THE ip.subnet SHALL return `networkAddress` `'0.0.0.0'`, `firstAddress` `'0.0.0.0'`, `lastAddress` `'255.255.255.255'`, `broadcastAddress` `'255.255.255.255'`, `subnetMaskLength` 120, and `numHosts` and `length` `3.2311742677852644e-27` (Q60).
15. WHEN `addr` is `'1.2.3.4'` and `mask` is `'abc'`, THE ip.subnet SHALL return `networkAddress` `'0.0.0.0'`, `firstAddress` `'0.0.0.1'`, `lastAddress` `'0.7.255.254'`, `broadcastAddress` `'0.7.255.255'`, `subnetMask` `'abc'`, `subnetMaskLength` 13, `numHosts` 524286 and `length` 524288 (Q61).
16. WHEN `addr` is `'255.255.255.255'` and `mask` is `'255.255.255.254'`, THE ip.subnet SHALL return `networkAddress` `'255.255.255.254'`, `lastAddress` and `broadcastAddress` `'255.255.255.255'`, `numHosts` 2.
17. THE ip.subnet SHALL return `contains(other)` as the function `(other) => networkAddress === ip.toLong(ip.mask(other, mask))`, where `networkAddress` is the integer of criterion 1 (`lib/ip.js:219-221`).
18. WHEN `contains` is called with `'192.168.1.130'` on the subnet of criterion 5, THE contains function SHALL return `true`; with `'192.168.1.200'`, it SHALL return `false`.
19. WHEN `contains` is called with `'abc'` or `'::1'`, THE contains function SHALL return `false` (Q62).
20. IF `contains` is called with no argument, THEN THE contains function SHALL throw an `Error` with the message `Invalid ip address: undefined` (Q63).
21. WHEN `contains` is called with `'::ffff:192.168.1.130'` on the subnet of criterion 5, THE contains function SHALL return `false` (Q64).
22. IF `mask` is missing, THEN THE ip.subnet SHALL throw an `Error` with the message `Invalid ip address: undefined`.
23. IF `mask` is a number (for example `4294901760`), THEN THE ip.subnet SHALL throw a `TypeError` with the message `ip.split is not a function` (Q65).
24. THE ip.subnet SHALL return `numHosts`, `length` and `subnetMaskLength` as JavaScript numbers (`typeof` is `'number'`).
25. THE ip.subnet SHALL be callable without a receiver.

### Requirement 9: cidrSubnet

**Signature:** `cidrSubnet(cidrString: string): Subnet_Object`

**Accepted input types:** As for `ip.cidr`: a value with a `split` method, in practice `<address>/<prefix>`.

**Return value:** The Subnet_Object of `ip.subnet(addr, ip.fromPrefixLen(parseInt(prefix, 10)))`.

#### Acceptance Criteria

1. THE ip.cidrSubnet SHALL split `cidrString` on `'/'` and IF there are not exactly two parts, THEN THE ip.cidrSubnet SHALL throw an `Error` with the message `invalid CIDR subnet: ${addr}`, where `addr` is the first part (`lib/ip.js:226-231`).
2. THE ip.cidrSubnet SHALL compute `mask = ip.fromPrefixLen(parseInt(cidrParts[1], 10))` with no family argument and SHALL return `ip.subnet(addr, mask)` (`lib/ip.js:233-235`).
3. WHEN `cidrString` is `'192.168.1.134/26'`, THE ip.cidrSubnet SHALL return the Subnet_Object of Requirement 8 criterion 5.
4. WHEN `cidrString` is `'192.168.1.134/32'`, `'192.168.1.134/31'` or `'192.168.1.134/0'`, THE ip.cidrSubnet SHALL return the Subnet_Objects of Requirement 8 criteria 6, 7 and 9 respectively, with `subnetMask` `'255.255.255.255'`, `'255.255.255.254'` and `'0.0.0.0'`.
5. WHEN `cidrString` is `'192.168.1.134/33'`, THE ip.cidrSubnet SHALL return `networkAddress`, `firstAddress`, `lastAddress` and `broadcastAddress` all `'0.0.0.0'`, `subnetMask` `'ffff:ffff:8000::'`, `subnetMaskLength` 33, and `numHosts` and `length` `0.5` (Q66).
6. WHEN `cidrString` is `'::1/128'`, THE ip.cidrSubnet SHALL return `networkAddress` `'0.0.0.0'`, `firstAddress` `'0.0.0.0'`, `lastAddress` `'255.255.255.255'`, `broadcastAddress` `'255.255.255.255'`, `subnetMask` `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'`, `subnetMaskLength` 128, and `numHosts` and `length` `1.262177448353619e-29` (Q67).
7. WHEN `cidrString` is `'::1/64'`, THE ip.cidrSubnet SHALL return `networkAddress` `'0.0.0.0'`, `subnetMask` `'ffff:ffff:ffff:ffff::'`, `subnetMaskLength` 64 and `numHosts` `2.3283064365386963e-10`; WHEN it is `'2001:db8::1/64'`, THE ip.cidrSubnet SHALL return `networkAddress` `'0.0.7.209'`, `lastAddress` `'0.0.7.208'`.
8. WHEN `cidrString` is `'192.168.1.134/-1'`, THE ip.cidrSubnet SHALL return `networkAddress` `'192.0.0.0'`, `subnetMask` `'255.0.0.0'`, `subnetMaskLength` 8 and `numHosts` 16777214.
9. WHEN `cidrString` is `'192.168.1.134/a'` or `'1.2.3.4/'`, THE ip.cidrSubnet SHALL return the single-address subnet with `subnetMask` `'255.255.255.255'`, `subnetMaskLength` 32, `numHosts` 1 and `length` 1 (Q68).
10. IF `cidrString` is `'192.168.1.134'`, `'1.2.3.4/24/1'` or `''`, THEN THE ip.cidrSubnet SHALL throw an `Error` with the message `invalid CIDR subnet: 192.168.1.134`, `invalid CIDR subnet: 1.2.3.4` or `invalid CIDR subnet: ` respectively.
11. IF `cidrString` is `undefined`, THEN THE ip.cidrSubnet SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'split')`; IF it is `1`, THEN THE ip.cidrSubnet SHALL throw a `TypeError` with the message `cidrString.split is not a function`.
12. WHEN `cidrString` is `'1.2.3.4/24'`, THE returned `contains('1.2.3.99')` SHALL return `true` and `contains('1.2.4.99')` SHALL return `false`.
13. THE ip.cidrSubnet SHALL be callable without a receiver.

### Requirement 10: not

**Signature:** `not(addr: string): string`

**Accepted input types:** A string accepted by `ip.toBuffer`.

**Return value:** The bitwise complement of the address bytes as a string from `ip.toString`.

#### Acceptance Criteria

1. THE ip.not SHALL convert `addr` with `ip.toBuffer`, replace every byte `b` with `0xff ^ b`, and return `ip.toString(buff)` (`lib/ip.js:238-244`).
2. WHEN `addr` is `'255.255.255.0'`, `'0.0.0.0'` or `'1.2.3.4'`, THE ip.not SHALL return `'0.0.0.255'`, `'255.255.255.255'` or `'254.253.252.251'` respectively.
3. WHEN `addr` is `'::1'`, `'::'` or `'::ffff:1.2.3.4'`, THE ip.not SHALL return `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:fffe'`, `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'` or `'ffff:ffff:ffff:ffff:ffff:0:fefd:fcfb'` respectively.
4. WHEN `addr` is `'fe80::1'`, THE ip.not SHALL return `'17f:ffff:ffff:ffff:ffff:ffff:ffff:fffe'` (Q69).
5. WHEN `addr` is `''`, THE ip.not SHALL return `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'`; WHEN `addr` is `'abc'`, THE ip.not SHALL return `'f543:ffff:ffff:ffff:ffff:ffff:ffff:ffff'` (Q69).
6. IF `addr` is `undefined` or `null` or a string that satisfies neither format, THEN THE ip.not SHALL throw an `Error` with the message `Invalid ip address: undefined` or `Invalid ip address: null` or `Invalid ip address: <addr>`.
7. IF `addr` is a number such as `1`, THEN THE ip.not SHALL throw a `TypeError` with the message `ip.split is not a function` (Q70).
8. THE ip.not SHALL be callable without a receiver.

### Requirement 11: or

**Signature:** `or(a: string, b: string): string`

**Accepted input types:** Strings accepted by `ip.toBuffer`.

**Return value:** The bitwise OR of the two addresses as a string from `ip.toString`. For different families the IPv4 bytes are ORed into the last four bytes of the IPv6 buffer.

#### Acceptance Criteria

1. THE ip.or SHALL convert `a` and `b` with `ip.toBuffer` (`lib/ip.js:247-248`).
2. WHEN both buffers have the same length, THE ip.or SHALL OR `b` into `a` byte by byte and return `ip.toString(a)` (`lib/ip.js:251-256`).
3. WHEN the buffers differ in length, THE ip.or SHALL OR the shorter buffer into the last `shorter.length` bytes of the longer buffer and return `ip.toString` of the longer buffer, whichever argument position it came from (`lib/ip.js:259-271`).
4. WHEN `a` is `'1.1.1.1'` and `b` is `'2.2.2.2'`, THE ip.or SHALL return `'3.3.3.3'`; WHEN `b` is `'0.0.0.255'`, THE ip.or SHALL return `'1.1.1.255'`; WHEN both are `'1.2.3.4'`, THE ip.or SHALL return `'1.2.3.4'`.
5. WHEN `a` is `'::1'` and `b` is `'::2'`, THE ip.or SHALL return `'::3'`.
6. WHEN `a` is `'::1'` and `b` is `'0.0.0.2'`, or `a` is `'0.0.0.2'` and `b` is `'::1'`, THE ip.or SHALL return `'::3'`; WHEN `a` is `'fe80::1'` and `b` is `'0.0.0.255'`, THE ip.or SHALL return `'fe80::ff'`.
7. WHEN `a` is `'1.2.3.4'` and `b` is `'::'`, THE ip.or SHALL return `'::102:304'` (Q71).
8. WHEN `a` is `'abc'` and `b` is `'1.2.3.4'`, or `a` is `'1.2.3.4'` and `b` is `'abc'`, THE ip.or SHALL return `'abc::102:304'` (Q71).
9. WHEN `a` is `'::ffff:0.0.0.0'` and `b` is `'1.2.3.4'`, THE ip.or SHALL return `'::ffff:102:304'`.
10. IF either argument is `undefined` or satisfies neither format, THEN THE ip.or SHALL throw an `Error` with the message `Invalid ip address: <value as string>` (for example `Invalid ip address: undefined`).
11. THE ip.or SHALL NOT modify its string arguments.
12. THE ip.or SHALL be callable without a receiver.

### Requirement 12: isEqual

**Signature:** `isEqual(a: string, b: string): boolean`

**Accepted input types:** Strings accepted by `ip.toBuffer`.

**Return value:** `true` when the two addresses have the same bytes, or when one is IPv4 and the other is an IPv6 address whose first 10 bytes are zero, whose bytes 10 and 11 are both `0x00` or both `0xff`, and whose last four bytes equal the IPv4 bytes.

#### Acceptance Criteria

1. THE ip.isEqual SHALL convert `a` and `b` with `ip.toBuffer` (`lib/ip.js:275-276`).
2. WHEN both buffers have the same length, THE ip.isEqual SHALL return `true` if every byte is equal, otherwise `false` (`lib/ip.js:279-284`).
3. WHEN the buffers differ in length, THE ip.isEqual SHALL treat the 4-byte buffer as the IPv4 side, SHALL return `false` if any of the first 10 bytes of the IPv6 side is non-zero, SHALL read the 16-bit word at bytes 10 and 11 of the IPv6 side and return `false` unless it is `0` or `0xffff`, and SHALL then return `false` if any of the four IPv4 bytes differs from bytes 12 to 15 of the IPv6 side, otherwise `true` (`lib/ip.js:287-305`).
4. WHEN `a` and `b` are `'127.0.0.1'` and `'127.0.0.1'`, THE ip.isEqual SHALL return `true`; WHEN `b` is `'127.0.0.2'`, THE ip.isEqual SHALL return `false`.
5. WHEN `a` is `'127.0.0.1'` and `b` is `'::7f00:1'`, `'::ffff:7f00:1'` or `'::ffff:127.0.0.1'`, THE ip.isEqual SHALL return `true`, and the same for swapped arguments (Q72).
6. WHEN `a` is `'127.0.0.1'` and `b` is `'::1:7f00:1'` or `'0:0:0:0:0:1:7f00:1'`, THE ip.isEqual SHALL return `false`.
7. WHEN `a` is `'0.0.0.0'` and `b` is `'::'` or `'::ffff:0:0'`, THE ip.isEqual SHALL return `true` (Q72).
8. WHEN `a` is `'::1'` and `b` is `'0:0:0:0:0:0:0:1'` or `'000:0:0000::01'`, THE ip.isEqual SHALL return `true` (Q74). WHEN `a` is `'fe80::1'` and `b` is `'FE80::1'`, THE ip.isEqual SHALL return `true`. WHEN `a` is `'::'` and `b` is `'::0'`, THE ip.isEqual SHALL return `true`.
9. WHEN `a` is `'1.2.3.4'` and `b` is `'abc'`, or `a` is `'abc'` and `b` is `'1.2.3.4'`, THE ip.isEqual SHALL return `false` without throwing (Q73).
10. WHEN `a` is `'1.2.3.4'` and `b` is `'::ffff:0102:0304'` or `'0:0:0:0:0:ffff:0102:0304'`, THE ip.isEqual SHALL return `true`.
11. IF an argument is missing or satisfies neither format, THEN THE ip.isEqual SHALL throw an `Error` with the message `Invalid ip address: <value as string>` (for example `Invalid ip address: undefined`).
12. THE ip.isEqual SHALL be callable without a receiver.

### Requirement 13: isPrivate

**Signature:** `isPrivate(addr: string | number): boolean`

**Accepted input types:** Strings in any of the forms accepted by `ip.isLoopback`, `ip.isV6Format`, `ip.normalizeToLong` and the regular expressions below. Numbers and numeric strings without dot or colon are accepted by the loopback check (Q84) but only strings reach the second stage without throwing (see criteria 3, 9 and 10).

**Return value:** `true` when `ip.isLoopback(addr)` is `true`, or when `addr` matches one of the private patterns below; otherwise `false`.

#### Acceptance Criteria

1. THE ip.isPrivate SHALL first return `true` when `ip.isLoopback(addr)` returns `true` (`lib/ip.js:310-312`).
2. WHEN `ip.isLoopback(addr)` is `false` and `ip.isV6Format(addr)` is `true`, THE ip.isPrivate SHALL skip normalization and test `addr` as given (`lib/ip.js:315`).
3. WHEN `ip.isLoopback(addr)` is `false` and `ip.isV6Format(addr)` is `false`, THE ip.isPrivate SHALL compute `ipl = ip.normalizeToLong(addr)`, IF `ipl < 0`, THEN THE ip.isPrivate SHALL throw an `Error` with the message `invalid ipv4 address`, and otherwise THE ip.isPrivate SHALL replace `addr` with `ip.fromLong(ipl)` (`lib/ip.js:315-322`).
4. THE ip.isPrivate SHALL then return `true` if `addr` matches any of these (`lib/ip.js:325-333`), and `false` otherwise:
   - `/^(::f{4}:)?10\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/i`
   - `/^(::f{4}:)?192\.168\.([0-9]{1,3})\.([0-9]{1,3})$/i`
   - `/^(::f{4}:)?172\.(1[6-9]|2\d|30|31)\.([0-9]{1,3})\.([0-9]{1,3})$/i`
   - `/^(::f{4}:)?169\.254\.([0-9]{1,3})\.([0-9]{1,3})$/i`
   - `/^f[cd][0-9a-f]{2}:/i`
   - `/^fe80:/i`
   - `/^::1$/`
   - `/^::$/`
5. WHEN `addr` is `'10.0.0.1'`, `'10.255.255.255'`, `'172.16.0.1'`, `'172.31.255.255'`, `'192.168.0.1'`, `'169.254.1.1'`, `'::ffff:10.0.0.1'`, `'::FFFF:10.0.0.1'`, `'::ffff:192.168.1.1'`, `'::ffff:172.16.0.1'`, `'::ffff:169.254.0.1'`, `'fc00::1'`, `'fd12:3456::1'`, `'fcff::1'` or `'fe80:abcd::'`, THE ip.isPrivate SHALL return `true`.
6. WHEN `addr` is `'11.0.0.1'`, `'172.15.0.1'`, `'172.32.0.1'`, `'192.169.0.1'`, `'169.253.0.1'`, `'8.8.8.8'`, `'1.2.3.4'`, `'fe00::1'`, `'fec0::1'`, `'2001:db8::1'`, `'ff02::1'`, `'::2'`, `'256.256.256.256'`, `'999.999.999.999'`, `'1.2.3'` or `'abc'`, THE ip.isPrivate SHALL return `false`.
7. WHEN `addr` is `'0.0.0.0'` or `'0.0.0.1'`, THE ip.isPrivate SHALL return `false` (Q88).
8. WHEN `addr` is `'10.1'`, `'192.168.1'`, `'192.168.257'`, `'172.16.1'`, `'0xa.0.0.1'`, `'0xa000001'`, `'0x0a.0.0.1'`, `'0xc0.0xa8.0.1'` or `'0300.0250.0.1'`, THE ip.isPrivate SHALL return `true`, because these are not IPv6_Format and are normalized.
9. WHEN `addr` is `'012.1.2.3'`, `'012.0.0.1'`, `'01200034567'` or `'167772161'` or `'10'`, THE ip.isPrivate SHALL return `false` even though `ip.normalizeToLong` of each is a private IPv4 address, because each satisfies IPv6_Format and is not normalized (Q77, Q78, Q79).
10. WHEN `addr` is `'127.1'`, `'127.0.0'` or `'0x7f.1'`, THE ip.isPrivate SHALL return `false`, `false` and `true` respectively (Q75, Q76).
11. WHEN `addr` is `'000:0:0000::01'`, `'0:0:0:0:0:0:0:1'`, `'0::1'` or `'::0001'`, THE ip.isPrivate SHALL return `false` (Q80).
12. WHEN `addr` is `'::fFFf:127.0.0.1'` or `'::ffff:7f00:1'` or `'::ffff:0a00:0001'` or `'0:0:0:0:0:ffff:10.0.0.1'`, THE ip.isPrivate SHALL return `false` (Q81, Q82).
13. WHEN `addr` is `'fe80::2'`, `'fe80:'`, `'fe80::'`, `'fd00:'` or `'fc00:'`, THE ip.isPrivate SHALL return `true`; WHEN `addr` is `'fe80'`, `'fd00'`, `'fd'` or `'ff'`, THE ip.isPrivate SHALL return `false` (Q87).
14. WHEN `addr` is `'127.0.0.1'`, `'127.255.255.255'`, `'::1'`, `'::'`, `'fe80::1'`, `'::ffff:127.0.0.1'` or `'2130706433'`, THE ip.isPrivate SHALL return `true` through the loopback check.
15. IF `addr` is `'localhost'`, `'1.2.3.4.5'`, `'10.0.0.1/8'`, `' 10.0.0.1'`, `'10.0.0.1 '`, `'10.0.0.1\n'`, `'::1 '`, `'::ffff:10.0.0.1.5'` or `'-1'`, THEN THE ip.isPrivate SHALL throw an `Error` with the message `invalid ipv4 address` (Q89).
16. IF `addr` is `undefined`, THEN THE ip.isPrivate SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'split')`; IF `addr` is `null`, THEN a `TypeError` with the message `Cannot read properties of null (reading 'split')`; IF `addr` is `-1`, `1.5`, `NaN`, `Infinity`, `true`, `false`, `{}` or a `Buffer`, THEN a `TypeError` with the message `addr.split is not a function` (Q90).
17. WHEN `addr` is the number `2130706433` or `['127.0.0.1']`, THE ip.isPrivate SHALL return `true`; WHEN `addr` is `0`, `1`, `167772161`, `4294967296`, `[]` or `10n`, THE ip.isPrivate SHALL return `false`.
18. IF `addr` is a `Symbol`, THEN THE ip.isPrivate SHALL throw a `TypeError` with the message `Cannot convert a Symbol value to a string`.
19. THE ip.isPrivate SHALL be callable without a receiver.

### Requirement 14: isPublic

**Signature:** `isPublic(addr: string | number): boolean`

**Accepted input types:** Same as `ip.isPrivate`.

**Return value:** `!ip.isPrivate(addr)`.

#### Acceptance Criteria

1. THE ip.isPublic SHALL return `!ip.isPrivate(addr)` (`lib/ip.js:336-338`).
2. WHEN `addr` is `'8.8.8.8'`, `'1.2.3.4'` or `'0.0.0.0'`, THE ip.isPublic SHALL return `true`.
3. WHEN `addr` is `'127.0.0.1'`, `'10.0.0.1'`, `'::1'` or `'::'`, THE ip.isPublic SHALL return `false`.
4. WHEN `addr` is `'127.1'`, `'012.1.2.3'`, `'01200034567'`, `'167772161'`, `'000:0:0000::01'` or `'::fFFf:127.0.0.1'`, THE ip.isPublic SHALL return `true` (Q75, Q77, Q78, Q79, Q80, Q81).
5. IF `ip.isPrivate(addr)` throws, THEN THE ip.isPublic SHALL throw the same error: for `'localhost'` an `Error` with the message `invalid ipv4 address` (Q92), for `undefined` a `TypeError` with the message `Cannot read properties of undefined (reading 'split')`.
6. THE ip.isPublic SHALL be callable without a receiver.

### Requirement 15: isLoopback

**Signature:** `isLoopback(addr: string | number): boolean`

**Accepted input types:** Any value. It is tested by regular expressions through its string form.

**Return value:** `true` when the (possibly converted) address matches one of the loopback patterns, otherwise `false`. The function does not throw for `undefined`, `null`, numbers, booleans, `{}` or arrays.

#### Acceptance Criteria

1. WHEN the string form of `addr` contains neither `'.'` nor `':'`, THE ip.isLoopback SHALL replace `addr` with `ip.fromLong(Number(addr))` (`lib/ip.js:342-344`).
2. THE ip.isLoopback SHALL return `true` if the (possibly replaced) `addr` matches any of these, and `false` otherwise (`lib/ip.js:346-352`):
   - `/^(::f{4}:)?127\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})/` (no end anchor, no `i` flag)
   - `/^0177\./`
   - `/^0x7f\./i`
   - `/^fe80::1$/i`
   - `/^::1$/`
   - `/^::$/`
3. WHEN `addr` is `'127.0.0.1'`, `'127.255.255.255'`, `'::ffff:127.0.0.1'`, `'::1'`, `'::'`, `'fe80::1'` or `'FE80::1'`, THE ip.isLoopback SHALL return `true`.
4. WHEN `addr` is `'127.1'` or `'127.0.0'`, THE ip.isLoopback SHALL return `false` (Q75).
5. WHEN `addr` is `'0x7f.1'`, `'0X7F.1'`, `'0x7f.0.0.1'`, `'0x7f.'`, `'0177.0.0.1'` or `'0177.1'`, THE ip.isLoopback SHALL return `true` (Q76).
6. WHEN `addr` is `'0177'`, `'127'`, `'0x7f'`, `'1'`, `'0'`, `''`, `'abc'`, `'1e9'`, `'2.130706433e9'`, `'2130706433.5'`, `'4294967296'`, `'-1'`, `'167772161'`, `'3232235521'`, THE ip.isLoopback SHALL return `false`.
7. WHEN `addr` is `'000:0:0000::01'`, `'0:0:0:0:0:0:0:1'`, `'0::1'` or `'::0001'`, THE ip.isLoopback SHALL return `false` (Q80).
8. WHEN `addr` is `'::fFFf:127.0.0.1'`, THE ip.isLoopback SHALL return `false` (Q81).
9. WHEN `addr` is `'::ffff:7f00:1'`, `'0:0:0:0:0:ffff:127.0.0.1'` or `'::127.0.0.1'`, THE ip.isLoopback SHALL return `false` (Q82).
10. WHEN `addr` is `'127.0.0.1abc'`, `'127.0.0.1.5'` or `'127.0.0.1/8'`, THE ip.isLoopback SHALL return `true` (Q83).
11. WHEN `addr` is `'2130706433'`, `'0x7f000001'`, `'0b1111111000000000000000000000001'`, `'0o17700000001'`, `' 2130706433 '` or `'2130706433\n'` or the number `2130706433` or the bigint `2130706433n`, THE ip.isLoopback SHALL return `true` (Q84).
12. WHEN `addr` is `'017700000001'` or `'01200034567'`, THE ip.isLoopback SHALL return `false` (Q85).
13. WHEN `addr` is `'fe80::2'`, `'10.0.0.1'` or `'192.168.0.1'`, THE ip.isLoopback SHALL return `false`.
14. WHEN `addr` is `'::'`, THE ip.isLoopback SHALL return `true` (Q86).
15. WHEN `addr` is `undefined`, `null`, `0`, `1`, `-1`, `1.5`, `NaN`, `Infinity`, `true`, `false`, `{}`, `[]` or `[127]`, THE ip.isLoopback SHALL return `false` (Q91). WHEN `addr` is `['127.0.0.1']`, `['::1']` or an object whose `toString()` returns `'127.0.0.1'`, THE ip.isLoopback SHALL return `true`.
16. IF `addr` is a `Symbol`, THEN THE ip.isLoopback SHALL throw a `TypeError` with the message `Cannot convert a Symbol value to a string`.
17. WHEN called with no argument, THE ip.isLoopback SHALL return `false`.
18. THE ip.isLoopback SHALL be callable without a receiver.

### Requirement 16: loopback

**Signature:** `loopback(family?: 4 | 6 | 'ipv4' | 'ipv6' | string): string`

**Accepted input types:** `family` goes through Family_Name: `4`, `6`, a string (case-insensitive), or a falsy value.

**Return value:** `'127.0.0.1'` for the IPv4 family and `'fe80::1'` for the IPv6 family.

#### Acceptance Criteria

1. THE ip.loopback SHALL compute Family_Name(`family`) (`lib/ip.js:359`).
2. IF the Family_Name is neither `'ipv4'` nor `'ipv6'`, THEN THE ip.loopback SHALL throw an `Error` with the message `family must be ipv4 or ipv6` (`lib/ip.js:361-363`) (Q95).
3. WHEN the Family_Name is `'ipv4'`, THE ip.loopback SHALL return `'127.0.0.1'`; WHEN it is `'ipv6'`, THE ip.loopback SHALL return `'fe80::1'` (`lib/ip.js:365`) (Q93).
4. WHEN `family` is `undefined`, `'ipv4'`, `'IPv4'`, `4`, `''`, `null`, `0` or `false`, THE ip.loopback SHALL return `'127.0.0.1'` (Q94).
5. WHEN `family` is `'ipv6'`, `'IPV6'` or `6`, THE ip.loopback SHALL return `'fe80::1'`.
6. IF `family` is `'foo'` or `'ipv 4'`, THEN THE ip.loopback SHALL throw an `Error` with the message `family must be ipv4 or ipv6` (Q95).
7. IF `family` is `5`, `{}`, `true` or `['ipv6']`, THEN THE ip.loopback SHALL throw a `TypeError` with the message `family.toLowerCase is not a function` (Q96).
8. THE ip.loopback SHALL be callable without a receiver.

### Requirement 17: address

**Signature:** `address(name?: string | 'public' | 'private', family?: 4 | 6 | 'ipv4' | 'ipv6' | string): string | undefined`

**Accepted input types:** `name` is a network interface name, one of the words `'public'` or `'private'`, or a falsy value (`undefined`, `''`, `0`, `null`, `false`) meaning "any interface". Other truthy values are used as an object key, so an array such as `['eth0']` acts as `'eth0'`. `family` goes through Family_Name.

**Return value:** A string address, or `undefined` when a named interface has no address of the family. **This result is Host-dependent**: it comes from `os.networkInterfaces()` (`lib/ip.js:3,384`), read on every call. The examples below use Interface_Fixture_F.

#### Acceptance Criteria

1. THE ip.address SHALL read `os.networkInterfaces()` on each call and compute Family_Name(`family`) (`lib/ip.js:384,389`).
2. WHEN `name` is truthy and is neither `'private'` nor `'public'`, THE ip.address SHALL filter `interfaces[name]` to the entries whose Family_Name of `details.family` equals the requested family, SHALL return `undefined` when no entry remains, and otherwise SHALL return `res[0].address`, including a loopback address and without looking at `internal` (`lib/ip.js:395-404`) (Q99, Q100).
3. WHEN `name` is falsy or `'public'` or `'private'`, THE ip.address SHALL, for each interface in `Object.keys(interfaces)` order, assign `details.family = _normalizeFamily(details.family)` to every entry of that interface, drop entries whose family differs from the requested family or for which `ip.isLoopback(details.address)` is `true`, apply the `name` filter below, and take the first remaining address of the interface (`lib/ip.js:406-424`) (Q104).
4. WHEN `name` is falsy, THE ip.address SHALL keep every entry that survives the drop of criterion 3.
5. WHEN `name` is `'public'`, THE ip.address SHALL keep only entries for which `ip.isPrivate(details.address)` is `true`; WHEN `name` is `'private'`, THE ip.address SHALL keep only entries for which `ip.isPublic(details.address)` is `true` (`lib/ip.js:419-420`), so the two words select the opposite sets (Q97).
6. THE ip.address SHALL return the first of the per-interface addresses, or WHEN there are none, SHALL return `ip.loopback(family)` (`lib/ip.js:426`) (Q102).
7. Under Interface_Fixture_F, THE ip.address SHALL return: `address()` → `'203.0.113.7'`; `address(undefined,'ipv6')` → `'2001:db8::7'`; `address('eth0')` → `'203.0.113.7'`; `address('eth0','ipv6')`, `address('eth0',6)` and `address('eth0','IPv6')` → `'2001:db8::7'`; `address('lo')` → `'127.0.0.1'`; `address('public')` → `'192.168.1.20'`; `address('private')` → `'203.0.113.7'`; `address('public','ipv6')` → `'fe80::1234'`; `address('private','ipv6')` → `'2001:db8::7'` (Q97, Q99).
8. Under Interface_Fixture_F, WHEN `name` is `''`, `0` or `null`, THE ip.address SHALL return `'203.0.113.7'` (Q103).
9. Under Interface_Fixture_F, `address('eth2','ipv6')` and `address('eth0','foo')` SHALL return `undefined` (Q100).
10. IF `name` names no interface (for example `'nonexistent'`), THEN THE ip.address SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'filter')`; IF `name` is `'__proto__'`, `'constructor'` or `'toString'`, THEN THE ip.address SHALL throw a `TypeError` with the message `interfaces[name].filter is not a function` (Q98).
11. IF no address survives criterion 3 and Family_Name is neither `'ipv4'` nor `'ipv6'` (for example `address(undefined, 'foo')`), THEN THE ip.address SHALL throw an `Error` with the message `family must be ipv4 or ipv6` (Q101).
12. IF `family` is a truthy non-string other than `4` and `6` (for example `5`), THEN THE ip.address SHALL throw a `TypeError` with the message `family.toLowerCase is not a function`.
13. WHEN an interface entry has `family` `4`, `6`, `'IPv4'`, `'IPv6'`, `'ipv4'`, `'ipv6'`, `undefined` or missing, THE ip.address SHALL treat it as `'ipv4'`, `'ipv6'`, `'ipv4'`, `'ipv6'`, `'ipv4'`, `'ipv6'`, `'ipv4'` and `'ipv4'` respectively; IF an entry has another truthy non-string `family` (for example `7`), THEN THE ip.address SHALL throw a `TypeError` with the message `family.toLowerCase is not a function`.
14. WHEN `os.networkInterfaces()` returns only loopback entries or `{}`, THE ip.address SHALL return `'127.0.0.1'` for the default family and `'fe80::1'` for `family` `'ipv6'`, also for `name` `'public'` or `'private'` (Q102).
15. WHEN an interface has several matching entries, THE ip.address SHALL return only the first (for example `'1.2.3.4'` for entries `1.2.3.4` and `5.6.7.8`).
16. THE ip.address SHALL be callable without a receiver.
17. WHERE the code runs on a real host, THE ip.address SHALL return a string for `address()`, `address(undefined,'ipv6')`, `address('public')` and `address('private')`, and its exact value depends on the machine (Q105).

### Requirement 18: toLong

**Signature:** `toLong(ip: string): number`

**Accepted input types:** An object with a `split('.')` method that returns an array of values accepted by `parseInt`; in practice a string. Anything else throws.

**Return value:** An unsigned 32-bit integer (a number in `0` to `4294967295`). The function never validates: junk input gives `0` or a wrapped number.

#### Acceptance Criteria

1. THE ip.toLong SHALL set `ipl = 0`, and for each part of `ip.split('.')`, in order, SHALL set `ipl <<= 8` and then `ipl += parseInt(octet)` with no radix, and SHALL return `ipl >>> 0` (`lib/ip.js:429-436`).
2. WHEN `ip` is `'127.0.0.1'`, `'0.0.0.0'`, `'255.255.255.255'` or `'192.168.1.134'`, THE ip.toLong SHALL return `2130706433`, `0`, `4294967295` or `3232235910` respectively.
3. WHEN `ip` is `'256.0.0.0'`, THE ip.toLong SHALL return `0` (Q106).
4. WHEN `ip` is `'1.2.3'`, THE ip.toLong SHALL return `66051`, `'1'` SHALL give `1`, and `'3.4'` SHALL give `772` (Q107).
5. WHEN `ip` is `''`, `'abc'` or `'::1'`, THE ip.toLong SHALL return `0` (Q108).
6. WHEN `ip` is `'1.2.3.4.5'`, THE ip.toLong SHALL return `33752069`; WHEN it is `'1.2.3.4.5.6'`, `50595078`; WHEN it is `'1.1.1.1.1.1.1.1.1'`, `16843009` (Q109).
7. WHEN `ip` is `'0x7f.0.0.1'`, THE ip.toLong SHALL return `2130706433` (Q110); WHEN it is `'1.2.3.0x10'`, `16909072`.
8. WHEN `ip` is `'012.1.2.3'`, THE ip.toLong SHALL return `201392643`; WHEN it is `'08.08.08.08'`, `134744072` (Q111).
9. WHEN `ip` is `'1.2.3.4abc'`, `' 1.2.3.4'` or `'1.2.3. 4'`, THE ip.toLong SHALL return `16909060` (Q112).
10. WHEN `ip` is `'-1.0.0.0'`, THE ip.toLong SHALL return `4278190080`; WHEN it is `'1.2.3.-4'`, `16909052` (Q113).
11. WHEN `ip` is `'4294967295'`, THE ip.toLong SHALL return `4294967295`; WHEN it is `'4294967296'`, `0` (Q114); WHEN it is `'999.999.999.999'`, `3941264103`; WHEN it is `'300.1.1.1'`, `738263297`.
12. WHEN `ip` is `'1e3.0.0.0'`, THE ip.toLong SHALL return `16777216`; WHEN it is `'1.2.3.4.'`, `0`; WHEN it is `'.1.2.3'`, `66051`; WHEN it is `'10.0.0.1/8'`, `167772161`.
13. IF `ip` is `undefined`, THEN THE ip.toLong SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'split')`; IF `ip` is `null`, the message SHALL be `Cannot read properties of null (reading 'split')`; IF `ip` is a number, array, `{}`, `true` or `Buffer`, THEN THE ip.toLong SHALL throw a `TypeError` with the message `ip.split is not a function` (Q115).
14. WHEN `ip` is `{split(){return ['1','2']}}`, THE ip.toLong SHALL return `258`.
15. THE ip.toLong SHALL be callable without a receiver.

### Requirement 19: fromLong

**Signature:** `fromLong(ipl: number): string`

**Accepted input types:** Anything that the operators `>>>`, `>>` and `&` accept: numbers, numeric strings, booleans, `null`, `undefined`, arrays and plain objects (through number conversion). A `BigInt` or `Symbol` throws.

**Return value:** A dotted-decimal string built from the low 32 bits of the number.

#### Acceptance Criteria

1. THE ip.fromLong SHALL return the template string `${ipl >>> 24}.${ipl >> 16 & 255}.${ipl >> 8 & 255}.${ipl & 255}` (`lib/ip.js:438-443`).
2. WHEN `ipl` is `0`, `1`, `255`, `256`, `2130706433`, `4294967295`, `2147483647` or `2147483648`, THE ip.fromLong SHALL return `'0.0.0.0'`, `'0.0.0.1'`, `'0.0.0.255'`, `'0.0.1.0'`, `'127.0.0.1'`, `'255.255.255.255'`, `'127.255.255.255'` or `'128.0.0.0'` respectively.
3. WHEN `ipl` is `-1` or `-2`, THE ip.fromLong SHALL return `'255.255.255.255'` or `'255.255.255.254'` (Q116).
4. WHEN `ipl` is `4294967296`, `4294967297`, `4294967301`, `-4294967296`, `9007199254740992` or `18446744073709552000`, THE ip.fromLong SHALL return `'0.0.0.0'`, `'0.0.0.1'`, `'0.0.0.5'`, `'0.0.0.0'`, `'0.0.0.0'` or `'0.0.0.0'` respectively (Q117).
5. WHEN `ipl` is `1.5`, `1.9` or `-1.5`, THE ip.fromLong SHALL return `'0.0.0.1'`, `'0.0.0.1'` or `'255.255.255.255'` respectively (Q118).
6. WHEN `ipl` is `undefined`, `null`, `NaN`, `Infinity`, `-Infinity`, `'abc'`, `''`, `false`, `[]` or `{}`, THE ip.fromLong SHALL return `'0.0.0.0'` (Q119).
7. WHEN `ipl` is `'2130706433'`, THE ip.fromLong SHALL return `'127.0.0.1'`; WHEN it is `'1'` or `true` or `[1]`, `'0.0.0.1'`; WHEN it is `{valueOf(){return 16909060}}`, `'1.2.3.4'` (Q120).
8. WHEN `ipl` is `1e21`, THE ip.fromLong SHALL return `'222.160.0.0'` (Q121).
9. IF `ipl` is a `BigInt` such as `1n`, THEN THE ip.fromLong SHALL throw a `TypeError` with the message `Cannot mix BigInt and other types, use explicit conversions`; IF `ipl` is a `Symbol`, THEN THE ip.fromLong SHALL throw a `TypeError` with the message `Cannot convert a Symbol value to a number` (Q122).
10. WHEN called with no argument, THE ip.fromLong SHALL return `'0.0.0.0'`.
11. THE ip.fromLong SHALL be callable without a receiver.

### Requirement 20: normalizeToLong

**Signature:** `normalizeToLong(addr: string): number`

**Accepted input types:** A string (or an object with `split('.')` returning an array of strings). Other types throw.

**Return value:** An unsigned 32-bit integer for an accepted form, or `-1` when any part is invalid, the part count is not 1 to 4, or a range check fails. It does not throw for invalid strings.

#### Acceptance Criteria

1. THE ip.normalizeToLong SHALL split `addr` on `'.'` and parse each part (`lib/ip.js:446-463`): a part that starts with `'0x'` or `'0X'` SHALL be `parseInt(part, 16)`; ELSE a part that starts with `'0'`, is not `'0'` and matches `/^[0-7]+$/` SHALL be `parseInt(part, 8)`; ELSE a part that matches `/^[1-9]\d*$/` or equals `'0'` SHALL be `parseInt(part, 10)`; ELSE the part SHALL be `NaN`.
2. IF any parsed part is `NaN`, THEN THE ip.normalizeToLong SHALL return `-1` (`lib/ip.js:465`).
3. WHEN there is 1 part, THE ip.normalizeToLong SHALL use it as the value without a range check. WHEN there are 2 parts, THE ip.normalizeToLong SHALL return `-1` if `parts[0] > 0xff` or `parts[1] > 0xffffff`, else the value `(parts[0] << 24) | (parts[1] & 0xffffff)`. WHEN there are 3 parts, THE ip.normalizeToLong SHALL return `-1` if `parts[0] > 0xff`, `parts[1] > 0xff` or `parts[2] > 0xffff`, else `(parts[0] << 24) | (parts[1] << 16) | (parts[2] & 0xffff)`. WHEN there are 4 parts, THE ip.normalizeToLong SHALL return `-1` if any part is above `0xff`, else `(parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]`. WHEN there are more than 4 parts, THE ip.normalizeToLong SHALL return `-1` (`lib/ip.js:467-488`).
4. THE ip.normalizeToLong SHALL return `val >>> 0` for every non-error case (`lib/ip.js:490`).
5. WHEN `addr` is `'127.0.0.1'`, `'0.0.0.0'`, `'255.255.255.255'` or `'1.2.3.4'`, THE ip.normalizeToLong SHALL return `2130706433`, `0`, `4294967295` or `16909060` respectively.
6. WHEN `addr` is `'127.1'` or `'127.0.1'`, THE ip.normalizeToLong SHALL return `2130706433` (Q123).
7. WHEN `addr` is `'1.2.3'`, THE ip.normalizeToLong SHALL return `16908291` (Q132).
8. WHEN `addr` is `'127.256'`, THE ip.normalizeToLong SHALL return `2130706688` (Q131); WHEN it is `'127.16777215'` or `'0x7f.16777215'`, `2147483647`; WHEN it is `'255.1'`, `4278190081`; WHEN it is `'255.16777215'`, `4294967295`.
9. WHEN `addr` is `'127.16777216'`, `'256.1'`, `'1.2.65536'`, `'1.256.3'`, `'255.255.255.256'`, `'0x7f.0x1000000'`, `'0xff.0x1000000'`, `'0400.0.0.0'`, `'0377.0.0.0400'` or `'0x100.0.0.0'`, THE ip.normalizeToLong SHALL return `-1`.
10. WHEN `addr` is `''`, `'.'`, `'..'`, `'...'`, `'....'`, `'1..2'`, `'1.'`, `'.1'`, `'1.2.3.'`, `' 1'`, `'1 '`, `'1.2.3.4 '`, `'127.0.0.1\n'`, `'-1'`, `'+1'`, `'1.2.3.-4'`, `'1e1'`, `'1_000'`, `'1,2'`, `'1.2.3.4e1'`, `'0x'`, `'0x.1'`, `'0xg'`, `'0x-1'` or `'1.2.3.0x'`, THE ip.normalizeToLong SHALL return `-1` (Q124).
11. WHEN `addr` is `'0x1g'`, THE ip.normalizeToLong SHALL return `1`; WHEN it is `'0x7fz.1'` or `'0x7f.0x1g'`, `2130706433`; WHEN it is `'0x7f 1'`, `127` (Q125).
12. WHEN `addr` is `'0x0x1'`, THE ip.normalizeToLong SHALL return `0` (Q126).
13. WHEN `addr` is `'0x7f.1'`, `'0X7F.1'`, `'0x7f.0x0.0x0.0x1'`, `'0x7f000001'`, `'0x7F000001'`, `'127.0x1'`, `'127.0x0000001'` or `'127.0.0.0x1'`, THE ip.normalizeToLong SHALL return `2130706433`; WHEN it is `'0xAbC'`, `2748`; WHEN it is `'0xffffffff'` or `'0xff.0xff.0xff.0xff'` or `'0xff.0xff.0xffff'` or `'0xff.0xffffff'`, `4294967295`.
14. WHEN `addr` is `'0177.0.0.1'`, THE ip.normalizeToLong SHALL return `2130706433`; WHEN it is `'012.1.2.3'`, `167838211`; WHEN it is `'01200034567'`, `167786871`; WHEN it is `'010'`, `8`; WHEN it is `'127.011'`, `2130706441`; WHEN it is `'0377.0377.0377.0377'`, `4294967295`. Parts that start with `0` and contain only the digits 0 to 7 are octal.
15. WHEN `addr` is `'08'`, `'09.1.1.1'` or `'127.08'`, THE ip.normalizeToLong SHALL return `-1` (Q129).
16. WHEN `addr` is `'00'`, `'000'` or `'0'`, THE ip.normalizeToLong SHALL return `0`; WHEN it is `'01'` or `'00.1'`, `1` (Q130).
17. WHEN `addr` is `'4294967295'` or `'2130706433'` or `'2147483648'`, THE ip.normalizeToLong SHALL return the same number; WHEN it is `'4294967296'`, `0` (Q127); WHEN it is `'99999999999'`, `1215752191` (Q128); WHEN it is `'0x100000000'`, `0` (Q127).
18. IF `addr` is `undefined`, THEN THE ip.normalizeToLong SHALL throw a `TypeError` with the message `Cannot read properties of undefined (reading 'split')`; IF `addr` is `null`, the message SHALL be `Cannot read properties of null (reading 'split')`; IF `addr` is a number, `{}`, an array, `true` or a `Buffer`, THEN THE ip.normalizeToLong SHALL throw a `TypeError` with the message `addr.split is not a function` (Q133).
19. THE ip.normalizeToLong SHALL be callable without a receiver.

## Quirks

How to read this table:

- Every row was derived by running the installed original `ip@2.0.1` (command evidence) and by reading `lib/ip.js` (source evidence).
- Command evidence for every row: run `node -e "const ip=require('ip'); console.log(<Input>)"` in `%TEMP%\exhume-arch-ip` (Node v24.14.0, win32), where `<Input>` is the expression in the Input column, using `util.inspect` for printing. The Observed column is the printed result. For rows about `address`, `os.networkInterfaces` was first replaced by Interface_Fixture_F (or by the stated stub).
- The Evidence column gives the source lines in `lib/ip.js` of `ip@2.0.1`, which explain the result.
- A row marked **host-dependent** or **Node-version-dependent** must be tested with fixed inputs or with a name-only error comparison.
- Several rows list related inputs after "also". They share one cause and one source location.
- Buffers are shown as printed by Node, for example `<Buffer 00 01>`.
- `isLoopback`, `isPrivate` and `isPublic` results are written as `L / P / Pub` for the three functions.

| ID | Export | Input | Observed output or thrown error | Evidence |
| --- | --- | --- | --- | --- |
| Q1 | `toString` (module object) | `String(ip)` (also `` `${ip}` ``, `ip + ''`) | `TypeError: Cannot read properties of undefined (reading 'length')`. The export named `toString` shadows `Object.prototype.toString` on the module object. | lib/ip.js:61 |
| Q2 | `toBuffer` | `const f = ip.toBuffer; f('1.2.3.4')` (also `ip.toBuffer.call(null,'1.2.3.4')`) | `TypeError: this.isV4Format is not a function`. With receiver `{isV4Format:()=>true}` and input `'x'`: `<Buffer 00 00 00 00>`. | lib/ip.js:10,15,20,24 |
| Q3 | module format | `import * as ns from 'ip'; Object.keys(ns).sort()` | `["default","module.exports"]`; `default === require('ip')` is `true`. No named exports. Node-version-dependent. | lib/ip.js:1 (`const ip = exports`); package.json (`main`, no `exports`/`type`) |
| Q4 | `toBuffer` | `ip.toBuffer('256.1.1.1')` (also `'999.999.999.999'`) | `<Buffer 00 01 01 01>` (also `<Buffer e7 e7 e7 e7>`). No range check; each octet is `& 0xff`. | lib/ip.js:13,85 |
| Q5 | `toBuffer` | `ip.toBuffer('01.02.03.04')` | `<Buffer 01 02 03 04>`. Leading zeros are decimal. | lib/ip.js:13 |
| Q6 | `toBuffer` | `ip.toBuffer('')` | 16 zero bytes (`<Buffer 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00>`), no error. The empty string satisfies IPv6_Format. | lib/ip.js:86,15,33-36 |
| Q7 | `toBuffer` | `ip.toBuffer('1')` (also `'a'`) | `<Buffer 00 01 00 00 00 00 00 00 00 00 00 00 00 00 00 00>` (`'a'`: `<Buffer 00 0a 00 ...>`). | lib/ip.js:86,37-44 |
| Q8 | `toBuffer` | `ip.toBuffer('1::2::3')` (also `':::'`) | `<Buffer 00 01 00 00 00 00 00 00 00 00 00 02 00 00 00 03>`. A second `::` is accepted, its empty section parses to `0`. `':::'` gives 16 zero bytes. | lib/ip.js:16,38-44,48-50 |
| Q9 | `toBuffer` | `ip.toBuffer('12345::')` (also `'abcde::1'`) | `<Buffer 23 45 00 00 00 00 00 00 00 00 00 00 00 00 00 00>` (`'abcde::1'`: `<Buffer bc de 00 ... 01>`). A 5-digit group is cut to its low 16 bits. | lib/ip.js:48-50,86 |
| Q10 | `toBuffer` | `ip.toBuffer('1:2:3:4:5:6:7:8:')` (also `'1:2:3:4:5:6:7:8::'`, `'::1:2:3:4:5:6:7:8'`) | `<Buffer 00 01 00 02 00 03 00 04 00 05 00 06 00 07 00 08>`; the third gives `<Buffer 00 00 00 00 00 01 00 02 00 03 00 04 00 05 00 06>`. Extra sections beyond 8 are cut by `split(':', 8)`. | lib/ip.js:16 |
| Q11 | `toBuffer` | `ip.toBuffer('1:2:3:4:5:6:7')` (also `'1:2'`, `'1:'`, `':1'`) | `<Buffer 00 01 00 02 00 03 00 04 00 05 00 06 00 07 00 00>`. Too few sections are padded with zeros at the end instead of being rejected; `':1'` equals `::1`, `'1:'` equals `1::`. | lib/ip.js:33-44 |
| Q12 | `toBuffer` | `ip.toBuffer('1.2.3.4:1.2.3.4')` (also `'1:2:3:4:5:6:7:1.2.3.4'`) | `<Buffer 01 02 03 04 01 02 03 04 00 00 00 00 00 00 00 00>`; the second gives `<Buffer 00 01 00 02 00 03 00 04 00 05 00 06 00 07 01 02>` (last two bytes of the embedded IPv4 dropped). | lib/ip.js:19-31 |
| Q13 | `toBuffer` | `ip.toBuffer(1)` (also `['1.2.3.4']`, `{toString(){return '1.2.3.4'}}`) | `TypeError: ip.split is not a function`. The format tests coerce the value, then `.split` fails. | lib/ip.js:10,12,16,86 |
| Q14 | `toBuffer` | `ip.toBuffer(undefined)` (also `null`, `{}`, `'foo'`, `'127.1'`) | `Error: Invalid ip address: undefined` (`null`: `Invalid ip address: null`; `{}`: `Invalid ip address: [object Object]`). | lib/ip.js:54-56 |
| Q15 | `toBuffer` | `ip.toBuffer('1.2.3.4', undefined, -1)` | `<Buffer 02 03 04>`. A negative offset allocates a short buffer and drops the out-of-range write. | lib/ip.js:6,11,13 |
| Q16 | `toBuffer` | `ip.toBuffer('1.2.3.4', undefined, '3')` (also `1.9`, `2`) | `<Buffer 00 00 00 01 02 03 04>`. Offset is coerced with `~~`. `1.9` gives `<Buffer 00 01 02 03 04>`. | lib/ip.js:6 |
| Q17 | `toBuffer` | `ip.toBuffer('1.2.3.4', undefined, 2147483648)` | `RangeError: The value of "size" is out of range. It must be >= 0 && <= 9007199254740991. Received -2147483644` (Node-version-dependent text). | lib/ip.js:6,11 |
| Q18 | `toBuffer` | `ip.toBuffer('1.2.3.4', Buffer.alloc(2))` (also `ip.toBuffer('::1', Buffer.alloc(4))`) | `<Buffer 01 02>` (the passed buffer, truncated writes); the second gives `<Buffer 00 00 00 00>`. No length check. | lib/ip.js:11,46 |
| Q19 | `toBuffer` | `ip.toBuffer('1.2.3.4', [])` (also `{}`) | `[ 1, 2, 3, 4 ]` (the same array object that was passed); `{}` gives `{ '0': 1, '1': 2, '2': 3, '3': 4 }`. | lib/ip.js:11,13 |
| Q20 | `toBuffer` | `ip.toBuffer('1:2', Buffer.alloc(20, 0xaa))` (also `'1:2:3:4:5:6:7'`) | `<Buffer 00 01 00 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 aa aa>`. 9 sections are written (18 bytes), so 2 bytes beyond the 16-byte address are overwritten with zeros. With `offset` 2 and no `buff`, `ip.toBuffer('1:2', undefined, 2).length` is `18`. | lib/ip.js:38-43,47-51 |
| Q21 | `toString` | `ip.toString(Buffer.alloc(8))` (also `Buffer.alloc(0)`, `Buffer.alloc(15)`, `ip.toString(Buffer.from([1,2,3,4,5,6]), 4)`, `ip.toString({})`) | `[]` (an empty array, not a string). | lib/ip.js:65,66,72,82 |
| Q22 | `toString` | `ip.toString(Buffer.from([1,2,3,4]), 0, 0)` (also `ip.toString(Buffer.from([1,2,3,4]), 0, '4')`) | `'1.2.3.4'` (a `length` of `0` is falsy and replaced by `buff.length - offset`). With `'4'` the result is `[]` because the check is strict `=== 4`. | lib/ip.js:63,66,72 |
| Q23 | `toString` | `ip.toString(Buffer.from([1,2,3,4]), 2, 4)` (also `ip.toString(Buffer.alloc(3), 0, 4)`) | `'3.4..'` (out-of-range reads give `undefined`, which `join` renders empty); the second gives `'0.0.0.'`. | lib/ip.js:68-71 |
| Q24 | `toString` | `ip.toString(Buffer.from([1,2,3,4]), 0, 16)` (also `ip.toString(Buffer.alloc(16), 4, 16)`) | `RangeError: The value of "offset" is out of range. It must be >= 0 and <= 2. Received 4` (Node-version-dependent text). | lib/ip.js:72-76 |
| Q25 | `toString` | `ip.toString('abcd')` (also `[127,0,0,1]`, `new Uint8Array([1,2,3,4])`, `new Uint16Array([256,70000,3,4])`, `{length:4,0:1,1:2,2:3,3:4}`) | `'a.b.c.d'`, `'127.0.0.1'`, `'1.2.3.4'`, `'256.4464.3.4'`, `'1.2.3.4'`. No type check on `buff` for length 4. | lib/ip.js:63,66-71 |
| Q26 | `toString` | `ip.toString([1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16])` | `TypeError: buff.readUInt16BE is not a function`. | lib/ip.js:75 |
| Q27 | `toString` | `ip.toString(undefined)` (also `ip.toString()`, `ip.toString(null)`) | `TypeError: Cannot read properties of undefined (reading 'length')` (`null`: `... of null (reading 'length')`). | lib/ip.js:63 |
| Q28 | `toString` | `ip.toString(ip.toBuffer('2001:0:0:1:0:0:0:1'))` (also `'1:0:0:1:0:0:1:1'`) | `'2001::1:0:0:0:1'` (also `'1::1:0:0:1:1'`). Only the first run of zero groups is compressed, even when a later run is longer. | lib/ip.js:78 |
| Q29 | `toString` | `ip.toString(ip.toBuffer('1:0:2:3:4:5:6:7'))` (also `'0:1:0:1:0:1:0:1'`) | `'1:0:2:3:4:5:6:7'` (also `'0:1:0:1:0:1:0:1'`). A single zero group is never compressed. | lib/ip.js:78 |
| Q30 | `isV4Format` | `ip.isV4Format('256.256.256.256')` (also `'999.999.999.999'`) | `true`. Only digit counts are tested. | lib/ip.js:85,88-90 |
| Q31 | `isV4Format` | `ip.isV4Format(['1.2.3.4'])` (also `{toString(){return '1.2.3.4'}}`) | `true`. The argument is coerced to a string. | lib/ip.js:89 |
| Q32 | `isV4Format` | `ip.isV4Format(Symbol())` (also `Object.create(null)`) | `TypeError: Cannot convert a Symbol value to a string` (`Object.create(null)`: `TypeError: Cannot convert object to primitive value`). | lib/ip.js:89 |
| Q33 | `isV6Format` | `ip.isV6Format('')` (also `':'`, `':::'`, `'::::'`, `'1'`, `'a'`, `'abc'`, `'12345'`) | `true` for all of them. | lib/ip.js:86,92-94 |
| Q34 | `isV6Format` | `ip.isV6Format('999.999.999.999')` (also `'256.256.256.256'`, `'1.2.3.4'`, `'012.1.2.3'`, `'01200034567'`, `'167772161'`) | `true`. Any dotted-quad and many digit-only strings count as IPv6. `'0x7f.1'`, `'127.1'` and `'0x7f000001'` give `false`. | lib/ip.js:86 |
| Q35 | `isV6Format` | `ip.isV6Format('1::2::3')` (also `'1:2:3'`, `'1.2.3.4:1'`) | `true`. Several `::` and fewer than 8 groups are accepted. | lib/ip.js:86 |
| Q36 | `isV6Format` | `ip.isV6Format(1234)` (also `1`, `[]`, `['::1']`, `1n`) | `true`. Non-strings are coerced to strings. | lib/ip.js:93 |
| Q37 | `fromPrefixLen` | `ip.fromPrefixLen(33, 'ipv4')` | `'ffff:ffff:8000::'`. A prefix above 32 forces IPv6 whatever the family. | lib/ip.js:107-108 |
| Q38 | `fromPrefixLen` | `ip.fromPrefixLen(129)` (also `200`, `ip.fromPrefixLen(-1)`, `-100`) | `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'`; `-1` and `-100` give `'255.0.0.0'`. No range check. | lib/ip.js:107,119-127 |
| Q39 | `fromPrefixLen` | `ip.fromPrefixLen('abc')` (also `undefined`, `NaN`, `null`, `'24'`) | `'255.255.255.255'` (`null`: `'0.0.0.0'`; `'24'`: `'255.255.255.0'`). | lib/ip.js:121-126 |
| Q40 | `fromPrefixLen` | `ip.fromPrefixLen(1.5)` (also `7.5`, `32.5`) | `'128.0.0.0'` (`7.5`: `'254.0.0.0'`; `32.5`: `'ffff:ffff::'`). Fractions are used without rounding. | lib/ip.js:107,121-126 |
| Q41 | `fromPrefixLen` | `ip.fromPrefixLen(24, 'foo')` (also `''`, `null`, `0`) | `'255.255.255.0'`. An unknown family string is treated as IPv4 here (the same string makes `loopback` throw, see Q95). | lib/ip.js:96-104,113-116 |
| Q42 | `fromPrefixLen` | `ip.fromPrefixLen(24, 5)` (also `true`, `{}`, `['ipv6']`, `5n`) | `TypeError: family.toLowerCase is not a function`. | lib/ip.js:103 |
| Q43 | `mask` | `ip.mask('192.168.1.134', '::ffff:ff00')` (also `'::ffff:ffff:ff00'`; `ip.mask('1.2.3.4','::')`, `'ffff::'`) | `'::ffff:c0a8:100'`. An IPv4 address with an IPv6 mask returns an IPv4-mapped IPv6 string in hex form (`ip.mask('1.2.3.4','::')` gives `'::ffff:0:0'`). | lib/ip.js:150-162 |
| Q44 | `mask` | `ip.mask('::1', '0.0.0.1')` (also `ip.mask('fe80::1234:5678','255.255.0.0')`) | `'0:1::'` (`'1234::'`). With an IPv4 mask the low four bytes of the IPv6 address are masked and moved to the start of the result. | lib/ip.js:144-149 |
| Q45 | `mask` | `ip.mask('abc', '255.255.255.0')` | `'::'`. `'abc'` is accepted as an IPv6 address (`0abc::`). | lib/ip.js:86,133,144-149 |
| Q46 | `mask` | `ip.mask(1, 2)` | `TypeError: ip.split is not a function` (numbers pass the format tests). `ip.mask()` gives `Error: Invalid ip address: undefined`. | lib/ip.js:12,133-134 |
| Q47 | `cidr` | `ip.cidr('192.168.1.134/33')` (also `'1.2.3.4/129'`, `'1.2.3.4/064'`) | `'::ffff:0:0'` (`/129`: `'::ffff:102:304'`; `/064` is read as decimal 64 and gives `'::ffff:0:0'`). A prefix above 32 produces an IPv6 mask, so an IPv4 address is masked with the mapped-IPv6 rule of Q43. | lib/ip.js:179-181,107-108 |
| Q48 | `cidr` | `ip.cidr('1.2.3.4/24abc')` (also `'1.2.3.4/ 24'`, `'1.2.3.4/24.9'`, `'1.2.3.4/+24'`) | `'1.2.3.0'`. The prefix is read by `parseInt(x, 10)`, which ignores trailing junk and leading whitespace. | lib/ip.js:179 |
| Q49 | `cidr` | `ip.cidr('1.2.3.4/0x10')` (also `'1.2.3.4/1e1'`) | `'0.0.0.0'` (`parseInt('0x10', 10)` is `0`; `parseInt('1e1', 10)` is `1`). | lib/ip.js:179 |
| Q50 | `cidr` | `ip.cidr('192.168.1.134/abc')` (also `'192.168.1.134/'`) | `'192.168.1.134'`. An unparsable prefix (`NaN`) becomes a full `/32` mask. | lib/ip.js:179,121-126 |
| Q51 | `cidr` | `ip.cidr('192.168.1.134/-1')` | `'192.0.0.0'` (prefix `-1` produces mask `255.0.0.0`). | lib/ip.js:107,121-126,179 |
| Q52 | `cidr` | `ip.cidr('192.168.1.134/24/8')` (also `ip.cidrSubnet('1.2.3.4/24/1')`, `ip.cidr('')`) | `Error: invalid CIDR subnet: 192.168.1.134`. The message holds only the part before the first `/` (for `''`: `Error: invalid CIDR subnet: `). | lib/ip.js:172-177,226-231 |
| Q53 | `cidr` | `ip.cidr('2001:db8::1/32')` (also `'::1/64'`, `'::1/24'`, `'fe80::1/10'`) | `'0:1::'`. An IPv6 address with a prefix up to 32 is masked with a 4-byte IPv4 mask (rule of Q44): `'::1/24'` and `'fe80::1/10'` give `'::'`. With a prefix above 32 the mask is a real 16-byte mask: `'2001:db8::1/64'` gives `'2001:db8::'` and `'::1/64'` gives `'::'`. | lib/ip.js:179-181,144-149 |
| Q54 | `cidr` | `ip.cidr('/24')` (also `ip.cidr('abc/24')`) | `'::'`. The empty address `''` is accepted as IPv6. | lib/ip.js:86,174 |
| Q55 | `cidr` | `ip.cidr(undefined)` (also `null`, `1`, `['1.2.3.4/24']`) | `TypeError: Cannot read properties of undefined (reading 'split')` (`null`: `... of null (reading 'split')`; `1` and the array: `TypeError: cidrString.split is not a function`). | lib/ip.js:172,226 |
| Q56 | `cidr` | `ip.cidr({split(){return ['1.2.3.4','24']}})` | `'1.2.3.0'`. Any object with `split` works. | lib/ip.js:172 |
| Q57 | `subnet` | `ip.subnet('192.168.1.134', '255.0.255.0')` | `{networkAddress:'192.0.1.0', firstAddress:'192.0.1.1', lastAddress:'192.1.0.254', broadcastAddress:'192.1.0.255', subnetMask:'255.0.255.0', subnetMaskLength:16, numHosts:65534, length:65536, contains}`. A non-contiguous mask is accepted; the length is the sum of set-bit spans per byte. | lib/ip.js:188-203 |
| Q58 | `subnet` | `ip.subnet('192.168.1.134', '255.255.255.1')` | All four addresses `'192.168.1.0'`, `subnetMaskLength:32`, `numHosts:1`, `length:1`. The byte `0x01` counts as 8 bits. | lib/ip.js:195-199 |
| Q59 | `subnet` | `ip.subnet('192.168.1.134', '0.0.0.255')` | `{networkAddress:'0.0.0.134', firstAddress:'0.0.0.135', lastAddress:'1.0.0.132', broadcastAddress:'1.0.0.133', subnetMaskLength:8, numHosts:16777214, length:16777216}`. | lib/ip.js:185,203-213 |
| Q60 | `subnet` | `ip.subnet('2001:db8::1', 'ffff:ffff:ffff:ffff::')` (also `ip.subnet('192.168.1.134','ffff:ffff:ffff:ffff:ffff:ffff:ffff:ff00')`) | `{networkAddress:'0.0.7.209', firstAddress:'0.0.7.209', lastAddress:'0.0.7.208', broadcastAddress:'0.0.7.208', subnetMaskLength:64, numHosts:2.3283064365386963e-10, length:2.3283064365386963e-10}`. IPv6 input is accepted and `toLong` reads only the leading digits (`2001`). The second gives `numHosts` and `length` `3.2311742677852644e-27`. | lib/ip.js:185,188-203,429-436 |
| Q61 | `subnet` | `ip.subnet('1.2.3.4', 'abc')` | `{networkAddress:'0.0.0.0', firstAddress:'0.0.0.1', lastAddress:'0.7.255.254', broadcastAddress:'0.7.255.255', subnetMask:'abc', subnetMaskLength:13, numHosts:524286, length:524288, contains}`. The mask is not validated and is returned as given. | lib/ip.js:185-188,214 |
| Q62 | `subnet` | `ip.subnet('192.168.1.134','255.255.255.192').contains('abc')` (also `'::1'`) | `false` (no error). | lib/ip.js:219-221 |
| Q63 | `subnet` | `ip.subnet('192.168.1.134','255.255.255.192').contains()` | `Error: Invalid ip address: undefined`. | lib/ip.js:220,133 |
| Q64 | `subnet` | `ip.subnet('192.168.1.134','255.255.255.192').contains('::ffff:192.168.1.130')` | `false`. The masked IPv6 text starts with hex letters, so `toLong` returns `0`. | lib/ip.js:144-149,220,433 |
| Q65 | `subnet` | `ip.subnet('1.2.3.4', 4294901760)` | `TypeError: ip.split is not a function`. `ip.subnet('1.2.3.4')` gives `Error: Invalid ip address: undefined`. | lib/ip.js:185,188 |
| Q66 | `cidrSubnet` | `ip.cidrSubnet('192.168.1.134/33')` | `{networkAddress:'0.0.0.0', firstAddress:'0.0.0.0', lastAddress:'0.0.0.0', broadcastAddress:'0.0.0.0', subnetMask:'ffff:ffff:8000::', subnetMaskLength:33, numHosts:0.5, length:0.5, contains}`. | lib/ip.js:233-235,203-217 |
| Q67 | `cidrSubnet` | `ip.cidrSubnet('::1/128')` | `{networkAddress:'0.0.0.0', firstAddress:'0.0.0.0', lastAddress:'255.255.255.255', broadcastAddress:'255.255.255.255', subnetMask:'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', subnetMaskLength:128, numHosts:1.262177448353619e-29, length:1.262177448353619e-29, contains}`. | lib/ip.js:185,203-213 |
| Q68 | `cidrSubnet` | `ip.cidrSubnet('1.2.3.4/')` (also `'192.168.1.134/a'`) | A single-address subnet: all four addresses `'1.2.3.4'`, `subnetMask:'255.255.255.255'`, `subnetMaskLength:32`, `numHosts:1`, `length:1`. | lib/ip.js:233,121-126 |
| Q69 | `not` | `ip.not('')` (also `'abc'`, `'fe80::1'`) | `'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'` (`'abc'`: `'f543:ffff:ffff:ffff:ffff:ffff:ffff:ffff'`; `'fe80::1'`: `'17f:ffff:ffff:ffff:ffff:ffff:ffff:fffe'`, with no zero padding of the first group). | lib/ip.js:239-243,75 |
| Q70 | `not` | `ip.not(1)` | `TypeError: ip.split is not a function`. `ip.not(undefined)` gives `Error: Invalid ip address: undefined`. | lib/ip.js:12,239 |
| Q71 | `or` | `ip.or('1.2.3.4', '::')` (also `ip.or('abc','1.2.3.4')`, `ip.or('1.2.3.4','abc')`) | `'::102:304'` (`'abc'` cases: `'abc::102:304'`). An IPv4 address ORed with an IPv6 address gives an IPv6 string with the IPv4 bytes in the last four bytes. | lib/ip.js:259-271 |
| Q72 | `isEqual` | `ip.isEqual('127.0.0.1', '::7f00:1')` (also `'::ffff:7f00:1'`, `ip.isEqual('0.0.0.0','::')`, `ip.isEqual('0.0.0.0','::ffff:0:0')`) | `true`. IPv4-compatible (`::a.b.c.d`, word `0`) and IPv4-mapped (word `0xffff`) forms equal the IPv4 address. `ip.isEqual('127.0.0.1','::1:7f00:1')` is `false`. | lib/ip.js:294-303 |
| Q73 | `isEqual` | `ip.isEqual('1.2.3.4', 'abc')` | `false` (no error). `'abc'` is read as an IPv6 address. | lib/ip.js:275-306,86 |
| Q74 | `isEqual` | `ip.isEqual('::1', '000:0:0000::01')` | `true`. Compare with Q80, where `isLoopback('000:0:0000::01')` is `false`. | lib/ip.js:275-284 |
| Q75 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('127.1')` | L / P / Pub = `false` / `false` / `true`. The loopback regular expression needs four parts and `isPrivate` normalizes `'127.1'` to `127.0.0.1` but then none of the private patterns match `127.x`. Also `'127.0.0'`: `false` / `false` / `true`. | lib/ip.js:346-347,315-333 |
| Q76 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('0x7f.1')` (also `'0X7F.1'`, `'0x7f.'`, `'0x7f.0.0.1'`, `'0177.1'`) | L / P / Pub = `true` / `true` / `false`. The literal prefixes `0177.` and `0x7f.` are matched without checking the rest of the string. `'0x7f'` and `'0177'` (no dot) give `false`. | lib/ip.js:348-349 |
| Q77 | `isPrivate`, `isPublic` | `ip.isPrivate('012.1.2.3')` (also `'012.0.0.1'`) | `false`; `isPublic` is `true`. `ip.normalizeToLong('012.1.2.3')` is `167838211` (`10.1.2.3`, a private address) but the string satisfies IPv6_Format, so it is not normalized. By contrast `ip.isPrivate('0300.0250.0.1')` and `ip.isPrivate('0xa.0.0.1')` are `true`. | lib/ip.js:315-322,86,446-463 |
| Q78 | `isPrivate`, `isPublic` | `ip.isPrivate('01200034567')` | `false`; `isLoopback` is `false`; `isPublic` is `true`. `ip.fromLong(ip.normalizeToLong('01200034567'))` is `'10.0.57.119'`, a private address, but the string satisfies IPv6_Format and is not normalized. | lib/ip.js:315,86,445-490 |
| Q79 | `isPrivate`, `isPublic` | `ip.isPrivate('167772161')` (also `'10'`; contrast `ip.isPrivate('0xa000001')`, `ip.isPrivate('10.1')`) | `false`; `isPublic` is `true` (`ip.normalizeToLong('167772161')` is `167772161`, `10.0.0.1`). `ip.isPrivate('0xa000001')` and `ip.isPrivate('10.1')` are `true`. | lib/ip.js:315-322 |
| Q80 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('000:0:0000::01')` (also `'0:0:0:0:0:0:0:1'`, `'0::1'`, `'::0001'`) | L / P / Pub = `false` / `false` / `true`, although `ip.isEqual('::1', '000:0:0000::01')` is `true` (Q74). Only the exact text `::1` matches. | lib/ip.js:351,332 |
| Q81 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('::fFFf:127.0.0.1')` | L / P / Pub = `false` / `false` / `true`. The loopback expression has no `i` flag, so mixed-case `fFFf` does not match, while `ip.isLoopback('::ffff:127.0.0.1')` is `true`. Contrast the private patterns, which have the `i` flag: `ip.isPrivate('::FFFF:10.0.0.1')` is `true`. | lib/ip.js:346-347,325 |
| Q82 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('::ffff:7f00:1')` (also `'0:0:0:0:0:ffff:127.0.0.1'`, `'::127.0.0.1'`; `ip.isPrivate('::ffff:0a00:0001')`, `ip.isPrivate('0:0:0:0:0:ffff:10.0.0.1')`) | `false` for all (isPublic: `true`). IPv4-mapped forms in hex or with extra zero groups are not recognized. | lib/ip.js:325-333,346 |
| Q83 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('127.0.0.1abc')` (also `'127.0.0.1.5'`, `'127.0.0.1/8'`) | L / P / Pub = `true` / `true` / `false`. The loopback expression has no end anchor. The private patterns do have one: `ip.isPrivate('10.0.0.1/8')` throws (Q89). | lib/ip.js:346-347 |
| Q84 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('0x7f000001')` (also `'2130706433'`, `'0b1111111000000000000000000000001'`, `'0o17700000001'`, `' 2130706433 '`, `'2130706433\n'`, `2130706433`, `2130706433n`) | `true` for all (isPrivate `true`, isPublic `false`). A value without dot and colon is converted with `Number(addr)`, which accepts hex, binary, octal, whitespace and BigInt. | lib/ip.js:342-344 |
| Q85 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('017700000001')` (also `'01200034567'`) | `false`. `Number('017700000001')` is `17700000001` (decimal); `ip.fromLong` of it is `'31.0.145.1'`. isPrivate: `false`, isPublic: `true`. | lib/ip.js:343 |
| Q86 | `isLoopback`, `isPrivate`, `isPublic` | `ip.isLoopback('::')` | L / P / Pub = `true` / `true` / `false`. The unspecified address is treated as loopback. | lib/ip.js:352,333 |
| Q87 | `isPrivate`, `isPublic` | `ip.isPrivate('fe80::2')` (also `'fe80:'`, `'fe80::'`, `'fd00:'`, `'fc00:'`; contrast `'fe80'`, `'fd00'`, `'fec0::1'`) | `true` for the first five, `false` for the contrast values. Any text that starts with `fe80:`, `fc??:` or `fd??:` is private, even when it is not a valid address. `ip.isLoopback('fe80::2')` is `false`. | lib/ip.js:330-331 |
| Q88 | `isPrivate`, `isPublic` | `ip.isPrivate('0.0.0.0')` (also `'0.0.0.1'`) | `false`; `isPublic` is `true`. | lib/ip.js:325-333 |
| Q89 | `isPrivate`, `isPublic` | `ip.isPrivate('localhost')` (also `'1.2.3.4.5'`, `'10.0.0.1/8'`, `' 10.0.0.1'`, `'10.0.0.1\n'`, `'::1 '`, `'-1'`, `'::ffff:10.0.0.1.5'`) | `Error: invalid ipv4 address` (message in lowercase). | lib/ip.js:315-319 |
| Q90 | `isPrivate`, `isPublic` | `ip.isPrivate(undefined)` (also `null`, `-1`, `1.5`, `NaN`, `true`, `{}`, `Buffer.from([10,0,0,1])`) | `TypeError: Cannot read properties of undefined (reading 'split')` (`null`: `... of null (reading 'split')`; the others: `TypeError: addr.split is not a function`). `ip.isPrivate(0)`, `ip.isPrivate([])` and `ip.isPrivate(167772161)` return `false`. | lib/ip.js:316 (`ip.normalizeToLong`), 446 |
| Q91 | `isLoopback` | `ip.isLoopback(undefined)` (also `null`, `{}`, `true`, `-1`, `NaN`) | `false`; it never throws for these. | lib/ip.js:342-352 |
| Q92 | `isPublic` | `ip.isPublic('localhost')` | `Error: invalid ipv4 address`. `isPublic` throws wherever `isPrivate` throws. | lib/ip.js:337,318 |
| Q93 | `loopback` | `ip.loopback('ipv6')` (also `6`, `'IPV6'`) | `'fe80::1'`, not `'::1'`. | lib/ip.js:365 |
| Q94 | `loopback` | `ip.loopback('')` (also `null`, `0`, `false`, `undefined`, no argument) | `'127.0.0.1'`. Falsy families default to IPv4. | lib/ip.js:103,359 |
| Q95 | `loopback` | `ip.loopback('foo')` (also `'ipv 4'`) | `Error: family must be ipv4 or ipv6`. | lib/ip.js:361-363 |
| Q96 | `loopback` | `ip.loopback(5)` (also `{}`, `true`, `['ipv6']`) | `TypeError: family.toLowerCase is not a function`. | lib/ip.js:103 |
| Q97 | `address` (host-dependent) | `ip.address('public')` under Interface_Fixture_F (also `ip.address('private')`, `('public','ipv6')`, `('private','ipv6')`) | `'192.168.1.20'` for `'public'` and `'203.0.113.7'` for `'private'`; `('public','ipv6')` gives `'fe80::1234'` and `('private','ipv6')` gives `'2001:db8::7'`. The words are swapped: `'public'` returns a private address. | lib/ip.js:419-420 |
| Q98 | `address` (host-dependent) | `ip.address('nonexistent')` under Interface_Fixture_F (also on a real host with `'definitely-not-a-nic'`, `'__proto__'`, `'constructor'`, `'toString'`) | `TypeError: Cannot read properties of undefined (reading 'filter')`; for `'__proto__'`, `'constructor'`, `'toString'`: `TypeError: interfaces[name].filter is not a function`. | lib/ip.js:396 |
| Q99 | `address` (host-dependent) | `ip.address('lo')` under Interface_Fixture_F | `'127.0.0.1'`. A named interface returns its first address of the family even when it is a loopback address. | lib/ip.js:395-404 |
| Q100 | `address` (host-dependent) | `ip.address('eth2', 'ipv6')` under Interface_Fixture_F (also `ip.address('eth0','foo')`) | `undefined` for both. The named branch does not validate the family. | lib/ip.js:396-402 |
| Q101 | `address` (host-dependent) | `ip.address(undefined, 'foo')` under Interface_Fixture_F | `Error: family must be ipv4 or ipv6` (thrown by `loopback` after no address matched). | lib/ip.js:426,361-363 |
| Q102 | `address` (host-dependent) | `ip.address(undefined, 'ipv6')` with `os.networkInterfaces = () => ({lo:[{address:'127.0.0.1', family:'IPv4', internal:true}]})` (also `ip.address()`, `ip.address('public')`, `ip.address('private')` and the stub `() => ({})`) | `'fe80::1'` for the IPv6 call; `'127.0.0.1'` for the others. With no usable address the function returns the loopback address. | lib/ip.js:426 |
| Q103 | `address` (host-dependent) | `ip.address('')` under Interface_Fixture_F (also `0`, `null`, `['eth0']`) | `'203.0.113.7'` for `''`, `0` and `null` (same as `ip.address()`). `['eth0']` is used as the key `'eth0'` and gives `'203.0.113.7'`. | lib/ip.js:395 |
| Q104 | `address` (host-dependent) | stub `os.networkInterfaces = () => ({x:[d]})` with `d = {address:'1.2.3.4', family:'IPv4'}`, then `ip.address()` | `d.family` is `'ipv4'` afterwards (with `ip.address('x')` it stays `'IPv4'`). The unnamed branch writes the normalized family back into the objects returned by `os.networkInterfaces()`. | lib/ip.js:412 |
| Q105 | `address` (host-dependent) | `ip.address()` on the real host | A string (the first non-loopback IPv4 address, or `'127.0.0.1'`). The value depends on the machine. | lib/ip.js:3,384 |
| Q106 | `toLong` | `ip.toLong('256.0.0.0')` | `0`. | lib/ip.js:431-435 |
| Q107 | `toLong` | `ip.toLong('1.2.3')` (also `'1'`, `'3.4'`) | `66051` (`'1'`: `1`; `'3.4'`: `772`). Short forms are not expanded; compare `ip.normalizeToLong('1.2.3')` = `16908291`. | lib/ip.js:431-435 |
| Q108 | `toLong` | `ip.toLong('')` (also `'abc'`, `'::1'`) | `0` (`NaN >>> 0`). | lib/ip.js:433-435 |
| Q109 | `toLong` | `ip.toLong('1.2.3.4.5')` (also `'1.2.3.4.5.6'`, `'1.1.1.1.1.1.1.1.1'`) | `33752069` (`50595078`, `16843009`). Extra parts shift earlier parts out of range. | lib/ip.js:431-435 |
| Q110 | `toLong` | `ip.toLong('0x7f.0.0.1')` (also `'1.2.3.0x10'`) | `2130706433` (`16909072`). `parseInt` without radix reads the `0x` prefix. | lib/ip.js:433 |
| Q111 | `toLong` | `ip.toLong('012.1.2.3')` (also `'08.08.08.08'`) | `201392643` (`134744072`). Leading zeros are decimal here, unlike `normalizeToLong`. | lib/ip.js:433 |
| Q112 | `toLong` | `ip.toLong('1.2.3.4abc')` (also `' 1.2.3.4'`, `'1.2.3. 4'`) | `16909060`. `parseInt` ignores trailing junk and leading whitespace. | lib/ip.js:433 |
| Q113 | `toLong` | `ip.toLong('-1.0.0.0')` (also `'1.2.3.-4'`) | `4278190080` (`16909052`). | lib/ip.js:432-435 |
| Q114 | `toLong` | `ip.toLong('4294967296')` (also `'999.999.999.999'`) | `0` (`3941264103`). Values wrap modulo 2^32. | lib/ip.js:435 |
| Q115 | `toLong` | `ip.toLong(1)` (also `[]`, `{}`, `true`, `Buffer`; `undefined`, `null`) | `TypeError: ip.split is not a function` (`undefined`: `Cannot read properties of undefined (reading 'split')`; `null`: `... of null (reading 'split')`). | lib/ip.js:431 |
| Q116 | `fromLong` | `ip.fromLong(-1)` (also `-2`, `-1.5`) | `'255.255.255.255'` (`'255.255.255.254'`, `'255.255.255.255'`). | lib/ip.js:439-442 |
| Q117 | `fromLong` | `ip.fromLong(4294967296)` (also `4294967297`, `4294967301`, `-4294967296`) | `'0.0.0.0'` (`'0.0.0.1'`, `'0.0.0.5'`, `'0.0.0.0'`). Values wrap modulo 2^32. | lib/ip.js:439-442 |
| Q118 | `fromLong` | `ip.fromLong(1.9)` (also `1.5`) | `'0.0.0.1'`. Fractions are truncated. | lib/ip.js:439-442 |
| Q119 | `fromLong` | `ip.fromLong(undefined)` (also `null`, `NaN`, `Infinity`, `-Infinity`, `'abc'`, `''`, `false`, `[]`, `{}`, no argument) | `'0.0.0.0'`. | lib/ip.js:439-442 |
| Q120 | `fromLong` | `ip.fromLong('2130706433')` (also `'1'`, `true`, `[1]`, `{valueOf(){return 16909060}}`) | `'127.0.0.1'` (`'0.0.0.1'`, `'0.0.0.1'`, `'0.0.0.1'`, `'1.2.3.4'`). Strings, booleans and objects are converted to numbers. | lib/ip.js:439-442 |
| Q121 | `fromLong` | `ip.fromLong(1e21)` | `'222.160.0.0'`. | lib/ip.js:439-442 |
| Q122 | `fromLong` | `ip.fromLong(1n)` (also `Symbol()`) | `TypeError: Cannot mix BigInt and other types, use explicit conversions` (`Symbol()`: `TypeError: Cannot convert a Symbol value to a number`). | lib/ip.js:439 |
| Q123 | `normalizeToLong` | `ip.normalizeToLong('127.1')` (also `'127.0.1'`) | `2130706433`. Two- and three-part (inet_aton style) forms are accepted. | lib/ip.js:474-481 |
| Q124 | `normalizeToLong` | `ip.normalizeToLong('')` (also `'1.2.3.4.5'`, `'256.1'`, `'1.'`, `'.1'`, `' 1'`, `'-1'`, `'+1'`, `'1e1'`, `'0x'`, `'0xg'`, `'0x-1'`, `'127.0.0.1\n'`) | `-1` (an error marker, not an exception). | lib/ip.js:465,475,479,483,487 |
| Q125 | `normalizeToLong` | `ip.normalizeToLong('0x1g')` (also `'0x7fz.1'`, `'0x7f.0x1g'`, `'0x7f 1'`) | `1` (`'0x7fz.1'` and `'0x7f.0x1g'`: `2130706433`; `'0x7f 1'`: `127`). Hex parts are read with `parseInt(part, 16)`, which stops at the first invalid character. | lib/ip.js:448-449 |
| Q126 | `normalizeToLong` | `ip.normalizeToLong('0x0x1')` | `0`. | lib/ip.js:449 |
| Q127 | `normalizeToLong` | `ip.normalizeToLong('4294967296')` (also `'0x100000000'`) | `0` (wraps through `>>> 0`). | lib/ip.js:472,490 |
| Q128 | `normalizeToLong` | `ip.normalizeToLong('99999999999')` | `1215752191`. A single part has no range check. | lib/ip.js:472,490 |
| Q129 | `normalizeToLong` | `ip.normalizeToLong('08')` (also `'09.1.1.1'`, `'127.08'`) | `-1`. A leading-zero part with digits 8 or 9 is neither octal nor decimal. | lib/ip.js:451-462 |
| Q130 | `normalizeToLong` | `ip.normalizeToLong('00')` (also `'000'`, `'00.1'`, `'01'`, `'010'`) | `0` (`'00.1'`: `1`; `'01'`: `1`; `'010'`: `8`). | lib/ip.js:451-453 |
| Q131 | `normalizeToLong` | `ip.normalizeToLong('127.256')` | `2130706688`. The last part may be up to `0xffffff`. | lib/ip.js:475-476 |
| Q132 | `normalizeToLong` | `ip.normalizeToLong('1.2.3')` | `16908291`. | lib/ip.js:479-480 |
| Q133 | `normalizeToLong` | `ip.normalizeToLong(1)` (also `{}`, `[]`, `true`, `Buffer.from('1')`; `undefined`, `null`) | `TypeError: addr.split is not a function` (`undefined`: `Cannot read properties of undefined (reading 'split')`; `null`: `... of null (reading 'split')`). | lib/ip.js:446 |

Quirk count: 133 (Q1 to Q133).
