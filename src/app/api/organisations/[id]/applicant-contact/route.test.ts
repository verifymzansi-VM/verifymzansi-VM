/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { POST } from "./route";
import { handleOrganisationRoute } from "@/app/api/foundation/_lib/organisation-route";
import { FoundationOrganisationError } from "@/lib/foundation/organisations";

vi.mock("@/app/api/foundation/_lib/organisation-route", () => ({
  handleOrganisationRoute: vi.fn(),
}));

const org = "3a4b5c6d-7e8f-4a0b-9c1d-2e3f4a5b6c7d";
const application = "9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a";
const contact = {
  application_id: application,
  phone: "+27820000201",
  email: "pending@example.invalid",
  website: null,
};

async function command() {
  const answer = NextResponse.json(contact);
  vi.mocked(handleOrganisationRoute).mockResolvedValueOnce(answer);
  const request = new NextRequest(
    `https://verifymzansi.com/api/organisations/${org}/applicant-contact`,
    { method: "POST" }
  );
  expect(await POST(request, { params: Promise.resolve({ id: org }) })).toBe(answer);
  const [handed, action, mutate, run] = vi.mocked(handleOrganisationRoute).mock.calls.at(-1)!;
  // Rate limited like a post's "Show number"; a mutation, so origin and CSRF
  // are checked.
  expect([handed, action, mutate]).toEqual([request, "contact:reveal", true]);
  return run;
}

const pendingApplicationRow = {
  id: application,
  status: "submitted",
  post_id: "11111111-1111-4111-8111-111111111111",
  business_name: "Applicant Business",
  category: "services",
  province: "gauteng",
  city: "johannesburg",
  identity_verified: true,
  representative_name: "Jane Doe",
  programme_name: null,
  reason: null,
  member_reference: null,
  info_request: null,
  info_response: null,
  submitted_at: "2026-01-01T00:00:00Z",
  decision_at: null,
  decision_note: null,
};

it("reveals one pending application's contact through its own command", async () => {
  const run = await command();
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: [pendingApplicationRow], error: null })
    .mockResolvedValueOnce({ data: contact, error: null });
  expect(await run({ rpc } as never, { applicationId: application })).toEqual(contact);
  expect(rpc).toHaveBeenNthCalledWith(1, "org_list_applications", { p_org: org });
  expect(rpc).toHaveBeenNthCalledWith(
    2,
    "reveal_organisation_applicant_contact",
    { p_application: application },
    { get: false }
  );
});

it("refuses other input, another application's answer and a decided application", async () => {
  const run = await command();
  const rpc = vi.fn();
  await expect(
    run({ rpc } as never, { applicationId: application, extra: 1 })
  ).rejects.toBeInstanceOf(FoundationOrganisationError);
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ data: [], error: null });
  await expect(run({ rpc } as never, { applicationId: application })).rejects.toMatchObject({
    reason: "not_found",
  });
  rpc.mockResolvedValueOnce({ data: [pendingApplicationRow], error: null }).mockResolvedValueOnce({
    data: { ...contact, application_id: "00000000-0000-4000-8000-000000000000" },
    error: null,
  });
  await expect(run({ rpc } as never, { applicationId: application })).rejects.toMatchObject({
    reason: "unavailable",
  });
  rpc.mockResolvedValueOnce({ data: [pendingApplicationRow], error: null }).mockResolvedValueOnce({
    data: null,
    error: { code: "PT409", details: "application_state", message: "pending only" },
  });
  await expect(run({ rpc } as never, { applicationId: application })).rejects.toMatchObject({
    reason: "conflict",
  });
});
