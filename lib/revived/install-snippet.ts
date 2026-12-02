import { toPublishedName } from "./published-name";
import type { InstallSnippet, RevivalEntry } from "./types";

/**
 * Install_Snippet_Builder (Req 17). Builds the copy-paste text that switches a
 * dependency to its Revived_Package through an npm alias, so application code
 * keeps importing the original name.
 *
 * - `dependencyLine`: `"<name>": "npm:<Published_Name>@<Revived_Version>"`,
 *   with key and value written by `JSON.stringify`, so the line is valid JSON
 *   when wrapped in braces (Req 17.2).
 * - `command`: `npm install <name>@npm:<Published_Name>@<Revived_Version>`.
 *
 * The Published_Name always comes from `toPublishedName`, using `scope` when
 * given and the Scope_Constant otherwise (Req 17.1, 24.5, 24.6). The entry's
 * stored `publishedName` is not read, so the snippet and the registry cannot
 * drift apart. Pure, performs no I/O, never throws (Req 17.4).
 */
export function buildInstallSnippet(entry: RevivalEntry, scope?: string): InstallSnippet {
  const name = entry.package;
  const publishedName = toPublishedName(name, scope);
  const aliasSpec = `npm:${publishedName}@${entry.revivedVersion}`;
  return {
    dependencyLine: `${JSON.stringify(name)}: ${JSON.stringify(aliasSpec)}`,
    command: `npm install ${name}@${aliasSpec}`,
  };
}
