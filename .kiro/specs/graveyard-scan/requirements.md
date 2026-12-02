# Requirements Document

## Introduction

Graveyard Scan is the free entry point of Exhume. A user provides a public GitHub repository URL or uploads a `package.json` file. Exhume reads the `dependencies` and `devDependencies`, gathers data for each dependency from the npm registry, the npm downloads API, OSV.dev, and the GitHub REST API, and builds a Death_Certificate per dependency. Each Death_Certificate contains publish and push dates, known vulnerabilities, package and version deprecation status, archive status, weekly downloads, maintainer count, a Dead_Score from 0 to 100 built from fixed per-signal weights, and plain-text reasons for that score.

Each dependency receives a Verdict of dead, at-risk, or healthy. A dead Verdict means the package is abandoned: the package is deprecated on npm (its `latest` version carries a deprecation message), its repository is archived, it scores 70 or higher, or it carries a vulnerability with no fixed version while unpublished for 2 or more years. A vulnerability with no fixed version on an actively published package makes the package at-risk. A deprecated resolved version on a package that is not itself deprecated also makes the package at-risk, with the advice to upgrade to the latest version. The Graveyard_Page shows each verdict as a themed Grave (tombstone, cracked grave, undisturbed ground) with a plain-text label, under a Summary_Bar of totals. Selecting a Grave opens the full Death_Certificate in an accessible side drawer on the same page. A "Try a haunted example" button scans a built-in sample manifest in one click.

The scan returns results for 50 dependencies within 10 seconds and shows clear partial results when GitHub rate limits are hit or any external API fails. The app works without a GitHub token. The deployed instance is configured with a `GITHUB_TOKEN` so that hackathon judges do not hit GitHub's unauthenticated limit of 60 requests per hour.

Scope notes:

- The "revived" verdict and the resurrection flow are out of scope for this feature.
- Only the `package.json` at the root of the repository's default branch is read. Lockfiles, workspaces, monorepo sub-packages, and private repositories are out of scope.
- `peerDependencies`, `optionalDependencies`, and `bundledDependencies` are out of scope.
- The deployed app makes no calls to paid AI or LLM APIs.
- Exhume stores no Scan_Result on the server. The Scan_Result lives in client state only, so reloading or leaving the page discards it. The `/scan/[scanId]` and `/package/[name]` routes and shareable result URLs are out of scope.
- The server-side cache holds external API responses only (see Requirement 10), never Scan_Results or uploaded manifests.
- The Scan_Rate_Limiter is a best-effort abuse guard. Counts live in the memory of each server instance, so separate instances count independently and counts reset when an instance restarts.

## Glossary

