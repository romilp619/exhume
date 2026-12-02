// Unit tests for the Crew Agent_Definitions in `.kiro/agents/` (Requirement 1).
//
// No YAML library is installed, so the front matter is read by a minimal,
// strict parser for the exact YAML subset the definitions use. Any line outside
// that subset fails the test, which keeps the files in a shape this test (and a
// reviewer) can read without ambiguity.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { parseCrewLog } from "@/lib/revived/crew-log";
import { CREW_ORDER } from "@/lib/revived/types";
import type { CrewAgent, CrewLogEntry } from "@/lib/revived/types";

const ROOT = path.resolve(import.meta.dirname, "../..");
const AGENTS_DIR = path.join(ROOT, ".kiro", "agents");

// ---------------------------------------------------------------------------
// Strict front-matter parser for the YAML subset used by the definitions
// ---------------------------------------------------------------------------

type Effect = "allow" | "deny";
type PermissionRule = { capability: string; match: string[]; effect: Effect };
type FrontMatter = { name: string; description: string; tools: string[]; rules: PermissionRule[] };
type AgentDefinition = { agent: CrewAgent; file: string; frontMatter: FrontMatter; body: string };

class FrontMatterError extends Error {}

function fail(file: string, lineIndex: number, message: string): never {
  throw new FrontMatterError(`${file}: front matter line ${lineIndex + 2}: ${message}`);
}

/** Splits `---\n<yaml>\n---\n<body>` and returns the YAML lines and the Markdown body. */
function splitFrontMatter(file: string, text: string): { yaml: string[]; body: string } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") throw new FrontMatterError(`${file}: must start with a "---" line`);
  const close = lines.indexOf("---", 1);
  if (close < 0) throw new FrontMatterError(`${file}: front matter has no closing "---" line`);
  return { yaml: lines.slice(1, close), body: lines.slice(close + 1).join("\n") };
}

function parseJsonString(file: string, lineIndex: number, raw: string): string {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    fail(file, lineIndex, `expected a double-quoted string, got ${raw}`);
  }
  if (typeof value !== "string") fail(file, lineIndex, `expected a string, got ${raw}`);
  return value;
}

/** A YAML plain scalar that cannot be misread: no indicator first char, no `: ` or ` #`. */
function parsePlainScalar(file: string, lineIndex: number, raw: string): string {
  if (/^[-?:,[\]{}#&*!|>'"%@`]/.test(raw) || raw.includes(": ") || raw.includes(" #") || raw !== raw.trim()) {
    fail(file, lineIndex, `value is outside the plain-scalar subset: ${raw}`);
  }
  return raw;
}

function parseStringArray(file: string, lineIndex: number, raw: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    fail(file, lineIndex, `expected a flow array of double-quoted strings, got ${raw}`);
  }
  if (!Array.isArray(value) || !value.every((v): v is string => typeof v === "string")) {
    fail(file, lineIndex, `expected an array of strings, got ${raw}`);
  }
  return value;
}

/**
 * Accepted grammar (two-space indentation, in this exact shape):
 *
 *   name: <plain scalar>
 *   description: <plain scalar>
 *   tools: ["<tool>", ...]
 *   permissions:
 *     rules:
 *       - capability: <identifier>
 *         match:
 *           - "<pattern>"
 *         effect: allow | deny
 */
