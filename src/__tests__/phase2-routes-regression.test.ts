/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type * as ImageReencodeModule from "@/lib/utils/image-reencode";

const {
  mockSend,
  mockCheckLocalRateLimit,
  mockProtectBusinessEvidenceRoute,
  mockStoreBusinessEvidence,
  mockReencodeImage,
  mockRecordImagesTransformations,
} = vi.hoisted(() => ({
  mockSend: vi.fn(),
  mockCheckLocalRateLimit: vi.fn().mockReturnValue({ limited: false }),
  mockProtectBusinessEvidenceRoute: vi.fn(),
  mockStoreBusinessEvidence: vi.fn(),
  mockReencodeImage: vi.fn(),
  mockRecordImagesTransformations: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send = mockSend;
  },
  GetObjectCommand: class {
    constructor(public input: Record<string, unknown>) {}
  },
  HeadObjectCommand: class {
    constructor(public input: Record<string, unknown>) {}
  },
}));

vi.mock("@/lib/utils/rate-limit", () => ({
  checkLocalRateLimit: mockCheckLocalRateLimit,
  checkPublicReadLimit: mockCheckLocalRateLimit,
  checkRateLimit: vi.fn().mockResolvedValue({ limited: false }),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
  getClientRateLimitIdentity: vi.fn().mockReturnValue({ key: "ip:127.0.0.1" }),
}));

vi.mock("@/lib/foundation/business-evidence-route", () => ({
  protectBusinessEvidenceRoute: mockProtectBusinessEvidenceRoute,
  storeBusinessEvidence: mockStoreBusinessEvidence,
  readStoredEvidence: vi.fn(),
  sha: () => "a".repeat(64),
}));

vi.mock("@/lib/utils/image-reencode", async () => {
  const actual = await vi.importActual<typeof ImageReencodeModule>("@/lib/utils/image-reencode");
  return {
    ...actual,
    reencodeImage: mockReencodeImage,
  };
});

vi.mock("@/lib/media/images-allowance", () => ({
  recordImagesTransformations: mockRecordImagesTransformations,
}));

import { GET as serveMedia } from "@/app/api/media/serve/[...key]/route";
import { GET as serveHeldMedia } from "@/app/api/media/held/[post]/[key]/route";
import { GET as healthStorage } from "@/app/api/health/storage/route";
import { POST as reconcilePayments } from "@/app/api/internal/payments/reconcile/route";
import { POST as reconcileRefunds } from "@/app/api/internal/payments/refunds/reconcile/route";
import { POST as videoCopiesPost } from "@/app/api/internal/video-copies/route";
import { POST as opsJobs } from "@/app/api/webhooks/ops-jobs/route";
import { registerInstitution } from "@/lib/foundation/institution-registration-route";
import { routeRequest } from "@/proxy-handler";

