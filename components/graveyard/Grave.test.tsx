import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DeathCertificate, SourceName, SourceStatus, Verdict } from "@/lib/types";
import { Grave, VERDICT_LABEL } from "./Grave";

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
      expect(new Set(markup).size).toBe(3);
    });

    it("exposes plain-text verdict labels", () => {
      expect(VERDICT_LABEL).toEqual({ dead: "Dead", "at-risk": "At risk", healthy: "Healthy" });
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
