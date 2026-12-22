import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Reveal } from "./reveal";
import { SpotlightCard } from "./spotlight-card";
import { VideoShowcase } from "./video-showcase";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Reveal", () => {
  it("renders its content and stays visible when IntersectionObserver is unavailable", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    render(
      <Reveal className="extra" delay={120}>
        <p>Hello</p>
      </Reveal>
    );
    const wrapper = screen.getByText("Hello").parentElement!;
    expect(wrapper).toHaveClass("reveal", "extra");
    expect(wrapper).not.toHaveClass("reveal-hidden");
    expect(wrapper.style.getPropertyValue("--reveal-delay")).toBe("120ms");
  });

  it("does not hide content for visitors who prefer reduced motion", () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
      }
    );
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<Reveal>content</Reveal>);
    expect(screen.getByText("content")).not.toHaveClass("reveal-hidden");
  });
});

describe("SpotlightCard", () => {
  it("renders the spotlight class and supports custom wrapper tags", () => {
    render(<SpotlightCard as="li">card</SpotlightCard>);
    const card = screen.getByText("card");
    expect(card.tagName).toBe("LI");
    expect(card).toHaveClass("spotlight");
  });
});

describe("VideoShowcase", () => {
  it("shows a clearly labelled example video post that can be played and paused", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<VideoShowcase />);

    expect(
      screen.getByText("Illustration of a video post, not a real listing.")
    ).toBeInTheDocument();
    expect(screen.getByText("2019 hatchback, one owner")).toBeInTheDocument();
    expect(screen.getByText("0:00 / 0:12")).toBeInTheDocument();

    const play = screen.getByRole("button", { name: "Play the example video" });
    expect(play).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(play);
    expect(screen.getByRole("button", { name: "Pause the example video" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });
});