function parseFrontMatter(file: string, lines: readonly string[]): FrontMatter {
  const scalars = new Map<string, string>();
  let tools: string[] | undefined;
  let rules: PermissionRule[] | undefined;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line === "permissions:") {
      if (rules !== undefined) fail(file, i, "duplicate key permissions");
      if (lines[i + 1] !== "  rules:") fail(file, i + 1, 'expected "  rules:"');
      i += 2;
      rules = [];
      while (i < lines.length && lines[i].startsWith("    - ")) {
        const capability = /^ {4}- capability: ([a-z_]+)$/.exec(lines[i]);
        if (capability === null) fail(file, i, 'expected "    - capability: <identifier>"');
        i++;
        if (lines[i] !== "      match:") fail(file, i, 'expected "      match:"');
        i++;
        const match: string[] = [];
        while (i < lines.length && lines[i].startsWith("        - ")) {
          match.push(parseJsonString(file, i, lines[i].slice("        - ".length)));
          i++;
        }
        if (match.length === 0) fail(file, i, "match list is empty");
        const effect = /^ {6}effect: (allow|deny)$/.exec(lines[i] ?? "");
        if (effect === null) fail(file, i, 'expected "      effect: allow|deny"');
        i++;
        rules.push({ capability: capability[1], match, effect: effect[1] === "allow" ? "allow" : "deny" });
      }
      if (rules.length === 0) fail(file, i, "permissions.rules is empty");
      continue;
    }

    const pair = /^([a-z]+): (.+)$/.exec(line);
    if (pair === null) fail(file, i, `line is outside the supported YAML subset: ${JSON.stringify(line)}`);
    const [, key, raw] = pair;
    if (scalars.has(key) || (key === "tools" && tools !== undefined)) fail(file, i, `duplicate key ${key}`);
    if (key === "tools") tools = parseStringArray(file, i, raw);
    else if (key === "name" || key === "description") scalars.set(key, parsePlainScalar(file, i, raw));
    else fail(file, i, `unknown key ${key}`);
    i++;
  }

  const name = scalars.get("name");
  const description = scalars.get("description");
  if (name === undefined) throw new FrontMatterError(`${file}: missing name`);
  if (description === undefined) throw new FrontMatterError(`${file}: missing description`);
  if (tools === undefined) throw new FrontMatterError(`${file}: missing tools`);
  if (rules === undefined) throw new FrontMatterError(`${file}: missing permissions`);
  return { name, description, tools, rules };
}

function loadDefinition(agent: CrewAgent): AgentDefinition {
  const file = `.kiro/agents/${agent.toLowerCase()}.md`;
  const text = readFileSync(path.join(ROOT, file), "utf8");
  const { yaml, body } = splitFrontMatter(file, text);
  return { agent, file, frontMatter: parseFrontMatter(file, yaml), body: body.replace(/\r\n/g, "\n") };
}

// ---------------------------------------------------------------------------
// Expected ownership (Requirement 1, criterion 3)
// ---------------------------------------------------------------------------

const CREW_LOG_PATTERN = "revived/*/CREW-LOG.md";
const CERTIFICATE_PATTERN = "revived/*/certificate.json";

const OWNED_PATHS: Record<CrewAgent, readonly string[]> = {
  Archaeologist: [".kiro/specs/revive-*/**"],
  Surgeon: ["revived/*/src/**", "revived/*/package.json"],
  Exorcist: ["revived/*/src/**", "revived/*/behavior-changes.json", "revived/*/RESURRECTION.md"],
  Witness: ["revived/*/test/**"],
};

const ALL_OWNED = [...new Set(CREW_ORDER.flatMap((agent) => OWNED_PATHS[agent]))];

const KNOWN_TOOLS = new Set(["read", "write", "shell", "web"]);
// The graveyard-mcp tool reference is allowed for the Exorcist only (graveyard-mcp Req 13.1).
const DEATH_CERTIFICATE_TOOL = "@graveyard-mcp/death_certificate";
const EXTRA_TOOLS: Partial<Record<CrewAgent, readonly string[]>> = { Exorcist: [DEATH_CERTIFICATE_TOOL] };
const TOOL_FOR_CAPABILITY: Record<string, string> = { fs_write: "write", shell: "shell", web_fetch: "web" };

function patterns(def: AgentDefinition, capability: string, effect: Effect): string[] {
  return def.frontMatter.rules
    .filter((r) => r.capability === capability && r.effect === effect)
    .flatMap((r) => r.match);
}