- **Exhume**: The Next.js web application as a whole.
- **Scan_Form**: The UI on the landing page that accepts a Repo_URL or a Manifest_Upload and offers the Haunted_Example_Button.
- **Scan_API**: The server-side route handler that receives scan requests, validates input at the trust boundary, and returns a Scan_Result.
- **Client_IP**: The IP address of the client that sent a scan request, as determined by the Scan_API from the request.
- **Scan_Rate_Limiter**: The best-effort, in-memory counter in the Scan_API that limits the number of scan requests per Client_IP per 60-second window.
- **Repo_URL**: A user-supplied string that is meant to identify a public GitHub repository.
- **Repo_URL_Validator**: The pure function that accepts or rejects a Repo_URL and, on acceptance, returns the repository owner and name.
- **Manifest_Upload**: A file uploaded by the user that is meant to be a `package.json`.
- **Upload_Validator**: The pure function that checks a Manifest_Upload's size and content type before parsing.
- **Manifest_Parser**: The pure function that converts raw `package.json` text into a Dependency_Manifest or a typed parse error.
- **Dependency_Manifest**: The typed result of parsing: the list of Dependencies and the list of Rejected_Entries.
- **Dependency**: A unique package name declared in `dependencies`, `devDependencies`, or both, together with its declared version specifier per Dependency_Kind.
- **Dependency_Kind**: Either `runtime` (declared in `dependencies`) or `dev` (declared in `devDependencies`).
- **Rejected_Entry**: A manifest entry that the Manifest_Parser excluded from scanning, together with a plain-text reason (for example, an invalid package name or a non-string specifier).
- **Package_Name_Validator**: The pure function that checks a package name against npm naming rules, accepting names that are valid for existing (legacy) npm packages, including legacy names with uppercase letters.
- **Registry_Specifier**: A version specifier that is a semver version or semver range, or a dist-tag, resolvable against the npm registry. Specifiers such as `git+`, `http(s):`, `file:`, `link:`, `workspace:`, and GitHub shorthand are not Registry_Specifiers.
- **Resolved_Version**: The highest published version of a Dependency that satisfies its declared Registry_Specifier.
- **Latest_Version**: The version that the `latest` dist-tag points to in a Dependency's npm registry metadata.
- **Package_Deprecated**: The Risk_Signal (`deprecated`) that is true when the version document of the Latest_Version carries a non-empty `deprecated` message, and false when the Latest_Version is known and carries none. "Deprecated on npm" and "package deprecated" refer to this signal.
- **Version_Deprecated**: The Risk_Signal (`versionDeprecated`) that is true when the version document of the Resolved_Version carries a non-empty `deprecated` message, and false when the Resolved_Version is known and carries none.
- **Npm_Client**: The client in `lib/clients/` that fetches package metadata from the npm registry and weekly download counts from the npm downloads API.
- **OSV_Client**: The client in `lib/clients/` that fetches known vulnerabilities from the OSV.dev API.
- **GitHub_Client**: The client in `lib/clients/` that fetches a Dependency's source repository archive status and Last_Push_Date with one Repo_Lookup per repository, and fetches a scanned repository's root `package.json` with one Manifest_Fetch.
- **Repo_Lookup**: One `GET /repos/{owner}/{repo}` request to the GitHub REST API together with every redirect that the GitHub_Client follows from that request under the GitHub_Redirect_Policy (see Requirement 9). A Repo_Lookup counts as one request.
- **Manifest_Fetch**: One `GET /repos/{owner}/{repo}/contents/package.json` request to the GitHub REST API on `https://api.github.com`, sent with the raw media type (`Accept: application/vnd.github.raw+json`) and no `ref` parameter so that GitHub serves the file from the default branch, together with every redirect that the GitHub_Client follows from that request under the GitHub_Redirect_Policy (see Requirement 2). A Manifest_Fetch counts as one request.
- **GitHub_Request_Chain**: A Repo_Lookup or a Manifest_Fetch.
- **Redirect_Status**: An HTTP status of 301, 302, or 307.
- **GitHub_Redirect_Policy**: The single set of rules that the GitHub_Client applies to every GitHub_Request_Chain: (a) the GitHub_Client follows a response only when the response has a Redirect_Status and a `Location` header; (b) the GitHub_Client follows a `Location` only when the `Location` is an `https` URL on the host `api.github.com` on the default port with no user credentials; (c) the GitHub_Client follows at most 3 redirects per GitHub_Request_Chain; (d) the whole GitHub_Request_Chain, including every followed redirect, shares one time limit of 5 seconds; (e) the GitHub_Client sends the `GITHUB_TOKEN` only in requests to URLs that rule (b) allows.
- **Last_Push_Date**: The `pushed_at` value in the final response of a Repo_Lookup: the time of the most recent push to any branch of the repository.
- **API_Client**: Any one of the Npm_Client, OSV_Client, or GitHub_Client.
- **Source_Status**: The outcome of fetching one data source for one Dependency. One of: `ok`, `not_found`, `not_applicable`, `rate_limited`, `timeout`, `error`.
- **Data_Gap**: A Source_Status other than `ok` or `not_applicable` for any data source of any Dependency.
- **Vulnerability_Record**: One OSV.dev advisory affecting a Resolved_Version, with its id, Severity, summary, and whether a fixed version exists.
- **Severity**: One of `critical`, `high`, `moderate`, `low`, `unknown`, derived from the OSV.dev advisory.
- **Risk_Signals**: The set of inputs to scoring for one Dependency: Package_Deprecated, Version_Deprecated, archived flag, count of Vulnerability_Records with no fixed version, count of Vulnerability_Records with a fixed version, Highest_Known_Severity, days since last publish, days since last push, weekly downloads, and maintainer count. Each signal is either a known value or unknown.
- **Highest_Known_Severity**: The Risk_Signal holding the most severe Severity other than `unknown` across all Vulnerability_Records of a Dependency, or `none` when the Dependency has no Vulnerability_Records or no Vulnerability_Record has a known Severity. Ordered `none` < `low` < `moderate` < `high` < `critical`.
- **Stale_Publish_Threshold**: 730 days (2 years) since last publish, used by the Classifier to decide whether a Dependency with a Vulnerability_Record with no fixed version is abandoned.
- **Riskier_Or_Equal**: A relation between two Risk_Signals sets A and B. B is Riskier_Or_Equal to A when every signal in B is at least as risky as the same signal in A: for Package_Deprecated, Version_Deprecated, and the archived flag, true is riskier than false; a higher vulnerability count, a more severe Highest_Known_Severity, or more days since publish or push is riskier; fewer weekly downloads or fewer maintainers is riskier; any known value is at least as risky as unknown.
- **Signal_Weight**: The number of points that one Risk_Signal adds to the Dead_Score. Each Signal_Weight is a non-decreasing step function of how risky the signal's value is, as defined in Requirement 11.
- **Dead_Score**: An integer from 0 to 100 inclusive computed from Risk_Signals as the smaller of 100 and the sum of all Signal_Weights, where a higher value means a higher risk of abandonment.
- **Score_Reason**: A plain-text sentence that names one Risk_Signal that contributed to a Dead_Score, states its value, and states its Signal_Weight (for example, "Deprecated on npm: 'use x instead' (+40)" or "Last published 2,340 days ago (+30)").
- **Scan_Time**: The time at which the Scan_Orchestrator starts a scan. Every day count in a Scan_Result, including days since last publish, days since last push, and days before the scan, is measured from the Scan_Time.
- **Scoring_Engine**: The pure function that converts Risk_Signals into a Dead_Score and a list of Score_Reasons.
- **Verdict**: One of `dead`, `at-risk`, `healthy`, ordered by severity as `healthy` < `at-risk` < `dead`.
- **Classifier**: The pure function that converts Risk_Signals and a Dead_Score into a Verdict.
- **Death_Certificate**: The full per-Dependency record: name, Dependency_Kinds, declared specifiers, Resolved_Version, Latest_Version, last publish date, Last_Push_Date, Vulnerability_Records, Package_Deprecated and its message, Version_Deprecated and its message, archive status, weekly downloads, maintainer count, Dead_Score, Score_Reasons, Verdict, and the Source_Status of each data source.
- **Scan_Orchestrator**: The `lib/` module that runs parse, fetch, score, and classify for a Dependency_Manifest and produces a Scan_Result.
- **Scan_Result**: The output of a scan: one Death_Certificate per scanned Dependency, the Rejected_Entries, the list of Unscanned_Dependencies, the Summary_Bar totals, and the list of Data_Gaps.
- **Unscanned_Dependency**: A Dependency whose specifiers are all non-Registry_Specifiers, reported with a plain-text reason instead of a Death_Certificate.
- **Scan_Deadline**: The 10-second limit, measured on the server from receipt of a valid scan request, by which the Scan_API returns a Scan_Result.
- **Cache_TTL**: The duration, 1 hour, for which a cached external API response is reused across scans.
- **Graveyard_Page**: The view on the landing page that renders a Scan_Result held in client state as Graves under the Summary_Bar.
- **Grave**: The themed visual for one Death_Certificate: a tombstone for `dead`, a cracked grave for `at-risk`, undisturbed ground for `healthy`.
- **Summary_Bar**: The bar at the top of the Graveyard_Page showing total dependencies, dead count, at-risk count, and total vulnerability count.
- **Partial_Data_Notice**: A plain-text message on the Graveyard_Page or a Death_Certificate_View that names an affected data source, the cause, and the fields that are unknown as a result (for example, "GitHub rate limit reached, archived status unknown for 23 packages").
- **Death_Certificate_View**: The accessible side drawer on the Graveyard_Page that shows one full Death_Certificate.
- **Haunted_Example_Button**: The "Try a haunted example" button on the Scan_Form.
- **Haunted_Example_Manifest**: The `package.json` bundled with Exhume whose exact contents are listed in Requirement 18.
- **Haunted_Example_Fixture**: A recorded set of npm registry, npm downloads API, OSV.dev, and GitHub REST API responses for every Dependency in the Haunted_Example_Manifest, captured from the live services on 1 Dec 2026, stored together with its capture time.
- **Fixture_Transport**: The test double that replaces network access for every API_Client in tests and serves responses from the Haunted_Example_Fixture.
- **Fixture_Check**: The test that inspects the recorded contents of the Haunted_Example_Fixture itself, separately from the verdict assertions, so that a faulty re-recording fails with a named cause.

