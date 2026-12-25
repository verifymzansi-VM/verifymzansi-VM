/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { resetIsolateVideoUploadBudgetForTests, uploadFoundationMediaRequest } from "./foundation";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import { FoundationMediaError, uploadFoundationMedia } from "@/lib/foundation/media-upload";
import { VIDEO_RULE_MESSAGE } from "@/lib/media/video-rule";
import { checkRateLimit } from "@/lib/utils/rate-limit";
import {
  readBoundedRequestBytes,
  readBoundedRequestFormData,
  RequestBodyTooLargeError,
} from "@/lib/utils/request-body";
import type * as RequestBody from "@/lib/utils/request-body";

vi.mock("@/lib/foundation/runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({}),
}));
vi.mock("@/lib/foundation/request-route", () => ({ createFoundationRouteContext: vi.fn() }));
vi.mock("@/lib/foundation/service-api", () => ({ createFoundationServiceApi: () => service }));
vi.mock("@/lib/foundation/media-upload", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  uploadFoundationMedia: vi.fn(),
}));
vi.mock("@/lib/utils/rate-limit", () => ({
  checkRateLimit: vi.fn(),
  getClientRateLimitIdentity: () => ({ key: "fixture-ip" }),
}));
vi.mock("@/lib/utils/request-body", async (original) => ({
  ...(await original<typeof RequestBody>()),
  readBoundedRequestBytes: vi.fn(),
  readBoundedRequestFormData: vi.fn(),
}));

const { actualReadBytes, actualReadForm } = await vi.hoisted(async () => {
  const actual = await vi.importActual<typeof RequestBody>("@/lib/utils/request-body");
  return {
    actualReadBytes: actual.readBoundedRequestBytes,
    actualReadForm: actual.readBoundedRequestFormData,
  };
});
const api = { marker: "caller" };
const service = { marker: "service" };
const authenticateCaller = vi.fn();
const csrf = "c".repeat(64);
const object = (n: number) => ({
  object_id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  url: `https://media.verifymzansi.com/media/${n}`,
  kind: "image" as const,
  width: 1,
  height: 1,
});
const file = (name: string, size = 10) =>
  new File([new Uint8Array(size)], name, { type: "image/png" });
const headers = {
  origin: "https://verifymzansi.com",
  cookie: `vm_csrf=${csrf}`,
  "x-csrf-token": csrf,
};
/** A video sent as the whole body, as the posting forms send it. */
function videoRequest(bytes: Uint8Array, extra: Record<string, string> = {}) {
  return new NextRequest("https://verifymzansi.com/api/media/upload", {
    method: "POST",
    body: new Blob([bytes.slice()]),
    headers: {
      ...headers,
      "content-type": "video/mp4",
      "content-length": String(bytes.length),
      ...extra,
    },
  });
}
function request(files: File[], { csrfValid = true } = {}) {
  const form = new FormData();
  for (const item of files) form.append("files", item);
  return new NextRequest("https://verifymzansi.com/api/media/upload", {
    method: "POST",
    body: form,
    headers: {
      origin: "https://verifymzansi.com",
      cookie: `vm_csrf=${csrf}`,
      ...(csrfValid ? { "x-csrf-token": csrf } : {}),
    },
  });
}
const json = async (response: NextResponse) => ({
  status: response.status,
  body: await response.json(),
  cache: response.headers.get("cache-control"),
});

beforeEach(() => {
  vi.resetAllMocks();
  resetIsolateVideoUploadBudgetForTests();
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://verifymzansi.com");
  vi.mocked(readBoundedRequestBytes).mockImplementation(actualReadBytes);
  vi.mocked(readBoundedRequestFormData).mockImplementation(actualReadForm);
  vi.mocked(checkRateLimit).mockResolvedValue({ limited: false });
  authenticateCaller.mockResolvedValue({ accountId: object(0).object_id, api });
  vi.mocked(createFoundationRouteContext).mockReturnValue({
    authenticateCaller,
    respond: async (response: NextResponse) => {
      response.headers.set("cache-control", "private, no-store");
      return response;
    },
  } as unknown as ReturnType<typeof createFoundationRouteContext>);
  let n = 0;
  vi.mocked(uploadFoundationMedia).mockImplementation(async () => object(++n));
});
afterEach(() => vi.unstubAllEnvs());