const sorted = (values: readonly string[]): string[] => [...values].sort();

// ---------------------------------------------------------------------------
// Prompt helpers
// ---------------------------------------------------------------------------

const TEMPLATE_LINES = [
  "## Crew entry",
  "Agent: <agent>",
  "Date: <YYYY-MM-DD>",
  "Inputs:",
  "- <input path>",
  "Outputs:",
  "- <output path>",
  "Summary: <summary>",
];

/** Every `## Crew entry` ... `Summary:` block in the prompt, inside a code fence. */
function crewEntryBlocks(body: string): string[][] {
  const lines = body.split("\n");
  const blocks: string[][] = [];
  lines.forEach((line, start) => {
    if (line !== "## Crew entry") return;
    const end = lines.findIndex((l, i) => i > start && l.startsWith("Summary: "));
    if (end < 0) return;
    blocks.push(lines.slice(start, end + 1));
  });
  return blocks;
}

/** True when lines[start..end] sit inside a fenced code block (optionally after one blank line). */
function isFenced(body: string, block: readonly string[]): boolean {
  const lines = body.split("\n");
  const start = lines.findIndex((l, i) => block.every((b, k) => lines[i + k] === b));
  if (start < 0) return false;
  const before = lines[start - 1] === "" ? lines[start - 2] : lines[start - 1];
  const after = lines[start + block.length];
  return (before ?? "").startsWith("```") && after === "```";
}

