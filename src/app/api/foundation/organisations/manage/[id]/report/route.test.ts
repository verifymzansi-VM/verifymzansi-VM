/** @vitest-environment node */
import { expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { GET } from "./route";
import { handleOrganisationRoute } from "../../../../_lib/organisation-route";
import { readFoundationOrganisationReport } from "@/lib/foundation/organisations";

vi.mock("../../../../_lib/organisation-route", () => ({ handleOrganisationRoute: vi.fn() }));
vi.mock("@/lib/foundation/organisations", () => ({ readFoundationOrganisationReport: vi.fn() }));

const id = "6f9619ff-8b86-4d11-b42d-00c04fc964ff";

it("reads the organisation's report through the foundation organisation route", async () => {
  const answer = NextResponse.json({ live_posts: 0 });
  vi.mocked(handleOrganisationRoute).mockResolvedValueOnce(answer);
  const request = new NextRequest(
    `https://verifymzansi.com/api/foundation/organisations/manage/${id}/report`
  );
  expect(await GET(request, { params: Promise.resolve({ id }) })).toBe(answer);
  const [, action, mutate, command] = vi.mocked(handleOrganisationRoute).mock.calls[0];
  expect([action, mutate]).toEqual(["organisation:read", false]);
  const api = {} as never;
  await command(api, null);
  expect(readFoundationOrganisationReport).toHaveBeenCalledWith(api, { organisation_id: id });
});
