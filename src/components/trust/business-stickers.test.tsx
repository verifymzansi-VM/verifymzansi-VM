/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { BusinessStickers } from "@/components/trust/business-stickers";
import { TrustPatch } from "@/components/trust/trust-patch";

const ALL = {
  idReviewed: true,
  cipcCheckedAt: "2026-11-02T10:00:00.000Z",
  seenAt: "2026-11-03T10:00:00.000Z",
  seenMethod: "visit" as const,
  seenCity: "Durban",
};

describe("BusinessStickers", () => {
  it("renders one patch button per held patch, with its accessible name", () => {
    render(<BusinessStickers state={ALL} />);
    const list = screen.getByRole("list", { name: "Verification" });
    expect(list.querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "ID reviewed" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "CIPC registered · checked Nov 2026" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Visited in Durban · Nov 2026" })
    ).toBeInTheDocument();
  });

  it("renders nothing when no patch is held", () => {
    const { container } = render(<BusinessStickers state={{ idReviewed: false }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("opens the explanation on click and closes it with Escape", () => {
    render(<BusinessStickers state={ALL} />);
    const button = screen.getByRole("button", { name: /CIPC registered/ });
    expect(button).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("group", { name: "CIPC registered" });
    expect(panel).toHaveTextContent("In Business on CIPC's own records");
    expect(panel).toHaveTextContent("Checked Nov 2026");
    expect(screen.getByRole("link", { name: "What the patches mean" })).toHaveAttribute(
      "href",
      "/help/business-verification"
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("group", { name: "CIPC registered" })).toBeNull();
    expect(button).toHaveFocus();
  });

  it("closes the explanation on a tap outside", () => {
    render(<BusinessStickers state={ALL} />);
    const button = screen.getByRole("button", { name: "ID reviewed" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    fireEvent.pointerDown(document.body);
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("shows names beside the larger patches and keeps the poster wording", () => {
    render(<BusinessStickers state={ALL} size="md" idLabel="Poster ID reviewed" />);
    expect(screen.getByText("Poster ID reviewed", { selector: "[aria-hidden]" })).toBeVisible();
    expect(screen.getByText("CIPC registered")).toBeInTheDocument();
    expect(screen.getByText("Seen")).toBeInTheDocument();
  });

  it("renders no buttons when not interactive (inside a card link)", () => {
    render(<BusinessStickers state={ALL} interactive={false} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("CIPC registered · checked Nov 2026")).toBeInTheDocument();
  });
});

describe("TrustPatch", () => {
  it("draws the artwork at the requested size", () => {
    const { container } = render(<TrustPatch kind="seen" size="lg" interactive={false} />);
    const art = container.querySelector("img");
    expect(art).toHaveAttribute("src", "/images/patches/seen.webp");
    expect(art).toHaveAttribute("width", "64");
    expect(art).toHaveAttribute("alt", "");
    expect(art).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Seen by VerifyMzansi")).toBeInTheDocument();
  });
});