function fencedJsonBlocks(body: string): string[] {
  return [...body.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Agent_Definitions in .kiro/agents/", () => {
  it("contains exactly one Markdown definition per Crew agent", () => {
    const files = readdirSync(AGENTS_DIR).filter((f) => f.endsWith(".md")).sort();
    expect(files).toEqual(sorted(CREW_ORDER.map((a) => `${a.toLowerCase()}.md`)));
  });

  it("rejects front matter outside the supported YAML subset", () => {
    expect(() => parseFrontMatter("x.md", ["name: a", "model: b"])).toThrow(FrontMatterError);
    expect(() => parseFrontMatter("x.md", ["name: 'quoted'"])).toThrow(FrontMatterError);
    expect(() => parseFrontMatter("x.md", ["name: a: b"])).toThrow(FrontMatterError);
    expect(() =>
      parseFrontMatter("x.md", [
        "name: a",
        "description: d.",
        'tools: ["read"]',
        "permissions:",
        "  rules:",
        "    - capability: fs_write",
        "      match:",
        "        - unquoted/**",
        "      effect: allow",
      ]),
    ).toThrow(FrontMatterError);
  });

  describe.each(CREW_ORDER)("%s", (agent) => {
    const def = loadDefinition(agent);
    const { frontMatter, body } = def;

    describe("front matter (Req 1.1, 1.2)", () => {
      it("names the agent after its file", () => {
        expect(frontMatter.name).toBe(agent.toLowerCase());
      });

      it("has a one-sentence, single-line description", () => {
        const d = frontMatter.description;
        expect(d.length).toBeGreaterThan(20);
        expect(d.endsWith(".")).toBe(true);
        expect(d.slice(0, -1)).not.toMatch(/[.!?]\s/);
      });

      it("lists known, unique tools, including read and write", () => {
        const { tools } = frontMatter;
        expect(new Set(tools).size).toBe(tools.length);
        const allowedExtra = EXTRA_TOOLS[agent] ?? [];
        for (const tool of tools) {
          expect(KNOWN_TOOLS.has(tool) || allowedExtra.includes(tool), `unknown tool ${tool}`).toBe(true);
        }
        expect(tools).toEqual(expect.arrayContaining(["read", "write"]));
      });

      it("grants a tool for every capability its permission rules allow", () => {
        for (const rule of frontMatter.rules) {
          const tool = TOOL_FOR_CAPABILITY[rule.capability];
          expect(tool, `unknown capability ${rule.capability}`).toBeDefined();
          if (rule.effect === "allow") expect(frontMatter.tools).toContain(tool);
        }
      });

      it("has a non-empty system prompt headed by the agent name", () => {
        expect(body.trim().length).toBeGreaterThan(500);
        expect(body.trimStart().split("\n")[0]).toBe(`# ${agent}`);
      });
    });

    describe("path-scoped fs_write rules (Req 1.3)", () => {
      const allowed = patterns(def, "fs_write", "allow");
      const denied = patterns(def, "fs_write", "deny");

      it("allows writes only to the paths the agent owns plus the Crew_Log", () => {
        expect(sorted(allowed)).toEqual(sorted([...OWNED_PATHS[agent], CREW_LOG_PATTERN]));
      });

      it("denies every path owned by another agent and the certificate", () => {
        const others = ALL_OWNED.filter((p) => !OWNED_PATHS[agent].includes(p));
        expect(denied).toEqual(expect.arrayContaining([...others, CERTIFICATE_PATTERN]));
      });

      it("never both allows and denies the same pattern", () => {
        expect(allowed.filter((p) => denied.includes(p))).toEqual([]);
      });
    });

    describe("system prompt (Req 1.4, 1.10)", () => {
      it("states that the Public_API must not change except for CVE Behavior_Changes", () => {
        expect(body).toContain(
          "The Public_API of the Original_Package must not change, except for Behavior_Changes that fix a CVE.",
        );
      });

      it("embeds the exact Crew_Log template inside a code fence", () => {
        const templates = crewEntryBlocks(body).filter((b) => b[1] === "Agent: <agent>");
        expect(templates).toHaveLength(1);
        expect(templates[0]).toEqual(TEMPLATE_LINES);
        expect(isFenced(body, TEMPLATE_LINES)).toBe(true);
      });

      it("produces a Crew_Log_Entry that parseCrewLog accepts when the template is filled in", () => {
        const sample: CrewLogEntry = {
          agent,
          date: "2026-12-01",
          inputs: [".kiro/specs/resurrection/requirements.md"],
          outputs: ["revived/ip/CREW-LOG.md"],
          summary: `${agent} sample run for ip@2.0.1`,
        };
        const filled = TEMPLATE_LINES.map((line) =>
          line
            .replace("<agent>", sample.agent)
            .replace("<YYYY-MM-DD>", sample.date)
            .replace("<input path>", sample.inputs[0] ?? "")
            .replace("<output path>", sample.outputs[0] ?? "")
            .replace("<summary>", sample.summary),
        );
        expect(parseCrewLog(`# Crew Log\n\n${filled.join("\n")}\n`)).toEqual([sample]);
      });

      it("parses every filled-in example entry as an entry of this agent", () => {
        const examples = crewEntryBlocks(body).filter((b) => b[1] !== "Agent: <agent>");
        for (const example of examples) {
          const parsed = parseCrewLog(`# Crew Log\n\n${example.join("\n")}\n`);
          expect(parsed, example.join("\n")).toHaveLength(1);
          expect(parsed[0]?.agent).toBe(agent);
        }
      });

      it("names its own agent for the Agent field", () => {
        expect(body).toMatch(new RegExp("`Agent:?`:? (?:is )?(?:exactly )?`" + agent + "`"));
      });

      it("appends exactly one entry as the last step and never edits or deletes earlier entries", () => {
        expect(body).toMatch(/exactly one\**\s+Crew_Log_Entry/);
        expect(body).toMatch(/last step/i);
        expect(body).toMatch(/never edit(?:ed)?,?(?: reorder,)? or delete/i);
      });
    });
  });

  describe("Exorcist death_certificate lookup (graveyard-mcp Req 13)", () => {
    const def = loadDefinition("Exorcist");
    const { body, frontMatter } = def;

    it("grants the graveyard-mcp death_certificate tool, and no other agent has it", () => {
      expect(frontMatter.tools).toContain(DEATH_CERTIFICATE_TOOL);
      for (const agent of CREW_ORDER.filter((a) => a !== "Exorcist")) {
        expect(loadDefinition(agent).frontMatter.tools).not.toContain(DEATH_CERTIFICATE_TOOL);
      }
    });

    it("allows web_fetch only for https://api.osv.dev/v1/vulns/*", () => {
      expect(patterns(def, "web_fetch", "allow")).toEqual(["https://api.osv.dev/v1/vulns/*"]);
      expect(patterns(def, "web_fetch", "deny")).toEqual([]);
    });

    it("looks up advisories with death_certificate and states the incomplete and empty rules", () => {
      expect(body).toContain("death_certificate");
      expect(body).toMatch(/\*\*Incomplete lookup\.\*\*/);
      expect(body).toContain("the advisory lookup was incomplete");
      expect(body).toMatch(/\*\*Empty result\.\*\*/);
      expect(body).toContain("OSV.dev returned no advisory for that exact version");
    });

    it("no longer queries OSV.dev for a package", () => {
      expect(body).not.toContain("v1/query");
      expect(body).not.toContain("Step 1: Query OSV.dev");
      expect(frontMatter.description).not.toMatch(/queries osv/i);
    });
  });

  describe("Exorcist prompt (Req 1.5)", () => {
    const { body } = loadDefinition("Exorcist");

    it("requires every Behavior_Change to be recorded in the manifest and the record before it is complete", () => {
      expect(body).toMatch(
        /A Behavior_Change is not complete until it is recorded in both `revived\/<folder>\/behavior-changes\.json` and `revived\/<folder>\/RESURRECTION\.md`/,
      );
    });
  });

  describe("Surgeon prompt (Req 1.12, 1.13)", () => {
    const { body } = loadDefinition("Surgeon");

    it("derives package.json name from REVIVED_PACKAGE_SCOPE in lib/revived/config.ts", () => {
      expect(body).toContain("`REVIVED_PACKAGE_SCOPE` from `lib/revived/config.ts`");
      expect(body).toContain("Do not assume or hard-code it.");
      expect(body).toContain('"name": "<Published_Name>"');
    });

    it("describes the Placeholder_Manifest with exactly name, version 0.0.0, and private true", () => {
      expect(body).toContain("Placeholder_Manifest");
      expect(body).toContain("Workspace_Check_Outcome");
      const placeholders = fencedJsonBlocks(body).filter((b) => b.includes('"0.0.0"'));
      expect(placeholders).toHaveLength(1);
      expect(JSON.parse(placeholders[0] ?? "")).toEqual({
        name: "<Published_Name>",
        version: "0.0.0",
        private: true,
      });
    });

    it("requires the Crew_Log_Entry note and the replacement before logging", () => {
      expect(body).toMatch(/list `revived\/<folder>\/package\.json` in `Outputs`/);
      expect(body).toContain("`placeholder package.json`");
      expect(body).toMatch(/replace it with the full `package\.json`[^.]*before you append your Crew_Log_Entry/);
    });
  });
});

