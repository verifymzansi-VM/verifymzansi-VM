import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Footer } from "./footer";

describe("Footer", () => {
  it("provides a search entry point at every screen size", () => {
    render(<Footer />);
    expect(screen.getByRole("link", { name: "Search website" })).toHaveAttribute("href", "/search");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("shows the four official accounts under Follow us, opening each in a new tab", () => {
    render(<Footer />);

    expect(screen.getByRole("heading", { level: 3, name: "Follow us" })).toBeInTheDocument();
    const accounts = [
      ["VerifyMzansi on Facebook", "https://www.facebook.com/profile.php?id=61578385445302"],
      ["@verify.mzansi on Instagram", "https://www.instagram.com/verify.mzansi/"],
      ["@verifymzansi on TikTok", "https://www.tiktok.com/@verifymzansi"],
      ["@VerifyMzansi on YouTube", "https://www.youtube.com/@verifymzansi"],
    ] as const;
    for (const [name, href] of accounts) {
      const link = screen.getByRole("link", { name: `${name} (opens in a new tab)` });
      expect(link).toHaveAttribute("href", href);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      // White names on the dark footer, never a filled button.
      expect(link.className).toMatch(/\btext-white\b/);
      expect(link.className).not.toMatch(/\bbg-/);
    }
    expect(screen.queryByRole("link", { name: /on X\b/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /LinkedIn/ })).not.toBeInTheDocument();
  });

  it("shows the payment and ID check partners' logos with their roles, and no links", () => {
    render(<Footer />);

    expect(
      screen.getByRole("heading", { level: 3, name: "Payment and ID check partners" })
    ).toBeInTheDocument();
    const ozow = screen.getByRole("img", { name: "Ozow" });
    const didit = screen.getByRole("img", { name: "Didit" });
    expect(ozow).toHaveAttribute("src", "/images/partners/ozow-logo.png");
    expect(didit).toHaveAttribute("src", "/images/partners/didit-logo-colour.svg");
    expect(screen.getByText("Secure payments")).toBeInTheDocument();
    expect(screen.getByText("ID checks, with our team")).toBeInTheDocument();
    expect(ozow.closest("a")).toBeNull();
    expect(didit.closest("a")).toBeNull();
  });

  it("uses a set environment URL in place of the built-in one", () => {
    vi.stubEnv("NEXT_PUBLIC_VERIFYMZANSI_FACEBOOK_URL", "https://www.facebook.com/verifymzansi");

    render(<Footer />);

    expect(
      screen.getByRole("link", { name: "VerifyMzansi on Facebook (opens in a new tab)" })
    ).toHaveAttribute("href", "https://www.facebook.com/verifymzansi");
  });

  it("draws the band's Post for free in gold, and hides the band where the page asks", () => {
    const { unmount } = render(<Footer />);
    const post = screen.getByRole("link", { name: /Post for free/ });
    expect(post.className).toMatch(/bg-brand-gold-300/);
    expect(post.className).not.toMatch(/bg-brand-green/);
    unmount();

    render(<Footer showPostBand={false} />);
    expect(screen.queryByText(/Got something to sell/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Post for free/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Pricing" })).toBeInTheDocument();
  });

  it("exposes public trust and safety routes", () => {
    render(<Footer />);

    expect(screen.getByRole("link", { name: "Trust & Safety" })).toHaveAttribute(
      "href",
      "/trust-safety"
    );
    expect(screen.getByRole("link", { name: "Safety Centre" })).toHaveAttribute("href", "/safety");
    expect(screen.getByRole("link", { name: "PAIA Manual" })).toHaveAttribute("href", "/paia");
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
  });
});