describe("uploadFoundationMediaRequest", () => {
  it("uploads each file through the caller's media journal", async () => {
    const response = await uploadFoundationMediaRequest(request([file("a.png"), file("b.png")]));
    expect(await json(response)).toEqual({
      status: 200,
      body: {
        success: true,
        urls: [object(1).url, object(2).url],
        objects: [object(1), object(2)],
      },
      cache: "private, no-store",
    });
    expect(vi.mocked(uploadFoundationMedia).mock.calls.map((call) => call.slice(0, 2))).toEqual([
      [api, service],
      [api, service],
    ]);
    expect(
      vi.mocked(uploadFoundationMedia).mock.calls.map((call) => (call[2] as File).name)
    ).toEqual(["a.png", "b.png"]);
    expect(checkRateLimit).toHaveBeenCalledWith({
      key: "fixture-ip",
      action: "media:upload:address",
      degradedMode: "block",
    });
    // The request once per account, then each photo.
    expect(
      vi
        .mocked(checkRateLimit)
        .mock.calls.slice(1)
        .map(([options]) => options)
    ).toEqual(
      ["media:upload", "media:photo", "media:photo"].map((action) => ({
        key: object(0).object_id,
        action,
        degradedMode: "block",
      }))
    );
    expect(vi.mocked(readBoundedRequestFormData).mock.calls[0]![1]).toBe(
      50 * 1024 * 1024 + 1024 * 1024
    );
  });

  it("refuses a request without the CSRF token before anything else runs", async () => {
    const response = await uploadFoundationMediaRequest(
      request([file("a.png")], { csrfValid: false })
    );
    expect(response.status).toBe(403);
    expect(createFoundationRouteContext).not.toHaveBeenCalled();
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it("is unavailable, not cached, when the foundation connection cannot be built", async () => {
    vi.mocked(createFoundationRouteContext).mockImplementationOnce(() => {
      throw new Error("missing configuration");
    });
    const response = await uploadFoundationMediaRequest(request([file("a.png")]));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("cdn-cache-control")).toBe("no-store");
  });

  it.each([
    [{ limited: true }, 429],
    [{ limited: true, degraded: true }, 503],
  ])("refuses when upload protection says %o", async (limit, status) => {
    vi.mocked(checkRateLimit).mockResolvedValueOnce(limit);
    const response = await uploadFoundationMediaRequest(request([file("a.png")]));
    expect(response.status).toBe(status);
    expect(authenticateCaller).not.toHaveBeenCalled();
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it.each([
    [401, "Sign in to upload media"],
    [503, "Media upload could not be completed"],
  ] as const)("returns %i when the session check fails that way", async (status, error) => {
    authenticateCaller.mockRejectedValueOnce(new FoundationSessionError(status));
    const response = await uploadFoundationMediaRequest(request([file("a.png")]));
    expect(await json(response)).toEqual({ status, body: { error }, cache: "private, no-store" });
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it.each([
    [{ limited: true }, 429, /today's limit for photo uploads/],
    [{ limited: true, degraded: true }, 503, /not available right now/],
  ])("processes no photo once the daily photo count says %o", async (limit, status, message) => {
    vi.mocked(checkRateLimit).mockImplementation(async ({ action }) =>
      action === "media:photo" ? limit : { limited: false }
    );
    const response = await uploadFoundationMediaRequest(request([file("a.png"), file("b.png")]));
    const answer = await json(response);
    expect(answer.status).toBe(status);
    expect(answer.body.errors).toEqual([expect.stringMatching(message)]);
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it("keeps the photos stored before the daily count ran out", async () => {
    let photos = 0;
    vi.mocked(checkRateLimit).mockImplementation(async ({ action }) => ({
      limited: action === "media:photo" && ++photos > 1,
    }));
    const response = await uploadFoundationMediaRequest(
      request([file("a.png"), file("b.png"), file("c.png")])
    );
    const answer = await json(response);
    expect(answer.status).toBe(207);
    expect(answer.body).toMatchObject({ success: false, objects: [object(1)] });
    expect(answer.body.errors).toHaveLength(1);
  });

  it("returns 413 for a body over the bound", async () => {
    vi.mocked(readBoundedRequestFormData).mockRejectedValueOnce(new RequestBodyTooLargeError());
    const response = await uploadFoundationMediaRequest(request([file("a.png")]));
    expect(response.status).toBe(413);
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it.each([
    ["no files", []],
    ["only empty files", [file("empty.png", 0)]],
    ["eleven files", Array.from({ length: 11 }, (_, n) => file(`${n}.png`))],
  ])("refuses %s", async (_label, files) => {
    const response = await uploadFoundationMediaRequest(request(files));
    expect(await json(response)).toMatchObject({
      status: 400,
      body: { error: "Choose one to ten media files" },
    });
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it("skips empty files and uploads the rest", async () => {
    await uploadFoundationMediaRequest(request([file("empty.png", 0), file("a.png")]));
    expect(
      vi.mocked(uploadFoundationMedia).mock.calls.map((call) => (call[2] as File).name)
    ).toEqual(["a.png"]);
  });

  it("reports a partial upload as 207 with the stored files and a neutral error", async () => {
    vi.mocked(uploadFoundationMedia)
      .mockResolvedValueOnce(object(1))
      .mockRejectedValueOnce(new FoundationMediaError(429));
    const response = await uploadFoundationMediaRequest(request([file("a.png"), file("b.png")]));
    expect(await json(response)).toEqual({
      status: 207,
      body: {
        success: false,
        urls: [object(1).url],
        objects: [object(1)],
        errors: ["A file could not be uploaded. Check the format and storage allowance."],
      },
      cache: "private, no-store",
    });
  });

  it("tells the member when photo uploads are paused for the month", async () => {
    vi.mocked(uploadFoundationMedia).mockRejectedValue(
      new FoundationMediaError(503, "images_allowance_exhausted")
    );
    const response = await uploadFoundationMediaRequest(request([file("a.png")]));
    expect(await json(response)).toMatchObject({
      status: 503,
      body: {
        success: false,
        errors: ["Photo uploads are paused for now. Please try again later."],
      },
    });
  });

  it("tells the seller the video's real length when it is over the limit (M4.4)", async () => {
    vi.mocked(uploadFoundationMedia).mockRejectedValue(
      new FoundationMediaError(
        400,
        "video_length",
        "Your video is 2 min 40 s; the limit is 2 minutes"
      )
    );
    const response = await uploadFoundationMediaRequest(request([file("a.mp4")]));
    expect(await json(response)).toMatchObject({
      status: 400,
      body: { success: false, errors: ["Your video is 2 min 40 s; the limit is 2 minutes"] },
    });
  });

  it("tells the member when the server cannot store a video as it is (keep rule)", async () => {
    vi.mocked(uploadFoundationMedia).mockRejectedValue(
      new FoundationMediaError(400, "video_format", VIDEO_RULE_MESSAGE)
    );
    const response = await uploadFoundationMediaRequest(request([file("a.mp4")]));
    expect(await json(response)).toMatchObject({
      status: 400,
      body: { success: false, errors: [VIDEO_RULE_MESSAGE] },
    });
  });

  it("reads a video sent as the body once, with the form's report from its headers", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    vi.mocked(uploadFoundationMedia).mockResolvedValue({ ...object(1), kind: "video" });
    const response = await uploadFoundationMediaRequest(
      videoRequest(bytes, {
        "x-video-source": "converted",
        "x-video-encoder": "webcodecs",
        "x-video-original-bytes": "2200000",
      })
    );
    expect(response.status).toBe(200);
    expect(readBoundedRequestFormData).not.toHaveBeenCalled();
    const call = vi.mocked(uploadFoundationMedia).mock.calls[0]!;
    expect(call[2]).toEqual({ type: "video/mp4", size: 4, bytes });
    expect(call[5]).toEqual({ source: "converted", encoder: "webcodecs", originalBytes: 2200000 });
  });

  it("ignores an unknown report and reads a video body sent without its length", async () => {
    await uploadFoundationMediaRequest(
      videoRequest(new Uint8Array([1]), { "x-video-source": "uploaded" })
    );
    expect(vi.mocked(uploadFoundationMedia).mock.calls[0]![5]).toBeUndefined();
    const unsized = new NextRequest("https://verifymzansi.com/api/media/upload", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1]));
          controller.close();
        },
      }),
      headers: { ...headers, "content-type": "video/mp4" },
      duplex: "half",
    } as ConstructorParameters<typeof NextRequest>[1]);
    expect((await uploadFoundationMediaRequest(unsized)).status).toBe(200);
    expect(vi.mocked(uploadFoundationMedia).mock.calls[1]![2]).toEqual({
      type: "video/mp4",
      size: 1,
      bytes: new Uint8Array([1]),
    });
  });

  it("refuses a video body that is longer than it said", async () => {
    const response = await uploadFoundationMediaRequest(
      videoRequest(new Uint8Array([1, 2, 3]), { "content-length": "2" })
    );
    expect(response.status).toBe(413);
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it("refuses a video body over 50 MB before reading it", async () => {
    const response = await uploadFoundationMediaRequest(
      videoRequest(new Uint8Array(1), { "content-length": String(50 * 1024 * 1024 + 1) })
    );
    expect(response.status).toBe(413);
    expect(uploadFoundationMedia).not.toHaveBeenCalled();
  });

  it.each([
    [new FoundationMediaError(400), 400],
    [new FoundationMediaError(403), 403],
    [new FoundationMediaError(409), 409],
    [new FoundationMediaError(429), 429],
    [new Error("storage down"), 503],
  ])("returns the failure status when every file fails with %o", async (error, status) => {
    vi.mocked(uploadFoundationMedia).mockRejectedValue(error);
    const response = await uploadFoundationMediaRequest(request([file("a.png")]));
    expect(await json(response)).toMatchObject({
      status,
      body: { success: false, urls: [], objects: [] },
    });
  });

  it("accepts parameterized mobile video Content-Type on the raw-body fast path", async () => {
    const response = await uploadFoundationMediaRequest(
      videoRequest(new Uint8Array([1, 2, 3]), {
        "content-type": 'video/mp4; codecs="avc1.42E01E"',
      })
    );
    expect(response.status).toBe(200);
    expect(readBoundedRequestFormData).not.toHaveBeenCalled();
    expect(vi.mocked(uploadFoundationMedia).mock.calls[0]![2]).toEqual({
      type: "video/mp4",
      size: 3,
      bytes: new Uint8Array([1, 2, 3]),
    });
  });

  it("sheds excess concurrent large video uploads with 503 Retry-After to prevent isolate OOM", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    vi.mocked(readBoundedRequestBytes).mockResolvedValueOnce(new Uint8Array([1]));
    vi.mocked(uploadFoundationMedia).mockImplementationOnce(async () => {
      await firstGate;
      return object(1);
    });

    const first = uploadFoundationMediaRequest(
      new NextRequest("https://verifymzansi.com/api/media/upload", {
        method: "POST",
        body: new Blob([new Uint8Array([1])]),
        headers: {
          ...headers,
          "content-type": "video/mp4",
          // Simulate a 45 MB upload reserved in-flight on this isolate.
          "content-length": String(45 * 1024 * 1024),
        },
      })
    );
    // Allow first request to reach uploadFoundationMedia and reserve its isolate budget.
    await vi.waitFor(() => expect(uploadFoundationMedia).toHaveBeenCalledTimes(1));

    const second = await uploadFoundationMediaRequest(
      new NextRequest("https://verifymzansi.com/api/media/upload", {
        method: "POST",
        body: new Blob([new Uint8Array([2])]),
        headers: {
          ...headers,
          "content-type": "video/mp4",
          "content-length": String(45 * 1024 * 1024),
        },
      })
    );
    expect(second.status).toBe(503);
    expect(second.headers.get("retry-after")).toBe("2");

    releaseFirst();
    await first;

    // Once the first upload completes, the isolate budget is released cleanly.
    const third = await uploadFoundationMediaRequest(videoRequest(new Uint8Array([3])));
    expect(third.status).toBe(200);
  });

  it("sheds concurrent large multipart uploads over 10 MB when isolate budget is full", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    vi.mocked(readBoundedRequestBytes).mockResolvedValueOnce(new Uint8Array([1]));
    vi.mocked(uploadFoundationMedia).mockImplementationOnce(async () => {
      await firstGate;
      return object(1);
    });

    const first = uploadFoundationMediaRequest(
      new NextRequest("https://verifymzansi.com/api/media/upload", {
        method: "POST",
        body: new Blob([new Uint8Array([1])]),
        headers: {
          ...headers,
          "content-type": "video/mp4",
          "content-length": String(45 * 1024 * 1024),
        },
      })
    );
    await vi.waitFor(() => expect(uploadFoundationMedia).toHaveBeenCalledTimes(1));

    const form = new FormData();
    form.append("files", file("clip.mp4"));
    const second = await uploadFoundationMediaRequest(
      new NextRequest("https://verifymzansi.com/api/media/upload", {
        method: "POST",
        body: form,
        headers: {
          ...headers,
          "content-length": String(35 * 1024 * 1024),
        },
      })
    );
    expect(second.status).toBe(503);
    expect(second.headers.get("retry-after")).toBe("2");

    releaseFirst();
    await first;
  });
});
