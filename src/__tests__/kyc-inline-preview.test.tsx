/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { isUnaskedRequest } from "@/lib/admin/unasked-request";
import { clearCachedKycArtifactBlobs } from "@/lib/utils/kyc-artifact-blob-cache";

// ── Mocks ────────────────────────────────────────────────────

vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    onClick,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    children: React.ReactNode;
    asChild?: boolean;
    variant?: string;
    size?: string;
  }) => (
    <button onClick={onClick} {...props}>
      {children}
    </button>
  ),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);
// The staff-account check on evidence responses has its own tests.
vi.mock("@/lib/auth/staff-evidence-fetch", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchStaffEvidence: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

const mockCreateObjectURL = vi.fn(() => "blob:mock-thumb-url");
const mockRevokeObjectURL = vi.fn();

const OriginalURL = globalThis.URL;
Object.defineProperty(OriginalURL, "createObjectURL", {
  value: mockCreateObjectURL,
  writable: true,
});
Object.defineProperty(OriginalURL, "revokeObjectURL", {
  value: mockRevokeObjectURL,
  writable: true,
});

// Mock IntersectionObserver — immediately triggers visibility
const mockObserve = vi.fn();
const mockDisconnect = vi.fn();
let intersectionCallback: IntersectionObserverCallback | null = null;
let lastObserver: MockIntersectionObserver | null = null;

class MockIntersectionObserver {
  callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    intersectionCallback = callback;
    lastObserver = this;
  }
  observe = () => {
    mockObserve();
  };
  disconnect = mockDisconnect;
  unobserve = vi.fn();
}

vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

async function triggerIntersection(isIntersecting = true) {
  if (!intersectionCallback || !lastObserver) {
    throw new Error("IntersectionObserver callback not registered");
  }

  await act(async () => {
    intersectionCallback?.(
      [{ isIntersecting } as IntersectionObserverEntry],
      lastObserver as unknown as IntersectionObserver
    );
  });
}

const { KycInlinePreview } = await import("@/components/admin/kyc-inline-preview");

// ── Test data ────────────────────────────────────────────────

// Previews load only for a claimed identity submission.
const SCOPE = {
  caseId: "11111111-1111-4111-8111-000000000001",
  caseVersion: 7,
  submissionId: "11111111-1111-4111-8111-000000000002",
  claimGeneration: "4",
  claimNonce: "11111111-1111-4111-8111-000000000003",
};

const MOCK_METADATA_RESPONSE = {
  steps: [{ id: "step-1", step_type: "id_doc", status: "pending" }],
  artifacts: [
    {
      id: "art-1",
      step_type: "id_doc",
      artifact_kind: "document",
      r2_key: "kyc/test/id.jpg",
      content_type: "image/jpeg",
      file_size_bytes: 120_000,
      status: "encrypted",
      created_at: "2025-01-01T00:00:00Z",
      purge_after: null,
      sha256: "abc123",
      foundation: SCOPE,
    },
  ],
  providerResults: [],
  riskSignals: [],
  sellerProfile: null,
  accessLog: [],
};

// ── Tests ────────────────────────────────────────────────────

