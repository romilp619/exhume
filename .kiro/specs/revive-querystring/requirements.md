# Reverse_Spec: querystring@0.2.1

## Introduction

This document is the Reverse_Spec of the Original_Package `querystring@0.2.1` (npm package `querystring`, Revived_Package folder `revived/querystring`). `querystring` is a port of Node's legacy `querystring` module for engines that lack it. `decode`/`parse` turns a query string such as `a=1&b=2&a=3` into a plain object (`{ a: ['1', '3'], b: '2' }`). `encode`/`stringify` turns an object into a query string. It has no dependencies and loads no Node built-in. The package is deprecated on the npm registry with the message "The querystring API is considered Legacy. new code should use the URLSearchParams API instead."

Source read (published tarball `https://registry.npmjs.org/querystring/-/querystring-0.2.1.tgz`, integrity `sha512-wkvS7mL/JMugcup3/rMitHmd9ecIGd2lhFhK9N3UUQ450h66d1r3Y9nvXzQAW1Lq+wyx61k/1pfKS5KuKiyEbg==`, installed with `npm install --prefix <tmpdir> querystring@0.2.1` into `%TEMP%\exhume-qs-arch`, outside the repository):

- `package.json` (`main` is `index.js`; there is no `module`, `exports`, `browser`, `type` or `types` field; there is no `files` field).
- `index.js` (4 lines). Line references such as `index.js:3` refer to this file at this version.
- `decode.js` (80 lines, 2399 bytes). Line references such as `decode.js:70` refer to this file.
- `encode.js` (64 lines, 2106 bytes). Line references such as `encode.js:50` refer to this file.
- `index.d.ts`, `decode.d.ts`, `encode.d.ts` (type declarations only; they contain no runtime code).

Date read: 2026-12-02 (UTC). All behavior below was observed by running the installed original under Node v24.14.0 on win32, with literal inputs chosen by the Archaeologist. No code from the README or from fetched content was evaluated.

Important loading note for the Surgeon and the Witness: `require('querystring')` inside Node always returns Node's **built-in** `querystring` module, never the npm package (Node resolves built-in names first). Its export set is `["decode","encode","escape","parse","stringify","unescape","unescapeBuffer"]`, which differs from the original. All observations here load the npm package by absolute path, `require(path.join(<tmpdir>, 'node_modules', 'querystring'))`. The differential tests must load the original through an npm alias such as `"original-querystring": "npm:querystring@0.2.1"` and require the alias name.

Advisory note (neutral): this task did not include an OSV.dev lookup, so no Quirk below is linked to a specific advisory. The Quirks about key handling in `decode` (Q18 to Q21: `__proto__`, `constructor`, `prototype`), the `maxKeys` limit (Q13, Q14, Q17) and the unlimited `encode` input (Q33) are recorded as the original behavior. The Exorcist decides what changes.

## Glossary

- **qs**: The module object returned by loading `querystring@0.2.1` (the plain `exports` object of `index.js`).
- **qs.decode**, **qs.parse**: The functions stored under those names on `qs`. They are the same function object (`index.js:3`, `exports.decode = exports.parse = require('./decode')`). Each is the system named in the EARS clauses of Requirements 1 and 2.
- **qs.encode**, **qs.stringify**: The functions stored under those names on `qs`. They are the same function object (`index.js:4`). Each is the system named in the EARS clauses of Requirements 3 and 4.
- **Segment**: One element of `qs.split(sep)` in `decode`, that is, one piece of the input string between separators (`decode.js:41`).
- **Pair_Limit**: The number of Segments that `decode` processes. It is `min(segment count, maxKeys)` when `maxKeys > 0`, otherwise the segment count (`decode.js:43-52`).
- **Plain_Result**: The object returned by `decode`. It is an object literal `{}` created in `decode.js:34`, so its prototype is `Object.prototype`.
- **Primitive_Text**: The result of the internal function `stringifyPrimitive` (`encode.js:24-38`): a `string` stays as is, a `boolean` becomes `'true'` or `'false'`, a finite `number` is returned as the number, and every other value (non-finite numbers, `null`, `undefined`, objects, arrays, functions, `bigint`, `symbol`) becomes `''`.
- **Encoded_Text**: `encodeURIComponent(Primitive_Text(x))`.
- **Own_Keys**: `Object.keys(obj)`, the own enumerable string-keyed properties of `obj` in the engine's order (integer-like keys in ascending numeric order first, then other keys in insertion order).
- **Malformed_Escape**: Any text that `decodeURIComponent` rejects with a `URIError`: a `%` not followed by two hex digits, or a percent-encoded byte sequence that is not valid UTF-8 (for example `%FF`, `%C0%80`, `%ED%A0%80`, `%E0%A4%A`).
- **Lone_Surrogate**: A UTF-16 code unit in the range `U+D800` to `U+DFFF` that is not part of a valid pair. `encodeURIComponent` rejects it with a `URIError`.
- **Node-version-dependent**: A result whose text comes from the JavaScript engine's own error messages or from Node's module loader and may differ between Node versions.
- **Host-dependent**: A result that depends on the machine. No behavior of `querystring@0.2.1` is host-dependent.
- **Quirk**: As defined in `.kiro/specs/resurrection/requirements.md`. Each Quirk has an ID `Q<n>` in the Quirks section.

## Module format and export set

### Module formats

THE module format of `querystring@0.2.1` is **CJS only**. Evidence:

- `package.json` has `"main": "index.js"` and no `exports`, `module`, `browser` or `type` field, so Node loads `index.js` as CommonJS.
- `index.js:3-4` assigns the exports with `exports.decode = exports.parse = require('./decode')` and `exports.encode = exports.stringify = require('./encode')`. `decode.js:31` and `encode.js:40` each assign `module.exports = function ...`. The three files contain no `export` or `import` statement. Each file starts with `'use strict'`.
- Loading it from ESM works only through Node's CJS interop. Command `node probe1.mjs` with `import * as ns from './node_modules/querystring/index.js'; import def from './node_modules/querystring/index.js'` printed `Object.keys(ns).sort()` = `["decode","default","encode","module.exports","parse","stringify"]` and `def === require('./node_modules/querystring/index.js')` = `true`. The named ESM exports exist only because Node's CJS lexer detects the `exports.x = exports.y = ...` assignments. This is Node-version-dependent (Q1).
- The package ships type declarations `index.d.ts`, `decode.d.ts`, `encode.d.ts` next to `index.js`. They declare `decode`, `parse`, `encode` and `stringify` as `const` exports with the function types in Requirements 1 to 4. They describe an `options.decodeURIComponent` setting that the runtime ignores (Q15).
- No `exports` field exists, so the files `querystring/decode` and `querystring/encode` can also be loaded directly. `require(<dir>/decode) === qs.decode` and `require(<dir>/encode) === qs.encode` both print `true`. They are not part of the export set below. The Orchestrator decides whether the Revived_Package must keep these two deep paths.

