# Resurrection of querystring@0.2.1

## Why it died

- Deprecated in the npm registry. The message for `0.2.1` is "The querystring API is considered Legacy. new code should use the URLSearchParams API instead." (npm registry, read 2026-12-02).
- Last publish: `querystring@0.2.1` on 2021-02-15, and it is still the `latest` dist-tag. The previous release `0.2.0` was published on 2013-03-05. The registry lists 5 versions in total, and the package record was last modified on 2022-06-25 (the deprecation).
- Maintainers listed in the registry: `gozala` and `medikoo`. Nothing was published after the deprecation.
- The source repository `Gozala/querystring` is not archived. GitHub REST API (unauthenticated, read 2026-12-02) reports a last push on 2026-06-27 and 16 open issues.
- No open advisory: OSV.dev returns none for this package (see "Advisories found").

## Advisories found

OSV.dev query for `querystring` (npm) at the exact version `0.2.1`, run on 2026-12-02 (`POST https://api.osv.dev/v1/query` with `{"package":{"name":"querystring","ecosystem":"npm"},"version":"0.2.1"}`): the response was `{}`. OSV.dev returned no advisory for `querystring@0.2.1`.

A second query for the package name without a version also returned `{}`, so OSV.dev holds no advisory for any version of `querystring` (npm).

The Reverse_Spec Quirks about `decode` key handling (`__proto__`, `constructor`, `prototype`) are not linked to any advisory. The first Exorcist run was an advisory review. The second Exorcist run (2026-12-02) read the Witness prototype-pollution probe results and found that no change was needed (see "What changed" and "Unfixed advisories").

## What changed

Tooling (Surgeon, see `CREW-LOG.md`):

- Strict TypeScript port in `src/decode.ts`, `src/encode.ts`, `src/querystring.ts`, `src/named.ts` and `src/index.ts` with the same 4 exports (`decode`, `parse`, `encode`, `stringify`) and no other export.
- CJS entry (`dist/index.cjs`) and ESM entry (`dist/index.js`) plus type declarations (`dist/index.d.ts`, `dist/index.d.cts`).

Source changes (Exorcist, first run, advisory review, and second run, after the Witness probe results): none. `src/` is unchanged, and the behavior is identical to `querystring@0.2.1`.

Prototype-pollution review (Exorcist, second run). The Witness probes in `revived/querystring/test/prototype-pollution.test.ts` call `parse` on the original (`original-querystring`, 0.2.1) and on the revived CJS and ESM entries. `decode` is the same function as `parse` in each entry, so the probes cover both names. There are 41 probes, plus one probe with a malformed escape (`__proto__=x&%`), each run against all 3 entries. After each call the test checks `Object.prototype`, `Array.prototype`, `Function.prototype` and `String.prototype` for added, removed or changed properties. It also checks whether `x`, `z` or `polluted` became visible on a fresh `{}`, and whether the returned object's prototype was replaced.

Keys and forms tested:

| Key | Forms tested | Finding |
| --- | --- | --- |
| `__proto__` | plain (`__proto__=x`, `__proto__`, `__proto__=`, mixed with other keys), percent-encoded (`%5F%5Fproto%5F%5F=x`, lowercase hex `%5f%5fproto%5f%5f=x`), repeated (`__proto__=a&__proto__=b`), custom separators (`sep` `;`, `eq` `:`) | The key is dropped. The returned object is a plain object, and the inherited `__proto__` setter ignores the string value. Other keys in the same query string are kept. |
| `__proto__` | bracketed (`__proto__[x]=1`, `__proto__[polluted]=1`, `__proto__[__proto__][x]=1`), dotted (`__proto__.x=1`, `__proto__.polluted=1`), percent-encoded brackets (`__proto__%5Bx%5D=1`), repeated bracketed (`__proto__[x]=1&__proto__[x]=2`) | The key stays a flat literal own key such as `"__proto__[x]"`. No nesting happens. Repeats become an array under that literal key. |
| `constructor` | plain (`constructor=x`, `constructor`), percent-encoded (`%63onstructor=x`), repeated (`constructor=a&constructor=b`) | An own string property that shadows the inherited `constructor`. Repeats become an array. `Object.prototype.constructor` is unchanged. |
| `constructor` | bracketed (`constructor[prototype][x]=1`, `[z]`, `[polluted]`), dotted (`constructor.prototype.x=1`), percent-encoded brackets, repeated bracketed | Flat literal own keys, no nesting. |
| `prototype` | plain (`prototype=x`, `prototype`), bracketed (`prototype[x]=1`, `constructor[prototype]=x`), dotted (`prototype.x=1`), percent-encoded (`%70rototype=x`, `prototype%5Bx%5D=1`), repeated | Ordinary own keys (nothing inherited to shadow), or flat literal keys for the bracketed and dotted forms. |
| combined | `__proto__=x&constructor=y&prototype=z`, and `__proto__[x]=1&constructor[prototype][z]=2&prototype[polluted]=3` | `__proto__` is dropped and the other two become own keys, or all three stay flat literal keys. |

Result: no probe modified `Object.prototype`, `Array.prototype`, `Function.prototype` or `String.prototype`. No probe made `x`, `z` or `polluted` visible on a fresh `{}`. `parse` never replaced the returned object's prototype, which stays `Object.prototype` (whose own prototype is `null`). The malformed-escape probe throws `URIError: URI malformed` and leaves every prototype unchanged. The revived CJS and ESM entries returned the same findings as the original on every probe.

Decision: no prototype pollution is demonstrated, so no `src/` change was made and no Behavior_Change was recorded. Dropping `__proto__` keys and returning `constructor` and `prototype` as ordinary own properties are Quirks of the original, and the revived package keeps them exactly. A caller that reads `result.constructor` after parsing untrusted input gets a string or an array instead of a function. That is a hazard in the caller, and it is the original's observable behavior, so it stays.

Checks on the unchanged `src/`: `npm run build -w revived/querystring` and `npm run typecheck -w revived/querystring` both exit 0, and `npm test -w revived/querystring` passes (50 tests in 2 files).

## CVEs fixed

No CVEs fixed

## Behavior changes

No behavior changes: identical to the original on every tested input

## Change predicates

None. No Behavior_Change is defined, so there is no Change_Predicate.

## Unfixed advisories

None. OSV.dev returned no advisory for `querystring@0.2.1`, and no advisory is pending.

Resolved (not an advisory): the prototype-pollution question for `decode` and `parse` with the keys `__proto__`, `constructor` and `prototype` was decided in the second Exorcist run. The Witness probes showed no prototype modification and no prototype replacement, so no change was needed. The tested inputs and findings are in "What changed".

## Test evidence

The differential property tests in `revived/querystring/test/` compare the original (through the Original_Alias `original-querystring`) with the Revived_Package on generated inputs. The evidence source is `revived/querystring/certificate.json`, written by `npm run certify -- querystring`. The property count, input count and outcome are in that file.

## Credits and license

The original `querystring` package is by Irakli Gozalishvili (`Gozala/querystring`, MIT, copyright 2012). The Exhume revival is a derivative work of `querystring@0.2.1`. `revived/querystring/LICENSE` keeps the original copyright and permission notice and adds a line for the revival, and `package.json` declares `"license": "MIT"` and ships `LICENSE` in `files`.