## Requirements

### Requirement 1: Accept and validate a GitHub repository URL

**User Story:** As a developer, I want to paste a public GitHub repository URL, so that Exhume can scan the project's dependencies without me downloading anything.

#### Acceptance Criteria

1. WHEN the Repo_URL_Validator receives a string of the form `https://github.com/<owner>/<repo>`, optionally followed by `.git`, a single trailing `/`, or both, THE Repo_URL_Validator SHALL accept the string and return the owner and repository name.
2. THE Repo_URL_Validator SHALL accept an owner only when the owner is 1 to 39 characters long, consists of ASCII letters, digits, and single hyphens, and neither starts nor ends with a hyphen.
3. THE Repo_URL_Validator SHALL accept a repository name only when the name is 1 to 100 characters long, consists of ASCII letters, digits, `.`, `_`, and `-`, and is neither `.` nor `..`.
4. IF the Repo_URL uses a scheme other than `https`, a host other than `github.com`, a port, user credentials, a query string, a fragment, percent-encoded characters, or any path segment beyond owner and repository, THEN THE Repo_URL_Validator SHALL reject the Repo_URL with a plain-text reason.
5. IF the Repo_URL is longer than 200 characters, THEN THE Repo_URL_Validator SHALL reject the Repo_URL with a plain-text reason.
6. FOR ALL strings, THE Repo_URL_Validator SHALL return either an accepted result or a rejected result without throwing an exception.
7. FOR ALL accepted Repo_URLs, building the canonical URL `https://github.com/<owner>/<repo>` from the returned owner and name and validating that canonical URL SHALL produce the same owner and name (round-trip property).
8. WHEN the Scan_API receives a Repo_URL, THE Scan_API SHALL validate the Repo_URL with the Repo_URL_Validator before any network request is made.
9. IF the Repo_URL_Validator rejects a Repo_URL, THEN THE Scan_API SHALL return the rejection reason to the Scan_Form and make no external request.

### Requirement 2: Fetch the root package.json of a repository

**User Story:** As a developer, I want Exhume to find my repository's package.json, so that I only need to supply the repository URL.

#### Acceptance Criteria

1. WHEN the Repo_URL_Validator accepts a Repo_URL, THE GitHub_Client SHALL fetch the `package.json` at the root of the repository's default branch with one Manifest_Fetch.
2. IF the repository does not exist or is not public, THEN THE Scan_API SHALL return the message "Repository not found or not public" to the Scan_Form.
3. IF the repository has no `package.json` at the root of the default branch, THEN THE Scan_API SHALL return the message "No package.json found at the repository root" to the Scan_Form.
4. IF the fetched `package.json` is larger than 512 KiB, THEN THE Scan_API SHALL reject the file with a message stating the 512 KiB limit.
5. IF the GitHub REST API rate limit is reached while fetching the root `package.json`, THEN THE Scan_API SHALL return a message stating that the GitHub rate limit was reached and suggesting a package.json upload instead.
6. WHEN the GitHub_Client fetches the root `package.json`, THE Manifest_Parser SHALL parse the fetched text with the same rules that apply to a Manifest_Upload.
7. WHEN a response within a Manifest_Fetch has a Redirect_Status and a `Location` header that the GitHub_Redirect_Policy allows, THE GitHub_Client SHALL follow the redirect as part of the same Manifest_Fetch, so that a renamed or transferred repository returns the root `package.json` of the current repository.
8. IF a Manifest_Fetch receives more redirects than the GitHub_Redirect_Policy allows, THEN THE GitHub_Client SHALL stop the Manifest_Fetch without requesting the next `Location`.
9. IF a Manifest_Fetch stops because the GitHub_Redirect_Policy redirect limit is exceeded, THEN THE Scan_API SHALL return the message "GitHub redirected this repository too many times" to the Scan_Form.
10. IF a redirect `Location` within a Manifest_Fetch is not allowed by the GitHub_Redirect_Policy, THEN THE GitHub_Client SHALL stop the Manifest_Fetch without requesting that `Location`.
11. IF a Manifest_Fetch stops because a redirect `Location` is not allowed by the GitHub_Redirect_Policy, THEN THE Scan_API SHALL return the message "GitHub redirected this repository to an unsupported location" to the Scan_Form.
12. THE GitHub_Client SHALL abort a Manifest_Fetch, including every followed redirect, that has not completed within the GitHub_Redirect_Policy time limit.
13. IF a Manifest_Fetch is aborted for exceeding the time limit, fails because of a network error, or receives an HTTP 5xx response, THEN THE Scan_API SHALL return the message "Could not reach GitHub, try again or upload your package.json instead" to the Scan_Form.

### Requirement 3: Accept and validate an uploaded package.json

**User Story:** As a developer, I want to upload a package.json file, so that I can scan a private or local project without exposing its repository.

#### Acceptance Criteria

1. WHEN the Scan_Form receives a Manifest_Upload, THE Scan_API SHALL validate the Manifest_Upload with the Upload_Validator before parsing.
2. IF a Manifest_Upload is larger than 512 KiB, THEN THE Upload_Validator SHALL reject the Manifest_Upload with a message stating the 512 KiB limit.
3. IF a Manifest_Upload is empty, THEN THE Upload_Validator SHALL reject the Manifest_Upload with the message "The uploaded file is empty".
4. IF a Manifest_Upload is not valid UTF-8 text, THEN THE Upload_Validator SHALL reject the Manifest_Upload with a plain-text reason.
5. WHEN the Upload_Validator accepts a Manifest_Upload, THE Scan_API SHALL pass the file text to the Manifest_Parser.
6. THE Scan_API SHALL discard the Manifest_Upload contents after the scan completes.

### Requirement 4: Parse package.json into a Dependency_Manifest

