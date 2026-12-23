/** @vitest-environment node */
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { POST } from "./upload/route";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import { putImmutableR2Bytes } from "@/lib/services/storage";
import { checkRateLimit } from "@/lib/utils/rate-limit";
import { cleanEvidence, FoundationVerificationError } from "@/lib/foundation/verification-runtime";
import { cameraJpegFile } from "@/test/fixtures/camera-jpeg";
import { issueCaptureToken, sessionChannel } from "@/lib/foundation/capture-token";
import { refuseWhileAutomaticCheckOpen } from "@/lib/foundation/identity-check";
import {
  readIdentityDetails,
  rpcFailure,
  UNFINISHED_UPLOADS_MESSAGE,
  storeReservedVerificationUpload,
} from "@/lib/foundation/restored-verification-upload";
import { decryptData } from "@/lib/utils/encryption";
import { validateSaIdChecksum } from "@/lib/utils/sa-id-validation";
vi.mock("@/lib/foundation/identity-check", () => ({ refuseWhileAutomaticCheckOpen: vi.fn() }));
vi.mock("@/lib/foundation/request-route", () => ({ createFoundationRouteContext: vi.fn() }));
vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/foundation/service-api", () => ({ createFoundationServiceApi: vi.fn() }));
vi.mock("@/lib/services/storage", () => ({ putImmutableR2Bytes: vi.fn() }));
vi.mock("@/lib/foundation/verification-runtime", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  cleanEvidence: vi.fn(),
}));
vi.mock("@/lib/utils/encryption", () => ({
  encryptData: vi.fn(async (b) => b),
  decryptData: vi.fn(async (b) => b),
}));
vi.mock("@/lib/utils/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  getClientRateLimitIdentity: () => ({ key: "fixture-ip" }),
}));
const owner = "11111111-1111-4111-8111-111111111111",
  artifact = "22222222-2222-4222-8222-222222222222",
  caseId = "33333333-3333-4333-8333-333333333333",
  receipt = "44444444-4444-4444-8444-444444444444",
  csrf = "c".repeat(64),
  rpc = vi.fn(),
  serviceRpc = vi.fn();
const purpose = () => (selfie ? "selfie" : "id_front");
let selfie = false,
  completed = false;
