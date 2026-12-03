import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DeathCertificate, SourceName, SourceStatus, Verdict } from "@/lib/types";
import { Grave, VERDICT_LABEL } from "./Grave";
import { UndisturbedGround } from "./UndisturbedGround";

afterEach(() => {
  cleanup();
});

const ALL_OK: Record<SourceName, SourceStatus> = {
  npm: "ok",
  downloads: "ok",
  osv: "ok",
  github: "ok",
};

function makeCertificate(overrides: Partial<DeathCertificate> = {}): DeathCertificate {
  return {
    name: "left-pad",
    kinds: ["runtime"],
    specifiers: { runtime: "^1.3.0" },
    resolvedVersion: "1.3.0",
    latestVersion: "1.3.0",
    lastPublish: "2020-01-01T00:00:00.000Z",
    lastPushDate: "2020-01-01T00:00:00.000Z",
    vulnerabilities: [],
    packageDeprecated: false,
    packageDeprecationMessage: null,
    versionDeprecated: false,
    versionDeprecationMessage: null,
    archived: false,
    weeklyDownloads: 1000,
    maintainerCount: 2,
    deadScore: 42,
    scoreReasons: ["No release for 1500 days", "Second reason"],
    unknownSignals: [],
    verdict: "at-risk",
    verdictReason: "reason",
    sources: { ...ALL_OK },
    ...overrides,
  };
}