describe("repository commits .kiro (Req 1.7)", () => {
  it(".gitignore has no pattern that excludes .kiro", () => {
    const gitignore = path.join(ROOT, ".gitignore");
    const lines = existsSync(gitignore) ? readFileSync(gitignore, "utf8").split(/\r?\n/) : [];
    const offending = lines
      .map((l) => l.trim())
      .filter((l) => l !== "" && !l.startsWith("#") && !l.startsWith("!"))
      .filter((l) => /^(?:\*\*\/)?\/?(?:\.kiro|\.k\*|\.\*|\*)(?:\/.*)?$/.test(l));
    expect(offending).toEqual([]);
  });

  it("git does not ignore the agent definitions", () => {
    for (const agent of CREW_ORDER) {
      const file = `.kiro/agents/${agent.toLowerCase()}.md`;
      let status = 0;
      try {
        execFileSync("git", ["check-ignore", "--no-index", "-q", file], { cwd: ROOT, stdio: "ignore" });
      } catch (error: unknown) {
        status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : -1;
      }
      // check-ignore exits 0 when the path is ignored and 1 when it is not.
      expect(status, `${file} is ignored by git`).toBe(1);
    }
  });
});

// ---------------------------------------------------------------------------
// No Crew or paid AI calls in the deployed app (Req 1.8)
// ---------------------------------------------------------------------------

