import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CategoryShowroom, ShowroomDeck } from "./category-showroom";
import { CATEGORY_SHOWROOMS } from "./category-showroom-content";

const { mockLoadShowroomItems } = vi.hoisted(() => ({
  mockLoadShowroomItems: vi.fn(() => new Promise(() => {})),
}));

vi.mock("@/lib/showroom/feed", () => ({
  loadShowroomItems: mockLoadShowroomItems,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("./category-showroom-deck", () => ({
  CategoryShowroomDeck: (props: { items: unknown[]; surface: string; frontKey: string }) => (
    <div data-testid="category-showroom-deck">
      {props.surface} {props.frontKey} ({props.items.length})
    </div>
  ),
}));

describe("CategoryShowroom", () => {
  it.each(["market", "business", "tourism"] as const)(
    "welcomes a first-time visitor to %s with its own scene and wording",
    (vertical) => {
      const content = CATEGORY_SHOWROOMS[vertical];
      const { container } = render(<CategoryShowroom vertical={vertical} />);
      const section = screen.getByTestId("category-showroom");

      expect(section).toHaveAttribute("data-category-theme", vertical);
      expect(screen.getByRole("heading", { level: 2, name: content.headline })).toBeVisible();
      expect(screen.getByText(content.intro)).toBeInTheDocument();
      expect(
        container.querySelector('[data-showroom-background="responsive"]')?.getAttribute("src")
      ).toBe(content.background.mobileSrc);

      const chips = within(
        screen.getByRole("navigation", { name: `${content.eyebrow} categories` })
      );
      for (const chip of content.chips) {
        expect(chips.getByRole("link", { name: chip.label })).toHaveAttribute("href", chip.href);
      }
      // Desktop: until the deck has a post, Explore goes to the listings.
      expect(screen.getByRole("link", { name: content.browseLabel })).toHaveAttribute(
        "href",
        "#listings"
      );
      expect(screen.getByRole("link", { name: content.swipeLabel })).toHaveAttribute(
        "href",
        "/video-mode"
      );
      expect(JSON.parse(section.getAttribute("data-feed-source")!)).toMatchObject({
        kind: "rail",
        wrap: true,
      });
      expect(screen.getByRole("link", { name: content.postLabel })).toHaveAttribute(
        "href",
        content.postHref
      );
    }
  );

  it("never fills the screen with the swiping showroom", () => {
    const { container } = render(<CategoryShowroom vertical="market" />);
    expect(container.querySelector("[aria-roledescription='carousel']")).toBeNull();
  });
});

describe("ShowroomDeck", () => {
  it("shows the area's showroom posts in the home showroom carousel", async () => {
    mockLoadShowroomItems.mockResolvedValueOnce([
      { id: "a", type: "listing", href: "/listing/a", title: "Bike" },
    ] as never);
    render((await ShowroomDeck({ vertical: "market" }))!);

    expect(mockLoadShowroomItems).toHaveBeenCalledWith("market");
    expect(screen.getByTestId("category-showroom-deck")).toHaveTextContent(
      "showroom:market market (1)"
    );
  });

  it("shows nothing when the area has no posts", async () => {
    mockLoadShowroomItems.mockResolvedValueOnce([] as never);
    expect(await ShowroomDeck({ vertical: "business" })).toBeNull();
  });
});
