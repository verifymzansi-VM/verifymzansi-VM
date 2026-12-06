import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PromotionsPage from "./page";
import {
  ShowroomWithData,
  type StreamedShowroomProps,
} from "@/components/showrooms/streamed-showroom";
import type * as StreamedShowroomModule from "@/components/showrooms/streamed-showroom";

const { streamedShowroomSpy } = vi.hoisted(() => ({
  streamedShowroomSpy: vi.fn(),
}));

vi.mock("@/components/showrooms/streamed-showroom", async (importOriginal) => ({
  ...(await importOriginal<typeof StreamedShowroomModule>()),
  StreamedShowroom: (props: StreamedShowroomProps) => {
    streamedShowroomSpy(props);
    return null;
  },
}));

/** Renders the page, then the showroom it streams in after its shell. */
async function renderPage() {
  render(await PromotionsPage());
  const [showroomProps] = streamedShowroomSpy.mock.calls.at(-1) as [StreamedShowroomProps];
  render(await ShowroomWithData(showroomProps));
}

const { mockCookies, mockGetOwnerColumn } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockGetOwnerColumn: vi.fn(),
}));

const { carouselSpy, mockLoadShowroomItems } = vi.hoisted(() => ({
  carouselSpy: vi.fn(),
  mockLoadShowroomItems: vi.fn(),
}));

vi.mock("@/lib/showroom/feed", () => ({
  loadShowroomItems: mockLoadShowroomItems,
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("@/components/showrooms/showroom-card-carousel", () => ({
  ShowroomCardCarousel: (props: {
    items: Array<{ id: string; type: string }>;
    emptyTitle?: string;
    emptyDescription?: string;
    background?: { src?: string; overlayPreset?: string };
  }) => {
    carouselSpy(props);
    return <div data-testid="showroom-card-carousel" />;
  },
}));

vi.mock("./client", () => ({
  PromotionsExplorer: () => <div data-testid="promotions-explorer" />,
}));

vi.mock("@/lib/account/compat", () => ({
  getOwnerColumn: mockGetOwnerColumn,
}));

vi.mock("@/lib/utils/media-url", () => ({
  normalizeMediaUrl: (value: string) => value,
}));

vi.mock("@/lib/utils/placeholder-content", () => ({
  isPlaceholderMarketplaceContent: (title?: string | null, description?: string | null) => {
    const content = `${title ?? ""} ${description ?? ""}`.toLowerCase();
    return content.includes("placeholder");
  },
}));

describe("PromotionsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetOwnerColumn.mockResolvedValue("owner_id");
    mockCookies.mockResolvedValue({
      get: vi.fn().mockReturnValue(undefined),
    });
    mockLoadShowroomItems.mockResolvedValue([]);
  });

  it("shows tourism businesses and events from the showroom feed", async () => {
    const items = [
      { id: "event-1", type: "promotion", href: "/tourism-events/event-1", title: "Event" },
      { id: "lodge-1", type: "business", href: "/tourism-events/lodge-1", title: "Lodge" },
    ];
    mockLoadShowroomItems.mockResolvedValue(items);

    await renderPage();

    expect(mockLoadShowroomItems).toHaveBeenCalledWith("tourism");
    expect(carouselSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        items,
        surface: "showroom:tourism",
      })
    );
  });

  it("passes the tourism-led decorative background into the showroom", async () => {
    await renderPage();

    expect(carouselSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        background: expect.objectContaining({
          src: "/images/showrooms/tourism-v2-desktop.avif",
          overlayPreset: "tourism",
        }),
      })
    );
  });

  it("shows no trust strip under the tourism showroom", async () => {
    await renderPage();

    expect(screen.queryByText("Phone & ID checked")).not.toBeInTheDocument();
  });

  it("renders the tourism empty state when owner detection and hero queries fail", async () => {
    mockGetOwnerColumn.mockRejectedValue(new Error("Supabase probe failed"));

    await renderPage();

    expect(screen.getByTestId("showroom-card-carousel")).toBeInTheDocument();
    expect(carouselSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([expect.objectContaining({ id: "tourism-events-empty" })]),
      })
    );
    expect(screen.queryByText("Phone & ID checked")).not.toBeInTheDocument();
  });

  it("invites visitors to follow the four official accounts below the list", async () => {
    await renderPage();

    expect(screen.getByRole("heading", { level: 2, name: "Follow us" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "We share stays, tourism, events and markets on our social media, with the poster's permission."
      )
    ).toBeInTheDocument();
    const names = [
      "VerifyMzansi on Facebook (opens in a new tab)",
      "@verify.mzansi on Instagram (opens in a new tab)",
      "@verifymzansi on TikTok (opens in a new tab)",
      "@VerifyMzansi on YouTube (opens in a new tab)",
    ];
    for (const name of names) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link.className).not.toMatch(/\bbg-/);
    }
  });
});
