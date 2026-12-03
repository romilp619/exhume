import { REPOSITORY_URL } from "./Footer";

export const MCP_README_URL = `${REPOSITORY_URL}/blob/main/mcp/graveyard-mcp/README.md`;

/** The `.kiro/settings/mcp.json` entry that registers the server. Kept in step with the file in this repo. */
export const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "graveyard-mcp": {
      "command": "npx",
      "args": ["-y", "tsx", "mcp/graveyard-mcp/src/index.ts"]
    }
  }
}`;

export const MCP_TOOLS: ReadonlyArray<{ name: string; description: string }> = [
  { name: "scan_manifest", description: "scan a package.json or a public GitHub repository" },
  { name: "death_certificate", description: "get the full death certificate for one package" },
  { name: "check_revival", description: "check whether a package version has a revived replacement" },
  { name: "list_revived", description: "list every revived package" },
];

/** Short section before the footer: how to use Exhume from an editor through the local MCP server. */
export function UseInEditor() {
  return (
    <section aria-labelledby="use-in-editor-heading" className="flex flex-col gap-4">
      <h2 id="use-in-editor-heading" className="text-2xl font-bold text-ember">
        Use it in your editor
      </h2>
      <p className="text-mist">
        <code className="font-mono text-moon">graveyard-mcp</code> is a local MCP server that gives
        your editor&rsquo;s agent the same verdicts as this page. It runs on your machine and has{" "}
        {MCP_TOOLS.length} tools:
      </p>
      <ul className="list-disc space-y-1 pl-6 text-mist">
        {MCP_TOOLS.map((tool) => (
          <li key={tool.name}>
            <code className="font-mono text-moon">{tool.name}</code>: {tool.description}
          </li>
        ))}
      </ul>
      <p className="text-mist">
        From a clone of the repository, add this to <code className="font-mono text-moon">.kiro/settings/mcp.json</code>:
      </p>
      <pre
        tabIndex={0}
        aria-label="mcp.json snippet"
        className="overflow-x-auto rounded-md border border-mist-muted/40 bg-night-raised p-4 text-sm text-moon focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember"
      >
        <code>{MCP_CONFIG_SNIPPET}</code>
      </pre>
      <p className="text-mist">
        <a
          href={MCP_README_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-mist underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember"
        >
          graveyard-mcp README on GitHub
        </a>
      </p>
    </section>
  );
}