**User Story:** As a developer, I want Exhume to read exactly the dependencies I declared, so that the scan reflects my project.

#### Acceptance Criteria

1. WHEN the Manifest_Parser receives text that is a JSON object, THE Manifest_Parser SHALL return a Dependency_Manifest containing one Dependency for each valid entry in `dependencies` and `devDependencies`.
2. IF the text is not valid JSON, THEN THE Manifest_Parser SHALL return a parse error stating that the file is not valid JSON.
3. IF the top-level JSON value is not an object, THEN THE Manifest_Parser SHALL return a parse error stating that package.json must be a JSON object.
4. IF `dependencies` or `devDependencies` is present and is not a JSON object, THEN THE Manifest_Parser SHALL return a parse error naming the invalid field.
5. IF an entry in `dependencies` or `devDependencies` has a name that the Package_Name_Validator rejects, THEN THE Manifest_Parser SHALL exclude the entry and record a Rejected_Entry with the reason.
6. IF an entry in `dependencies` or `devDependencies` has a value that is not a string, THEN THE Manifest_Parser SHALL exclude the entry and record a Rejected_Entry with the reason.
7. WHEN the same package name appears in both `dependencies` and `devDependencies`, THE Manifest_Parser SHALL produce one Dependency that records both Dependency_Kinds and both declared specifiers.
8. FOR ALL strings, THE Manifest_Parser SHALL return either a Dependency_Manifest or a parse error without throwing an exception.
9. FOR ALL valid JSON objects, the number of Dependencies plus the number of Rejected_Entries in the Dependency_Manifest SHALL equal the number of unique package names across `dependencies` and `devDependencies` (invariant).
10. IF the Dependency_Manifest contains more than 300 Dependencies, THEN THE Scan_API SHALL reject the scan with a message stating the 300-dependency limit.
11. IF the Dependency_Manifest contains zero Dependencies, THEN THE Graveyard_Page SHALL display the message "No dependencies found in this package.json" together with any Rejected_Entries.

### Requirement 5: Validate package names before external calls

**User Story:** As a security reviewer, I want every package name validated before use in an API call, so that user input cannot alter request targets.

#### Acceptance Criteria

1. THE Package_Name_Validator SHALL accept an unscoped name only when the name is 1 to 214 characters long, does not start with `.` or `_`, has no leading or trailing whitespace, and contains only URL-safe characters.
2. THE Package_Name_Validator SHALL accept a scoped name of the form `@<scope>/<name>` only when both the scope and the name satisfy the unscoped-name rules and the full name is at most 214 characters long.
3. THE Package_Name_Validator SHALL accept legacy names that contain uppercase letters.
4. FOR ALL strings, THE Package_Name_Validator SHALL return an accepted or rejected result without throwing an exception.
5. WHEN the Npm_Client, OSV_Client, or GitHub_Client builds a request URL from a package name or version, THE API_Client SHALL URL-encode the package name and version.
6. THE Scan_Orchestrator SHALL pass only names accepted by the Package_Name_Validator to the Npm_Client, OSV_Client, and GitHub_Client.

### Requirement 6: Resolve versions and handle non-registry specifiers

**User Story:** As a developer, I want vulnerabilities checked against the version my range actually installs, so that the results match my project.

#### Acceptance Criteria

1. WHEN a Dependency has a Registry_Specifier, THE Scan_Orchestrator SHALL determine the Resolved_Version from the published versions returned by the Npm_Client.
2. IF no published version satisfies the Registry_Specifier, THEN THE Death_Certificate SHALL show "No published version matches <specifier>".
3. IF no published version satisfies the Registry_Specifier, THEN THE OSV_Client SHALL query vulnerabilities for the latest published version.
4. IF every specifier of a Dependency is a non-Registry_Specifier, THEN THE Scan_Orchestrator SHALL record the Dependency as an Unscanned_Dependency with a reason naming the specifier type.
5. WHEN a Dependency is declared with different Registry_Specifiers for the `runtime` and `dev` Dependency_Kinds, THE Scan_Orchestrator SHALL determine the Resolved_Version from the `runtime` specifier.

### Requirement 7: Collect npm registry signals

**User Story:** As a developer, I want to see each package's publish history, deprecation status, downloads, and maintainers, so that I can judge whether anyone still maintains the package.

#### Acceptance Criteria

1. WHEN the Npm_Client returns package metadata, THE Death_Certificate SHALL show the last publish date as the most recent publish time across all published versions.
2. WHEN Package_Deprecated is true, THE Death_Certificate SHALL show the package as deprecated together with the deprecation message of the Latest_Version as plain text.
3. WHEN the Npm_Client returns package metadata, THE Death_Certificate SHALL show the number of maintainers listed in the metadata.
4. WHEN the npm downloads API returns a count, THE Death_Certificate SHALL show the number of downloads in the last 7 days.
5. WHEN the npm registry metadata contains a repository URL that points to `github.com`, THE Scan_Orchestrator SHALL extract the owner and repository name and validate them with the Repo_URL_Validator rules before passing them to the GitHub_Client.
6. IF the npm registry metadata has no repository URL, or the repository URL points to a host other than `github.com`, THEN THE Death_Certificate SHALL record the GitHub Source_Status as `not_applicable` and show "Source repository is not on GitHub".
7. IF the npm registry returns 404 for a Dependency, THEN THE Death_Certificate SHALL record the npm Source_Status as `not_found` and show "Package not found on the npm registry".
8. WHEN the Npm_Client returns package metadata, THE Scan_Orchestrator SHALL determine the Latest_Version from the `latest` dist-tag and show the Latest_Version on the Death_Certificate.
9. WHEN the Scan_Orchestrator determines the Latest_Version, THE Scan_Orchestrator SHALL set Package_Deprecated to true when the version document of the Latest_Version has a non-empty `deprecated` string, and to false otherwise.
10. WHEN a Dependency has a Resolved_Version, THE Scan_Orchestrator SHALL set Version_Deprecated to true when the version document of the Resolved_Version has a non-empty `deprecated` string, and to false otherwise.
11. WHEN Version_Deprecated is true and Package_Deprecated is false, THE Death_Certificate SHALL show the Resolved_Version as deprecated together with the deprecation message of the Resolved_Version as plain text and the Latest_Version.
12. IF the npm registry metadata has no `latest` dist-tag, or the `latest` dist-tag names a version that is absent from the metadata, THEN THE Scan_Orchestrator SHALL record Package_Deprecated as unknown.
13. IF a Dependency has no Resolved_Version, THEN THE Scan_Orchestrator SHALL record Version_Deprecated as unknown.

