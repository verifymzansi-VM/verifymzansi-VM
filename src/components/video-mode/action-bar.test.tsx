import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildFixtureSlides } from "@/app/dev/immersive/fixtures";
import type { FeedMainAction, FeedSlide } from "@/lib/feed/types";

vi.mock("@/components/listings/content-like-button", () => ({ ContentLikeButton: () => null }));
vi.mock("@/components/listings/content-contact-actions", () => ({
  ContentContactActions: (props: { autoReveal?: boolean }) => (
    <p>{props.autoReveal ? "Revealing the number" : "Contact card"}</p>
  ),
}));
import { ActionBar, ActionRail, PostSummary } from "./video-mode-rails";

const base = buildFixtureSlides()[0]!;
function slide(mainAction: FeedMainAction | null, extra: Partial<FeedSlide> = {}): FeedSlide {
  return { ...base, mainAction, ...extra } as FeedSlide;
}

describe("the video mode action bar", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the main button first, see-through, then gold after 2 seconds; Details beside it", async () => {
    render(
      <ActionBar
        slide={slide({
          action: "tickets",
          label: "Buy tickets",
          href: "https://tickets.example.co.za/",
          stores: null,
        })}
        onDetails={() => {}}
      />
    );
    const main = screen.getByRole("link", { name: /Buy tickets/ });
    expect(main.getAttribute("href")).toBe("https://tickets.example.co.za/");
    expect(main.getAttribute("data-contact-action")).toBe("ticket_click");
    expect(main.className).not.toContain("bg-brand-gold-300");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(main.className).toContain("bg-brand-gold-300");
    expect(screen.getByRole("link", { name: /^Details/ })).toBeTruthy();
  });

  it("opens a private seller's WhatsApp in a sheet that reveals the number in place", () => {
    render(
      <ActionBar
        slide={slide(
          { action: "whatsapp", label: "WhatsApp", href: null, stores: null },
          {
            contact: {
              ...base.contact,
              phone: null,
              whatsapp: null,
              revealable: { phone: true, whatsapp: true },
            },
          }
        )}
        onDetails={() => {}}
      />
    );
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /WhatsApp/ }));
    expect(screen.getByRole("dialog")).toHaveTextContent(`Contact ${base.owner.name}`);
    expect(screen.getByText("Revealing the number")).toBeInTheDocument();
  });

  it("shows only Details when the post has no main button", () => {
    render(
      <ActionBar
        slide={slide(null, { contact: { ...base.contact, cta: null } })}
        onDetails={() => {}}
      />
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});

describe("the title block", () => {
  it("never shows the poster's name or badges (every poster is verified)", () => {
    render(<PostSummary slide={base} headingLevel="h1" withDescription />);
    expect(screen.queryByText(base.owner.name)).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(base.title);
  });
});

describe("the side column's contact buttons", () => {
  const all = {
    ...base.contact,
    phone: "0821234567",
    whatsapp: "0821234567",
    showPhoneButton: true,
    showMessageButton: true,
    revealable: null,
  };
  const names = () =>
    screen
      .getByRole("group", { name: "Post actions" })
      .querySelectorAll("a[aria-label], button[aria-label]");
  const labels = () => [...names()].map((el) => el.getAttribute("aria-label") ?? "");

  it("shows WhatsApp, Call and Enquire when the main button is something else", () => {
    render(
      <ActionRail
        slide={slide(
          {
            action: "website",
            label: "Visit website",
            href: "https://shop.example.co.za",
            stores: null,
          },
          { contact: all } as Partial<FeedSlide>
        )}
        views={10}
        analytics={false}
      />
    );
    const shown = labels();
    expect(shown.some((l) => l.startsWith("WhatsApp"))).toBe(true);
    expect(shown.some((l) => l.startsWith("Call"))).toBe(true);
    expect(shown).toContain("Send a private enquiry");
  });

  it("leaves out the one the action bar already shows", () => {
    render(
      <ActionRail
        slide={slide({ action: "whatsapp", label: "WhatsApp", href: null, stores: null }, {
          contact: all,
        } as Partial<FeedSlide>)}
        views={10}
        analytics={false}
      />
    );
    const shown = labels();
    expect(shown.some((l) => l.startsWith("WhatsApp"))).toBe(false);
    expect(shown.some((l) => l.startsWith("Call"))).toBe(true);
    expect(shown).toContain("Send a private enquiry");
  });
});