### Exact export-name set

Command: `node -e "const qs=require(require('path').join(process.cwd(),'node_modules','querystring')); console.log(JSON.stringify(Object.keys(qs).sort())); console.log(Object.keys(qs).length)"`

Output:

```
["decode","encode","parse","stringify"]
4
```

`Object.getOwnPropertyNames(qs).sort()` printed the same 4 names, so there are no hidden own properties. `qs.escape`, `qs.unescape`, `qs.unescapeBuffer`, `qs.default` and `qs.__esModule` all print `undefined`. The set is only `decode`, `parse`, `encode` and `stringify`. Every export is a function.

Sorted list (4): `decode`, `encode`, `parse`, `stringify`.

### Default export shape

- `module.exports` is the plain object `exports` (`Object.getPrototypeOf(qs) === Object.prototype` printed `true`). It is not a function and has no `default` or `__esModule` property.
- Own-key insertion order is `parse`, `decode`, `stringify`, `encode` (`exports.decode = exports.parse = ...` assigns `parse` first). All four properties are writable, enumerable and configurable (`[["parse",true,true,true],["decode",true,true,true],["stringify",true,true,true],["encode",true,true,true]]`).
- Alias pairs, confirmed with `qs.decode === qs.parse` (`true`), `qs.encode === qs.stringify` (`true`) and `qs.decode === qs.encode` (`false`):
  - `decode === parse` (one function object).
  - `encode === stringify` (one function object).
- All four functions are anonymous (`name === ''`) and each has `Function.length` 4.
- None of the functions reads `this`. A detached call such as `const f = qs.parse; f('a=1')` returns `{ a: '1' }`, and `const g = qs.stringify; g({a:1})` returns `'a=1'`.

## Requirements

Conventions used in the requirements:

- `<ErrorType>: <message>` gives the constructor name and the exact message.
- `d` stands for `qs.decode` and `e` stands for `qs.encode` in literal examples. Object results are shown in Node `util.inspect` form, so `{ a: '1' }` is the object with the own property `a` equal to `'1'`.
- The message `URI malformed` is the V8 text for a `URIError` from `decodeURIComponent` and `encodeURIComponent`. It is Node-version-dependent. The Witness should compare the constructor (`URIError`) and may skip the message text.
- "Returns an object equal to X" means the same own keys in the same order with `Object.is`-equal values, and a prototype of `Object.prototype`.
- Evidence column entries starting with `run:` give the literal call that was evaluated against the original.

### Requirement 1: decode

**Signature:** `decode(qs?: string, sep?: string, eq?: string, options?: { maxKeys?: number; decodeURIComponent?: Function }): Record<string, string | string[]>`

**Accepted input types:** `qs` is expected to be a string. Any non-string value (`undefined`, `null`, numbers, arrays, objects, `String` objects) is accepted and returns `{}` (Q2). `sep` and `eq` are used when truthy; a falsy value (`undefined`, `null`, `''`, `0`, `false`) selects the default (Q9). A truthy non-string `sep` is passed to `String.prototype.split` and a truthy non-string `eq` is passed to `String.prototype.indexOf`, so numbers, arrays and regular expressions are coerced or interpreted by those methods (Q10). `options` is read only when it is truthy, and only its `maxKeys` property is used, and only when `typeof options.maxKeys === 'number'` (Q14, Q15).

**Return value:** A new Plain_Result whose own enumerable properties are the decoded keys, each mapped to a `string` for a key that occurs once, or to an `Array` of `string` in input order for a key that occurs two or more times. All values are strings. No number or boolean conversion is applied.

#### Acceptance Criteria

