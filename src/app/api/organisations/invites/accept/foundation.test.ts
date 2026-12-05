/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { POST } from "./route";
import { handleOrganisationRoute } from "@/app/api/foundation/_lib/organisation-route";
import { createAdminClient } from "@/lib/supabase/admin";
import { acceptFoundationOrganisationInvite } from "@/lib/foundation/organisations";
import { recordSecurityEvent } from "@/lib/security/security-events";
import { POST as foundationAccept } from "@/app/api/foundation/organisations/invites/accept/route";

vi.mock("@/app/api/foundation/_lib/organisation-route", () => ({
  handleOrganisationRoute: vi.fn(),
}));
vi.mock("@/lib/foundation/organisations", () => ({
  acceptFoundationOrganisationInvite: vi.fn(),
}));
vi.mock("@/lib/security/security-events", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordSecurityEvent: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => {
    throw new Error("Retired backend used");
  }),
}));

it("accepts the invitation through the foundation organisation route", async () => {
  const answer = NextResponse.json({ success: true });
  vi.mocked(handleOrganisationRoute).mockResolvedValueOnce(answer);
  const request = new NextRequest("https://verifymzansi.com/api/organisations/invites/accept", {
    method: "POST",
  });
  expect(await POST(request)).toBe(answer);
  expect(handleOrganisationRoute).toHaveBeenCalledExactlyOnceWith(
    request,
    "organisation:invite",
    true,
    expect.any(Function)
  );
  expect(createAdminClient).not.toHaveBeenCalled();
});

it.each([
  ["/api/organisations/invites/accept", POST],
  ["/api/foundation/organisations/invites/accept", foundationAccept],
] as const)(
  "logs the new administrator once the invitation is accepted: %s",
  async (path, route) => {
    vi.mocked(handleOrganisationRoute).mockClear();
    vi.mocked(recordSecurityEvent).mockClear();
    vi.mocked(handleOrganisationRoute).mockResolvedValueOnce(NextResponse.json({}));
    await route(new NextRequest("https://verifymzansi.com" + path, { method: "POST" }));
    const run = vi.mocked(handleOrganisationRoute).mock.calls[0][3];
    const member = { accountId: "00000000-0000-4000-8000-0000000000bb" };
    const api = {} as Parameters<typeof run>[0];
    vi.mocked(acceptFoundationOrganisationInvite).mockRejectedValueOnce(
      new Error("invite_invalid")
    );
    await expect(run(api, { token: "t" }, member)).rejects.toThrow("invite_invalid");
    expect(recordSecurityEvent).not.toHaveBeenCalled();
    vi.mocked(acceptFoundationOrganisationInvite).mockResolvedValueOnce({
      organisation_slug: "org",
      role: "admin",
    });
    await run(api, { token: "t" }, member);
    expect(vi.mocked(recordSecurityEvent).mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({
        event: "organisation.admin_changed",
        accountId: member.accountId,
        targetAccountId: member.accountId,
        reason: "invite_accepted_admin",
        route: path,
      }),
    ]);
    expect(JSON.stringify(vi.mocked(recordSecurityEvent).mock.calls)).not.toContain('"t"');
  }
);
