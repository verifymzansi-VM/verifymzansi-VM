import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { expect, it, vi, afterEach } from "vitest";
import { CaseReview } from "./case-review";
import type { CaseDetail } from "@/lib/business-verification/admin-queries";
import { fetchStaffEvidence } from "@/lib/auth/staff-evidence-fetch";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/admin/queue-claims", () => ({
  ClaimBadge: () => null,
  useQueueClaim: () => ({ blocked: false }),
}));
vi.mock("@/lib/auth/staff-evidence-fetch", () => ({ fetchStaffEvidence: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps approval locked until the reviewer opens each record and confirms the match", async () => {
  const registrationNumber = "2020/123456/07";
  const details = {
    registrationNumber,
    registeredName: "Example Trading",
    enterpriseStatus: "In Business",
    directors: [],
    registeredOfficeLines: [],
  };
  const createdAt = "2026-12-05T12:00:00Z";
  const detail: NonNullable<CaseDetail> = {
    id: "case",
    kind: "cipc",
    route: "director",
    status: "pending",
    createdAt,
    updatedAt: createdAt,
    decidedAt: null,
    expiresAt: null,
    reasonCode: null,
    reviewNote: null,
    registrationNumber,
    docType: null,
    ownerId: "owner",
    business: {
      id: "business",
      business_name: "Example",
      slug: null,
      status: "live",
      location_city: "Durban",
      location_province: null,
      cipc_verified_at: null,
      cipc_registration_number: null,
    },
    owner: {
      displayName: "Thandi",
      legalName: "Thandi Example",
      bio: "Fictional shop",
      idReviewed: true,
      hasIdHash: true,
    },
    parsed: { ...details, issuedOn: null },
    ownerMatchOnUpload: null,
    adminCopy: { ...details, registeredOffice: null, cipcReference: null, differences: [] },
    registeredOffice: null,
    representative: null,
    seen: null,
    checks: null,
    findings: [],
    suggestion: { action: "approve", text: "Ready" },
    evidence: {
      ready: true,
      missing: [],
      unwaivable: [],
      role: "director",
      position: null,
      registeredName: details.registeredName,
    },
    files: ["owner_upload", "applicant_id", "admin_copy"].map((kind) => ({
      id: kind,
      kind,
      content_type: kind === "applicant_id" ? "image/jpeg" : "application/pdf",
      size_bytes: 1000,
      created_at: createdAt,
      producer: null,
      revision_count: null,
      quarantined: false,
      purged_at: null,
    })),
    messages: [],
    accessLog: [],
  };
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:private";
      static revokeObjectURL = revoke;
    }
  );
  vi.mocked(fetchStaffEvidence).mockImplementation(async () => new Response("synthetic"));
  const { unmount } = render(
    <CaseReview detail={detail} viewerId="reviewer" canDecideSenior={false} />
  );
  expect(screen.getByText("Fictional shop")).toBeVisible();
  expect(screen.getByRole("link", { name: /Open CIPC BizPortal/ })).toHaveAttribute(
    "target",
    "_blank"
  );
  const approve = screen.getByRole("button", { name: "Approve" });
  fireEvent.click(screen.getByLabelText("The company is In Business"));
  fireEvent.click(screen.getByLabelText(/I matched the applicant ID/));
  for (const name of ["Submitted CIPC document", "Official CIPC disclosure", "Applicant ID"]) {
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "View " + name }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "View " + name })).toBeNull());
  }
  await waitFor(() => expect(approve).toBeEnabled());
  unmount();
  expect(revoke).toHaveBeenCalledTimes(3);
});