describe("Grave", () => {
  describe("visual per verdict", () => {
    const cases: Array<{ verdict: Verdict; label: string }> = [
      { verdict: "dead", label: "Dead" },
      { verdict: "at-risk", label: "At risk" },
      { verdict: "unknown", label: "Unknown - data unavailable" },
      { verdict: "healthy", label: "Healthy" },
    ];

    it.each(cases)("renders a decorative SVG and data-verdict for $verdict", ({ verdict }) => {
      render(<Grave certificate={makeCertificate({ verdict })} onSelect={() => {}} />);
      const button = screen.getByRole("button");
      expect(button).toHaveAttribute("data-verdict", verdict);
      const svg = button.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute("aria-hidden", "true");
    });

    it("renders a distinct visual for each verdict", () => {
      const markup = cases.map(({ verdict }) => {
        const { container, unmount } = render(
          <Grave certificate={makeCertificate({ verdict })} onSelect={() => {}} />,
        );
        const html = container.querySelector("svg")?.innerHTML ?? "";
        unmount();
        return html;
      });
      // Four verdicts since the `unknown` verdict was added (was 3).
      expect(new Set(markup).size).toBe(4);
    });

    it("exposes plain-text verdict labels", () => {
      // `unknown` added with the new verdict.
      expect(VERDICT_LABEL).toEqual({
        dead: "Dead",
        "at-risk": "At risk",
        unknown: "Unknown - data unavailable",
        healthy: "Healthy",
      });
    });
  });

  describe("plain-text content", () => {
    it.each(["dead", "at-risk", "healthy"] as const)(
      "shows name, verdict text, score and first reason for %s",
      (verdict) => {
        render(
          <Grave
            certificate={makeCertificate({ verdict, name: "some-pkg", deadScore: 77 })}
            onSelect={() => {}}
          />,
        );
        const button = screen.getByRole("button");
        expect(button).toHaveTextContent("some-pkg");
        expect(button).toHaveTextContent(VERDICT_LABEL[verdict]);
        expect(button).toHaveTextContent("Dead score: 77");
        expect(screen.getByText("No release for 1500 days")).toBeVisible();
      },
    );

    it("shows only the first reason", () => {
      render(<Grave certificate={makeCertificate()} onSelect={() => {}} />);
      expect(screen.getByText("No release for 1500 days")).toBeInTheDocument();
      expect(screen.queryByText("Second reason")).not.toBeInTheDocument();
    });

    it("renders without a reason element when there are no reasons", () => {
      render(<Grave certificate={makeCertificate({ scoreReasons: [] })} onSelect={() => {}} />);
      const button = screen.getByRole("button");
      expect(button).not.toHaveAttribute("aria-describedby");
      expect(button).toHaveTextContent("At risk");
    });
  });

  describe("accessible name", () => {
    it("is the package name plus the verdict", () => {
      render(
        <Grave
          certificate={makeCertificate({ name: "@scope/pkg", verdict: "dead" })}
          onSelect={() => {}}
        />,
      );
      expect(screen.getByRole("button", { name: "@scope/pkg, Dead" })).toBeInTheDocument();
    });

    it("describes the button with the first reason", () => {
      render(<Grave certificate={makeCertificate()} onSelect={() => {}} />);
      expect(screen.getByRole("button")).toHaveAccessibleDescription("No release for 1500 days");
    });

    it("resolves aria-describedby to an element with a valid id for scoped names", () => {
      render(
        <Grave certificate={makeCertificate({ name: "@scope/pkg" })} onSelect={() => {}} />,
      );
      const id = screen.getByRole("button").getAttribute("aria-describedby");
      expect(id).not.toBeNull();
      expect(document.getElementById(id ?? "")).toHaveTextContent("No release for 1500 days");
    });
  });

  describe("activation", () => {
    it("calls onSelect with the certificate on click", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const certificate = makeCertificate();
      render(<Grave certificate={certificate} onSelect={onSelect} />);
      await user.click(screen.getByRole("button"));
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith(certificate);
    });

    it("is focusable and activates with Enter", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      render(<Grave certificate={makeCertificate()} onSelect={onSelect} />);
      await user.tab();
      expect(screen.getByRole("button")).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("activates with Space", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      render(<Grave certificate={makeCertificate()} onSelect={onSelect} />);
      await user.tab();
      await user.keyboard(" ");
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("forwards the button ref", () => {
      const ref = { current: null as HTMLButtonElement | null };
      render(<Grave certificate={makeCertificate()} onSelect={() => {}} buttonRef={ref} />);
      expect(ref.current).toBe(screen.getByRole("button"));
    });
  });

  describe("Incomplete data label", () => {
    it("is absent when every source is ok", () => {
      render(<Grave certificate={makeCertificate()} onSelect={() => {}} />);
      expect(screen.queryByText("Incomplete data")).not.toBeInTheDocument();
    });

    it("is absent when sources are ok or not_applicable", () => {
      render(
        <Grave
          certificate={makeCertificate({
            sources: { ...ALL_OK, github: "not_applicable" },
          })}
          onSelect={() => {}}
        />,
      );
      expect(screen.queryByText("Incomplete data")).not.toBeInTheDocument();
    });

    it.each(["not_found", "rate_limited", "timeout", "error"] as const)(
      "is shown when a source is %s",
      (status) => {
        render(
          <Grave
            certificate={makeCertificate({ sources: { ...ALL_OK, osv: status } })}
            onSelect={() => {}}
          />,
        );
        expect(screen.getByText("Incomplete data")).toBeVisible();
      },
    );

    it.each(["npm", "downloads", "osv", "github"] as const)(
      "is shown when only the %s source fails",
      (source) => {
        render(
          <Grave
            certificate={makeCertificate({ sources: { ...ALL_OK, [source]: "error" } })}
            onSelect={() => {}}
          />,
        );
        expect(screen.getByText("Incomplete data")).toBeInTheDocument();
      },
    );
  });

  describe("graveState", () => {
    it("renders the Revived_Grave and badge for revived (Req 14.1, 14.4, 15.1)", () => {
      render(
        <Grave
          certificate={makeCertificate({ name: "@scope/pkg", verdict: "dead" })}
          graveState="revived"
          onSelect={() => {}}
        />,
      );
      const button = screen.getByRole("button", { name: "@scope/pkg Revived" });
      expect(button.querySelector("[data-revived-visual]")).not.toBeNull();
      expect(button).toHaveTextContent("Original verdict: Dead");
      expect(button).toHaveTextContent("No release for 1500 days");
      expect(button).toHaveAccessibleDescription("Resurrection available");
    });

    it("calls onSelect when a revived grave is activated", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const certificate = makeCertificate();
      render(<Grave certificate={certificate} graveState="revived" onSelect={onSelect} />);
      await user.click(screen.getByRole("button"));
      expect(onSelect).toHaveBeenCalledWith(certificate);
    });

    it.each(["dead", "at-risk", "healthy"] as const)(
      "shows no badge for %s (Req 15.2)",
      (state) => {
        render(
          <Grave
            certificate={makeCertificate({ verdict: state })}
            graveState={state}
            onSelect={() => {}}
          />,
        );
        expect(screen.queryByText("Resurrection available")).not.toBeInTheDocument();
        expect(screen.getByRole("button")).toHaveAccessibleName(`left-pad, ${VERDICT_LABEL[state]}`);
      },
    );
  });

  describe("escaping of untrusted text", () => {
    const payload = "<img src=x onerror=alert(1)> & <script>alert(2)</script>";

    it("renders markup in a reason as literal text with no injected elements", () => {
      const { container } = render(
        <Grave certificate={makeCertificate({ scoreReasons: [payload] })} onSelect={() => {}} />,
      );
      expect(container.querySelector("img")).toBeNull();
      expect(container.querySelector("script")).toBeNull();
      expect(screen.getByText(payload)).toBeInTheDocument();
    });

    it("renders markup in a package name as literal text and keeps a safe id", () => {
      const name = "<img src=x onerror=alert(1)>";
      const { container } = render(
        <Grave
          certificate={makeCertificate({ name, scoreReasons: ["reason"] })}
          onSelect={() => {}}
        />,
      );
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByRole("button")).toHaveTextContent(name);
      expect(screen.getByRole("button")).toHaveAccessibleName(`${name}, At risk`);
      const id = screen.getByRole("button").getAttribute("aria-describedby") ?? "";
      expect(id).not.toMatch(/[<>\s"']/);
    });
  });
});

describe("Grave visuals per state (moonlit graveyard)", () => {
  const states = ["dead", "at-risk", "revived", "unknown", "healthy"] as const;

  /** Certificate whose verdict matches the state; `revived` is a dead package brought back. */
  function certificateFor(state: (typeof states)[number], name = "left-pad"): DeathCertificate {
    return makeCertificate({ name, verdict: state === "revived" ? "dead" : state });
  }

  function visualTexts(button: HTMLElement): string[] {
    return Array.from(button.querySelectorAll("svg text")).map((node) => node.textContent ?? "");
  }

  it.each(states)("renders one decorative visual with data-visual=%s", (state) => {
    render(
      <Grave certificate={certificateFor(state)} graveState={state} onSelect={() => {}} />,
    );
    const button = screen.getByRole("button");
    const visuals = button.querySelectorAll("[data-visual]");
    expect(visuals).toHaveLength(1);
    expect(visuals[0]).toHaveAttribute("data-visual", state);
    expect(visuals[0]).toHaveAttribute("aria-hidden", "true");
    expect(visuals[0]).toHaveAttribute("focusable", "false");
  });

  describe("dead headstone", () => {
    it("is engraved with RIP and the package name", () => {
      render(<Grave certificate={certificateFor("dead", "left-pad")} onSelect={() => {}} />);
      const texts = visualTexts(screen.getByRole("button"));
      expect(texts).toContain("RIP");
      expect(texts).toContain("left-pad");
    });

    it("shortens a long name on the engraving and keeps the full name as text", () => {
      const name = "a-very-long-package-name-that-cannot-fit";
      render(<Grave certificate={certificateFor("dead", name)} onSelect={() => {}} />);
      const button = screen.getByRole("button");
      const texts = visualTexts(button);
      const engraved = texts.find((text) => text !== "RIP");
      expect(engraved).toBeDefined();
      expect(engraved).toContain("…");
      expect(engraved).not.toBe(name);
      expect(name.startsWith((engraved ?? "").replace("…", ""))).toBe(true);
      expect(screen.getByText(name)).toBeVisible();
      expect(button).toHaveAccessibleName(`${name}, Dead`);
    });
  });

  it("draws the at-risk visual with its own data-visual marker and shapes", () => {
    render(<Grave certificate={certificateFor("at-risk")} onSelect={() => {}} />);
    const svg = screen.getByRole("button").querySelector("svg");
    expect(svg).toHaveAttribute("data-visual", "at-risk");
    expect(svg?.querySelector("path")).not.toBeNull();
  });

  it("uses stroke-dasharray in the unknown visual", () => {
    render(<Grave certificate={certificateFor("unknown")} onSelect={() => {}} />);
    const svg = screen.getByRole("button").querySelector('svg[data-visual="unknown"]');
    expect(svg).not.toBeNull();
    expect(svg?.querySelector("[stroke-dasharray]")).not.toBeNull();
  });

  it("uses the smaller h-10 size and a low-contrast border for healthy", () => {
    render(<Grave certificate={certificateFor("healthy")} onSelect={() => {}} />);
    const button = screen.getByRole("button");
    const svg = button.querySelector('svg[data-visual="healthy"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("class")).toContain("h-10");
    expect(svg?.getAttribute("class")).not.toContain("h-16");
    expect(button.className).toContain("border-emerald-900/50");
    expect(button.className).toContain("p-2");
  });

  it("uses the larger h-16 size for the other states", () => {
    for (const state of ["dead", "at-risk", "unknown"] as const) {
      const { unmount } = render(
        <Grave certificate={certificateFor(state)} onSelect={() => {}} />,
      );
      const svg = screen.getByRole("button").querySelector("svg");
      expect(svg?.getAttribute("class")).toContain("h-16");
      unmount();
    }
  });

  describe("revived button", () => {
    it("rises only under motion-safe and is not disabled", () => {
      render(<Grave certificate={certificateFor("revived")} graveState="revived" onSelect={() => {}} />);
      const button = screen.getByRole("button");
      const classes = button.className.split(/\s+/);
      expect(classes).toContain("motion-safe:animate-grave-rise");
      // No unprefixed animation class, so reduced motion shows the final state.
      expect(classes).not.toContain("animate-grave-rise");
      // Static glow shows regardless of motion preference.
      expect(button.className).toContain("shadow-[0_0_24px_rgba(74,222,128,0.35)]");
      expect(button).toBeEnabled();
      expect(button).not.toHaveAttribute("disabled");
      expect(classes).not.toContain("pointer-events-none");
    });

    it("shows a sprout visual and the Resurrection available badge", () => {
      render(<Grave certificate={certificateFor("revived")} graveState="revived" onSelect={() => {}} />);
      const button = screen.getByRole("button");
      expect(button.querySelector('svg[data-visual="revived"]')).not.toBeNull();
      expect(button.querySelector("[data-glow]")).not.toBeNull();
      expect(button).toHaveTextContent("Resurrection available");
    });

    it("stays activatable right after render", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      render(<Grave certificate={certificateFor("revived")} graveState="revived" onSelect={onSelect} />);
      await user.click(screen.getByRole("button"));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Grave with verdict unknown (bug condition exploration)", () => {
  // `Verdict` does not include "unknown" on unfixed code. Widening through
  // `string` keeps this file type-checking before and after the fix.
  const UNKNOWN_VERDICT = "unknown" as string as Verdict;
  const UNKNOWN_LABEL = "Unknown - data unavailable";
  const REASON = "npm registry metadata is unavailable because the request timed out";

  function unknownCertificate(): DeathCertificate {
    return makeCertificate({
      verdict: UNKNOWN_VERDICT,
      verdictReason: REASON,
      scoreReasons: [],
      deadScore: 0,
      sources: { npm: "timeout", downloads: "ok", osv: "timeout", github: "timeout" },
    });
  }

  it("shows the plain-text label and not Healthy", () => {
    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);

    const button = screen.getByRole("button");
    expect(button).toHaveTextContent(UNKNOWN_LABEL);
    expect(button).not.toHaveTextContent("Healthy");
    expect(button).toHaveAccessibleName(`left-pad, ${UNKNOWN_LABEL}`);
  });

  it("does not render the undisturbed-ground visual", () => {
    const ground = render(<UndisturbedGround />);
    const groundMarkup = ground.container.querySelector("svg")?.innerHTML ?? "";
    ground.unmount();
    expect(groundMarkup).not.toBe("");

    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);
    const markup = screen.getByRole("button").querySelector("svg")?.innerHTML ?? "";

    expect(markup).not.toBe(groundMarkup);
  });
});

describe("Grave with verdict unknown", () => {
  const REASON = "npm registry metadata is unavailable because the request timed out";
  const NOT_FOUND_REASON = "Not found on the npm registry (private, removed or misspelled package)";

  function unknownCertificate(overrides: Partial<DeathCertificate> = {}): DeathCertificate {
    return makeCertificate({
      name: "next",
      verdict: "unknown",
      verdictReason: REASON,
      scoreReasons: [],
      deadScore: 0,
      sources: { npm: "timeout", downloads: "ok", osv: "timeout", github: "timeout" },
      ...overrides,
    });
  }

  it("has the accessible name and plain-text label", () => {
    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);
    const button = screen.getByRole("button", { name: "next, Unknown - data unavailable" });
    expect(button).toHaveAttribute("data-verdict", "unknown");
    expect(button).toHaveTextContent("Unknown - data unavailable");
    expect(button).not.toHaveTextContent("Healthy");
  });

  it("shows the verdict reason and describes the button with it", () => {
    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);
    expect(screen.getByText(REASON)).toBeVisible();
    expect(screen.getByRole("button")).toHaveAccessibleDescription(REASON);
  });

  it("shows the exact not_found reason", () => {
    render(
      <Grave
        certificate={unknownCertificate({
          verdictReason: NOT_FOUND_REASON,
          sources: {
            npm: "not_found",
            downloads: "not_applicable",
            osv: "not_applicable",
            github: "not_applicable",
          },
        })}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByText(NOT_FOUND_REASON)).toBeVisible();
  });

  it("shows 'Dead score unavailable' instead of a number", () => {
    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("Dead score unavailable");
    expect(button).not.toHaveTextContent("Dead score: 0");
  });

  it("omits the Incomplete data chip even when sources failed", () => {
    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);
    expect(screen.queryByText("Incomplete data")).not.toBeInTheDocument();
  });

  it("renders the grey visual: decorative, dashed, and different from the other graves", () => {
    const ground = render(<UndisturbedGround />);
    const groundMarkup = ground.container.querySelector("svg")?.innerHTML ?? "";
    ground.unmount();

    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);
    const button = screen.getByRole("button");
    const svg = button.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("focusable", "false");
    expect(svg?.innerHTML).not.toBe(groundMarkup);
    expect(svg?.querySelector("[stroke-dasharray]")).not.toBeNull();
  });

  it("is not conveyed by color alone: the border is dashed", () => {
    render(<Grave certificate={unknownCertificate()} onSelect={() => {}} />);
    expect(screen.getByRole("button").className).toContain("border-dashed");
  });

  it("keeps the revived state untouched for an unknown certificate passed with graveState unknown", () => {
    render(<Grave certificate={unknownCertificate()} graveState="unknown" onSelect={() => {}} />);
    expect(screen.getByRole("button")).not.toHaveAttribute("data-grave-state");
    expect(screen.queryByText("Resurrection available")).not.toBeInTheDocument();
  });
});