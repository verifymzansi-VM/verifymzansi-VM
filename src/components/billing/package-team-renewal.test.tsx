import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PackageTeamMemberships, PackageTeamRenewal, defaultKeep } from "./package-team-renewal";
import type { FoundationPackageOptions } from "@/lib/foundation/billing-runtime";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const uuid = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
type Options = NonNullable<FoundationPackageOptions["package"]>;
const options = (overrides: Partial<Options> = {}): Options => ({
  id: uuid(1),
  term_days: 30,
  places: 6,
  ends_at: "2026-12-10T10:00:00Z",
  team_entitlement_id: uuid(2),
  team_max: 10,
  team: [
    {
      member_id: uuid(3),
      name: "Thando D.",
      email: "thando@example.com",
      added_at: "2026-11-20T10:00:00Z",
    },
  ],
  invited: [{ member_id: uuid(4), email: "sipho@example.com", invited_at: "2026-11-21T10:00:00Z" }],
  renew_from: "2026-11-26T10:00:00Z",
  renew_open: true,
  renewal_unit_price_cents: "6900",
  online_limit_cents: "1000000",
  renewal: null,
  ...overrides,
});
const now = new Date("2026-11-30T10:00:00Z");
const posts = Array.from({ length: 6 }, (_, i) => ({ id: uuid(10 + i), title: `Post ${i + 1}` }));

afterEach(() => {
  vi.unstubAllGlobals();
  refresh.mockReset();
});

describe("defaultKeep", () => {
  it("keeps the newest posts when renewing with fewer slots", () => {
    expect(defaultKeep(posts, 6)).toEqual([]);
    expect(defaultKeep(posts, 5)).toEqual(posts.slice(1).map((p) => p.id));
  });
});

describe("PackageTeamRenewal", () => {
  it("prices the renewal and asks which posts to keep when there are fewer slots", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ checkoutUrl: "https://pay.ozow.com/x" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(<PackageTeamRenewal options={options()} posts={posts} now={now} />);
    expect(screen.getByTestId("package-renew-total")).toHaveTextContent("6 slots ×");
    fireEvent.click(screen.getByRole("button", { name: "One slot fewer" }));
    expect(screen.getByText("Posts to keep (5 of 5)")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Post 1" })).not.toBeChecked();
    const pay = screen.getByRole("button", { name: /Pay .* securely/ });
    expect(pay).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /My renewed term starts/ }));
    fireEvent.click(pay);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/billing/package-renewal-checkout");
    expect(JSON.parse(init.body)).toEqual({
      packageId: uuid(1),
      slots: 5,
      keepPostIds: posts.slice(1).map((p) => p.id),
      expectedTotalCents: 34500,
      consent: true,
    });
  });

  it("shows a booked renewal with Cancel renewal and the full refund line", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <PackageTeamRenewal
        options={options({
          renew_open: false,
          renewal: {
            slots: 6,
            starts_at: "2026-12-10T10:00:00Z",
            ends_at: "2027-01-09T10:00:00Z",
            cancel_requested_at: null,
          },
        })}
        posts={posts}
        now={now}
      />
    );
    expect(screen.getByText(/our staff refund it in full/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel renewal" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/billing/package-renewal-cancel");
  });

  it("invites and removes team members; removing says their posts move to you", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    render(<PackageTeamRenewal options={options({ renew_open: false })} posts={posts} now={now} />);
    // An unanswered invitation counts toward the 10.
    expect(screen.getByText("2 of up to 10")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await screen.findByText("Removed. Their posts in this package are now yours.");
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      entitlementId: uuid(2),
      action: "remove",
      email: "thando@example.com",
    });
  });

  it("asks an invited member to accept or decline, and lets a member leave", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <PackageTeamMemberships
        options={{
          package: null,
          invites: [
            { package_id: uuid(5), owner_name: "Lerato M.", ends_at: "2026-12-20T10:00:00Z" },
          ],
          member_of: [
            { package_id: uuid(6), owner_name: "Sam K.", ends_at: "2026-12-20T10:00:00Z" },
          ],
        }}
      />
    );
    expect(screen.getByText("Lerato M. added you to their package team.")).toBeInTheDocument();
    expect(screen.getAllByText(/become theirs if you leave or are removed/)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await screen.findByText("You joined the team.");
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      packageId: uuid(5),
      action: "accept",
    });
    fireEvent.click(screen.getByRole("button", { name: "Leave team" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({
      packageId: uuid(6),
      action: "leave",
    });
  });
});