const FORBIDDEN_REFERENCES: readonly { label: string; pattern: RegExp }[] = [
  { label: "Kiro agent definitions path", pattern: /\.kiro[\\/]agents/ },
  { label: "subagent invocation", pattern: /sub[_-]?agent/i },
  // Lowercase agent ids are how a Crew agent is invoked; the capitalized names are domain data.
  { label: "Crew agent id", pattern: /\b(?:archaeologist|surgeon|exorcist|witness)\b/ },
  { label: "OpenAI API", pattern: /openai/i },
  { label: "Anthropic API", pattern: /anthropic|\bclaude\b/i },
  { label: "Google Gemini API", pattern: /generativelanguage|\bgemini\b/i },
  { label: "AWS Bedrock", pattern: /bedrock/i },
  { label: "AI SDK or LLM provider", pattern: /@ai-sdk\/|langchain|\bcohere\b|\bmistral\b|huggingface|replicate\.com/i },
];

const SCANNED_DIRS = ["app", "components", "lib"];
const CODE_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const EXCLUDED_FILE = /\.test\.tsx?$|\.arbitraries\.ts$/;
const EXCLUDED_PATHS = new Set(["lib/revived/types.ts"]);

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : listFiles(full);
    return [full];
  });
}

function findForbiddenReferences(relativePath: string, text: string): string[] {
  const hits: string[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    for (const { label, pattern } of FORBIDDEN_REFERENCES) {
      if (pattern.test(line)) hits.push(`${relativePath}:${index + 1}: ${label}: ${line.trim()}`);
    }
  });
  return hits;
}

describe("deployed app does not invoke the Crew or a paid AI API (Req 1.8)", () => {
  it("detects the forbidden references it scans for", () => {
    expect(findForbiddenReferences("x.ts", 'fetch("https://api.openai.com/v1/chat")')).toHaveLength(1);
    expect(findForbiddenReferences("x.ts", 'run("witness", task)')).toHaveLength(1);
    expect(findForbiddenReferences("x.ts", 'readFileSync(".kiro/agents/surgeon.md")')).toHaveLength(2);
    expect(findForbiddenReferences("x.ts", 'const agent: CrewAgent = "Witness";')).toEqual([]);
  });

  it("finds no Crew invocation or paid AI reference in app/, components/, or lib/ source", () => {
    const files = SCANNED_DIRS.flatMap((d) => listFiles(path.join(ROOT, d)))
      .map((full) => ({ full, rel: path.relative(ROOT, full).split(path.sep).join("/") }))
      .filter(({ rel }) => CODE_FILE.test(rel) && !EXCLUDED_FILE.test(rel) && !EXCLUDED_PATHS.has(rel));
    expect(files.length).toBeGreaterThan(10);

    const hits = files.flatMap(({ full, rel }) => findForbiddenReferences(rel, readFileSync(full, "utf8")));
    expect(hits, hits.join("\n")).toEqual([]);
  });

  it("declares no AI SDK or LLM provider dependency in the root package.json", () => {
    const manifest: unknown = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const dependencies: unknown =
      typeof manifest === "object" && manifest !== null && "dependencies" in manifest ? manifest.dependencies : {};
    const deps = typeof dependencies === "object" && dependencies !== null ? Object.keys(dependencies) : [];
    const hits = deps.flatMap((name) => findForbiddenReferences("package.json", name));
    expect(hits).toEqual([]);
  });
});
