import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommunicationHub } from "./communication-hub";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const ALL_OFF = {
  marketing_email: false,
  marketing_sms: false,
  analytics: false,
  third_party_sharing: false,
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = url.startsWith("/api/communications/preferences")
        ? { preferences: ALL_OFF }
        : url.startsWith("/api/communications/email-activity")
          ? { items: [] }
          : { notifications: [], unreadCount: 0 };
      return new Response(JSON.stringify(body), { status: 200 });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("CommunicationHub preferences", () => {
  it("shows only the two marketing switches (no Analytics or Third-party sharing)", async () => {
    render(<CommunicationHub />);
    await userEvent.click(screen.getByRole("tab", { name: /Preferences/i }));

    expect(await screen.findByRole("switch", { name: "Marketing email" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Marketing SMS" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Analytics" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Third-party sharing" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("switch")).toHaveLength(2);
  });
});

describe("CommunicationHub activity and email history", () => {
  it("hides Mark all read and Clear activity when there is nothing to act on", async () => {
    render(<CommunicationHub />);
    expect(await screen.findByText(/No updates yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear activity" })).toBeNull();
  });

  it("names the business and what changed, with a link to the check", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = url.startsWith("/api/communications/preferences")
          ? { preferences: ALL_OFF }
          : url.startsWith("/api/communications/email-activity")
            ? {
                items: [
                  {
                    id: "22222222-2222-4222-8222-222222222222",
                    action: "communication_email_sent",
                    created_at: new Date().toISOString(),
                    metadata: {
                      template: "business_check_update",
                      post_id: id,
                      post_title: "Joe's Plumbing",
                      check_kind: "cipc",
                      check_outcome: "approved",
                    },
                  },
                ],
              }
            : {
                notifications: [
                  {
                    id: "n1",
                    type: "info",
                    title: "Update",
                    read: false,
                    created_at: new Date().toISOString(),
                  },
                ],
                unreadCount: 1,
              };
        return new Response(JSON.stringify(body), { status: 200 });
      })
    );
    render(<CommunicationHub />);
    expect(await screen.findByRole("button", { name: "Mark all read" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Clear activity" })).toBeEnabled();
    await userEvent.click(screen.getByRole("tab", { name: /Email history/i }));
    expect(await screen.findByText("CIPC check update")).toBeInTheDocument();
    expect(screen.getByText("Joe's Plumbing · Approved")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See details" })).toHaveAttribute(
      "href",
      `/dashboard/businesses/${id}/verification?check=cipc`
    );
  });
});
