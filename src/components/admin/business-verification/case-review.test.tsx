import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { expect, it, vi, afterEach, beforeEach } from "vitest";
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

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(500);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const renderPage = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("unpdf/pdfjs", () => ({
  getDocument: () => ({
    destroy: vi.fn(),
    promise: Promise.resolve({
      numPages: 2,
      getPage: async () => ({
        objs: [],
        commonObjs: [],
        getViewport: ({ scale }: { scale: number }) => ({
          width: 500 * scale,
          height: 700 * scale,
        }),
        render: () => ({ promise: renderPage(), cancel: vi.fn() }),
      }),
    }),
  }),
}));
function makeDetail(): NonNullable<CaseDetail> {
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
    adminCopy: null,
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
    files: ["owner_upload", "applicant_id"].map((kind) => ({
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
  return detail;
}

const button = (name: string) => screen.getByRole("button", { name });
function show(detail = makeDetail()) {
  const post = vi.fn().mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", post);
  render(<CaseReview detail={detail} viewerId="reviewer" canDecideSenior={false} />);
  return post;
}

it("copies each registered value and opens BizPortal without an upload", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  show();
  expect(screen.getByRole("link", { name: "Open CIPC BizPortal" })).toHaveAttribute(
    "target",
    "_blank"
  );
  expect(document.querySelector("input[type=file],table")).toBeNull();
  expect(screen.queryByText("Ask the owner")).toBeNull();
  fireEvent.click(button("Copy enterprise number"));
  fireEvent.click(button("Copy enterprise name"));
  await waitFor(() => expect(screen.getAllByText("Copied")).toHaveLength(2));
  expect(writeText.mock.calls).toEqual([["2020/123456/07"], ["Example Trading"]]);
});

it("requires successful previews and three confirmations before approving without an admin copy", async () => {
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = () => "blob:private";
      static revokeObjectURL = revoke;
    }
  );
  vi.mocked(fetchStaffEvidence).mockImplementation(async () => new Response("synthetic"));
  const post = show();
  const approve = button("Approve");
  const boxes = screen.getAllByRole("checkbox");
  expect(boxes).toHaveLength(3);
  fireEvent.click(boxes[0]);
  fireEvent.click(boxes[1]);
  fireEvent.click(button("View CIPC document"));
  await screen.findByText(/1 of 2 displayed/);
  await screen.findByRole("img", { name: "Page 1" });
  fireEvent.click(button("Zoom in"));
  expect(screen.getByText("125%")).toBeVisible();
  fireEvent.click(button("Fit width"));
  fireEvent.click(button("Next page"));
  await screen.findByRole("img", { name: "Page 2" });
  await waitFor(() => expect(screen.queryByText("Opening…")).toBeNull());
  fireEvent.click(button("Close"));
  expect(approve).toBeDisabled();
  fireEvent.click(button("View Applicant ID"));
  const image = await screen.findByAltText("Applicant ID");
  fireEvent.load(image);
  fireEvent.click(button("Zoom out"));
  expect(screen.getByText("75%")).toBeVisible();
  fireEvent.click(button("Close"));
  expect(revoke).toHaveBeenCalledWith("blob:private");
  expect(approve).toBeDisabled();
  fireEvent.click(boxes[2]);
  expect(approve).toBeEnabled();
  fireEvent.click(approve);
  expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
    action: "approve",
    expectedUpdatedAt: makeDetail().updatedAt,
    checks: { companyMatched: true, inBusiness: true, ownerConfirmed: true },
  });
});

it("withdraws the Viewed mark when a later page fails", async () => {
  vi.mocked(fetchStaffEvidence).mockImplementation(async () => new Response("synthetic"));
  show();
  fireEvent.click(button("View CIPC document"));
  await screen.findByText(/1 of 2 displayed/);
  fireEvent.click(button("Next page"));
  await screen.findByText("Viewed");
  renderPage.mockRejectedValueOnce(new Error("page unavailable"));
  fireEvent.click(button("Previous page"));
  await screen.findByText(/could not display this file/i);
  fireEvent.click(button("Close"));
  expect(screen.queryByText("Viewed")).toBeNull();
  fireEvent.click(button("View CIPC document"));
  await screen.findByText(/1 of 2 displayed/);
  expect(screen.queryByText("Viewed")).toBeNull();
});

it("shows missing documents and requires an applicant-facing note for rejection", async () => {
  const detail = makeDetail();
  detail.files = [];
  const post = show(detail);
  expect(screen.getByText("Applicant ID unavailable")).toBeVisible();
  for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
  expect(button("Approve")).toBeDisabled();
  expect(screen.queryByRole("textbox", { name: /rejecting/ })).toBeNull();
  fireEvent.click(button("Reject"));
  const note = screen.getByRole("textbox", { name: /rejecting/ });
  fireEvent.change(note, { target: { value: "   " } });
  expect(button("Confirm rejection")).toBeDisabled();
  fireEvent.change(note, { target: { value: "  Missing ID.  " } });
  fireEvent.click(button("Confirm rejection"));
  expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
    action: "reject",
    expectedUpdatedAt: detail.updatedAt,
    reasonCode: "other",
    note: "Missing ID.",
  });
});

it("does not count a failed preview as viewed", async () => {
  vi.mocked(fetchStaffEvidence).mockResolvedValue(new Response("{}", { status: 403 }));
  show();
  fireEvent.click(button("View CIPC document"));
  await screen.findByRole("alert");
  fireEvent.click(button("Close"));
  expect(screen.queryByText("Viewed")).toBeNull();
});
