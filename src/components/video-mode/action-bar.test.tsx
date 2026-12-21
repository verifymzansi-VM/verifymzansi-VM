import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildFixtureSlides } from "@/app/dev/immersive/fixtures";
import type { FeedMainAction, FeedSlide } from "@/lib/feed/types";

vi.mock("@/components/listings/content-like-button", () => ({ ContentLikeButton: () => null }));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));
import { ActionBar, ActionRail, PostSummary } from "./video-mode-rails";
import { resetRevealStoreForTests, supplyToken } from "@/lib/contact/reveal-store";

const base = buildFixtureSlides()[0]!;
function slide(mainAction: FeedMainAction | null, extra: Partial<FeedSlide> = {}): FeedSlide {
  // Legacy slides have a single main action. Do not inherit the fixture's ranked
  // contacts after replacing its main action and contact options.
  return { ...base, otherActions: undefined, mainAction, ...extra } as FeedSlide;
}

describe("the video mode action bar", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the main button first, see-through, then soft green after 2 seconds; Details beside it", async () => {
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
    expect(main.className).not.toContain("bg-brand-green-500/35");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(main.className).toContain("bg-brand-green-500/35");
    expect(main.className).not.toContain("bg-brand-gold-300");
    expect(screen.getByRole("link", { name: /^Details/ })).toBeTruthy();
  });

  it("opens a private seller's WhatsApp on the first tap, without leaving video mode", async () => {
    vi.useRealTimers();
    resetRevealStoreForTests();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ phone: "+27821234567", whatsapp: "+27821234567" }))
      );
    const open = vi.spyOn(window, "open").mockReturnValue({ opener: {} } as Window);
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
    supplyToken("token");
    fireEvent.click(screen.getByRole("button", { name: /WhatsApp/ }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(open.mock.calls[0]![0])).toMatch(/^https:\/\/wa\.me\/27821234567\?text=/);
    // No sheet: the chat opened.
    expect(screen.queryByRole("dialog")).toBeNull();
    // From now on the button is the chat link itself.
    expect(screen.getByRole("link", { name: /WhatsApp/ }).getAttribute("href")).toMatch(
      /^https:\/\/wa\.me\//
    );
    fetchMock.mockRestore();
    open.mockRestore();
  });

  it("shows only Details when the post has no main button and no number", () => {
    render(
      <ActionBar
        slide={slide(null, {
          contact: {
            ...base.contact,
            cta: null,
            phone: null,
            whatsapp: null,
            showPhoneButton: false,
            revealable: null,
          },
        })}
        onDetails={() => {}}
      />
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  const reachable = {
    ...base.contact,
    cta: null,
    phone: "0821234567",
    whatsapp: "0821234567",
    showPhoneButton: true,
    showMessageButton: true,
    revealable: null,
  };

  it("honours all three choices and leaves the remaining actions in the side column", () => {
    const ranked = slide(
      {
        action: "website",
        label: "Visit website",
        href: "https://shop.example.co.za",
        stores: null,
      },
      {
        contact: reachable,
        otherActions: [
          { action: "call", label: "Call", href: null, stores: null },
          { action: "whatsapp", label: "WhatsApp", href: null, stores: null },
        ],
      }
    );
    const view = render(<ActionBar slide={ranked} onDetails={() => {}} />);
    expect(
      screen.getAllByRole("link").map((a) => a.getAttribute("aria-label") ?? a.textContent)
    ).toEqual(["Visit website", "Call", "WhatsApp", expect.stringMatching(/^Details/)]);
    view.rerender(<ActionRail slide={ranked} views={10} analytics={false} />);
    expect(screen.getByRole("button", { name: "Send a private enquiry" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^(Call|WhatsApp)/ })).toBeNull();
  });
  it("supports an explicitly selected enquiry before phone actions", () => {
    render(
      <ActionBar
        slide={slide(
          { action: "enquiry", label: "Send an enquiry", href: null, stores: null },
          {
            contact: reachable,
            otherActions: [{ action: "call", label: "Call", href: null, stores: null }],
          }
        )}
        onDetails={() => {}}
      />
    );
    expect(screen.getByRole("button", { name: /Send.*enquiry/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:+27821234567");
  });
  it("keeps three buttons: a big main button, then a small Call and a small Details", () => {
    render(
      <ActionBar
        slide={slide(
          {
            action: "website",
            label: "Visit website",
            href: "https://shop.example.co.za",
            stores: null,
          },
          { contact: reachable }
        )}
        onDetails={() => {}}
      />
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(links[0]!.textContent).toContain("Visit website");
    expect(links[0]!.className).toContain("flex-1");
    expect(links[1]!.getAttribute("aria-label")).toMatch(/^WhatsApp/);
    expect(links[1]!.className).toContain("shrink-0");
    expect(links[2]!.textContent).toContain("Details");
  });

  it("uses a contact as the big button when the poster's own button has no link", () => {
    render(
      <ActionBar
        slide={slide(
          { action: "website", label: "Visit website", href: null, stores: null },
          { contact: reachable }
        )}
        onDetails={() => {}}
      />
    );
    expect(screen.queryByText("Visit website")).toBeNull();
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(links[0]!.textContent).toContain("WhatsApp");
    expect(links[1]!.getAttribute("aria-label")).toMatch(/^Call/);
  });

  it("keeps the phone fallback for a legacy slide without ranked actions", () => {
    render(
      <ActionBar
        slide={slide(
          { action: "enquiry", label: "Send enquiry", href: null, stores: null },
          { contact: reachable }
        )}
        onDetails={() => {}}
      />
    );
    expect(screen.queryByText("Send enquiry")).toBeNull();
    const links = screen.getAllByRole("link");
    expect(links[0]!.textContent).toContain("WhatsApp");
    expect(links[1]!.getAttribute("aria-label")).toMatch(/^Call/);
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

  it("shows the contacts the bar does not: Call and Enquire beside a website button", () => {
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
    // WhatsApp is the bar's small button, so it does not show twice.
    expect(shown.some((l) => l.startsWith("WhatsApp"))).toBe(false);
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
    // WhatsApp is the main button and Call the small one, so only Enquire is left.
    expect(shown.some((l) => l.startsWith("WhatsApp"))).toBe(false);
    expect(shown.some((l) => l.startsWith("Call"))).toBe(false);
    expect(shown).toContain("Send a private enquiry");
  });
});