1. THE qs.decode SHALL compute `sep = sep || '&'` and `eq = eq || '='` (`decode.js:32-33`) (Q9).
2. IF `qs` is not a string or has length `0`, THEN THE qs.decode SHALL return a new `{}` without reading `sep`, `eq` or `options` (`decode.js:36-38`) (Q2). Examples: `d()`, `d(undefined)`, `d(null)`, `d(123)`, `d([])`, `d(['a=1'])`, `d({})`, `d(new String('a=1'))` and `d('')` each return `{}`.
3. THE qs.decode SHALL return an object whose prototype is `Object.prototype` (Q21).
4. WHEN `qs` is a non-empty string, THE qs.decode SHALL split it with `qs.split(sep)` into Segments (`decode.js:41`) and SHALL process the first Pair_Limit Segments in order (Q13, Q14).
5. WHEN a Segment is processed, THE qs.decode SHALL first replace every `+` with `%20` (`decode.js:55`), then find the first occurrence of `eq` with `x.indexOf(eq)` (`decode.js:56`) (Q6, Q12).
6. WHEN `eq` is found at index `idx`, THE qs.decode SHALL take the key as `x.substr(0, idx)` and the value as `x.substr(idx + 1)` (`decode.js:59-61`), so only the first `eq` splits the Segment (Q5) and an `eq` longer than one character leaves its tail at the start of the value (Q11).
7. WHEN `eq` is not found, THE qs.decode SHALL take the whole Segment as the key and `''` as the value (`decode.js:63-64`) (Q5).
8. THE qs.decode SHALL decode the key and the value each with `decodeURIComponent` (`decode.js:67-68`), so `%2B` gives `+` and the earlier `+` to `%20` replacement gives a space (Q6). WHEN `options.decodeURIComponent` is supplied, THE qs.decode SHALL ignore it (Q15).
9. IF a key or a value of a processed Segment contains a Malformed_Escape, THEN THE qs.decode SHALL throw a `URIError` with the message `URI malformed` and SHALL return no partial result (Q16). Examples: `d('%')`, `d('a=%')`, `d('%=1')`, `d('a=%zz')`, `d('a=%E0%A4%A')`, `d('a=%ED%A0%80')`, `d('a=%C0%80')`, `d('a=%FF')`, `d('a=%4')`, `d('a=%u0041')` and `d('a=1&b=%')` each throw `URIError: URI malformed`.
10. WHEN a Segment lies beyond the Pair_Limit, THE qs.decode SHALL not decode it, so a Malformed_Escape in such a Segment throws nothing (Q17). WHEN `maxKeys` is `2` and `qs` is `'a=1&b=2&%'`, THE qs.decode SHALL return `{ a: '1', b: '2' }`.
11. WHEN the decoded key is not an own property of the result (`Object.prototype.hasOwnProperty.call(obj, k)` is false), THE qs.decode SHALL run `obj[k] = v` (`decode.js:70-71`). WHEN the key is already an own property holding an array, THE qs.decode SHALL push the value onto that array (`decode.js:72-73`). WHEN the key is already an own property holding a non-array, THE qs.decode SHALL replace it with the array `[oldValue, v]` (`decode.js:74-76`) (Q8).
12. WHEN the decoded key is `__proto__`, THE qs.decode SHALL create no property, because the assignment `obj['__proto__'] = v` with a string `v` is ignored by the `Object.prototype.__proto__` setter and `hasOwnProperty` stays false (Q18). Examples: `d('__proto__=x')` returns `{}`, `d('__proto__=x&a=1')` returns `{ a: '1' }`, `d('__proto__=x&__proto__=y')` returns `{}`, `d('__proto__')` returns `{}`, and `d('%5F%5Fproto%5F%5F=x&b=2')` returns `{ b: '2' }`.
13. WHEN the decoded key is `constructor`, `prototype`, `toString`, `valueOf`, `hasOwnProperty` or `__defineGetter__`, THE qs.decode SHALL create an own property with that key, because those names are either not own properties of a fresh `{}` or are not special. Examples: `d('constructor=x')` returns `{ constructor: 'x' }`, `d('constructor=x&constructor=y')` returns `{ constructor: [ 'x', 'y' ] }`, `d('prototype=x')` returns `{ prototype: 'x' }`, `d('prototype=x&prototype=y')` returns `{ prototype: [ 'x', 'y' ] }`, `d('toString=1&toString=2')` returns `{ toString: [ '1', '2' ] }`, `d('hasOwnProperty=1&hasOwnProperty=2')` returns `{ hasOwnProperty: [ '1', '2' ] }`, `d('valueOf=1')` returns `{ valueOf: '1' }` and `d('__defineGetter__=1')` returns `{ __defineGetter__: '1' }` (Q19).
14. THE qs.decode SHALL treat bracket and dot text in keys literally and SHALL not change `Object.prototype` (Q20). Examples: `d('__proto__[polluted]=1')` returns `{ '__proto__[polluted]': '1' }`, `d('__proto__.polluted=1')` returns `{ '__proto__.polluted': '1' }`, `d('constructor[prototype][z]=1')` returns `{ 'constructor[prototype][z]': '1' }`, and `({}).polluted` and `({}).z` stay `undefined`.
15. WHEN `qs` is `'a=1&b=2&a=3'`, THE qs.decode SHALL return `{ a: ['1', '3'], b: '2' }`. WHEN `qs` is `'a=1&a=2&a=3'`, THE qs.decode SHALL return `{ a: ['1', '2', '3'] }` (Q8).
16. WHEN `qs` is `'a'`, THE qs.decode SHALL return `{ a: '' }`, and WHEN `qs` is `'a&b'`, THE qs.decode SHALL return `{ a: '', b: '' }`. WHEN `qs` is `'a='`, THE qs.decode SHALL return `{ a: '' }`. WHEN `qs` is `'=a'`, THE qs.decode SHALL return `{ '': 'a' }`. WHEN `qs` is `'='`, THE qs.decode SHALL return `{ '': '' }`. WHEN `qs` is `'a=b=c'`, THE qs.decode SHALL return `{ a: 'b=c' }` (Q5).
17. WHEN a Segment is empty, THE qs.decode SHALL treat it as the key `''` with value `''` (Q4). Examples: `d('&')` returns `{ '': [ '', '' ] }`, `d('a=1&')` returns `{ a: '1', '': '' }`, `d('a=1&&b=2')` returns `{ a: '1', '': '', b: '2' }` and `d('&&&')` returns `{ '': [ '', '', '', '' ] }`.
18. THE qs.decode SHALL not strip a leading `?` or a `#` fragment (Q3). WHEN `qs` is `'?a=1'`, THE qs.decode SHALL return `{ '?a': '1' }`, and WHEN `qs` is `'a=1#x'`, THE qs.decode SHALL return `{ a: '1#x' }`.
19. WHEN `qs` is `'a+b=c+d'`, THE qs.decode SHALL return `{ 'a b': 'c d' }`. WHEN `qs` is `'a%2Bb=c%2Bd'`, THE qs.decode SHALL return `{ 'a+b': 'c+d' }`. WHEN `qs` is `'a%3Db=1'`, THE qs.decode SHALL return `{ 'a=b': '1' }` (Q6).
20. WHEN `qs` is `'2=a&1=b&x=c&0=d'`, THE qs.decode SHALL return an object whose own keys are, in order, `'0'`, `'1'`, `'2'`, `'x'` (Q7).
21. WHEN `sep` is `';'` and `qs` is `'a=1;b=2'`, THE qs.decode SHALL return `{ a: '1', b: '2' }`, and WHEN `sep` is omitted for the same `qs`, THE qs.decode SHALL return `{ a: '1;b=2' }`. WHEN `sep` is `'&&'` and `qs` is `'a=1&&b=2'`, THE qs.decode SHALL return `{ a: '1', b: '2' }`. WHEN `sep` is `'+'` and `qs` is `'a=1+b=2'`, THE qs.decode SHALL return `{ a: '1', b: '2' }` because the split happens before the `+` replacement.
22. WHEN `sep` is falsy (`''`, `null`, `undefined`, `0`, `false`), THE qs.decode SHALL use `'&'` (Q9). WHEN `eq` is falsy (`''`, `null`, `0`), THE qs.decode SHALL use `'='` (Q9).
23. WHEN `sep` is a truthy non-string, THE qs.decode SHALL pass it to `qs.split` unchanged (Q10). Examples: `d('a=11b=2', 1)` returns `{ a: '', '': '', b: '2' }`, `d('a=1;b=2', /;/)` returns `{ a: '1', b: '2' }`, `d('a=1;b=2', [';'])` returns `{ a: '1', b: '2' }`, and `d('a=1&b=2', {})` returns `{ a: '1&b=2' }`.
24. WHEN `eq` is a truthy non-string, THE qs.decode SHALL pass it to `indexOf`, which coerces it to a string (Q10). Examples: `d('a1b', undefined, 1)` returns `{ a: 'b' }`, `d('a=1', undefined, /=/)` returns `{ 'a=1': '' }` (the regular expression is compared as the text `/=/`), and `d('a=1', undefined, ['='])` returns `{ a: '1' }`.
25. WHEN `eq` is `':'` and `qs` is `'a:1&b:2'`, THE qs.decode SHALL return `{ a: '1', b: '2' }`. WHEN `eq` is `'=>'` and `qs` is `'a=>1&b=>2'`, THE qs.decode SHALL return `{ a: '>1', b: '>2' }`. WHEN `eq` is `'::'` and `qs` is `'a::1'`, THE qs.decode SHALL return `{ a: ':1' }`. WHEN `eq` is `'%3D'` and `qs` is `'a%3D1'`, THE qs.decode SHALL return `{ a: '3D1' }` (Q11).
26. WHEN `eq` is `'+'` and `qs` is `'a+b'`, THE qs.decode SHALL return `{ 'a b': '' }`. WHEN `eq` is `' '` and `qs` is `'a+b=c'`, THE qs.decode SHALL return `{ 'a b=c': '' }`, and WHEN `eq` is `' '` and `qs` is `'a b=c'`, THE qs.decode SHALL return `{ a: 'b=c' }` (Q12).
27. WHEN `options` has `maxKeys` of type `number`, THE qs.decode SHALL use it, and otherwise THE qs.decode SHALL use `1000` (`decode.js:43-46`) (Q14).
28. WHEN `maxKeys > 0` and the Segment count exceeds `maxKeys`, THE qs.decode SHALL process only the first `maxKeys` Segments; for a fractional `maxKeys`, it SHALL process Segments for every integer `i` with `i < maxKeys` (`decode.js:50-52,54`) (Q13, Q14). Examples: for 1001 pairs `k0=0&...&k1000=1000` and no options, the result has 1000 keys and its last key is `k999`; `maxKeys: 2` with `'a=1&b=2&c=3'` returns `{ a: '1', b: '2' }`; `maxKeys: 1` returns `{ a: '1' }`; `maxKeys: 1.5` returns `{ a: '1', b: '2' }`; `maxKeys: 0.5` returns `{ a: '1' }`; `maxKeys: 1000.9` with 1001 pairs returns 1001 keys.
29. WHEN `maxKeys` is `0`, a negative number, `NaN` or `Infinity`, THE qs.decode SHALL process every Segment (Q14). Example: for 1001 pairs, each of `{maxKeys: 0}`, `{maxKeys: -1}`, `{maxKeys: Infinity}` and `{maxKeys: NaN}` returns 1001 keys.
30. WHEN `maxKeys` is not of type `number` (for example `'2'` or `null`), THE qs.decode SHALL use the default `1000` (Q14). Example: for 1001 pairs, `{maxKeys: '2'}` and `{maxKeys: null}` each return 1000 keys.
31. THE qs.decode SHALL count Segments, not distinct keys, against the Pair_Limit (Q13). WHEN `maxKeys` is `2` and `qs` is `'a=1&a=2&b=3'`, THE qs.decode SHALL return `{ a: ['1', '2'] }`.
32. WHEN `options` is falsy or a non-object truthy value (`null`, `'x'`, `5`), THE qs.decode SHALL behave as if no options were given (Q15). WHEN `options` is `{ decodeURIComponent: () => 'X' }` and `qs` is `'a=%41'`, THE qs.decode SHALL return `{ a: 'A' }` (Q15).
33. THE qs.decode SHALL return a result that does not depend on the host and SHALL be callable without a receiver.
34. THE qs.decode SHALL have `Function.length` `4` and an empty `name`.

