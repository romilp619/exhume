# Resurrection of ip@2.0.1

## Why it died

- Last publish: `ip@2.0.1` on 2024-02-19, and it is still the `latest` dist-tag (npm registry, read 2026-12-02).
- Open advisory with no fixed version: OSV.dev lists `GHSA-2p57-rm9w-gvfp` (CVE-2024-29415) with the affected range "introduced 0, last affected 2.0.1" and no `fixed` event, so no published release fixes it.
- Little maintenance: the source repository `indutny/node-ip` had its last push on 2024-08-20 and 88 open issues (GitHub REST API, unauthenticated, read 2026-12-02).
- Not deprecated in the npm registry, and the repository is not archived.

## Advisories found

OSV.dev query for `ip` (npm) at the exact version `2.0.1`, run on 2026-12-02 (`POST https://api.osv.dev/v1/query`, details from `GET https://api.osv.dev/v1/vulns/GHSA-2p57-rm9w-gvfp`):

| OSV id | Aliases | Summary |
| --- | --- | --- |
| `GHSA-2p57-rm9w-gvfp` | `CVE-2024-29415` | ip SSRF improper categorization in isPublic (CWE-918, severity HIGH, CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H) |

The query returned no other advisory. The earlier advisory CVE-2023-42282, which CVE-2024-29415 completes, is not returned for 2.0.1.

## What changed

Tooling (Surgeon, see `CREW-LOG.md`):

- Strict TypeScript port in `src/ip.ts` with the same 20 exports, no other export.
- CJS entry (`dist/index.cjs`) and ESM entry (`dist/index.js`), both with every export as a named export and as the default export, plus type declarations (`dist/index.d.ts`, `dist/index.d.cts`).

Source change for CVE-2024-29415 (Exorcist), all in `src/ip.ts`:

- Added the internal helpers `canonicalAddress`, `parseStrictIPv6` and `formatCanonicalIPv6`. They are not exported.
- `isLoopback` and `isPrivate` now run the original checks (unchanged code, renamed internally to `isLoopbackOnCanonical` and `isPrivateOnCanonical`) on `canonicalAddress(addr)` instead of on `addr`.
- `isPublic` is still `!isPrivate(addr)` and follows `isPrivate`.
- Every other export, the export set, the signatures and both module formats are unchanged.

`canonicalAddress(addr)`, the rule that defines the Behavior_Change class (see "Change predicates"):

1. A value that is not a string primitive is returned as given.
2. A string without `:` is an IPv4 spelling. When `ip.normalizeToLong(s)` is not negative, the canonical text is `ip.fromLong(ip.normalizeToLong(s))`, a dotted decimal quad. Otherwise the string is returned as given.
3. A string with `:` is parsed as strict IPv6 text: at most 45 characters, only hex digits, `:` and `.`, at most one `::`, 1 to 4 hex digits per group, 8 groups after expanding `::` (which must stand for at least one group), and an optional dotted decimal tail whose four octets are decimal 0 to 255 without leading zeros (the tail counts as two groups). When it does not parse, the string is returned as given.
4. For a parsed IPv6 address with 16 bytes: if the first 10 bytes are zero and bytes 10 and 11 are `ffff` (IPv4-mapped), the canonical text is `::ffff:a.b.c.d` (lowercase, dotted decimal of the last four bytes). Otherwise the canonical text is the lowercase, zero-compressed text that `ip.toString` returns for the same 16 bytes.

## CVEs fixed

- `CVE-2024-29415` (`GHSA-2p57-rm9w-gvfp`): `isPublic`, `isPrivate` and `isLoopback` classified non-canonical spellings of loopback and private addresses as public. Affected functions: `isPublic`, `isPrivate`, `isLoopback`.

## Behavior changes

Every call below is `fn(...exampleInputs)`. Outputs were observed by running `ip@2.0.1` through the Original_Alias `original-ip` and the built `dist/index.cjs`, and are recorded in `behavior-changes.json`.

| CVE | Function | Example inputs | Original output | Revived output |
| --- | --- | --- | --- | --- |
| `CVE-2024-29415` | `isLoopback` | `["127.1"]` | `false` | `true` |
| `CVE-2024-29415` | `isPrivate` | `["127.1"]` | `false` | `true` |
| `CVE-2024-29415` | `isPublic` | `["127.1"]` | `true` | `false` |
| `CVE-2024-29415` | `isLoopback` | `["0x7f.1"]` | `true` | `true` |
| `CVE-2024-29415` | `isPrivate` | `["0x7f.1"]` | `true` | `true` |
| `CVE-2024-29415` | `isPublic` | `["0x7f.1"]` | `false` | `false` |
| `CVE-2024-29415` | `isLoopback` | `["012.1.2.3"]` | `false` | `false` |
| `CVE-2024-29415` | `isPrivate` | `["012.1.2.3"]` | `false` | `true` |
| `CVE-2024-29415` | `isPublic` | `["012.1.2.3"]` | `true` | `false` |
| `CVE-2024-29415` | `isLoopback` | `["01200034567"]` | `false` | `false` |
| `CVE-2024-29415` | `isPrivate` | `["01200034567"]` | `false` | `true` |
| `CVE-2024-29415` | `isPublic` | `["01200034567"]` | `true` | `false` |
| `CVE-2024-29415` | `isLoopback` | `["000:0:0000::01"]` | `false` | `true` |
| `CVE-2024-29415` | `isPrivate` | `["000:0:0000::01"]` | `false` | `true` |
| `CVE-2024-29415` | `isPublic` | `["000:0:0000::01"]` | `true` | `false` |
| `CVE-2024-29415` | `isLoopback` | `["::fFFf:127.0.0.1"]` | `false` | `true` |
| `CVE-2024-29415` | `isPrivate` | `["::fFFf:127.0.0.1"]` | `false` | `true` |
| `CVE-2024-29415` | `isPublic` | `["::fFFf:127.0.0.1"]` | `true` | `false` |

