# Crew Log

## Crew entry
Agent: Archaeologist
Date: 2026-12-02
Inputs:
- .kiro/specs/resurrection/requirements.md
Outputs:
- .kiro/specs/revive-ip/requirements.md
- revived/ip/CREW-LOG.md
Summary: Reverse_Spec for ip@2.0.1: 20 exports, CJS only, 133 Quirks with evidence

## Crew entry
Agent: Surgeon
Date: 2026-12-02
Inputs:
- .kiro/specs/revive-ip/requirements.md
- node_modules/original-ip/lib/ip.js
- lib/revived/config.ts
- package.json
Outputs:
- revived/ip/package.json
- revived/ip/src/tsconfig.json
- revived/ip/src/ip.ts
- revived/ip/src/named.ts
- revived/ip/src/index.ts
- revived/ip/src/entry-cjs.cts
- revived/ip/src/build/dual-dts.mjs
Summary: Ported ip@2.0.1 to strict TS, 20 exports, CJS+ESM; build: tsc-dts fallback (ts 6.0.3)

## Crew entry
Agent: Exorcist
Date: 2026-12-02
Inputs:
- .kiro/specs/revive-ip/requirements.md
- revived/ip/src/ip.ts
- revived/ip/package.json
- revived/ip/CREW-LOG.md
Outputs:
- revived/ip/src/ip.ts
- revived/ip/behavior-changes.json
- revived/ip/RESURRECTION.md
Summary: Fixed CVE-2024-29415 in isPublic/isPrivate/isLoopback via canonicalization; 18 behavior changes recorded (6 inputs x 3 fns)

## Crew entry
Agent: Witness
Date: 2026-12-02
Inputs:
- .kiro/specs/revive-ip/requirements.md
- .kiro/specs/resurrection/requirements.md
- scripts/templates/differential-report.ts
- revived/ip/RESURRECTION.md
- revived/ip/behavior-changes.json
- revived/ip/package.json
- revived/ip/src/ip.ts
- revived/ip/CREW-LOG.md
Outputs:
- revived/ip/test/report.ts
- revived/ip/test/compare.ts
- revived/ip/test/change-predicates.ts
- revived/ip/test/behavior-changes.test.ts
- revived/ip/test/address.test.ts
- revived/ip/CREW-LOG.md
Summary: Added report helper, predicate changedByCve2024_29415, manifest example tests and mocked address test; 322 example tests pass; differential properties not yet written

## Crew entry
Agent: Witness
Date: 2026-12-02
Inputs:
- .kiro/specs/revive-ip/requirements.md
- revived/ip/src/ip.ts
- revived/ip/behavior-changes.json
- revived/ip/RESURRECTION.md
- revived/ip/package.json
- revived/ip/test/report.ts
- revived/ip/test/compare.ts
- revived/ip/test/change-predicates.ts
- revived/ip/test/behavior-changes.test.ts
- revived/ip/CREW-LOG.md
Outputs:
- revived/ip/test/differential.prop.test.ts
- revived/ip/CREW-LOG.md
Summary: Added metamorphic Property 34 (2000 runs, CJS+ESM, 3 classifiers); no differences found; 323 tests pass in revived/ip

## Crew entry
Agent: Witness
Date: 2026-12-02
Inputs:
- .kiro/specs/revive-ip/requirements.md
- revived/ip/src/ip.ts
- revived/ip/behavior-changes.json
- revived/ip/RESURRECTION.md
- revived/ip/package.json
- revived/ip/test/report.ts
- revived/ip/test/compare.ts
- revived/ip/test/change-predicates.ts
- revived/ip/test/differential.prop.test.ts
- revived/ip/CREW-LOG.md
Outputs:
- revived/ip/test/differential.prop.test.ts
- revived/ip/CREW-LOG.md
Summary: Added Property 35: 20 differential properties (19 exports, toBuffer receiver) plus export-set tests; CJS+ESM, 1500-2000 runs; no differences; 348 tests pass