describe("Phase 2 route-level security regressions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckLocalRateLimit.mockReturnValue({ limited: false });
    process.env.R2_ACCOUNT_ID = "account";
    process.env.R2_ACCESS_KEY_ID = "access";
    process.env.R2_SECRET_ACCESS_KEY = "secret";
    process.env.R2_PUBLIC_BUCKET = "public-bucket";
    delete process.env.PLAYWRIGHT_TEST_MODE;
    delete process.env.FOUNDATION_PROJECT_REF;
    delete process.env.FOUNDATION_SUPABASE_URL;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("downgrades non-allowlisted stored Content-Type on extensionless media/<uuid> keys (#5)", async () => {
    mockSend.mockResolvedValue({
      ContentType: "text/html; charset=utf-8",
      ETag: '"etag-html-extless"',
      Body: {
        transformToWebStream: () =>
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode("<html><script>alert(1)</script></html>")
              );
              controller.close();
            },
          }),
      },
    });

    const req = { headers: new Headers() } as unknown as NextRequest;
    const res = await serveMedia(req, {
      params: Promise.resolve({ key: ["media", "0f6c2a8e-1b7d-4e0a-9a51-3c2d9e7b1a01"] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    await res.body?.cancel();
  });

  it("rejects active-content PDF letters at upload time in registerInstitution (#2)", async () => {
    const rpc = vi.fn();
    mockProtectBusinessEvidenceRoute.mockImplementation(
      async (
        req: NextRequest,
        _action: string,
        _mutate: boolean,
        handler: (ctx: unknown) => Promise<Response>
      ) => handler({ api: { rpc }, request: req })
    );

    const activePdf = new File(
      [Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog /OpenAction 5 0 R >> endobj\n%%EOF")],
      "letter.pdf",
      { type: "application/pdf" }
    );
    const form = new FormData();
    form.set("name", "Test Municipality");
    form.set("type", "chamber_of_commerce");
    form.set("website", "https://example.gov.za");
    form.set("officialEmail", "info@example.gov.za");
    form.set("letter", activePdf);

    const req = new NextRequest("https://verifymzansi.com/api/organisations/register", {
      method: "POST",
      body: form,
    });
    const res = await registerInstitution(req);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "active_pdf" });
    expect(rpc).not.toHaveBeenCalled();
    expect(mockStoreBusinessEvidence).not.toHaveBeenCalled();
  });

  it("re-encodes JPEG institution letters before storage (#2)", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        registration_id: "11111111-1111-4111-8111-111111111111",
        case_id: "22222222-2222-4222-8222-222222222222",
        artifact_id: "33333333-3333-4333-8333-333333333333",
        owner_id: "44444444-4444-4444-8444-444444444444",
        completed: false,
      },
      error: null,
    });
    mockProtectBusinessEvidenceRoute.mockImplementation(
      async (
        req: NextRequest,
        _action: string,
        _mutate: boolean,
        handler: (ctx: unknown) => Promise<Response>
      ) => handler({ api: { rpc }, request: req })
    );
    const cleanBytes = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    mockReencodeImage.mockResolvedValue(cleanBytes);

    const rawJpeg = new File([Buffer.from([...cleanBytes, 0x45, 0x58, 0x49, 0x46])], "letter.jpg", {
      type: "image/jpeg",
    });
    const form = new FormData();
    form.set("name", "Test Chamber");
    form.set("type", "business_association");
    form.set("website", "https://chamber.org.za");
    form.set("officialEmail", "office@chamber.org.za");
    form.set("letter", rawJpeg);

    const req = new NextRequest("https://verifymzansi.com/api/organisations/register", {
      method: "POST",
      body: form,
    });
    const res = await registerInstitution(req);
    expect(res.status).toBe(200);
    expect(mockReencodeImage).toHaveBeenCalledTimes(1);
    expect(mockRecordImagesTransformations).toHaveBeenCalledWith(1);
    expect(mockStoreBusinessEvidence).toHaveBeenCalledWith(
      expect.anything(),
      "22222222-2222-4222-8222-222222222222",
      Buffer.from(cleanBytes),
      "registration"
    );
  });

  it("rate-limits GET /api/media/held/[post]/[key] (#9)", async () => {
    mockCheckLocalRateLimit.mockReturnValueOnce({ limited: true, retryAfter: 45 });
    const req = new NextRequest(
      "https://verifymzansi.com/api/media/held/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222"
    );
    const res = await serveHeldMedia(req, {
      params: Promise.resolve({
        post: "11111111-1111-4111-8111-111111111111",
        key: "22222222-2222-4222-8222-222222222222",
      }),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("45");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("enforces >=32-char secret floor and baseline security headers on excluded routes (#10)", async () => {
    vi.stubEnv("HEALTH_DIAGNOSTIC_TOKEN", "too-short-token");
    vi.stubEnv("INTERNAL_JOBS_SECRET", "too-short-secret");
    vi.stubEnv("OPS_JOBS_SECRET", "too-short-ops-secret");

    const storageRes = await healthStorage(
      new Request("https://verifymzansi.com/api/health/storage", {
        headers: { authorization: "Bearer too-short-token" },
      })
    );
    expect(storageRes.status).toBe(404);
    expect(storageRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(storageRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(storageRes.headers.get("Cache-Control")).toContain("no-store");

    const payRes = await reconcilePayments(
      new Request("https://verifymzansi.com/api/internal/payments/reconcile", {
        method: "POST",
        headers: { authorization: "Bearer too-short-secret" },
      })
    );
    expect(payRes.status).toBe(401);

    const refRes = await reconcileRefunds(
      new Request("https://verifymzansi.com/api/internal/payments/refunds/reconcile", {
        method: "POST",
        headers: { authorization: "Bearer too-short-secret" },
      })
    );
    expect(refRes.status).toBe(401);

    const opsRes = await opsJobs(
      new Request("https://verifymzansi.com/api/webhooks/ops-jobs", {
        method: "POST",
        headers: { authorization: "Bearer too-short-ops-secret" },
      })
    );
    expect(opsRes.status).toBe(401);
    expect(opsRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(opsRes.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  });

  it("rate-limits document requests to /pay-invoice in proxy-handler (#12)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    mockCheckLocalRateLimit.mockReturnValueOnce({ limited: true, retryAfter: 60 });
    const req = new NextRequest("https://verifymzansi.com/pay-invoice?token=abc", {
      headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" },
    });
    const res = await routeRequest(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("caps POST /api/internal/video-copies body at 4096 bytes (LIM-APP-internal-video-copies-post)", async () => {
    const secret = "video-copies-test-secret-0123456789abcdef"; // secret-scan: allow deterministic fixture
    vi.stubEnv("VIDEO_COPIES_SECRET", secret);
    const oversized = JSON.stringify({ action: "health", pad: "x".repeat(5000) });
    const res = await videoCopiesPost(
      new Request("https://verifymzansi.com/api/internal/video-copies", {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: oversized,
      })
    );
    expect(res.status).toBe(413);
  });
});
