// Feature: moonlit-graveyard-ui, token contrast check for the theme in app/globals.css.
// Validates: Requirements 10.2, 13.1, 13.2

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { contrastRatio, parseHexColor, type Rgb } from "./contrast";

const GLOBALS_CSS = path.resolve(import.meta.dirname, "../../app/globals.css");

/** Extracts every `--color-<name>: #hex;` declaration. */
function extractColorTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>();
  const pattern = /--color-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?)\s*;/g;
  for (const match of css.matchAll(pattern)) {
    tokens.set(match[1], match[2]);
  }
  return tokens;
}

const tokens = extractColorTokens(readFileSync(GLOBALS_CSS, "utf8"));

function colour(name: string): Rgb {
  const hex = tokens.get(name);
  if (hex === undefined) {
    throw new Error(`Token --color-${name} is missing from app/globals.css`);
  }
  const rgb = parseHexColor(hex);
  if (rgb === null) {
    throw new Error(`Token --color-${name} has an invalid hex value: ${hex}`);
  }
  return rgb;
}

type PairGroup = {
  label: string;
  foregrounds: readonly string[];
  backgrounds: readonly string[];
  minimum: number;
};

const PAIR_TABLE: readonly PairGroup[] = [
  {
    label: "text on night",
    foregrounds: ["mist", "mist-muted", "moon", "ember"],
    backgrounds: ["night", "night-raised"],
    minimum: 4.5,
  },
  {
    label: "text on parchment",
    foregrounds: ["ink", "ink-muted", "ink-accent"],
    backgrounds: ["parchment", "parchment-deep"],
    minimum: 4.5,
  },
  {
    label: "focus ring on night",
    foregrounds: ["ember"],
    backgrounds: ["night", "night-raised"],
    minimum: 3,
  },
  {
    label: "focus ring on parchment",
    foregrounds: ["ink-accent"],
    backgrounds: ["parchment", "parchment-deep"],
    minimum: 3,
  },
];

describe("theme colour tokens", () => {
  it("extracts every colour token declared in globals.css", () => {
    for (const name of [
      "night",
      "night-raised",
      "mist",
      "mist-muted",
      "moon",
      "ember",
      "spirit",
      "parchment",
      "parchment-deep",
      "ink",
      "ink-muted",
      "ink-accent",
    ]) {
      expect(tokens.has(name), `--color-${name}`).toBe(true);
    }
  });

  it("parses every extracted token as a valid hex colour", () => {
    expect(tokens.size).toBeGreaterThan(0);
    for (const [name, hex] of tokens) {
      expect(parseHexColor(hex), `--color-${name}: ${hex}`).not.toBeNull();
    }
  });
});

describe("theme token contrast pairs", () => {
  for (const group of PAIR_TABLE) {
    describe(`${group.label} (minimum ${group.minimum}:1)`, () => {
      for (const fg of group.foregrounds) {
        for (const bg of group.backgrounds) {
          it(`${fg} on ${bg}`, () => {
            const ratio = contrastRatio(colour(fg), colour(bg));
            expect(
              ratio,
              `${fg} (${tokens.get(fg)}) on ${bg} (${tokens.get(bg)}) is ${ratio.toFixed(2)}:1`,
            ).toBeGreaterThanOrEqual(group.minimum);
          });
        }
      }
    });
  }
});