describe("KycInlinePreview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearCachedKycArtifactBlobs();
    intersectionCallback = null;
    lastObserver = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("offers to confirm when the photo needs a newer code, and asks as the person only on a press", async () => {
    mockFetch.mockImplementation(async () =>
      Response.json({ error: "Verify first", code: "step_up_required" }, { status: 403 })
    );
    render(
      <KycInlinePreview stepId="step-1" userId="user-1" stepType="id_doc" reviewScope={SCOPE} />
    );
    await triggerIntersection();
    const confirm = await screen.findByRole("button", {
      name: "Confirm to see this id doc document",
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(isUnaskedRequest(mockFetch.mock.calls[0][1])).toBe(true);

    await act(async () => void fireEvent.click(confirm));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(isUnaskedRequest(mockFetch.mock.calls[1][1])).toBe(false);
  });

  it("retries a failed selfie preview without remounting", async () => {
    const selfie = { ...MOCK_METADATA_RESPONSE.artifacts[0], id: "selfie-1", step_type: "selfie" };
    mockFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "Temporary failure" }),
    });
    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="selfie-step"
        userId="user-1"
        stepType="selfie"
      />
    );
    await triggerIntersection();
    await screen.findByText("Temporary failure");
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ artifacts: [selfie] }) })
      .mockResolvedValueOnce({
        ok: true,
        blob: async () => new Blob(["selfie"], { type: "image/jpeg" }),
      });
    fireEvent.click(screen.getByRole("button", { name: "Retry loading photo" }));
    expect(await screen.findByRole("img", { name: /selfie/ })).toBeVisible();
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("loads a new user's selfie when the selected row changes", async () => {
    const metadata = (id: string) => ({
      artifacts: [{ ...MOCK_METADATA_RESPONSE.artifacts[0], id, step_type: "selfie" }],
    });
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => metadata("first") })
      .mockResolvedValueOnce({
        ok: true,
        blob: async () => new Blob(["first"], { type: "image/jpeg" }),
      });
    const onClickPreview = vi.fn();
    const { rerender } = render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="selfie"
        onClickPreview={onClickPreview}
      />
    );
    await triggerIntersection();
    await screen.findByRole("img");
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => metadata("second") })
      .mockResolvedValueOnce({
        ok: true,
        blob: async () => new Blob(["second"], { type: "image/jpeg" }),
      });
    rerender(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-2"
        userId="user-2"
        stepType="selfie"
        onClickPreview={onClickPreview}
      />
    );
    await screen.findByRole("img");
    fireEvent.click(screen.getByRole("button", { name: /preview selfie/i }));
    expect(onClickPreview).toHaveBeenCalledWith(expect.objectContaining({ id: "second" }));
    expect(mockFetch).toHaveBeenCalledTimes(4);
  });

  it("selects the newest selfie regardless of metadata order", async () => {
    const selfie = { ...MOCK_METADATA_RESPONSE.artifacts[0], step_type: "selfie" };
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          artifacts: [selfie, { ...selfie, id: "newest", created_at: "2026-09-19T12:00:00Z" }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: async () => new Blob(["selfie"], { type: "image/jpeg" }),
      });
    render(
      <KycInlinePreview reviewScope={SCOPE} stepId="step-1" userId="user-1" stepType="selfie" />
    );
    await triggerIntersection();
    await screen.findByRole("img");
    expect(mockFetch.mock.calls[1][1].body).toBe(
      JSON.stringify({ artifactId: "newest", foundation: SCOPE })
    );
  });

  it("renders loading state then fetches metadata and blob", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(MOCK_METADATA_RESPONSE),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: () => Promise.resolve(new Blob(["img"], { type: "image/jpeg" })),
      });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={vi.fn()}
      />
    );

    // Should have called IntersectionObserver
    expect(mockObserve).toHaveBeenCalled();
    await triggerIntersection();

    // Wait for metadata + blob fetch
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    // First call = metadata
    expect(String(mockFetch.mock.calls[0][0])).toContain(
      "/api/admin/verification/evidence/metadata"
    );
    expect(mockFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ stepId: "step-1", userId: "user-1" }),
    });
    // Second call = blob
    expect(String(mockFetch.mock.calls[1][0])).toContain("/api/admin/verification/evidence");
    expect(mockFetch.mock.calls[1][1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ artifactId: "art-1", foundation: SCOPE }),
    });

    // Should create a blob URL for the thumbnail
    await waitFor(() => {
      expect(mockCreateObjectURL).toHaveBeenCalled();
    });
  });

  it("shows 'No document' when no artifacts match", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          ...MOCK_METADATA_RESPONSE,
          artifacts: [],
        }),
    });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={vi.fn()}
      />
    );

    await triggerIntersection();

    await waitFor(() => {
      expect(screen.getByText(/no document/i)).toBeDefined();
    });
  });

  it("does not fall back to an artifact from a different step type", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          ...MOCK_METADATA_RESPONSE,
          artifacts: [
            {
              ...MOCK_METADATA_RESPONSE.artifacts[0],
              id: "selfie-1",
              step_type: "selfie",
            },
          ],
        }),
    });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={vi.fn()}
      />
    );

    await triggerIntersection();

    await waitFor(() => {
      expect(screen.getByText(/no document/i)).toBeDefined();
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("shows error state when metadata fetch fails", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ code: "not_linked", error: "Not linked" }),
    });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={vi.fn()}
      />
    );

    await triggerIntersection();

    await waitFor(() => {
      expect(screen.getByText(/no document/i)).toBeDefined();
    });
  });

  it("shows missing file when the evidence blob cannot be retrieved", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(MOCK_METADATA_RESPONSE),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: () => Promise.resolve({ code: "missing_file", error: "Artifact file is missing" }),
      });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={vi.fn()}
      />
    );

    await triggerIntersection();

    await waitFor(() => {
      expect(screen.getByText(/file is missing from storage/i)).toBeDefined();
    });
  });

  it("calls onClickPreview with artifact when thumbnail is clicked", async () => {
    const onClickPreview = vi.fn();
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(MOCK_METADATA_RESPONSE),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: () => Promise.resolve(new Blob(["img"], { type: "image/jpeg" })),
      });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={onClickPreview}
      />
    );

    await triggerIntersection();

    await waitFor(() => {
      expect(mockCreateObjectURL).toHaveBeenCalled();
    });

    // Click the container
    const button = screen.getByRole("button");
    fireEvent.click(button);

    expect(onClickPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "art-1",
        step_type: "id_doc",
      })
    );
  });

  it("blocks right-click context menu", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(MOCK_METADATA_RESPONSE),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: () => Promise.resolve(new Blob(["img"], { type: "image/jpeg" })),
      });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={vi.fn()}
      />
    );

    await triggerIntersection();

    await waitFor(() => {
      expect(mockCreateObjectURL).toHaveBeenCalled();
    });

    const btn = screen.getByRole("button");
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    const prevented = !btn.dispatchEvent(event);
    expect(prevented).toBe(true);
  });

  it("renders PDF icon for PDF content type", async () => {
    const pdfMetadata = {
      ...MOCK_METADATA_RESPONSE,
      artifacts: [
        {
          ...MOCK_METADATA_RESPONSE.artifacts[0],
          content_type: "application/pdf",
        },
      ],
    };

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(pdfMetadata),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: () => Promise.resolve(new Blob(["%PDF"], { type: "application/pdf" })),
      });

    render(
      <KycInlinePreview
        reviewScope={SCOPE}
        stepId="step-1"
        userId="user-1"
        stepType="id_doc"
        onClickPreview={vi.fn()}
      />
    );

    await triggerIntersection();

    await waitFor(() => {
      expect(mockCreateObjectURL).toHaveBeenCalled();
    });

    // Should render PDF label
    expect(screen.getByText("PDF")).toBeDefined();
  });
});