const session = "66666666-6666-4666-8666-666666666666";
/** A capture token as the page gets one when its camera starts. */
const tokenFor = (
  kind: "id_front" | "selfie" = purpose(),
  accountId = owner,
  channel = sessionChannel(session),
  now = Date.now()
) => issueCaptureToken({ accountId, kind, channel }, now);
/** `extra` adds or replaces form fields; a null value leaves that field out. */
function request(
  extra: Record<string, string | null> = {},
  origin = "https://verifymzansi.com",
  file: File = cameraJpegFile()
) {
  const form = new FormData();
  form.append("file", file);
  const fields: Record<string, string | null> = {
    docType: selfie ? "selfie" : "id_document",
    uploadRequestId: receipt,
    captureMethod: "camera",
    captureToken: tokenFor(),
    ...(!selfie
      ? {
          idNumber: "8001015009087",
          firstName: "Fixture",
          lastName: "Owner",
          idDocumentType: "sa_id",
          consentVersion: "identity-review-consent-v1",
        }
      : {}),
    ...extra,
  };
  for (const [k, v] of Object.entries(fields)) if (v !== null) form.append(k, v);
  return new NextRequest("https://verifymzansi.com/api/verification/upload", {
    method: "POST",
    headers: { origin, "x-csrf-token": csrf, cookie: `vm_csrf=${csrf}` },
    body: form,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  selfie = false;
  completed = false;
  vi.stubEnv("HMAC_SECRET", "0123456789abcdef".repeat(4));
  vi.stubEnv("ID_ENCRYPTION_KEY", "fedcba9876543210".repeat(4));
  vi.mocked(checkRateLimit).mockResolvedValue({ limited: false, retryAfter: 0 });
  vi.mocked(cleanEvidence).mockResolvedValue(Buffer.from("clean-fixture"));
  vi.mocked(putImmutableR2Bytes).mockImplementation(async (_b, _k, bytes) => bytes);
  rpc.mockImplementation(async () => ({
    data: { artifact_id: artifact, completed: false },
    error: null,
  }));
  serviceRpc.mockImplementation(async (name: string) => ({
    data:
      name === "frontend_verification_upload_context"
        ? completed
          ? { completed: true, artifact_id: artifact, purpose: purpose() }
          : {
              completed: false,
              artifact_id: artifact,
              purpose: purpose(),
              case_id: caseId,
              object_key: `evidence/${caseId}/${artifact}`,
              fingerprint: "a".repeat(42) + "A",
              document_sha256: "d".repeat(64),
            }
        : name === "assess_identity_upload"
          ? { blocked: false, risk_score: 10 }
          : { completed: true, artifact_id: artifact, purpose: purpose() },
    error: null,
  }));
  vi.mocked(createFoundationRouteContext).mockReturnValue({
    authenticateCaller: async () => ({ api: { rpc }, accountId: owner, sessionId: session }),
    respond: async (r: NextResponse) => r,
  } as unknown as ReturnType<typeof createFoundationRouteContext>);
  vi.mocked(createFoundationServiceApi).mockReturnValue({
    rpc: serviceRpc,
  } as unknown as ReturnType<typeof createFoundationServiceApi>);
});
afterEach(() => vi.unstubAllEnvs());
it("binds ID receipt to authenticated owner, encrypted number and actual stored hashes", async () => {
  const res = await POST(request());
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ success: true, artifactId: artifact, stepType: "id_doc" });
  expect(rpc).toHaveBeenCalledWith(
    "reserve_frontend_verification_upload",
    expect.objectContaining({
      p_request: receipt,
      p_purpose: "id_front",
      p_first_name: "Fixture",
      p_last_name: "Owner",
      p_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
      p_consent_version: "identity-review-consent-v1",
    })
  );
  const completedArgs = serviceRpc.mock.calls.find(
    (c) => c[0] === "complete_frontend_verification_upload"
  )![1];
  expect(completedArgs.p_owner).toBe(owner);
  expect(JSON.stringify(completedArgs)).not.toContain("8001015009087");
  expect(completedArgs.p_identity.encrypted_number.key_id).toBe("identity-number-v1");
});
it("resolves a prior completion without another object write or identity registration", async () => {
  completed = true;
  const res = await POST(request());
  expect(res.status).toBe(200);
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
  expect(serviceRpc).toHaveBeenCalledTimes(1);
});
it("uses native pair fraud assessment for selfie and never trusts the liveness hint", async () => {
  selfie = true;
  const res = await POST(request({ captureMethod: "camera", livenessPassed: "true" }));
  expect(res.status).toBe(200);
  expect(serviceRpc).toHaveBeenCalledWith("assess_identity_upload", {
    p_owner: owner,
    p_fingerprint: "a".repeat(42) + "A",
    p_document_sha256: "d".repeat(64),
    p_selfie_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(
    serviceRpc.mock.calls.find((c) => c[0] === "complete_frontend_verification_upload")![1]
  ).toMatchObject({ p_risk_score: 10 });
});
it("records how the browser says the selfie was taken, for staff review only", async () => {
  selfie = true;
  const recorded = () => rpc.mock.calls.filter((c) => c[0] === "record_my_selfie_capture");
  const cases: [Record<string, string>, Record<string, unknown>][] = [
    [
      { captureMethod: "camera", livenessPassed: "true" },
      { p_capture_method: "camera", p_browser_liveness_passed: true },
    ],
    [{ captureMethod: "camera" }, { p_capture_method: "camera", p_browser_liveness_passed: false }],
    [
      { captureMethod: "camera", livenessPassed: "false" },
      { p_capture_method: "camera", p_browser_liveness_passed: false },
    ],
  ];
  for (const [fields, expected] of cases) {
    rpc.mockClear();
    serviceRpc.mockClear();
    expect((await POST(request(fields))).status).toBe(200);
    // With the member's own session, for this upload request, before completion.
    expect(recorded()).toEqual([["record_my_selfie_capture", { p_request: receipt, ...expected }]]);
    const order =
      rpc.mock.invocationCallOrder[
        rpc.mock.calls.findIndex((c) => c[0] === "record_my_selfie_capture")
      ];
    const completion = serviceRpc.mock.calls.findIndex(
      (c) => c[0] === "complete_frontend_verification_upload"
    );
    expect(order).toBeLessThan(serviceRpc.mock.invocationCallOrder[completion]);
    // The risk score still comes from the server's own assessment only.
    expect(serviceRpc.mock.calls[completion][1]).toEqual(
      expect.not.objectContaining({ p_capture_method: expect.anything() })
    );
    expect(serviceRpc.mock.calls[completion][1]).toMatchObject({ p_risk_score: 10 });
  }
});
it("is closed while the automatic ID check is open, before reading or storing anything", async () => {
  vi.mocked(refuseWhileAutomaticCheckOpen).mockRejectedValueOnce(
    new FoundationVerificationError(409, "Use the ID check on the Get verified page.")
  );
  const res = await POST(request());
  expect(res.status).toBe(409);
  expect((await res.json()).error).toMatch(/ID check/);
  expect(refuseWhileAutomaticCheckOpen).toHaveBeenCalledTimes(1);
  expect(rpc).not.toHaveBeenCalled();
  expect(cleanEvidence).not.toHaveBeenCalled();
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
});
it("refuses photos the page did not take with its camera, before reserving or storing", async () => {
  for (const asSelfie of [false, true]) {
    selfie = asSelfie;
    const refused: [Record<string, string | null>, File | undefined][] = [
      [{ captureMethod: "file_upload" }, undefined],
      [{ captureMethod: null, livenessPassed: null }, undefined],
      [{}, new File(["fixture-document"], "fixture.png", { type: "image/png" })],
      [{}, cameraJpegFile({ exif: true })],
    ];
    for (const [fields, file] of refused) {
      const res = await POST(request(fields, undefined, file));
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe("camera_required");
    }
  }
  // An ID photo too small to read.
  selfie = false;
  const small = await POST(request({}, undefined, cameraJpegFile({ width: 640, height: 480 })));
  expect(small.status).toBe(409);
  expect(await small.json()).toMatchObject({
    code: "camera_required",
    error: expect.stringMatching(/continue on your phone/i),
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(cleanEvidence).not.toHaveBeenCalled();
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
});
it("needs the capture token from when the camera started: recent, this account, kind and session", async () => {
  for (const asSelfie of [false, true]) {
    selfie = asSelfie;
    const other = "77777777-7777-4777-8777-777777777777";
    const refused: [string | null, string][] = [
      [null, "camera_required"],
      ["v1.id_front.1700000000.forged", "camera_required"],
      [tokenFor(purpose(), other), "camera_required"],
      [tokenFor(asSelfie ? "id_front" : "selfie"), "camera_required"],
      [tokenFor(purpose(), owner, sessionChannel(other)), "camera_required"],
      [
        tokenFor(purpose(), owner, sessionChannel(session), Date.now() - 11 * 60_000),
        "capture_expired",
      ],
    ];
    for (const [token, code] of refused) {
      const res = await POST(request({ captureToken: token }));
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe(code);
    }
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
  // Nine minutes old is still in time.
  selfie = false;
  const late = tokenFor("id_front", owner, sessionChannel(session), Date.now() - 9 * 60_000);
  expect((await POST(request({ captureToken: late }))).status).toBe(200);
});
it("refuses the upload when the report cannot be recorded, before storing evidence", async () => {
  selfie = true;
  rpc.mockImplementation(async (name: string) =>
    name === "record_my_selfie_capture"
      ? { data: null, error: { code: "PT409" } }
      : { data: { artifact_id: artifact, completed: false }, error: null }
  );
  expect((await POST(request({ captureMethod: "camera" }))).status).toBe(409);
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
  expect(serviceRpc.mock.calls.some((c) => c[0] === "complete_frontend_verification_upload")).toBe(
    false
  );
});
it("rejects a capture report outside the closed set before reserving or storing evidence", async () => {
  selfie = true;
  const refused: Record<string, string | null>[] = [
    { captureMethod: "screen" },
    { captureMethod: "file_upload", livenessPassed: "true" },
    { captureMethod: "camera", livenessPassed: "yes" },
    { captureMethod: null, livenessPassed: "true" },
  ];
  for (const fields of refused) {
    const res = await POST(request(fields));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Retake your selfie and try again" });
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
});
it("needs the member's consent for staff to compare the photos with the ID photo, before reserving or storing", async () => {
  for (const consent of [null, "", "identity-review-consent-v0", "identity-check-consent-v1"]) {
    const res = await POST(request({ consentVersion: consent }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      code: "identity_review_consent_required",
      error: expect.stringMatching(/^Tick the box to agree that our staff compare/),
    });
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
  // The selfie carries none: the consent came with the ID photo.
  selfie = true;
  expect((await POST(request({ consentVersion: "identity-review-consent-v1" }))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
it("answers the database's consent refusal with the consent message", async () => {
  rpc.mockResolvedValue({
    data: null,
    error: { code: "PT409", details: "identity_review_consent_required" },
  });
  const res = await POST(request());
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ code: "identity_review_consent_required" });
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
});
it("never records a capture report for the ID document", async () => {
  expect((await POST(request())).status).toBe(200);
  expect(rpc.mock.calls.some((c) => c[0] === "record_my_selfie_capture")).toBe(false);
});
it("rejects cross-origin writes and forged owner fields before reserving or storing evidence", async () => {
  expect((await POST(request({}, "https://untrusted.example"))).status).toBe(403);
  expect((await POST(request({ owner_id: artifact }))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
});
it("rejects mismatched stored bytes and case conflicts without retrying a native mutation", async () => {
  vi.mocked(putImmutableR2Bytes).mockResolvedValue(Buffer.from("other"));
  expect((await POST(request())).status).toBe(503);
  expect(serviceRpc.mock.calls.some((c) => c[0] === "complete_frontend_verification_upload")).toBe(
    false
  );
  rpc.mockResolvedValue({ data: null, error: { code: "PT409" } });
  expect((await POST(request())).status).toBe(409);
});

it("answers 429, which the page does not send again, for too many unfinished uploads", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "PT429" } });
  const res = await POST(request());
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({
    error: UNFINISHED_UPLOADS_MESSAGE,
    code: "unfinished_uploads",
  });
  expect(UNFINISHED_UPLOADS_MESSAGE).toMatch(/try again/);
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
});
it("answers 429 with a clear reason, reserving nothing, when photo processing is used up", async () => {
  vi.mocked(cleanEvidence).mockRejectedValueOnce(
    new FoundationVerificationError(429, "Photos are paused", "images_allowance_exhausted")
  );
  const res = await POST(request());
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({
    error: "Photos are paused",
    code: "images_allowance_exhausted",
  });
  expect(rpc).not.toHaveBeenCalled();
});
it("limits photos strictly per account and widely per address, and refuses when the limiter is down", async () => {
  await POST(request());
  expect(vi.mocked(checkRateLimit).mock.calls.map(([o]) => o)).toEqual([
    { key: "fixture-ip", action: "verification:upload:address", degradedMode: "block" },
    { key: owner, action: "verification:upload", degradedMode: "block" },
  ]);
  rpc.mockClear();
  for (const refused of ["verification:upload:address", "verification:upload"])
    for (const degraded of [false, true]) {
      vi.mocked(checkRateLimit).mockImplementation(async ({ action }) =>
        action === refused ? { limited: true, degraded } : { limited: false }
      );
      expect((await POST(request())).status, `${refused} ${degraded}`).toBe(degraded ? 503 : 429);
    }
  expect(rpc).not.toHaveBeenCalled();
});

// The module's own steps (src/lib/foundation/restored-verification-upload.ts),
// beyond what the route above reaches.
describe("the ID upload module", () => {
  const service = () =>
    ({ rpc: serviceRpc }) as unknown as Parameters<
      typeof storeReservedVerificationUpload
    >[0]["service"];
  const store = (extra: Partial<Parameters<typeof storeReservedVerificationUpload>[0]> = {}) =>
    storeReservedVerificationUpload({
      service: service(),
      ownerId: owner,
      requestId: receipt,
      purpose: purpose(),
      artifactId: artifact,
      bytes: Buffer.from("clean-fixture"),
      identity: selfie ? undefined : readIdentity(),
      ...extra,
    });
  const readIdentity = () => {
    const details = readIdentityDetails(owner, "8001015009087", "Fixture", "Owner");
    if ("error" in details) throw new Error(details.error);
    return details.identity;
  };

  it("maps each database refusal to its status and words", () => {
    for (const [code, status] of [
      ["42501", 403],
      ["PT429", 429],
      ["PT409", 409],
      ["22023", 400],
      ["XX000", 503],
      [undefined, 503],
    ] as const) {
      let thrown: unknown;
      try {
        rpcFailure({ code });
      } catch (error) {
        thrown = error;
      }
      expect(thrown, String(code)).toBeInstanceOf(FoundationVerificationError);
      expect((thrown as FoundationVerificationError).status, String(code)).toBe(status);
      expect((thrown as Error).message).toBe(
        code === "PT409"
          ? "Your verification changed. Refresh the page before continuing."
          : code === "PT429"
            ? UNFINISHED_UPLOADS_MESSAGE
            : "We couldn't confirm your photo. Refresh your verification status, then take it again."
      );
    }
  });

  it("reads the ID number and names, and refuses what the ID check would", () => {
    const read = readIdentityDetails(owner, "8001015009087", "  Fixture ", "Owner");
    expect(read).toMatchObject({ firstName: "Fixture", lastName: "Owner" });
    expect(JSON.stringify(read)).not.toContain("8001015009087");
    expect(readIdentityDetails(owner, "8001015009088", "Fixture", "Owner")).toEqual({
      error: "Check the 13-digit South African ID number",
    });
    expect(readIdentityDetails(owner, 8001015009087, "Fixture", "Owner")).toEqual({
      error: "Check the 13-digit South African ID number",
    });
    // A valid ID number of someone born ten years ago.
    const born = String((new Date().getFullYear() - 10) % 100).padStart(2, "0") + "0101500908";
    const child = [...Array(10).keys()].map((d) => born + d).find(validateSaIdChecksum)!;
    expect(readIdentityDetails(owner, child, "Fixture", "Owner")).toEqual({
      error: "You must be at least 18 years old to register",
    });
    for (const [first, last] of [
      ["Fixture1", "Owner"],
      ["Fixture", ""],
      ["Fixture", "x".repeat(401)],
    ])
      expect(readIdentityDetails(owner, "8001015009087", first, last)).toEqual({
        error: "Enter the legal names on your ID document",
      });
  });

  it("stores an ID photo once: encrypted, read back, then completed with the receipt", async () => {
    const identity = readIdentity();
    expect(await store({ identity })).toBe(true);
    expect(putImmutableR2Bytes).toHaveBeenCalledOnce();
    expect(serviceRpc).toHaveBeenLastCalledWith(
      "complete_frontend_verification_upload",
      expect.objectContaining({ p_owner: owner, p_request: receipt, p_identity: identity })
    );
  });

  it("refuses an ID photo without its receipt, before storing anything", async () => {
    await expect(store({ identity: undefined })).rejects.toThrow(
      "ID upload without an identity receipt"
    );
    expect(putImmutableR2Bytes).not.toHaveBeenCalled();
  });

  it("refuses a target that is not this upload's, before storing anything", async () => {
    await expect(store({ artifactId: caseId })).rejects.toThrow("Upload target changed");
    await expect(store({ purpose: "selfie" })).rejects.toThrow("Upload target changed");
    completed = true;
    await expect(store({ artifactId: caseId })).rejects.toThrow("Upload receipt changed");
    expect(await store()).toBe(true);
    expect(putImmutableR2Bytes).not.toHaveBeenCalled();
  });

  it("stops at a refused lookup or completion, with the refusal's status", async () => {
    serviceRpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    await expect(store()).rejects.toMatchObject({ status: 403 });
    expect(putImmutableR2Bytes).not.toHaveBeenCalled();
    const lookup = serviceRpc.getMockImplementation()!;
    serviceRpc.mockImplementation(async (name: string, args: unknown) =>
      name === "complete_frontend_verification_upload"
        ? { data: null, error: { code: "PT409" } }
        : lookup(name, args)
    );
    await expect(store()).rejects.toMatchObject({ status: 409 });
  });

  it("does not complete a photo whose stored copy does not read back", async () => {
    vi.mocked(decryptData).mockResolvedValueOnce(Buffer.from("something-else"));
    await expect(store()).rejects.toThrow("Stored evidence does not match request");
    expect(serviceRpc).not.toHaveBeenCalledWith(
      "complete_frontend_verification_upload",
      expect.anything()
    );
  });

  it("a blocked selfie stores nothing; an allowed one carries the server's risk score", async () => {
    selfie = true;
    const lookup = serviceRpc.getMockImplementation()!;
    serviceRpc.mockImplementation(async (name: string, args: unknown) =>
      name === "assess_identity_upload"
        ? { data: { blocked: true, risk_score: 90 }, error: null }
        : lookup(name, args)
    );
    expect(await store()).toBe(false);
    expect(putImmutableR2Bytes).not.toHaveBeenCalled();
    serviceRpc.mockImplementation(lookup);
    expect(await store()).toBe(true);
    expect(serviceRpc).toHaveBeenLastCalledWith(
      "complete_frontend_verification_upload",
      expect.objectContaining({ p_risk_score: 10 })
    );
    expect(serviceRpc.mock.lastCall?.[1]).not.toHaveProperty("p_identity");
  });
});
