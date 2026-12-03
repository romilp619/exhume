import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { DeathCertificate, SourceName, SourceStatus } from "@/lib/types";
import { Grave } from "./Grave";
import { RESURRECTION_BADGE_TEXT, ResurrectionBadge } from "./ResurrectionBadge";
import { RevivedGrave } from "./RevivedGrave";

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
    name: "ip",
    kinds: ["runtime"],
    specifiers: { runtime: "2.0.1" },
    resolvedVersion: "2.0.1",
    latestVersion: "2.0.1",
    lastPublish: "2020-01-01T00:00:00.000Z",
    lastPushDate: "2020-01-01T00:00:00.000Z",
    vulnerabilities: [],
    packageDeprecated: false,
    packageDeprecationMessage: null,
    versionDeprecated: false,
    versionDeprecationMessage: null,
    archived: false,
    weeklyDownloads: 1000,
    maintainerCount: 1,
    deadScore: 80,
    scoreReasons: ["No release for 1500 days", "Second reason"],
    unknownSignals: [],
    verdict: "dead",
    verdictReason: "reason",
    sources: { ...ALL_OK },
    ...overrides,
  };
}

describe("RevivedGrave", () => {
  describe("plain-text content (Req 14.3)", () => {
    it("shows the Revived label, the original verdict, and the first reason", () => {
      render(<RevivedGrave originalVerdictLabel="Dead" firstReason="No release for 1500 days" />);
      expect(screen.getByText("Revived")).toBeVisible();
      expect(screen.getByText("Original verdict: Dead")).toBeVisible();
      expect(screen.getByText("No release for 1500 days")).toBeVisible();
    });

    it("shows the label of an at-risk original verdict", () => {
      render(<RevivedGrave originalVerdictLabel="At risk" firstReason={null} />);
      expect(screen.getByText("Original verdict: At risk")).toBeInTheDocument();
    });

    it("omits the reason line when there is no reason", () => {
      const { container } = render(
        <RevivedGrave originalVerdictLabel="Dead" firstReason={null} />,
      );
      expect(container.querySelectorAll("span.break-words")).toHaveLength(0);
      expect(container).toHaveTextContent("RevivedOriginal verdict: Dead");
    });

    it("renders markup in the reason as literal text", () => {
      const payload = "<img src=x onerror=alert(1)>";
      const { container } = render(
        <RevivedGrave originalVerdictLabel="Dead" firstReason={payload} />,
      );
      expect(container.querySelector("img")).toBeNull();
      expect(screen.getByText(payload)).toBeInTheDocument();
    });

    it("renders no button of its own", () => {
      render(<RevivedGrave originalVerdictLabel="Dead" firstReason="x" />);
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });
  });

  describe("decorative visual (Req 14.2, 14.7)", () => {
    it("renders an SVG hidden from assistive technology", () => {
      const { container } = render(<RevivedGrave originalVerdictLabel="Dead" firstReason={null} />);
      const svg = container.querySelector("svg[data-revived-visual]");
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute("aria-hidden", "true");
      expect(svg).toHaveAttribute("focusable", "false");
    });

    it("applies a custom class to the SVG", () => {
      const { container } = render(
        <RevivedGrave originalVerdictLabel="Dead" firstReason={null} className="h-8 w-8" />,
      );
      expect(container.querySelector("svg")).toHaveClass("h-8", "w-8");
    });
  });

  describe("reduced motion (Req 14.5)", () => {
    it("animates the glow only under motion-safe and disables it under motion-reduce", () => {
      const { container } = render(<RevivedGrave originalVerdictLabel="Dead" firstReason={null} />);
      const glow = container.querySelector("[data-glow]");
      expect(glow).not.toBeNull();
      expect(glow).toHaveClass("motion-safe:animate-pulse", "motion-reduce:animate-none");
    });

    it("has no unconditional animation class anywhere in the markup", () => {
      const { container } = render(<RevivedGrave originalVerdictLabel="Dead" firstReason={null} />);
      const classes = Array.from(container.querySelectorAll("[class]")).flatMap((el) =>
        (el.getAttribute("class") ?? "").split(/\s+/),
      );
      const unconditional = classes.filter(
        (c) => /^(animate-|transition)/.test(c) && !c.startsWith("motion-"),
      );
      expect(unconditional).toEqual([]);
    });
  });
});

describe("Grave with graveState (Req 14.4, 15.1, 15.2, 15.3)", () => {
  it("names a revived grave '<name> Revived'", () => {
    render(<Grave certificate={makeCertificate()} graveState="revived" onSelect={() => {}} />);
    expect(screen.getByRole("button")).toHaveAccessibleName("ip Revived");
    expect(screen.getByRole("button")).toHaveAttribute("data-grave-state", "revived");
  });

  it("keeps a safe badge id for a scoped name", () => {
    render(
      <Grave
        certificate={makeCertificate({ name: "@scope/pkg" })}
        graveState="revived"
        onSelect={() => {}}
      />,
    );
    const button = screen.getByRole("button", { name: "@scope/pkg Revived" });
    const id = button.getAttribute("aria-describedby") ?? "";
    expect(id).not.toBe("");
    expect(id).not.toMatch(/[<>\s"'/]/);
    expect(document.getElementById(id)).toHaveTextContent(RESURRECTION_BADGE_TEXT);
  });

  it("shows the badge for revived and lists it in aria-describedby", () => {
    render(<Grave certificate={makeCertificate()} graveState="revived" onSelect={() => {}} />);
    expect(screen.getByText(RESURRECTION_BADGE_TEXT)).toBeVisible();
    expect(screen.getByRole("button")).toHaveAccessibleDescription(RESURRECTION_BADGE_TEXT);
  });

  it.each(["dead", "at-risk", "unknown", "healthy"] as const)(
    "shows no badge and no revived label for %s",
    (state) => {
      render(
        <Grave certificate={makeCertificate({ verdict: state })} graveState={state} onSelect={() => {}} />,
      );
      expect(screen.queryByText(RESURRECTION_BADGE_TEXT)).not.toBeInTheDocument();
      expect(screen.queryByText("Revived")).not.toBeInTheDocument();
      expect(screen.getByRole("button")).not.toHaveAttribute("data-grave-state");
    },
  );

  it("shows no badge when graveState is omitted", () => {
    render(<Grave certificate={makeCertificate()} onSelect={() => {}} />);
    expect(screen.queryByText(RESURRECTION_BADGE_TEXT)).not.toBeInTheDocument();
  });
});

describe("ResurrectionBadge", () => {
  it("renders the plain-text label with the given id", () => {
    render(<ResurrectionBadge id="badge-1" />);
    expect(screen.getByText("Resurrection available")).toHaveAttribute("id", "badge-1");
  });
});
