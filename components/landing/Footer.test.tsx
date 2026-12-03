import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Footer, REPOSITORY_URL } from "./Footer";

afterEach(() => {
  cleanup();
});

describe("Footer", () => {
  it("links to the repository URL with the accessible name GitHub repository (Req 11.2)", () => {
    render(<Footer />);
    const link = screen.getByRole("link", { name: "GitHub repository" });
    expect(REPOSITORY_URL).toBe("https://github.com/romilp619/exhume");
    expect(link.getAttribute("href")).toBe(REPOSITORY_URL);
  });

  it("sets rel=noopener noreferrer on the repository link (Req 11.5)", () => {
    render(<Footer />);
    const link = screen.getByRole("link", { name: "GitHub repository" });
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("contains the text MIT License (Req 11.3)", () => {
    const { container } = render(<Footer />);
    expect(container.textContent).toContain("MIT License");
  });

  it("contains the text Built with Kiro (Req 11.4)", () => {
    const { container } = render(<Footer />);
    expect(container.textContent).toContain("Built with Kiro");
  });
});