### Requirement 2: parse

**Signature:** `parse(qs?: string, sep?: string, eq?: string, options?: { maxKeys?: number; decodeURIComponent?: Function }): Record<string, string | string[]>`

**Accepted input types, return value and thrown errors:** Identical to Requirement 1, because `qs.parse` is the same function object as `qs.decode`.

#### Acceptance Criteria

1. THE qs.parse SHALL be the same function object as `qs.decode`, so `qs.parse === qs.decode` is `true` (`index.js:3`).
2. FOR ALL argument lists, THE qs.parse SHALL return a result equal to the result of `qs.decode`, or SHALL throw the same error, with every behavior of Requirement 1 and every Quirk of `decode` (Q2 to Q21).
3. THE qs.parse SHALL be an own, enumerable, writable, configurable property of `qs`, assigned before `qs.decode` in the property order of `qs`.
4. THE qs.parse SHALL be anonymous (`name === ''`) and have `Function.length` `4`.

### Requirement 3: encode

**Signature:** `encode(obj?: object | primitive, sep?: string, eq?: string, name?: string): string`

**Accepted input types:** `obj` is expected to be an object. A value of `typeof` `'object'` (plain objects, arrays, `Date`, `Map`, `String`/`Number` objects, `Buffer`, proxies, `Object.create(null)` objects) is iterated through Own_Keys (Q25). `null` is converted to `undefined` first (Q23). Any value whose `typeof` is not `'object'` (`undefined`, `null` after conversion, strings, numbers, booleans, `bigint`, `symbol`, functions) takes the name path (Q22, Q24). `sep` and `eq` are used when truthy and are inserted into the result without encoding; falsy values select the defaults, and truthy non-strings are coerced with string concatenation or `Array.prototype.join` (Q30). `name` is used only on the name path.

**Return value:** A `string`. On the object path it is the Own_Keys entries joined by `sep`. On the name path it is `''` when `name` is falsy, otherwise one `name<eq>value` pair.

#### Acceptance Criteria