### Requirement 8: Collect vulnerability signals from OSV.dev

**User Story:** As a security reviewer, I want to see every known vulnerability for each dependency and whether a fix exists, so that I can prioritize remediation.

#### Acceptance Criteria

1. WHEN a Dependency has a Resolved_Version, THE OSV_Client SHALL query OSV.dev for advisories in the npm ecosystem that affect the Resolved_Version.
2. WHEN OSV.dev returns advisories, THE Death_Certificate SHALL list one Vulnerability_Record per advisory with the advisory id, Severity, summary, and whether a fixed version exists.
3. WHEN an advisory lists a fixed version for the affected range that contains the Resolved_Version, THE Vulnerability_Record SHALL show the fixed version.
4. IF an advisory lists no fixed version for the affected range that contains the Resolved_Version, THEN THE Vulnerability_Record SHALL show "No fixed version".
5. IF an advisory provides no severity data that maps to `critical`, `high`, `moderate`, or `low`, THEN THE Vulnerability_Record SHALL show the Severity as `unknown`.
6. WHEN OSV.dev returns no advisories for a Resolved_Version, THE Death_Certificate SHALL show "No known vulnerabilities".

### Requirement 9: Collect GitHub repository signals

**User Story:** As a developer, I want to know whether a package's source repository is archived and when it last received a push, so that I can tell whether development has stopped.

#### Acceptance Criteria

1. WHEN the Scan_Orchestrator passes a validated source repository to the GitHub_Client, THE GitHub_Client SHALL obtain the archived status and the Last_Push_Date from a single Repo_Lookup, using the `archived` and `pushed_at` fields of the final response of the Repo_Lookup.
2. WHILE a scan is running, THE GitHub_Client SHALL perform at most one Repo_Lookup per repository, comparing owner and repository names case-insensitively, and reuse the response for every Dependency whose source repository is that repository.
3. WHEN the GitHub_Client returns repository data, THE Death_Certificate SHALL show whether the repository is archived.
4. WHEN the GitHub_Client returns repository data, THE Death_Certificate SHALL show the Last_Push_Date.
5. WHERE a `GITHUB_TOKEN` is configured in the server environment, THE GitHub_Client SHALL authenticate GitHub REST API requests with the `GITHUB_TOKEN`.
6. WHERE no `GITHUB_TOKEN` is configured, THE GitHub_Client SHALL send unauthenticated GitHub REST API requests.
7. THE GitHub_Client SHALL read the `GITHUB_TOKEN` only on the server through `lib/env.ts`.
8. IF a GitHub REST API response indicates that the rate limit is exhausted, THEN THE GitHub_Client SHALL record the GitHub Source_Status as `rate_limited` and send no further GitHub requests during the scan.
9. IF the GitHub repository named in npm metadata returns 404, THEN THE Death_Certificate SHALL record the GitHub Source_Status as `not_found` and show "Source repository not found on GitHub".
10. WHEN a response within a Repo_Lookup has a Redirect_Status and a `Location` header that the GitHub_Redirect_Policy allows, THE GitHub_Client SHALL follow the redirect as part of the same Repo_Lookup, so that renamed or transferred repositories (for example, `stevemao/left-pad` redirecting to `left-pad/left-pad`) return the data of the current repository.
11. IF a Repo_Lookup receives more redirects than the GitHub_Redirect_Policy allows, THEN THE GitHub_Client SHALL stop the Repo_Lookup without requesting the next `Location` and record the GitHub Source_Status as `error`.
12. IF a redirect `Location` within a Repo_Lookup is not allowed by the GitHub_Redirect_Policy, THEN THE GitHub_Client SHALL stop the Repo_Lookup without requesting that `Location` and record the GitHub Source_Status as `error`.
13. THE GitHub_Client SHALL abort a Repo_Lookup, including every followed redirect, that has not completed within the GitHub_Redirect_Policy time limit, and record the GitHub Source_Status as `timeout`.
14. WHEN a Repo_Lookup completes after following one or more redirects, THE GitHub_Client SHALL reuse the final response for any later Repo_Lookup in the same scan whose owner and repository name match the `full_name` of the final response, compared case-insensitively.
15. THE GitHub_Client SHALL apply the GitHub_Redirect_Policy to every GitHub_Request_Chain, so that Repo_Lookups and Manifest_Fetches follow identical redirect rules.
16. WHERE a `GITHUB_TOKEN` is configured, THE GitHub_Client SHALL send the `GITHUB_TOKEN` only in requests to URLs that the GitHub_Redirect_Policy allows, including the initial request and every followed redirect.

### Requirement 10: Bound, cache, and type every external call

**User Story:** As a developer, I want the scan to finish even when an external service is slow, so that I always get an answer.

#### Acceptance Criteria

1. THE API_Client SHALL abort any single request that has not completed within 5 seconds, treating a GitHub_Request_Chain and its followed redirects as one request.
2. WHEN a request is aborted for exceeding its time limit, THE API_Client SHALL return a typed result with Source_Status `timeout`.
3. IF a request fails because of a network error or an HTTP 5xx response, THEN THE API_Client SHALL return a typed result with Source_Status `error`.
4. THE API_Client SHALL return typed results for every failure mode and propagate no raw exceptions to the Scan_Orchestrator.
5. WHILE a scan is running, THE Scan_Orchestrator SHALL send at most one request per data source per package name and version, counting a GitHub_Request_Chain and its followed redirects as one request.
6. WHEN a response for the same request was cached less than one Cache_TTL ago, THE API_Client SHALL return the cached response without a network request.
7. THE API_Client SHALL cache only successful responses and `not_found` responses.
8. THE API_Client SHALL omit secret values from cached keys, logs, and error messages.

### Requirement 11: Compute the Dead_Score

**User Story:** As a developer, I want one number that summarizes how dead a package is, with the reasons spelled out, so that I can compare packages and trust the result.

#### Acceptance Criteria

