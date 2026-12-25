/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PLANS, getPlanCheckoutHref } from "@/lib/constants/pricing";

vi.mock("next/navigation", () => ({
  usePathname: () => "/post/create-listing",
}));

const { fetchPostingAllowance, onAuthStateChange } = vi.hoisted(() => ({
  fetchPostingAllowance: vi.fn(),
  onAuthStateChange: vi.fn(),
}));
vi.mock("@/lib/foundation/posting-allowance-client", () => ({ fetchPostingAllowance }));
vi.mock("@/lib/foundation/restored-browser-client", () => ({
  getRestoredFoundationBrowserClient: () => ({ auth: { onAuthStateChange } }),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const { PlanGate, usePlanEntitlements, usePlanMaxPhotos } =
  await import("@/components/billing/plan-gate");
const { SaveTemplateButton } = await import("@/components/post-templates/save-template-button");

const OWNER = "11111111-1111-4111-8111-111111111111";

/** The allowance the server returns for the signed-in member (self-only). */
function allowance(overrides: Record<string, unknown> = {}) {
  return {
    account_id: OWNER,
    profile_exists: true,
    capacity: 0,
    used: 0,
    creation_remaining: 0,
    max_photos: 10,
    max_videos: 1,
    tier: "free",
    trial_ends_at: null,
    trial_used: true,
    package_running: false,
    trial_offer: {
      eligible: false,
      sevenDayAvailable: false,
      thirtyDayAvailable: false,
      remaining: null,
      launchEnabled: true,
      shortDays: 7,
      longDays: 30,
    },
    catalogue: {
      plans: [
        {
          area: "market",
          slot_capacity: 1,
          duration_days: 30,
          label: "30 Days",
          price_cents: 5000,
          max_photos: 10,
          max_videos: 1,
          activations_per_period: null,
          addon_capabilities: [],
        },
      ],
      addons: [],
    },
    ...overrides,
  };
}

function renderGate(props: Partial<React.ComponentProps<typeof PlanGate>> = {}) {
  return render(
    <PlanGate area="MZANSI_MARKET" {...props}>
      <div>Protected Content</div>
    </PlanGate>
  );
}

describe("PlanGate", () => {
  let authChanged: (event: string, session: { user: { id: string } } | null) => void;
  const unsubscribe = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    fetchPostingAllowance.mockResolvedValue(allowance());
    onAuthStateChange.mockImplementation((callback) => {
      authChanged = callback;
      return { data: { subscription: { unsubscribe } } };
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows the form without plan badges when a paid slot is free", async () => {
    fetchPostingAllowance.mockResolvedValue(
      allowance({ tier: "month", capacity: 1, used: 0, creation_remaining: 1 })
    );
    renderGate();

    expect(await screen.findByText("Protected Content")).toBeInTheDocument();
    // Plan, photo and slot counts live on My slots, not above the form.
    expect(screen.queryByText("30 Days plan")).toBeNull();
    expect(screen.queryByText(/listings used/)).toBeNull();
    expect(fetchPostingAllowance).toHaveBeenCalledWith("MZANSI_MARKET");
  });

  it("asks a signed-out visitor to sign in", async () => {
    fetchPostingAllowance.mockRejectedValue(new Error("not_authenticated"));
    renderGate();

    expect(await screen.findByText("Sign in to post")).toBeInTheDocument();
    expect(screen.queryByText("Protected Content")).toBeNull();
  });

  it("sends signed-in members without a profile to phone setup with a returnUrl", async () => {
    fetchPostingAllowance.mockResolvedValue(allowance({ profile_exists: false }));
    renderGate();

    expect(await screen.findByRole("link", { name: /add phone number/i })).toHaveAttribute(
      "href",
      "/dashboard/complete-profile?returnUrl=%2Fpost%2Fcreate-listing"
    );
  });

  it("does not open the form when the allowance cannot be loaded", async () => {
    fetchPostingAllowance.mockRejectedValue(new Error("failed"));
    renderGate();

    expect(await screen.findByRole("button", { name: "Refresh page" })).toBeInTheDocument();
    expect(screen.queryByText("Protected Content")).toBeNull();
  });

  it("sends members to the checkout confirmation page when choosing a plan", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    renderGate();

    fireEvent.click(await screen.findByRole("button", { name: "Choose 30 Days" }));

    const plan = PLANS.find((p) => p.area === "MZANSI_MARKET" && p.durationDays === 30)!;
    expect(assign).toHaveBeenCalledWith(getPlanCheckoutHref(plan));
    expect(screen.queryByText("Protected Content")).toBeNull();
  });

  it("offers the introductory free week and opens the form when it is chosen", async () => {
    const selectedTrial = vi.fn();
    fetchPostingAllowance.mockResolvedValue(
      allowance({
        trial_used: false,
        trial_offer: {
          eligible: true,
          sevenDayAvailable: true,
          thirtyDayAvailable: false,
          remaining: null,
          launchEnabled: true,
          shortDays: 7,
          longDays: 30,
        },
      })
    );
    renderGate({ onTrialSelected: selectedTrial });

    fireEvent.click(await screen.findByRole("button", { name: "Choose 7 days free" }));

    expect(selectedTrial).toHaveBeenCalledWith(7);
    expect(screen.getByText("Protected Content")).toBeInTheDocument();
    expect(screen.queryByText(/Introductory trial — 7 days/)).toBeNull();
  });

  it("reads the allowance again when the signed-in account changes", async () => {
    const { unmount } = renderGate();
    await screen.findByRole("button", { name: "Choose 30 Days" });
    expect(fetchPostingAllowance).toHaveBeenCalledTimes(1);

    await act(async () => {
      authChanged("SIGNED_IN", { user: { id: OWNER } });
    });
    await waitFor(() => expect(fetchPostingAllowance).toHaveBeenCalledTimes(2));

    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("does not read the allowance twice for the account already signed in", async () => {
    renderGate();
    await act(async () => {
      authChanged("INITIAL_SESSION", { user: { id: OWNER } });
    });
    await screen.findByRole("button", { name: "Choose 30 Days" });
    expect(fetchPostingAllowance).toHaveBeenCalledTimes(1);
    // A later change of account still reads again.
    await act(async () => {
      authChanged("SIGNED_IN", { user: { id: "another-account" } });
    });
    await waitFor(() => expect(fetchPostingAllowance).toHaveBeenCalledTimes(2));
  });
});

describe("PlanGate on return to the tab", () => {
  let authChanged: (event: string, session: { user: { id: string } } | null) => void;
  const paid = () => allowance({ tier: "month", capacity: 1, used: 0, creation_remaining: 1 });
  const returnToTab = () =>
    act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

  beforeEach(() => {
    vi.clearAllMocks();
    fetchPostingAllowance.mockReset();
    fetchPostingAllowance.mockResolvedValue(paid());
    onAuthStateChange.mockImplementation((callback) => {
      authChanged = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
  });

  function renderForm() {
    render(
      <PlanGate area="MZANSI_MARKET">
        <input aria-label="Name" />
      </PlanGate>
    );
    return screen.findByLabelText("Name");
  }

  it("keeps the form and what was typed when the re-read fails", async () => {
    const field = await renderForm();
    fireEvent.change(field, { target: { value: "Bakkie" } });
    fetchPostingAllowance.mockRejectedValue(new Error("failed"));
    await returnToTab();

    expect(fetchPostingAllowance).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("We couldn't load your plan")).toBeNull();
    // The same field, never unmounted.
    expect(screen.getByLabelText("Name")).toBe(field);
    expect(field).toHaveValue("Bakkie");
  });

  it("still asks a member who signed out to sign in", async () => {
    await renderForm();
    fetchPostingAllowance.mockRejectedValue(new Error("not_authenticated"));
    await returnToTab();
    expect(screen.getByText("Sign in to post")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).toBeNull();
  });

  it("does not keep one account's form when another account's plan cannot be read", async () => {
    await renderForm();
    fetchPostingAllowance.mockRejectedValue(new Error("failed"));
    await act(async () => authChanged("SIGNED_IN", { user: { id: "another-account" } }));
    expect(await screen.findByText("We couldn't load your plan")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).toBeNull();
  });

  it("shows the form's heading, but no form, while the plan is checked", async () => {
    fetchPostingAllowance.mockReturnValue(new Promise(() => {}));
    renderGate({ title: "Post an item" });
    expect(screen.getByRole("heading", { name: "Post an item" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Checking your plan");
    expect(screen.queryByText("Protected Content")).toBeNull();
  });
});

describe("usePlanMaxPhotos", () => {
  function MaxPhotos() {
    return <p>{usePlanMaxPhotos("MZANSI_MARKET")} photos</p>;
  }

  beforeEach(() => vi.clearAllMocks());

  it("uses the photo limit from the allowance", async () => {
    fetchPostingAllowance.mockResolvedValue(allowance({ max_photos: 7 }));
    render(<MaxPhotos />);
    expect(await screen.findByText("7 photos")).toBeInTheDocument();
  });

  it("allows no photos when the allowance cannot be loaded", async () => {
    fetchPostingAllowance.mockRejectedValue(new Error("failed"));
    render(<MaxPhotos />);
    expect(await screen.findByText("0 photos")).toBeInTheDocument();
  });
});

describe("usePlanEntitlements", () => {
  function Entitlements() {
    const { maxPhotos, packageRunning } = usePlanEntitlements("MZANSI_MARKET");
    return (
      <p>
        {maxPhotos} photos, package {packageRunning ? "running" : "not running"}
      </p>
    );
  }

  beforeEach(() => vi.clearAllMocks());

  it("reads the package from the same single allowance read", async () => {
    fetchPostingAllowance.mockResolvedValue(allowance({ max_photos: 50, package_running: true }));
    render(<Entitlements />);
    expect(await screen.findByText("50 photos, package running")).toBeInTheDocument();
    expect(fetchPostingAllowance).toHaveBeenCalledOnce();
  });

  it("treats a false package_running as no package", async () => {
    fetchPostingAllowance.mockResolvedValue(allowance({ max_photos: 8, package_running: false }));
    render(<Entitlements />);
    expect(await screen.findByText("8 photos, package not running")).toBeInTheDocument();
  });

  it("reports no package and hides Save as template when the allowance cannot be loaded", async () => {
    function WithButton() {
      const { packageRunning } = usePlanEntitlements("MZANSI_MARKET");
      return (
        <div>
          <p>package {packageRunning ? "running" : "not running"}</p>
          <SaveTemplateButton
            defaultName="Demo"
            data={() => ({ category: "vehicles" })}
            packageRunning={packageRunning}
          />
        </div>
      );
    }
    // With a running package the button shows, so its absence below is the failure's doing.
    fetchPostingAllowance.mockResolvedValue(allowance({ package_running: true }));
    const { unmount } = render(<WithButton />);
    expect(await screen.findByText("package running")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save as template/i })).toBeInTheDocument();
    unmount();

    fetchPostingAllowance.mockRejectedValue(new Error("failed"));
    render(<WithButton />);
    expect(await screen.findByText("package not running")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save as template/i })).toBeNull();
  });
});