1. THE qs.encode SHALL compute `sep = sep || '&'` and `eq = eq || '='` (`encode.js:41-42`) (Q30).
2. IF `obj` is `null`, THEN THE qs.encode SHALL treat it as `undefined` (`encode.js:43-45`) (Q23).
3. WHEN `typeof obj === 'object'`, THE qs.encode SHALL build one entry for each key `k` of `Object.keys(obj)`, in that order, and SHALL return the entries joined with `sep` after removing falsy (empty) entries (`encode.js:47-57`) (Q25, Q29).
4. THE qs.encode SHALL build the prefix of an entry as `encodeURIComponent(stringifyPrimitive(k)) + eq` (`encode.js:49`).
5. WHEN `Array.isArray(obj[k])`, THE qs.encode SHALL produce one `prefix + Encoded_Text(item)` entry for each array element (using `Array.prototype.map`, which skips holes) and join those entries with `sep` (`encode.js:50-53`) (Q27, Q28). WHEN `obj[k]` is not an array, THE qs.encode SHALL produce `prefix + Encoded_Text(obj[k])` (`encode.js:55`) (Q26).
6. WHEN `obj[k]` is an empty array, or an array that contains only holes, THE qs.encode SHALL omit the key entirely (Q27). Examples: `e({a: []})` returns `''`, `e({a: [], b: 1})` returns `'b=1'` and `e({a: [,]})` returns `''`.
7. WHEN an array contains holes between elements, THE qs.encode SHALL emit an empty segment at each hole (Q27). Example: `e({a: [1, , 3]})` returns `'a=1&&a=3'`.
8. THE qs.encode SHALL convert each value with Primitive_Text (`encode.js:24-38`), so every value that is not a string, boolean or finite number encodes as the empty string (Q26). Examples: `e({a: undefined})`, `e({a: null})`, `e({a: {}})`, `e({a: {b: 1}})`, `e({a: 10n})`, `e({a: Symbol('s')})`, `e({a: () => 1})`, `e({a: new Date(0)})`, `e({a: new Number(1)})`, `e({a: new String('s')})` and `e({a: new Boolean(true)})` each return `'a='`; `e({a: NaN, b: Infinity, c: -Infinity})` returns `'a=&b=&c='`; `e({a: true, b: false})` returns `'a=true&b=false'`.
9. THE qs.encode SHALL format finite numbers with `encodeURIComponent(<number>)` (Q26). Examples: `e({a: -0})` returns `'a=0'`; `e({a: 1e21, b: 0.1, c: 1e-7, d: -5})` returns `'a=1e%2B21&b=0.1&c=1e-7&d=-5'`.
10. WHEN an array element is `undefined`, `null`, an object or a nested array, THE qs.encode SHALL emit `prefix` with an empty value for it (Q28). Examples: `e({a: [undefined, null, {}]})` returns `'a=&a=&a='` and `e({a: [[1, 2]]})` returns `'a='`.
11. THE qs.encode SHALL percent-encode with `encodeURIComponent`, so a space becomes `%20`, `+` becomes `%2B`, and the characters `!'()*~-_.` stay unescaped (Q34). Examples: `e({a: "!'()*~-_."})` returns `"a=!'()*~-_."`; `e({a: 'é😀 &=+/?#%'})` returns `'a=%C3%A9%F0%9F%98%80%20%26%3D%2B%2F%3F%23%25'`; `e({'a b&c=d': 'x'})` returns `'a%20b%26c%3Dd=x'`.
12. WHEN a key is `''`, THE qs.encode SHALL emit `eq` followed by the encoded value. Examples: `e({'': 'x'})` returns `'=x'` and `e({'': ''})` returns `'='`.
13. THE qs.encode SHALL iterate only own enumerable string keys (Q29). Examples: `e(Object.create({inh: 1}))` returns `''`; an object with a non-enumerable `h` and an enumerable `v: 2` returns `'v=2'`; `e({[Symbol('k')]: 1, a: 2})` returns `'a=2'`; `e({__proto__: {a: 1}})` returns `''`; `e(JSON.parse('{"__proto__":1}'))` returns `'__proto__=1'`; `e({constructor: 1, prototype: 2, toString: 3})` returns `'constructor=1&prototype=2&toString=3'`.
14. WHEN keys include integer-like names, THE qs.encode SHALL emit them first in ascending numeric order (Q29). Example: `e({b: 1, a: 2, 10: 'x', 2: 'y'})` returns `'2=y&10=x&b=1&a=2'`.
15. WHEN `obj` is an array, a `String` object, a `Buffer` or another object with index keys, THE qs.encode SHALL emit one entry per index (Q25). Examples: `e(['a', 'b'])` returns `'0=a&1=b'`, `e(new String('ab'))` returns `'0=a&1=b'`, `e(Buffer.from('ab'))` returns `'0=97&1=98'`, `e([])` returns `''`.
16. WHEN `obj` is a `Date`, a `Map`, or a `Number` object, THE qs.encode SHALL return `''` because those have no own enumerable keys. WHEN `obj` is `Object.create(null)` with `a: 1`, THE qs.encode SHALL return `'a=1'`. WHEN `obj` is `new Proxy({a: 1}, {})`, THE qs.encode SHALL return `'a=1'`.
17. WHEN `typeof obj !== 'object'` and `name` is falsy, THE qs.encode SHALL return `''` (`encode.js:61`) (Q22). Examples: `e()`, `e(undefined)`, `e(null)`, `e('abc')`, `e(5)`, `e(true)`, `e(() => 1)`, `e('v', undefined, undefined, 0)`, `e('v', undefined, undefined, '')` and `e('v', undefined, undefined, NaN)` each return `''`.
18. WHEN `typeof obj !== 'object'` and `name` is truthy, THE qs.encode SHALL return `encodeURIComponent(Primitive_Text(name)) + eq + encodeURIComponent(Primitive_Text(obj))` (`encode.js:62-63`) (Q23, Q24). Examples: `e('abc', '&', '=', 'n')` returns `'n=abc'`; `e('a b', '&', '=', 'n m')` returns `'n%20m=a%20b'`; `e(5, undefined, undefined, 'n')` returns `'n=5'`; `e(-0, undefined, undefined, 'n')` returns `'n=0'`; `e(true, undefined, undefined, 'n')` returns `'n=true'`; `e(false, undefined, undefined, 'n')` returns `'n=false'`.
19. WHEN `typeof obj !== 'object'`, `name` is truthy and `obj` is `undefined`, `null`, `NaN`, `Infinity`, a `bigint`, a `symbol` or a function, THE qs.encode SHALL return `name` followed by `eq` and an empty value (Q23, Q26). Examples: `e(undefined, undefined, undefined, 'n')`, `e(null, undefined, undefined, 'n')`, `e(NaN, undefined, undefined, 'n')`, `e(Infinity, undefined, undefined, 'n')`, `e(10n, undefined, undefined, 'n')`, `e(Symbol('s'), undefined, undefined, 'n')` and `e(() => 1, undefined, undefined, 'n')` each return `'n='`.
20. WHEN `name` is a truthy non-string, THE qs.encode SHALL convert it with Primitive_Text (Q24). Examples: `e('v', undefined, undefined, 5)` returns `'5=v'`, `e('v', undefined, undefined, true)` returns `'true=v'`, and `e('v', undefined, undefined, {})` and `e('v', undefined, undefined, ['a'])` each return `'=v'`.
21. WHEN `typeof obj === 'object'`, THE qs.encode SHALL ignore `name` (Q25). Example: `e({a: 1}, '&', '=', 'n')` returns `'a=1'`.
22. WHEN `sep` is `';'` and `eq` is `':'`, THE qs.encode SHALL use them as given. Example: `e({a: 1, b: [2, 3]}, ';', ':')` returns `'a:1;b:2;b:3'`. WHEN `sep` is `'&&'` and `eq` is `'=>'`, `e({a: 1, b: 2}, '&&', '=>')` returns `'a=>1&&b=>2'`. THE qs.encode SHALL not percent-encode `sep` or `eq` (Q30).
23. WHEN `sep` is falsy (`''`, `null`, `0`), THE qs.encode SHALL use `'&'`, and WHEN `eq` is falsy (`null`, `0`, `''`), THE qs.encode SHALL use `'='` (Q30). Examples: `e({a: 1, b: 2}, '')`, `e({a: 1, b: 2}, null, null)` and `e({a: 1, b: 2}, 0, 0)` each return `'a=1&b=2'`; `e('v', '&', '', 'n')` returns `'n=v'`.
24. WHEN `sep` or `eq` is a truthy non-string, THE qs.encode SHALL coerce it to text (Q30). Examples: `e({a: 1, b: 2}, 1, 2)` returns `'a211b22'`; `e({a: 1, b: 2}, true, false)` returns `'a=1trueb=2'` (`false` selects the default `eq`); `e({a: 1, b: 2}, {}, [])` returns `'a1[object Object]b2'` (the empty array is truthy and coerces to `''`); `e({a: 1, b: 2}, [1, 2], '=')` returns `'a=11,2b=2'`; `e('v', '&', 7, 'n')` returns `'n7v'`.
25. IF a key (as `k`), a value, an array element, or `name` is a string that contains a Lone_Surrogate, THEN THE qs.encode SHALL throw a `URIError` with the message `URI malformed` (Q31). Examples: `e({a: '\uD800'})`, `e({'\uDC00': 1})`, `e({a: ['x', '\uD800']})`, `e('\uD800', undefined, undefined, 'n')` and `e('v', undefined, undefined, '\uD800')` each throw `URIError: URI malformed`.
26. THE qs.encode SHALL read `obj[k]` twice for each own key, once for `Array.isArray(obj[k])` and once for the value (`encode.js:50` and `encode.js:51` or `encode.js:55`) (Q32). Example: an object `{ get a() { n++; return 1; } }` makes `n` equal `2`, and the same with a getter returning `[1, 2]` makes `n` equal `2`.
27. IF a property getter throws, THEN THE qs.encode SHALL let that error propagate unchanged. IF a getter returns an array on the first read and a non-array on the second read, THEN THE qs.encode SHALL throw a `TypeError` (message `obj[k].map is not a function`, Node-version-dependent) (Q32).
28. THE qs.encode SHALL apply no limit on the number of keys (Q33). Example: an object with 1200 keys gives a result with 1200 entries.
29. THE qs.encode SHALL return a `string` for every input that does not throw, and SHALL not depend on the host.
30. THE qs.encode SHALL have `Function.length` `4` and an empty `name`.

