---
inclusion: always
---

# Product: Exhume

## What it does

Exhume scans a project's npm dependencies and finds packages that are dead or abandoned. It then resurrects them with a crew of agents and proves that the revived version behaves identically to the original, using differential property-based testing.

Dead means abandoned. A package counts as dead or at risk when it shows one or more of these signals:

- **Unmaintained**: no releases or pushes for a long period, unanswered issues.
- **Known CVEs**: open advisories in OSV.dev. A CVE on its own makes a package at risk, not dead. A CVE with no fixed version makes a package dead only when it has also had no release for 2+ years.
- **Deprecated**: marked deprecated in the npm registry.
- **Archived**: the source repository is archived on GitHub.

## Core flow

1. **Scan**: the user provides a public repo URL or uploads a `package.json`.
2. **Diagnose**: Exhume pulls data from OSV.dev, the npm registry, and GitHub, then scores and classifies each dependency.
3. **Resurrect**: agents produce a maintained fork of a dead package, with fixes for known vulnerabilities and modern tooling, and the same public API.
4. **Prove**: differential property-based tests run the original and revived versions on the same generated inputs and assert identical behavior.

## Theme

The UI uses a Halloween graveyard theme. Keep it consistent:

| State | Visual | Meaning |
| --- | --- | --- |
| Dead | Tombstone | Abandoned: deprecated, archived, a high dead score, or an unfixed CVE with no release for 2+ years |
| At risk | Cracked grave | Showing early signs of abandonment, or carrying a CVE (including an unfixed CVE on a package that is still published) |
| Unknown | Grey grave | Not assessed: the npm registry lookup failed or the package was not found there (private, removed or misspelled), so no verdict can be given. Never shown as healthy |
| Revived | Comes back to life | Resurrected by Exhume and proven equivalent |
| Healthy | Undisturbed ground | No action needed. We actually checked the package and found no signals, so this is never the default for missing data |

The plain-text label for the unknown state is "Unknown - data unavailable".

The theme is decoration on top of clear information. Every visual state must also show a plain-text label and the reasons behind it, so that the results stay accessible and readable by security reviewers.

## Target users

- **Dev teams** stuck on abandoned dependencies they can't easily replace.
- **Security teams** that need to remediate CVEs in packages nobody maintains.

## Business model

- **Free**: scanning and diagnosis.
- **Paid, per organization**: automatic resurrection and ongoing maintenance of revived packages.

## Product principles

- A revived package is a drop-in replacement. Users should not have to change their code.
- Claims of equivalence must be backed by test evidence that users can inspect.
- Explain every verdict. Show which signals made a package dead or at risk.
- Never show a safe verdict that no data supports. A dependency that could not be checked is shown as unknown, with the reason.
