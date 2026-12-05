import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { OFFICIAL_SOCIAL_LINK_DEFAULTS } from "@/lib/official-social-links";
import { OfficialSocialLinks } from "./official-social-links";

describe("OfficialSocialLinks", () => {
  it("shows each account as its logo and account name, with the platform for screen readers", () => {
    render(<OfficialSocialLinks links={OFFICIAL_SOCIAL_LINK_DEFAULTS} />);

    expect(screen.getByRole("heading", { level: 2, name: "Follow us" })).toBeInTheDocument();
    const links = [
      "VerifyMzansi on Facebook (opens in a new tab)",
      "@verify.mzansi on Instagram (opens in a new tab)",
      "@verifymzansi on TikTok (opens in a new tab)",
      "@VerifyMzansi on YouTube (opens in a new tab)",
    ].map((name) => screen.getByRole("link", { name }));
    expect(screen.getAllByRole("link")).toEqual(links);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      // At least 44 px tall, with a visible focus ring, and never a filled button.
      expect(link.className).toMatch(/\bmin-h-11\b/);
      expect(link.className).toMatch(/focus-visible:ring-2/);
      expect(link.className).not.toMatch(/\bbg-/);
      // The platform and new-tab part is visually hidden; the logo is decorative.
      expect(link.querySelector(".sr-only")?.textContent).toMatch(/^on .+ \(opens in a new tab\)$/);
      expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    }
    expect(links[0].querySelector("span:not(.sr-only)")).toHaveTextContent("VerifyMzansi");
  });

  it("uses the normal text colour on a light card", () => {
    render(<OfficialSocialLinks links={OFFICIAL_SOCIAL_LINK_DEFAULTS} tone="light" />);
    for (const link of screen.getAllByRole("link")) {
      expect(link.className).toMatch(/\btext-foreground\b/);
    }
  });

  it("gives every Instagram logo its own gradient id", () => {
    const { container } = render(
      <>
        <OfficialSocialLinks links={OFFICIAL_SOCIAL_LINK_DEFAULTS} />
        <OfficialSocialLinks links={OFFICIAL_SOCIAL_LINK_DEFAULTS} tone="dark" />
      </>
    );
    const ids = Array.from(container.querySelectorAll("radialGradient")).map((node) => node.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(container.querySelector(`rect[fill="url(#${id})"]`)).not.toBeNull();
    }
  });

  it("has a compact row for the pop-up: a line, then logo links named by aria-label", () => {
    render(
      <OfficialSocialLinks
        links={OFFICIAL_SOCIAL_LINK_DEFAULTS}
        variant="row"
        title="Follow us for launch news and updates"
      />
    );

    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.getByText("Follow us for launch news and updates").tagName).toBe("P");
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
      "VerifyMzansi on Facebook (opens in a new tab)",
      "@verify.mzansi on Instagram (opens in a new tab)",
      "@verifymzansi on TikTok (opens in a new tab)",
      "@VerifyMzansi on YouTube (opens in a new tab)",
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link.className).toMatch(/\bmin-h-11\b/);
      expect(link.className).toMatch(/\bmin-w-11\b/);
      expect(link.className).toMatch(/focus-visible:ring-white/);
      expect(link.className).not.toMatch(/\bbg-/);
      // Logo only on the narrowest phones; the account name shows from 390 px wide.
      expect(link.querySelector("span")).toHaveClass("hidden", "min-[390px]:inline");
    }
  });

  it("shows an optional line between the heading and the accounts", () => {
    render(
      <OfficialSocialLinks links={OFFICIAL_SOCIAL_LINK_DEFAULTS} description="A short line." />
    );
    const line = screen.getByText("A short line.");
    expect(line.tagName).toBe("P");
    expect(screen.getByRole("heading", { name: "Follow us" }).nextElementSibling).toBe(line);
  });

  it("renders nothing when no link is configured", () => {
    const { container } = render(<OfficialSocialLinks links={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