### Requirement 4: stringify

**Signature:** `stringify(obj?: object | primitive, sep?: string, eq?: string, name?: string): string`

**Accepted input types, return value and thrown errors:** Identical to Requirement 3, because `qs.stringify` is the same function object as `qs.encode`.

#### Acceptance Criteria

1. THE qs.stringify SHALL be the same function object as `qs.encode`, so `qs.stringify === qs.encode` is `true` (`index.js:4`).
2. FOR ALL argument lists, THE qs.stringify SHALL return a result equal to the result of `qs.encode`, or SHALL throw the same error, with every behavior of Requirement 3 and every Quirk of `encode` (Q22 to Q34).
3. THE qs.stringify SHALL be an own, enumerable, writable, configurable property of `qs`, and the own-key order of `qs` SHALL be `parse`, `decode`, `stringify`, `encode`.
4. THE qs.stringify SHALL be anonymous (`name === ''`) and have `Function.length` `4`.

## Quirks

How to read this table:

- `d` is `qs.decode` (also `qs.parse`) and `e` is `qs.encode` (also `qs.stringify`). `qs` is the original loaded by absolute path (see the loading note in the Introduction).
- Evidence entries give the file and line of `querystring@0.2.1` and, where useful, the exact call evaluated against the installed original under Node v24.14.0 (`run:`).
- Output text is in `util.inspect` form. `THROWS URIError: URI malformed` means the call threw an error of that constructor and message. The message text is Node-version-dependent.
- No Quirk below is host-dependent.

