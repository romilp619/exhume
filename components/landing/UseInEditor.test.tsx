import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  MCP_CONFIG_SNIPPET,
  MCP_README_URL,
  MCP_TOOLS,
  UseInEditor,
} from "./UseInEditor";

afterEach(() => {
  cleanup();
});

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("UseInEditor", () => {
  it("has an h2 named Use it in your editor that labels the section", () => {
    render(<UseInEditor />);
    const heading = screen.getByRole("heading", { level: 2, name: "Use it in your editor" });
    expect(screen.getByRole("region", { name: "Use it in your editor" })).toContainElement(heading);
  });

  it("names graveyard-mcp and says it is a local server with 4 tools", () => {
    const { container } = render(<UseInEditor />);
    expect(container).toHaveTextContent("graveyard-mcp");
    expect(container).toHaveTextContent(/local MCP server/);
    expect(container).toHaveTextContent(/has 4 tools/);
  });

  it("lists exactly scan_manifest, death_certificate, check_revival and list_revived", () => {
    render(<UseInEditor />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(4);
    const names = items.map((item) => item.querySelector("code")?.textContent);
    expect(names).toEqual(["scan_manifest", "death_certificate", "check_revival", "list_revived"]);
    expect(MCP_TOOLS.map((tool) => tool.name)).toEqual(names);
  });

  it("shows the mcp.json snippet in a code block", () => {
    const { container } = render(<UseInEditor />);
    const code = container.querySelector("pre > code");
    expect(code).not.toBeNull();
    expect(code?.textContent).toBe(MCP_CONFIG_SNIPPET);
    expect(() => JSON.parse(code?.textContent ?? "")).not.toThrow();
  });

  it("keeps the snippet in step with the repo's .kiro/settings/mcp.json", () => {
    const shown = JSON.parse(MCP_CONFIG_SNIPPET) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    const actual = JSON.parse(
      readFileSync(path.join(ROOT, ".kiro/settings/mcp.json"), "utf8"),
    ) as typeof shown;
    expect(shown.mcpServers["graveyard-mcp"].command).toBe(actual.mcpServers["graveyard-mcp"].command);
    expect(shown.mcpServers["graveyard-mcp"].args).toEqual(actual.mcpServers["graveyard-mcp"].args);
  });

  it("lists the same tools the server README documents", () => {
    const readme = readFileSync(path.join(ROOT, "mcp/graveyard-mcp/README.md"), "utf8");
    for (const tool of MCP_TOOLS) {
      expect(readme).toContain(`\`${tool.name}\``);
    }
  });

  it("links to the graveyard-mcp README on GitHub, opening safely in a new tab", () => {
    render(<UseInEditor />);
    const link = within(screen.getByRole("region")).getByRole("link");
    expect(MCP_README_URL).toBe(
      "https://github.com/romilp619/exhume/blob/main/mcp/graveyard-mcp/README.md",
    );
    expect(link).toHaveAttribute("href", MCP_README_URL);
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("renders no svg", () => {
    const { container } = render(<UseInEditor />);
    expect(container.querySelector("svg")).toBeNull();
  });
});
