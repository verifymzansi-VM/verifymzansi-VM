import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as AuthNavigation from "@/lib/foundation/auth-navigation";

const { leavePageFor, push } = vi.hoisted(() => ({ leavePageFor: vi.fn(), push: vi.fn() }));
vi.mock("@/lib/foundation/auth-navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthNavigation>()),
  leavePageFor,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { AcceptInviteButton } from "./accept-invite-button";

function answer(status: number, body: unknown) {
  return vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

describe("AcceptInviteButton", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("loads the organisation console as a full page after accepting, and stays busy", async () => {
    vi.stubGlobal("fetch", answer(200, { data: { organisationSlug: "acme" } }));
    render(<AcceptInviteButton token="t" organisationName="Acme" />);

    await userEvent.click(screen.getByRole("button", { name: "Become an administrator of Acme" }));

    await waitFor(() => expect(leavePageFor).toHaveBeenCalledWith("/dashboard/organisation/acme"));
    // Not a client navigation: the header's check could then send the new
    // administrator to the two-step page with the used invitation as the way back.
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Accepting…" })).toBeDisabled();
  });

  it("shows the refusal and lets the member try again", async () => {
    vi.stubGlobal("fetch", answer(409, { error: "This invitation has already been used." }));
    render(<AcceptInviteButton token="t" organisationName="Acme" />);

    await userEvent.click(screen.getByRole("button", { name: "Become an administrator of Acme" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This invitation has already been used."
    );
    expect(leavePageFor).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Become an administrator of Acme" })).toBeEnabled();
  });
});