Notes on the six example inputs (Requirement 10.3 to 10.6):

- `["0x7f.1"]` is listed because Requirement 10.9 names it, but `ip@2.0.1` already returns `isLoopback` true, `isPrivate` true and `isPublic` false for it (the `0x7f.` prefix is matched literally, Quirk Q76). Its original and revived outputs are equal, so it is not a member of the Behavior_Change class and does not match `changedByCve2024_29415`.
- `["012.1.2.3"]` and `["01200034567"]` resolve to `10.1.2.3` and `10.0.57.119`: private, not loopback. `isLoopback` is `false` in both versions, and is listed with equal outputs for completeness.
- `["127.1"]` resolves to `127.0.0.1`. `["000:0:0000::01"]` resolves to `::1`. `["::fFFf:127.0.0.1"]` resolves to `::ffff:127.0.0.1`.

The Behavior_Change class: the outputs of `isLoopback`, `isPrivate` and `isPublic` change exactly for a string primitive that has a canonical form (rule above) and for which `ip@2.0.1` answers differently for the raw string than for its canonical form. In practice these are:

- IPv4 spellings with fewer than four parts (`127.1`, `127.0.0`), hexadecimal or octal parts, and single integer forms (decimal, hexadecimal, octal) that `normalizeToLong` resolves, where `ip@2.0.1` did not normalize the address for the check. Examples: `012.1.2.3`, `01200034567`, `167772161` (`isPrivate` and `isPublic` change), `017700000001` (all three change), and `127.0x70x10` (`normalizeToLong` resolves it to `127.0.0.112`).
- Zero-padded, upper-case or uncompressed IPv6 spellings that resolve to `::`, `::1`, `fe80::1`, an `fe80:` prefix, a `fc` or `fd` prefix or an IPv4-mapped address: `000:0:0000::01`, `0:0:0:0:0:0:0:1`, `::0001`, `::0`, `FE80:0:0:0:0:0:0:1`.
- IPv4-mapped IPv6 spellings in mixed case, hexadecimal or with extra zero groups: `::fFFf:127.0.0.1`, `::ffff:7f00:1`, `::ffff:0a00:0001`, `0:0:0:0:0:ffff:10.0.0.1`.

One member of the class changes from private or loopback to public: a dotless, leading-zero string made only of the digits 0 to 7 that `Number()` read as a decimal integer. Example: `isLoopback("00000002130706433")` was `true` (decimal 2130706433) and is now `false`, because `normalizeToLong` reads the string as octal, which resolves to `17.99.141.27` (the same octal reading as `01200034567` in Requirement 10.5, and the reading of `inet_aton` and the WHATWG URL parser). `isPrivate` and `isPublic` change with it.

Not changed (outside the class): strings with no canonical form (`localhost`, `1.2.3.4.5`, `::1 `, `127.0.0.1abc`, `0b1111111000000000000000000000001`, `fe80:`, `::127.0.0.1`, `::ffff:127.1`), which keep their original result or their original `Error: invalid ipv4 address`; values that are not string primitives (numbers, bigints, arrays, objects); addresses that are already canonical; and every other export.

## Change predicates

### `changedByCve2024_29415`

Applies to: `isLoopback`, `isPrivate`, `isPublic`.

Rule, a total and deterministic function of `(fn, addr)` that uses only `ip@2.0.1` through the Original_Alias and never the Revived_Package:

1. `typeof addr === "string"`, and
2. `canonicalAddress(addr)` as defined above is a string (the input has a canonical form; rule 1 to 4 under "What changed"), and
3. the outcome of the original `fn(addr)` differs from the outcome of the original `fn(canonicalAddress(addr))`. An outcome is the returned boolean, or the thrown error as `(name, message)`.

The predicate returns `false` for every other input. The Witness implements `canonicalAddress` in `revived/ip/test/change-predicates.ts` from rules 1 to 4, using the original `normalizeToLong` and `fromLong` for IPv4 spellings.

Reference output for inputs that match: "classify the canonical form of the resolved address", that is `originalIp[fn](canonicalAddress(addr))` with the original `ip@2.0.1`. The Revived_Package must return this value for every matching input (Requirement 10.7).

For inputs that do not match, the Revived_Package returns `originalIp[fn](addr)` or throws an Identical_Error (same `name`, `message` and constructor), as in Requirement 10.8.

## Unfixed advisories

None. `GHSA-2p57-rm9w-gvfp` / `CVE-2024-29415` is the only advisory OSV.dev returned for `ip@2.0.1`, and it is fixed.

## Test evidence

The differential property tests in `revived/ip/test/` compare the original (through the Original_Alias `original-ip`) with the Revived_Package on generated dotted, hexadecimal, octal, integer-form, zero-padded IPv6, IPv4-mapped and arbitrary strings. The evidence source is `revived/ip/certificate.json`, written by `npm run certify -- ip`. The property count, input count and outcome are in that file.

## Credits and license

The original `ip` package is by Fedor Indutny (`indutny/node-ip`, MIT, copyright 2012). The Exhume revival is a derivative work of `ip@2.0.1`. `revived/ip/LICENSE` keeps the original copyright and permission notice and adds a line for the revival, and `package.json` declares `"license": "MIT"` and ships `LICENSE` in `files`.