1. FOR ALL Risk_Signals, THE Scoring_Engine SHALL return an integer Dead_Score from 0 to 100 inclusive.
2. FOR ALL Risk_Signals, THE Scoring_Engine SHALL return the same Dead_Score and the same Score_Reasons for the same input (determinism).
3. FOR ALL pairs of Risk_Signals A and B where B is Riskier_Or_Equal to A, THE Scoring_Engine SHALL return a Dead_Score for B that is greater than or equal to the Dead_Score for A (monotonicity property).
4. WHEN every Risk_Signal is unknown or at its least risky value, THE Scoring_Engine SHALL return a Dead_Score of 0 and an empty list of Score_Reasons.
5. WHEN a Risk_Signal contributes to the Dead_Score, THE Scoring_Engine SHALL include one Score_Reason for that Risk_Signal.
6. FOR ALL Risk_Signals, THE Scoring_Engine SHALL return a non-empty list of Score_Reasons when the Dead_Score is greater than 0 (invariant).
7. THE Scoring_Engine SHALL treat an unknown Risk_Signal as contributing 0 to the Dead_Score.
8. WHEN one or more Risk_Signals are unknown, THE Death_Certificate SHALL list each unknown Risk_Signal by name under the heading "Not checked".
9. THE Scoring_Engine SHALL compute the Dead_Score as the smaller of 100 and the sum of the Signal_Weights defined in criteria 10 to 21.
10. WHEN Package_Deprecated is true, THE Scoring_Engine SHALL assign a Signal_Weight of 40 to Package_Deprecated.
11. WHEN Version_Deprecated is true and Package_Deprecated is false, THE Scoring_Engine SHALL assign a Signal_Weight of 10 to Version_Deprecated.
12. WHEN Package_Deprecated is true or unknown, THE Scoring_Engine SHALL assign a Signal_Weight of 0 to Version_Deprecated, so that the 40-point Package_Deprecated weight replaces the 10-point Version_Deprecated weight instead of adding to it.
13. WHEN the archived flag is true, THE Scoring_Engine SHALL assign a Signal_Weight of 35 to the archived flag.
14. WHEN the count of Vulnerability_Records with no fixed version is n, THE Scoring_Engine SHALL assign a Signal_Weight equal to the smaller of 30 and 15 × n to that count.
15. WHEN the count of Vulnerability_Records with a fixed version is n, THE Scoring_Engine SHALL assign a Signal_Weight equal to the smaller of 10 and 5 × n to that count.
16. WHEN the Highest_Known_Severity is `critical`, `high`, `moderate`, `low`, or `none`, THE Scoring_Engine SHALL assign a Signal_Weight of 10, 6, 3, 1, or 0 respectively to the Highest_Known_Severity.
17. WHEN the days since last publish is d, THE Scoring_Engine SHALL assign a Signal_Weight of 30 when d ≥ 1460, 20 when 730 ≤ d < 1460, 10 when 365 ≤ d < 730, and 0 when d < 365, counting only the highest tier reached.
18. WHEN the days since last push is d, THE Scoring_Engine SHALL assign a Signal_Weight of 10 when d ≥ 730, 5 when 365 ≤ d < 730, and 0 when d < 365, counting only the highest tier reached.
19. WHEN the weekly downloads count is less than 100, THE Scoring_Engine SHALL assign a Signal_Weight of 5 to weekly downloads, and 0 otherwise.
20. WHEN the maintainer count is 0, THE Scoring_Engine SHALL assign a Signal_Weight of 6 to the maintainer count.
21. WHEN the maintainer count is exactly 1, THE Scoring_Engine SHALL assign a Signal_Weight of 3 to the maintainer count, and 0 when the maintainer count is 2 or more.
22. WHEN a Risk_Signal has a Signal_Weight greater than 0, THE Scoring_Engine SHALL include in the Score_Reason for that Risk_Signal the signal's value and the Signal_Weight in plain text.
23. WHEN the sum of Signal_Weights exceeds 100, THE Scoring_Engine SHALL return a Dead_Score of 100 and keep one Score_Reason for every Risk_Signal with a Signal_Weight greater than 0.

### Requirement 12: Classify each Dependency

**User Story:** As a developer, I want each dependency labeled dead, at-risk, or healthy, where dead means abandoned rather than merely vulnerable, so that I know where to act first.

#### Acceptance Criteria

1. FOR ALL Risk_Signals and Dead_Scores, THE Classifier SHALL return exactly one Verdict (totality).
2. WHEN a Dependency has a Package_Deprecated value of true, is archived, or has a Dead_Score of 70 or higher, THE Classifier SHALL return `dead`.
3. WHEN a Dependency has at least one Vulnerability_Record with no fixed version and a days-since-last-publish value greater than or equal to the Stale_Publish_Threshold, THE Classifier SHALL return `dead`.
4. WHEN a Dependency meets none of the `dead` conditions and has a Dead_Score from 30 to 69, at least one Vulnerability_Record with or without a fixed version, or a Version_Deprecated value of true together with a Package_Deprecated value of false, THE Classifier SHALL return `at-risk`.
5. WHEN a Dependency meets neither the `dead` nor the `at-risk` conditions, THE Classifier SHALL return `healthy`.
6. THE Classifier SHALL treat an unknown Risk_Signal as not satisfying any classification condition that depends on that Risk_Signal.
7. FOR ALL pairs of Risk_Signals A and B where B is Riskier_Or_Equal to A, and each Dead_Score is the Scoring_Engine output for the same Risk_Signals, THE Classifier SHALL return a Verdict for B that is equal to or more severe than the Verdict for A (monotonicity property).
8. WHEN the Classifier returns a Verdict, THE Death_Certificate SHALL state which classification condition produced the Verdict in plain text.
9. WHEN the Classifier returns `at-risk` for a Dependency whose Version_Deprecated is true and whose Package_Deprecated is false, THE Death_Certificate SHALL state the classification reason "This version is deprecated, upgrade to <latest>", where <latest> is the Latest_Version.
10. WHEN a Dependency has a Version_Deprecated value of true, a Package_Deprecated value of false, and meets a `dead` condition of criterion 2 or 3, THE Classifier SHALL return `dead`.

### Requirement 13: Orchestrate the scan within the deadline

**User Story:** As a developer, I want results for a typical project in under 10 seconds, so that the scan feels immediate.

#### Acceptance Criteria

