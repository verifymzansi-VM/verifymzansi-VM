import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { MessageSquare } from "lucide-react";
import { ListingContactActions } from "@/app/listing/[id]/listing-contact-actions";
import { ContentContactActions } from "@/components/listings/content-contact-actions";
import { businessContactConfig } from "@/components/listings/contact-action-configs";
import { ContactChallengeHost } from "@/components/contact/contact-challenge-host";
import { CHECK_FAILED_MESSAGE, resetRevealStoreForTests } from "@/lib/contact/reveal-store";

const { widgetProps } = vi.hoisted(() => ({
  widgetProps: [] as Array<Record<string, unknown>>,
}));
vi.mock("@/lib/foundation/restored-browser-client", () => ({
  getRestoredFoundationBrowserClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
  }),
  readRestoredOwnProfile: async () => null,
}));

vi.mock("@/components/ui/turnstile-widget", () => ({
  TurnstileWidget: (props: { onSuccess: (token: string) => void }) => {
    widgetProps.push(props);
    return <button onClick={() => props.onSuccess("token")}>Complete CAPTCHA</button>;
  },
}));
vi.mock("@/lib/utils/csrf-client", () => ({ withCsrfHeaders: (headers: unknown) => headers }));

describe("seller contact actions", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    widgetProps.length = 0;
    resetRevealStoreForTests();
  });
  afterEach(() => vi.unstubAllEnvs());
  /** The page's one quiet check (mounted once in the site layout). */
  const withHost = (card: React.ReactNode) => (
    <>
      {card}
      <ContactChallengeHost />
    </>
  );
  const completeCheck = () =>
    fireEvent.click(screen.getByRole("button", { name: "Complete CAPTCHA" }));

  it("Call fetches the number on the tap, behind the check, and shows it to tap on a computer", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ phone: "+27821234567", whatsapp: "+27821234567" }))
      );
    const view = render(
      withHost(
        <ListingContactActions
          listingId="aaaaaaaa-aaaa-4aaa-8aaa-000000000001"
          revealable={{ phone: true, whatsapp: true }}
        />
      )
    );
    // No "show the number" step: WhatsApp and Call are the buttons.
    expect(screen.queryByRole("button", { name: /Show contact number/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    expect(fetchMock).not.toHaveBeenCalled();
    completeCheck();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /Call/ })).toHaveAttribute("href", "tel:+27821234567")
    );
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toMatchObject({
      targetType: "listing",
      turnstileToken: "token",
    });
    view.rerender(
      withHost(
        <ListingContactActions
          listingId="aaaaaaaa-aaaa-4aaa-8aaa-000000000002"
          revealable={{ phone: true, whatsapp: true }}
        />
      )
    );
    expect(screen.queryByRole("link", { name: /Call/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Call" })).toBeInTheDocument();
  });

  it("WhatsApp opens the chat on the first tap, naming the post", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ phone: null, whatsapp: "+27821234567" }))
    );
    const open = vi.spyOn(window, "open").mockReturnValue({ opener: {} } as Window);
    render(
      withHost(
        <ListingContactActions
          listingId="abc"
          listingTitle="Garden cottage"
          revealable={{ phone: false, whatsapp: true }}
        />
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    completeCheck();
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(decodeURIComponent(String(open.mock.calls[0]![0]))).toContain(
      "https://wa.me/27821234567?text=Hi, I'm interested in Garden cottage."
    );
    expect(open.mock.calls[0]![1]).toBe("_blank");
  });

  it("uses a token once: after a failed request the next tap waits for a new check", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ error: "Try later" }), { status: 503 }));
    render(
      withHost(
        <ListingContactActions listingId="abc" revealable={{ phone: true, whatsapp: false }} />
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    completeCheck();
    expect(await screen.findByRole("alert")).toHaveTextContent("Try later");
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    completeCheck();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("a check that fails again in view shows a plain message, and the next tap starts it again", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    render(
      withHost(
        <ListingContactActions listingId="abc" revealable={{ phone: true, whatsapp: false }} />
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    // The out-of-sight check fails: it gets one more go, in view.
    (widgetProps.at(-1)!.onError as (message: string) => void)("300010");
    await waitFor(() => expect(widgetProps.at(-1)!.appearance).toBe("always"));
    expect(screen.queryByRole("alert")).toBeNull();
    const before = widgetProps.length;
    (widgetProps.at(-1)!.onError as (message: string) => void)("300010");
    expect(await screen.findByRole("alert")).toHaveTextContent(CHECK_FAILED_MESSAGE);
    expect(screen.queryByText(/300010/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    await waitFor(() => expect(widgetProps.length).toBeGreaterThan(before));
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("makes WhatsApp available without a phone reveal and attaches listing context", () => {
    render(
      <ListingContactActions
        listingId="abc"
        listingTitle="Garden cottage"
        ownerWhatsapp="082 123 4567"
      />
    );
    const link = screen.getByRole("link", { name: "WhatsApp 082 123 4567" });
    expect(link.getAttribute("href")).toContain("https://wa.me/27821234567?");
    expect(decodeURIComponent(link.getAttribute("href")!)).toContain("Garden cottage");
    expect(screen.queryByText("Show Contact")).toBeNull();
    // Group 66: WhatsApp is a secondary (outlined) action in the contact card.
    expect(link.className).toMatch(/border-input/);
    expect(link.className).not.toMatch(/bg-brand-green-600/);
  });
  it("always offers a private enquiry on Market listings, so the empty-contact note never shows", () => {
    render(<ListingContactActions listingId="abc" />);
    expect(screen.getByRole("button", { name: "Send an enquiry" })).toBeInTheDocument();
    expect(screen.queryByText("No contact details added.")).toBeNull();
  });
  it("sends reply details and shows saved status only after persistence", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ success: true })));
    render(<ListingContactActions listingId="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Send an enquiry" }));
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Buyer Name" } });
    fireEvent.change(screen.getByLabelText("Reply email"), {
      target: { value: "buyer@example.com" },
    });
    fireEvent.change(screen.getByLabelText("WhatsApp number (optional)"), {
      target: { value: "0821234567" },
    });
    fireEvent.change(screen.getByLabelText("Your message"), {
      target: { value: "Is this still available?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Complete CAPTCHA" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByText("Message sent!")).toBeInTheDocument());
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(body).toMatchObject({
      buyerName: "Buyer Name",
      buyerEmail: "buyer@example.com",
      buyerPhone: "0821234567",
      listingId: "abc",
    });
  });
  it("runs the check as the compact, out-of-sight widget, and the button shows it is working", () => {
    render(
      withHost(
        <ListingContactActions listingId="abc" revealable={{ phone: true, whatsapp: false }} />
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    expect(widgetProps.at(-1)).toMatchObject({
      size: "compact",
      appearance: "interaction-only",
      action: "contact_reveal",
    });
    expect(screen.getByRole("button", { name: "Call" })).toBeDisabled();
  });
  it("says no number was shared when the reveal comes back empty, and points to the enquiry", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ phone: null, whatsapp: null }))
    );
    render(
      withHost(
        <ListingContactActions listingId="abc" revealable={{ phone: true, whatsapp: false }} />
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Call" }));
    completeCheck();
    await waitFor(() =>
      expect(screen.getByText("No number shared. Send an enquiry instead.")).toBeInTheDocument()
    );
    expect(screen.getByRole("button", { name: "Send an enquiry" })).toBeInTheDocument();
    expect(screen.queryByText("No contact details added.")).toBeNull();
  });
  it("labels a revealed landline as one and offers no WhatsApp for it; a mobile keeps its look", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ phone: "+27311234567", whatsapp: "+27311234567" }))
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ phone: "+27821234567", whatsapp: null }))
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ phone: "+27860123456", whatsapp: "+27860123456" }))
      );
    const reveal = async (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Call" }));
      completeCheck();
      await waitFor(() => expect(screen.getByRole("link", { name })).toBeInTheDocument());
      return screen.getByRole("link", { name });
    };
    const { unmount } = render(
      withHost(
        <ListingContactActions listingId="abc" revealable={{ phone: true, whatsapp: true }} />
      )
    );
    expect(await reveal("Call (landline) 031 123 4567")).toHaveAttribute(
      "href",
      "tel:+27311234567"
    );
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
    unmount();
    resetRevealStoreForTests();
    const mobile = render(
      withHost(
        <ListingContactActions listingId="abc" revealable={{ phone: true, whatsapp: false }} />
      )
    );
    expect(await reveal("Call +27821234567")).toHaveAttribute("href", "tel:+27821234567");
    mobile.unmount();
    resetRevealStoreForTests();
    // A call-only number (087, 0800, 0860, 0861) reads like a mobile, with no WhatsApp.
    render(
      withHost(
        <ListingContactActions listingId="abc" revealable={{ phone: true, whatsapp: true }} />
      )
    );
    expect(await reveal("Call +27860123456")).toHaveAttribute("href", "tel:+27860123456");
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull();
  });
  const businessCard = (hasOtherContact: boolean) => (
    <ContentContactActions
      showPhoneButton
      showMessageButton={false}
      messageIcon={MessageSquare}
      config={businessContactConfig("biz-1", "Workshop", "/mzansi-business/biz-1")}
      hasOtherContact={hasOtherContact}
    />
  );
  it("does not say 'No contact details added.' under an email or website the page shows", () => {
    render(businessCard(true));
    expect(screen.queryByText("No contact details added.")).toBeNull();
  });
  it("still says 'No contact details added.' when there is truly nothing", () => {
    render(businessCard(false));
    expect(screen.getByText("No contact details added.")).toBeInTheDocument();
  });
});