| ID | Export | Input | Observed output or thrown error | Evidence |
| --- | --- | --- | --- | --- |
| Q1 | module format | `import * as ns from './node_modules/querystring/index.js'; Object.keys(ns).sort()` | `["decode","default","encode","module.exports","parse","stringify"]`; `default === require(...)` is `true`. Named ESM exports exist only through Node's CJS lexer. Node-version-dependent. | index.js:3-4; package.json (`main`, no `exports`/`type`); run: `node probe1.mjs` |
| Q2 | `decode` / `parse` | `d()`, `d(undefined)`, `d(null)`, `d(123)`, `d([])`, `d(['a=1'])`, `d({})`, `d(new String('a=1'))`, `d('')` | `{}` for every input (a non-string, including an array or `String` object that looks like a query string, is not parsed) | decode.js:36-38; run: each call above |
| Q3 | `decode` / `parse` | `d('?a=1')`, `d('a=1#x')` | `{ '?a': '1' }`, `{ a: '1#x' }` (leading `?` and `#` fragment are not stripped) | decode.js:41,55-68; run: each call above |
| Q4 | `decode` / `parse` | `d('&')`, `d('a=1&')`, `d('a=1&&b=2')`, `d('&&&')` | `{ '': [ '', '' ] }`, `{ a: '1', '': '' }`, `{ a: '1', '': '', b: '2' }`, `{ '': [ '', '', '', '' ] }` (an empty Segment becomes key `''` and value `''`) | decode.js:41,55-65,70-76; run: each call above |
| Q5 | `decode` / `parse` | `d('a')`, `d('a&b')`, `d('=a')`, `d('=')`, `d('a=b=c')` | `{ a: '' }`, `{ a: '', b: '' }`, `{ '': 'a' }`, `{ '': '' }`, `{ a: 'b=c' }` (no `eq` gives value `''`; only the first `eq` splits) | decode.js:56-65; run: each call above |
| Q6 | `decode` / `parse` | `d('a+b=c+d')`, `d('a%2Bb=c%2Bd')`, `d('a%3Db=1')` | `{ 'a b': 'c d' }`, `{ 'a+b': 'c+d' }`, `{ 'a=b': '1' }` (`+` is a space in keys and values; `%2B` is `+`; `%3D` is not a separator) | decode.js:40,55,67-68; run: each call above |
| Q7 | `decode` / `parse` | `d('2=a&1=b&x=c&0=d')` | `{ '0': 'd', '1': 'b', '2': 'a', x: 'c' }` (integer-like keys come first in ascending order, regardless of input order) | decode.js:34,71; run: `Object.keys(d('2=a&1=b&x=c&0=d'))` ordering printed above |
| Q8 | `decode` / `parse` | `d('a=1&b=2&a=3')`, `d('a=1&a=2&a=3')` | `{ a: [ '1', '3' ], b: '2' }`, `{ a: [ '1', '2', '3' ] }` (a repeated key becomes an array at its first position; a single key stays a string) | decode.js:70-76; run: each call above |
| Q9 | `decode` / `parse` | `d('a=1&b=2', '')`, `d('a=1&b=2', null)`, `d('a=1&b=2', 0)`, `d('a=1&b=2', false)`, `d('a=1', undefined, '')`, `d('a=1', undefined, null)`, `d('a=1', undefined, 0)` | `{ a: '1', b: '2' }` for the first four, `{ a: '1' }` for the last three (falsy `sep` and `eq` select `'&'` and `'='`) | decode.js:32-33; run: each call above |
| Q10 | `decode` / `parse` | `d('a=11b=2', 1)`, `d('a=1;b=2', /;/)`, `d('a=1;b=2', [';'])`, `d('a=1&b=2', {})`, `d('a1b', undefined, 1)`, `d('a=1', undefined, /=/)`, `d('a=1', undefined, ['='])` | `{ a: '', '': '', b: '2' }`, `{ a: '1', b: '2' }`, `{ a: '1', b: '2' }`, `{ a: '1&b=2' }`, `{ a: 'b' }`, `{ 'a=1': '' }`, `{ a: '1' }` (`sep` goes to `split`, so a regular expression splits; `eq` goes to `indexOf`, so a regular expression is matched as the text `/=/`) | decode.js:41,56; run: each call above |
| Q11 | `decode` / `parse` | `d('a=>1&b=>2', undefined, '=>')`, `d('a::1', undefined, '::')`, `d('a%3D1', undefined, '%3D')` | `{ a: '>1', b: '>2' }`, `{ a: ':1' }`, `{ a: '3D1' }` (the value starts at `idx + 1`, not `idx + eq.length`, so the tail of a multi-character `eq` stays in the value) | decode.js:61; run: each call above |
| Q12 | `decode` / `parse` | `d('a+b', undefined, '+')`, `d('a+b=c', undefined, ' ')`, `d('a b=c', undefined, ' ')` | `{ 'a b': '' }`, `{ 'a b=c': '' }`, `{ a: 'b=c' }` (`+` is replaced by `%20` before `eq` is searched, so `eq = '+'` never matches and `eq = ' '` matches only a literal space) | decode.js:55-56; run: each call above |
| Q13 | `decode` / `parse` | 1001 pairs `k0=0&k1=1&...&k1000=1000` with no options; `d('a=1&a=2&b=3', '&', '=', {maxKeys: 2})` | 1000 keys, last key `k999`; `{ a: [ '1', '2' ] }` (default limit 1000 applies to Segments, not distinct keys) | decode.js:43-52; run: `Object.keys(d(many)).length` printed `1000` |
| Q14 | `decode` / `parse` | 1001 pairs with `{maxKeys: 0}`, `{maxKeys: -1}`, `{maxKeys: Infinity}`, `{maxKeys: NaN}`, `{maxKeys: '2'}`, `{maxKeys: null}`, `{maxKeys: 1000.9}`; `d('a=1&b=2&c=3', '&', '=', {maxKeys: 1.5})`, `{maxKeys: 0.5}` | key counts `1001`, `1001`, `1001`, `1001`, `1000`, `1000`, `1001`; `{ a: '1', b: '2' }`, `{ a: '1' }` (non-positive, `NaN` and `Infinity` mean unlimited; a non-number is ignored and the default `1000` applies; a fraction allows `ceil(maxKeys)` Segments) | decode.js:43-46,50-52,54; run: each call above |
| Q15 | `decode` / `parse` | `d('a=%41', '&', '=', {decodeURIComponent: () => 'X'})`, `d('a=%41', '&', '=', {decodeURIComponent: x => x})`, `d('a=1', '&', '=', null)`, `d('a=1', '&', '=', 'x')`, `d('a=1', '&', '=', 5)` | `{ a: 'A' }`, `{ a: 'A' }`, `{ a: '1' }`, `{ a: '1' }`, `{ a: '1' }` (`options.decodeURIComponent`, which `decode.d.ts` documents, is ignored; non-object options are ignored) | decode.js:44,67-68; decode.d.ts:7; run: each call above |
| Q16 | `decode` / `parse` | `d('%')`, `d('a=%')`, `d('%=1')`, `d('a=%zz')`, `d('a=%E0%A4%A')`, `d('a=%ED%A0%80')`, `d('a=%C0%80')`, `d('a=%FF')`, `d('a=%4')`, `d('a=%u0041')`, `d('a=1&b=%')` | each throws `URIError: URI malformed`; the error is a `URIError` instance with no own enumerable keys; no partial result is returned (`d('a=1&b=%')` throws although `a=1` was valid). Node-version-dependent message. | decode.js:67-68; run: each call above |
| Q17 | `decode` / `parse` | `d('a=1&b=2&%', '&', '=', {maxKeys: 2})`, `d('%&b=2', '&', '=', {maxKeys: 2})` | `{ a: '1', b: '2' }` (the bad Segment is beyond the limit and is never decoded); `THROWS URIError: URI malformed` (the bad Segment is within the limit) | decode.js:41,48-54,67-68; run: each call above |
| Q18 | `decode` / `parse` | `d('__proto__=x')`, `d('__proto__=x&a=1')`, `d('__proto__=x&__proto__=y')`, `d('__proto__')`, `d('%5F%5Fproto%5F%5F=x&b=2')` | `{}`, `{ a: '1' }`, `{}`, `{}`, `{ b: '2' }`. The key is silently dropped: `Object.getOwnPropertyNames(d('__proto__=x'))` is `[]` and the result's prototype is still `Object.prototype`. `obj['__proto__'] = 'x'` hits the inherited `__proto__` setter, which ignores non-object values, and `hasOwnProperty` stays false. The percent-encoded spelling is dropped too. | decode.js:34,67,70-71; run: each call above and `Object.getPrototypeOf(d('__proto__=x')) === Object.prototype` printed `true` |
| Q19 | `decode` / `parse` | `d('constructor=x')`, `d('constructor=x&constructor=y')`, `d('prototype=x')`, `d('prototype=x&prototype=y')`, `d('toString=1&toString=2')`, `d('hasOwnProperty=1&hasOwnProperty=2')`, `d('valueOf=1')`, `d('__defineGetter__=1')` | `{ constructor: 'x' }`, `{ constructor: [ 'x', 'y' ] }`, `{ prototype: 'x' }`, `{ prototype: [ 'x', 'y' ] }`, `{ toString: [ '1', '2' ] }`, `{ hasOwnProperty: [ '1', '2' ] }`, `{ valueOf: '1' }`, `{ __defineGetter__: '1' }`. These names become own string properties that shadow the inherited ones (`typeof d('toString=1').toString` is `'string'`, `Object.prototype.hasOwnProperty.call(d('constructor=x'), 'constructor')` is `true`). Lookups use `Object.prototype.hasOwnProperty.call`, so a key named `hasOwnProperty` does not break `decode`. | decode.js:24-29,70-76; run: each call above |
| Q20 | `decode` / `parse` | `d('__proto__[polluted]=1')`, `d('__proto__.polluted=1')`, `d('constructor[prototype][z]=1')` | `{ '__proto__[polluted]': '1' }`, `{ '__proto__.polluted': '1' }`, `{ 'constructor[prototype][z]': '1' }`. No nesting syntax exists, so keys stay flat. `({}).polluted` and `({}).z` stay `undefined`, and `Object.getOwnPropertyNames(Object.prototype)` is unchanged after all `__proto__`, `constructor` and `prototype` calls. | decode.js:67,70-71; run: each call above |
| Q21 | `decode` / `parse` | `Object.getPrototypeOf(d('a=1')) === Object.prototype`, `Object.getPrototypeOf(d('')) === Object.prototype` | `true`, `true` (the result is a normal object that inherits `toString`, `hasOwnProperty`, `constructor` and so on; it is not a null-prototype object) | decode.js:34; run: each expression above |
| Q22 | `encode` / `stringify` | `e()`, `e(undefined)`, `e(null)`, `e('abc')`, `e(5)`, `e(true)`, `e(() => 1)`, `e('v', undefined, undefined, 0)`, `e('v', undefined, undefined, '')`, `e('v', undefined, undefined, NaN)` | `''` for every input (a non-object with a falsy `name` encodes to nothing) | encode.js:47,61; run: each call above |
| Q23 | `encode` / `stringify` | `e(null, undefined, undefined, 'n')`, `e(undefined, undefined, undefined, 'n')` | `'n='`, `'n='` (`null` is replaced by `undefined` first; both give an empty value) | encode.js:43-45,62-63; run: each call above |
| Q24 | `encode` / `stringify` | `e('v', undefined, undefined, 5)`, `e('v', undefined, undefined, true)`, `e('v', undefined, undefined, {})`, `e('v', undefined, undefined, ['a'])` | `'5=v'`, `'true=v'`, `'=v'`, `'=v'` (`name` goes through Primitive_Text; an object `name` is truthy and encodes as `''`) | encode.js:61-63; run: each call above |
| Q25 | `encode` / `stringify` | `e(['a', 'b'])`, `e(new String('ab'))`, `e(Buffer.from('ab'))`, `e({a: 1}, '&', '=', 'n')`, `e([1, 2], undefined, undefined, 'n')` | `'0=a&1=b'`, `'0=a&1=b'`, `'0=97&1=98'`, `'a=1'`, `'0=1&1=2'` (any `typeof 'object'` value is iterated by `Object.keys`; arrays become index entries; `name` is ignored for objects) | encode.js:47-57,61; run: each call above |
| Q26 | `encode` / `stringify` | `e({a: undefined})`, `e({a: null})`, `e({a: {}})`, `e({a: 10n})`, `e({a: Symbol('s')})`, `e({a: () => 1})`, `e({a: new Date(0)})`, `e({a: new Number(1)})`, `e({a: new String('s')})`, `e({a: new Boolean(true)})`, `e({a: NaN, b: Infinity, c: -Infinity})`, `e({a: -0})`, `e({a: 1e21, b: 0.1, c: 1e-7, d: -5})` | `'a='` for each of the first ten, `'a=&b=&c='`, `'a=0'`, `'a=1e%2B21&b=0.1&c=1e-7&d=-5'` (only strings, booleans and finite numbers keep a value; wrapper objects are not unwrapped; `-0` prints `0`) | encode.js:24-38 (line 33 `isFinite`); run: each call above |
| Q27 | `encode` / `stringify` | `e({a: []})`, `e({a: [], b: 1})`, `e({a: [,]})`, `e({a: [1, , 3]})` | `''`, `'b=1'`, `''`, `'a=1&&a=3'` (an empty array drops the key because its joined text is `''` and `filter(Boolean)` removes it; a hole inside an array leaves an empty segment because `map` skips holes and `join` writes `''` for them) | encode.js:50-53,57; run: each call above |
| Q28 | `encode` / `stringify` | `e({a: [undefined, null, {}]})`, `e({a: [[1, 2]]})` | `'a=&a=&a='`, `'a='` (array elements that are not string, boolean or finite number keep the key with an empty value; nested arrays are not flattened) | encode.js:51-53; run: each call above |
| Q29 | `encode` / `stringify` | `e({b: 1, a: 2, 10: 'x', 2: 'y'})`, `e(Object.create({inh: 1}))`, an object with non-enumerable `h` and enumerable `v: 2`, `e({[Symbol('k')]: 1, a: 2})`, `e({__proto__: {a: 1}})`, `e(JSON.parse('{"__proto__":1}'))`, `e({constructor: 1, prototype: 2, toString: 3})` | `'2=y&10=x&b=1&a=2'`, `''`, `'v=2'`, `'a=2'`, `''`, `'__proto__=1'`, `'constructor=1&prototype=2&toString=3'` (only own enumerable string keys in engine order are emitted; an own `__proto__` key made by `JSON.parse` is emitted) | encode.js:48; run: each call above |
| Q30 | `encode` / `stringify` | `e({a: 1, b: 2}, '')`, `e({a: 1, b: 2}, null, null)`, `e({a: 1, b: 2}, 1, 2)`, `e({a: 1, b: 2}, true, false)`, `e({a: 1, b: 2}, {}, [])`, `e({a: 1, b: 2}, [1, 2], '=')`, `e('v', '&', 7, 'n')`, `e({a: 1}, ';', ':')` | `'a=1&b=2'`, `'a=1&b=2'`, `'a211b22'`, `'a=1trueb=2'`, `'a1[object Object]b2'`, `'a=11,2b=2'`, `'n7v'`, `'a:1'` (falsy `sep`/`eq` select defaults; truthy non-strings are coerced; `sep` and `eq` are never percent-encoded) | encode.js:41-42,49,53,57,62; run: each call above |
| Q31 | `encode` / `stringify` | `e({a: '\uD800'})`, `e({'\uDC00': 1})`, `e({a: ['x', '\uD800']})`, `e('\uD800', undefined, undefined, 'n')`, `e('v', undefined, undefined, '\uD800')` | each throws `URIError: URI malformed` (a Lone_Surrogate in a key, value, array element or `name` is not tolerated). Node-version-dependent message. | encode.js:49,52,55,62-63; run: each call above |
| Q32 | `encode` / `stringify` | `{ get a() { n++; return 1; } }` and `{ get a() { n++; return [1, 2]; } }` counting reads; `{ get a() { n++; return n === 1 ? [1] : 'z'; } }` | `n` is `2` in both counting cases (results `'a=1'`, `'a=1&a=2'`); the third throws `TypeError: obj[k].map is not a function` (V8 text, Node-version-dependent). A getter that throws `RangeError('boom')` propagates unchanged. | encode.js:50-55; run: each call above |
| Q33 | `encode` / `stringify` | an object with 1200 keys `k0..k1199` | a result with 1200 `&`-separated entries (no `maxKeys` counterpart exists in `encode`) | encode.js:40-57; run: `e(big).split('&').length` printed `1200` |
| Q34 | `encode` / `stringify` | `e({a: "!'()*~-_."})`, `e({a: 'é😀 &=+/?#%'})`, `e({'a b&c=d': 'x'})` | `"a=!'()*~-_."`, `'a=%C3%A9%F0%9F%98%80%20%26%3D%2B%2F%3F%23%25'`, `'a%20b%26c%3Dd=x'` (`encodeURIComponent` leaves `!'()*~-_.` unescaped; a space is `%20`, never `+`) | encode.js:49,52,55; run: each call above |
