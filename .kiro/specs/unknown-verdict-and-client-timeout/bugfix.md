# Bugfix Requirements Document

> Reconstructed from the task brief because no `bugfix.md` existed at this path when the design phase started. Replace it with the original if one exists elsewhere, then re-map the requirement numbers cited in `design.md`.

## Introduction

Two defects remain after the `npm-packument-timeout-fix` spec.

1. The browser gives up on a scan after 30 s (`CLIENT_TIMEOUT_MS` in `components/scan/scan-client.ts`), but the server now allows a scan up to 60 s (`maxDuration` in `app/api/scan/route.ts`, a 45 s scan deadline plus the manifest fetch plus headroom). A scan that the server would complete between 30 s and 60 s is reported to the user as "The scan took too long".
2. When the npm registry lookup for a dependency fails (timeout, rate limit or error), no version is resolved and every signal that comes from npm is unknown. The classifier then finds no signal that fires and returns "healthy" with the reason "No abandonment signals". The web app, the Summary_Bar and the MCP tools all show a safe verdict that no data supports.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the server needs between 30 s and 60 s to answer a scan request THEN the client aborts the request at 30 s and shows "The scan took too long, please try again", although the server would have returned a result.

1.2 WHEN the npm metadata request for a dependency ends as `timeout`, `rate_limited` or `error` and no version is resolved, and no other signal fires THEN the system classifies the dependency as `healthy` with the reason "No abandonment signals".

1.3 WHEN a dependency is classified `healthy` for the reason in 1.2 THEN the web app shows undisturbed ground and the label "Healthy", so the user cannot tell it from a dependency that was checked.

1.4 WHEN a dependency is classified `healthy` for the reason in 1.2 THEN the Summary_Bar has no count that separates it from checked dependencies, and the MCP tools `scan_manifest` and `death_certificate` return `verdict: "healthy"` and `graveState: "healthy"` for it.

1.5 WHEN the web client receives a scan response THEN it accepts any object with a `scanTime` string and a `certificates` array, and the grave components treat any verdict other than `dead` and `at-risk` as healthy, so an unrecognized verdict is rendered as healthy.

### Expected Behavior (Correct)

2.1 WHEN the client posts a scan THEN the system SHALL wait up to `CLIENT_TIMEOUT_MS = 60_000`, and a test SHALL tie that value to the server limits so the client never gives up before the server's own limit.

2.2 WHEN the npm metadata request for a dependency ends as `timeout`, `rate_limited` or `error` and no version is resolved, and no dead or at-risk condition fires from the signals that are known THEN the system SHALL classify the dependency as `unknown`, never as `healthy`.

2.3 WHEN a dependency is `unknown` THEN the system SHALL give a plain-text reason that names the npm registry and the cause (timed out, rate limit reached or request failed).

2.4 WHEN a dependency is `unknown` THEN the scan SHALL carry the verdict on the Death_Certificate, order it between at-risk and healthy in the display order, count it in a separate `unknown` total of the summary, and keep the source statuses and Data_Gaps as they are.

2.5 WHEN a dependency is `unknown` THEN the system SHALL NOT resolve its Grave_State to `revived`.

2.6 WHEN the web client parses a scan response THEN the system SHALL accept the verdict `unknown`, and SHALL reject a response that holds a verdict outside the known set instead of rendering it as healthy.

2.7 WHEN a dependency is `unknown` THEN the web app SHALL show a grey grave with the plain-text label "Unknown - data unavailable" and the reason list, SHALL NOT convey the state by color alone, and the Summary_Bar SHALL show a separate Unknown count.

2.8 WHEN the MCP tools `scan_manifest` and `death_certificate` scan such a dependency THEN they SHALL return `verdict: "unknown"` and `graveState: "unknown"`, and `scan_manifest` SHALL return the separate `unknown` total.

2.9 WHEN the new verdict and the new client timeout are documented THEN `.kiro/steering/product.md`, `.kiro/steering/tech.md` and `mcp/graveyard-mcp/README.md` SHALL describe them.

2.10 WHEN the fix is tested THEN the tests SHALL include property tests that show the classification is total, that `unknown` is never reported as `healthy`, and that dependencies with fetched metadata are classified exactly as before, and no test SHALL use a live network.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the npm metadata request returned data (`ok`), or the registry answered that the package does not exist (`not_found`), or a version was resolved THEN the system SHALL CONTINUE TO produce the same verdict and reason as before.

3.2 WHEN a dead or at-risk condition fires from the signals that are known THEN the system SHALL CONTINUE TO return that verdict, even if the npm lookup failed.

3.3 WHEN signals are scored THEN the system SHALL CONTINUE TO treat an unknown signal as contributing 0 to the Dead_Score and as never satisfying a classification condition.

3.4 WHEN a `dead` or `at-risk` dependency matches an entry of the Revived_Registry THEN the system SHALL CONTINUE TO resolve its Grave_State to `revived`.

3.5 WHEN a dependency cannot be resolved against the registry because of its specifier THEN the system SHALL CONTINUE TO list it as unscanned, apart from unknown ones.

3.6 WHEN the web route and `graveyard-mcp` scan the same manifest with the same data THEN the system SHALL CONTINUE TO return identical verdicts.

3.7 WHEN a source fails THEN the system SHALL CONTINUE TO record its typed status and the Data_Gap notice exactly as before.

3.8 WHEN `postScan` is given its own `timeoutMs`, or fails for a network error, a non-2xx status or a malformed body THEN the system SHALL CONTINUE TO return the same typed outcome and message as before.

3.9 WHEN the existing unit, property-based and integration tests run THEN the system SHALL CONTINUE TO pass, apart from tests that pin the old three-verdict sets, and none of them SHALL use a live network.