1. WHEN the Scan_API receives a valid scan request for a Dependency_Manifest of up to 50 Dependencies, THE Scan_API SHALL return a Scan_Result within the Scan_Deadline.
2. WHILE a scan is running, THE Scan_Orchestrator SHALL fetch data for multiple Dependencies concurrently.
3. IF data for a Dependency is still pending when the Scan_Deadline is reached, THEN THE Scan_Orchestrator SHALL record each pending data source for that Dependency with Source_Status `timeout` and return the Scan_Result with the data collected so far.
4. THE Scan_Orchestrator SHALL produce exactly one Death_Certificate or one Unscanned_Dependency entry for each Dependency in the Dependency_Manifest (invariant).
5. WHILE a scan is running, THE Scan_Form SHALL display a progress indicator with the text "Digging up your dependencies…".
6. WHEN the Scan_API returns a Scan_Result, THE Scan_API SHALL retain no copy of the Scan_Result on the server.

### Requirement 14: Show partial results when data sources fail

**User Story:** As a security reviewer, I want to see what Exhume could and could not check, so that I never mistake missing data for a clean result.

#### Acceptance Criteria

1. IF any Data_Gap exists in a Scan_Result, THEN THE Graveyard_Page SHALL display one Partial_Data_Notice per affected data source and cause, including the number of affected Dependencies.
2. WHEN the GitHub Source_Status is `rate_limited` for one or more Dependencies, THE Graveyard_Page SHALL display a Partial_Data_Notice stating that the GitHub rate limit was reached and that archived status and Last_Push_Date are unknown for the affected Dependencies.
3. WHERE no `GITHUB_TOKEN` is configured, THE Graveyard_Page SHALL show the GitHub rate-limit Partial_Data_Notice without exposing any server configuration details beyond the absence of a token.
4. WHEN a Death_Certificate contains a Data_Gap, THE Grave for that Death_Certificate SHALL display the plain-text label "Incomplete data".
5. WHEN a Death_Certificate contains a Data_Gap, THE Death_Certificate_View SHALL display a Partial_Data_Notice for each affected data source.
6. IF one or more data sources fail, THEN THE Graveyard_Page SHALL render every Death_Certificate using the data that was collected.
7. IF the Scan_API fails before producing a Scan_Result, THEN THE Scan_Form SHALL display a plain-text error message and keep the user's input in the Scan_Form.

### Requirement 15: Render the Graveyard_Page

**User Story:** As a developer, I want my dependencies shown as a graveyard, so that I see the state of my project at a glance.

#### Acceptance Criteria

1. WHEN the Scan_Form receives a Scan_Result from the Scan_API, THE Exhume SHALL hold the Scan_Result in client state and render the Graveyard_Page on the landing page without navigating to another route.
2. WHEN a Scan_Result is available, THE Graveyard_Page SHALL render one Grave per Death_Certificate.
3. THE Graveyard_Page SHALL render a tombstone for each `dead` Verdict, a cracked grave for each `at-risk` Verdict, and undisturbed ground for each `healthy` Verdict.
4. THE Grave SHALL display the package name, the Verdict as a plain-text label, the Dead_Score, and the first Score_Reason when one exists.
5. THE Graveyard_Page SHALL order Graves by Verdict (`dead`, then `at-risk`, then `healthy`), then by Dead_Score descending, then by package name ascending.
6. THE Graveyard_Page SHALL list Unscanned_Dependencies and Rejected_Entries in a separate section with their plain-text reasons.
7. THE Grave SHALL be focusable and activatable with a keyboard.
8. THE Grave SHALL expose the package name and Verdict as its accessible name.
9. THE Graveyard_Page SHALL convey each Verdict with text in addition to color and imagery.
10. THE Graveyard_Page SHALL render all text from external sources, including deprecation messages and vulnerability summaries, as escaped plain text.

### Requirement 16: Show the Summary_Bar

**User Story:** As a developer, I want totals at the top of the graveyard, so that I can report the state of my dependencies in one line.

#### Acceptance Criteria

1. THE Summary_Bar SHALL display the total number of Dependencies, the number of `dead` Verdicts, the number of `at-risk` Verdicts, and the total number of Vulnerability_Records across all Death_Certificates.
2. FOR ALL Scan_Results, the number of `dead`, `at-risk`, and `healthy` Verdicts SHALL sum to the number of Death_Certificates (invariant).
3. FOR ALL Scan_Results, the total Dependencies count SHALL equal the number of Death_Certificates plus the number of Unscanned_Dependencies (invariant).
4. WHEN one or more Unscanned_Dependencies exist, THE Summary_Bar SHALL display the number of Unscanned_Dependencies.
5. WHEN one or more Death_Certificates have unknown vulnerability data, THE Summary_Bar SHALL label the vulnerability total as a minimum, for example "at least 12 vulnerabilities".

### Requirement 17: Open the full Death_Certificate in a side drawer

**User Story:** As a developer, I want to select a grave and see all the evidence without leaving the graveyard, so that I can understand and verify the verdict.

#### Acceptance Criteria

1. WHEN the user activates a Grave, THE Graveyard_Page SHALL open the Death_Certificate_View for that Dependency as a side drawer on the Graveyard_Page.
2. THE Death_Certificate_View SHALL display every field of the Death_Certificate, including each Vulnerability_Record, each Score_Reason, and the Source_Status of each data source.
3. THE Death_Certificate_View SHALL display each date as an absolute date and as the number of days before the scan.
4. WHEN a Vulnerability_Record is displayed, THE Death_Certificate_View SHALL link the advisory id to its page on `osv.dev`.
5. WHEN the user presses Esc or activates the close control of the Death_Certificate_View, THE Graveyard_Page SHALL close the Death_Certificate_View and keep displaying the same Scan_Result.
6. THE Death_Certificate_View SHALL expose a dialog role and an accessible name that contains the package name.
7. WHEN the Death_Certificate_View opens, THE Death_Certificate_View SHALL move keyboard focus into the Death_Certificate_View.
8. WHILE the Death_Certificate_View is open, THE Death_Certificate_View SHALL keep keyboard focus within the Death_Certificate_View.
9. WHEN the Death_Certificate_View closes, THE Graveyard_Page SHALL return keyboard focus to the Grave that opened the Death_Certificate_View.

### Requirement 18: Try a haunted example

**User Story:** As a hackathon judge, I want to scan a sample project in one click, so that I can see Exhume work without finding a repository.

#### Acceptance Criteria

1. THE Scan_Form SHALL display the Haunted_Example_Button with the label "Try a haunted example".
2. WHEN the user activates the Haunted_Example_Button, THE Scan_API SHALL scan the Haunted_Example_Manifest with the same pipeline used for a Manifest_Upload.
3. THE Haunted_Example_Manifest SHALL declare exactly these `dependencies` with these specifiers: `request` `2.88.2`, `left-pad` `1.3.0`, `node-uuid` `1.4.8`, `querystring` `0.2.1`, `ip` `2.0.1`, `har-validator` `5.1.5`, `lodash` `4.17.15`, `minimist` `1.2.0`, `express` `4.17.1`, `moment` `2.29.1`, `axios` `0.21.0`, `react` `^19.0.0`, and `zod` `^4.0.0`.
4. THE Haunted_Example_Manifest SHALL declare exactly these `devDependencies` with these specifiers: `tslint` `6.1.3` and `node-sass` `9.0.0`.
5. THE Scan_API SHALL read the Haunted_Example_Manifest from a file bundled with Exhume and accept no user-supplied path or content for the Haunted_Example_Button request.
6. THE Haunted_Example_Fixture SHALL contain the npm registry metadata, npm weekly download counts, OSV.dev responses, and GitHub Repo_Lookup responses, including redirect responses such as `stevemao/left-pad` to `left-pad/left-pad`, recorded on 1 Dec 2026 for every Dependency in the Haunted_Example_Manifest.
7. THE Haunted_Example_Fixture SHALL pin the versions that the caret ranges `react` `^19.0.0` and `zod` `^4.0.0` resolved to on 1 Dec 2026 through the recorded npm registry metadata.
8. WHEN the Haunted_Example_Manifest is scanned in tests, THE Fixture_Transport SHALL serve every API_Client response from the Haunted_Example_Fixture and send no live network request.
9. IF an API_Client requests a response that the Haunted_Example_Fixture does not contain, THEN THE Fixture_Transport SHALL fail the test with an error that names the missing request.
10. WHEN the Haunted_Example_Manifest is scanned against the Haunted_Example_Fixture, THE Scan_Orchestrator SHALL use the capture time of the Haunted_Example_Fixture as the Scan_Time.
11. WHEN the Haunted_Example_Manifest is scanned against the Haunted_Example_Fixture, THE Classifier SHALL return `dead` for `request`, `left-pad`, `node-uuid`, `querystring`, `ip`, `har-validator`, `tslint`, and `node-sass`.
12. WHEN the Haunted_Example_Manifest is scanned against the Haunted_Example_Fixture, THE Classifier SHALL return `at-risk` for `lodash`, `minimist`, `express`, `moment`, and `axios`.
13. WHEN the Haunted_Example_Manifest is scanned against the Haunted_Example_Fixture, THE Classifier SHALL return `healthy` for `react` and `zod`.
14. THE Haunted_Example_Fixture SHALL record, for every OSV.dev advisory recorded for `lodash`, `minimist`, `moment`, `express`, and `axios`, a fixed version for the affected range that contains the recorded Resolved_Version.
15. WHEN the haunted example tests run, THE Fixture_Check SHALL verify criterion 14 against the recorded Haunted_Example_Fixture as a test separate from the verdict assertions of criteria 11 to 13.
16. IF a recorded OSV.dev advisory for `lodash`, `minimist`, `moment`, `express`, or `axios` has no fixed version for the affected range that contains the recorded Resolved_Version, THEN THE Fixture_Check SHALL fail with an error that names the package and the advisory id.

#### Notes

- Recorded facts, verified live on 1 Dec 2026 (informative, explains the expected verdicts): `lodash` was last published 243 days before the capture time and `moment` 77 days before, so neither is past the Stale_Publish_Threshold. `minimist` was last published about 1,375 days before the capture time, which is past the Stale_Publish_Threshold, but every recorded `minimist` advisory has a fixed version, so the `dead` condition of Requirement 12, criterion 3 does not apply and `minimist` stays `at-risk`. The verdict assertions in criteria 11 to 13 are the requirement; no exact Dead_Score is required.
- Amendment: criteria 3 and 11 gained `ip` `2.0.1` (the Haunted_Example_Manifest now declares 13 `dependencies` and 2 `devDependencies`, 15 Dependencies in total). `ip` is `dead` because its recorded advisory CVE-2024-29415 has no fixed version and the package was last published at least 730 days before the capture time (Requirement 12, criterion 3). The additional fixture contents and the Fixture_Check for `ip` are specified in Requirement 20 of the `resurrection` spec.
- Live drift: the Haunted_Example_Button scans live data from the external APIs, so its verdicts may drift from the Haunted_Example_Fixture over time. The recorded test against the Haunted_Example_Fixture is the reference for expected verdicts.

### Requirement 19: Limit scan requests per client

**User Story:** As the operator of Exhume, I want a simple limit on scans per client, so that one client cannot exhaust the GitHub token's rate limit or overload the external APIs.

#### Acceptance Criteria

1. WHEN the Scan_API receives a scan request, THE Scan_API SHALL check the Scan_Rate_Limiter before validating input or sending any external request.
2. THE Scan_Rate_Limiter SHALL count every scan request, including Repo_URL, Manifest_Upload, and Haunted_Example_Button requests, against the Client_IP that sent the request.
3. THE Scan_Rate_Limiter SHALL allow at most 10 scan requests per Client_IP within any 60-second window.
4. IF a Client_IP sends more than 10 scan requests within 60 seconds, THEN THE Scan_API SHALL respond with HTTP status 429 and the plain-text message "Too many scans, try again in a minute", and send no external request for that scan request.
5. IF the Scan_API cannot determine the Client_IP of a scan request, THEN THE Scan_Rate_Limiter SHALL count the request under one shared key for all requests with an undetermined Client_IP.
6. THE Scan_Rate_Limiter SHALL keep counts in server memory only and discard each recorded request once the request is older than 60 seconds.
7. WHEN the Scan_API responds with HTTP status 429, THE Scan_Form SHALL display the message "Too many scans, try again in a minute" and keep the user's input in the Scan_Form.
