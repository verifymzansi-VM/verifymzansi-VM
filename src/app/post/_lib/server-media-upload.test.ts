import { beforeEach, expect, it, vi } from "vitest";
import { uploadMediaViaServer } from "./server-media-upload";
import { MAX_VIDEO_UPLOAD_BYTES, mediaUploadTimeoutMs } from "@/lib/media/upload-policy";
const fetchRetry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/utils/fetch-retry", () => ({ fetchWithRetry: fetchRetry }));
vi.mock("@/lib/utils/csrf", () => ({
  withCsrfHeaders: (headers?: HeadersInit) => new Headers(headers),
}));
beforeEach(() => {
  fetchRetry.mockReset();
  fetchRetry.mockResolvedValue({
    ok: true,
    json: async () => ({ urls: ["https://media.example.com/video.mp4"] }),
  });
});
it.each(["listing", "business_cover", "promotion"] as const)(
  "allows a maximum-size video on a slow connection in %s",
  async (area) => {
    const file = new File(["video"], "clip.mp4", { type: "video/mp4" });
    Object.defineProperty(file, "size", { value: MAX_VIDEO_UPLOAD_BYTES });
    await uploadMediaViaServer({ files: [file], area, fallbackMessage: "failed" });
    const timeout = fetchRetry.mock.calls[0][3];
    expect(timeout).toBe(mediaUploadTimeoutMs(MAX_VIDEO_UPLOAD_BYTES));
    expect(timeout).toBeGreaterThan((MAX_VIDEO_UPLOAD_BYTES / 62_500) * 1000);
    expect(timeout).toBeLessThanOrEqual(15 * 60_000);
  }
);
it("allows slow image uploads enough time to transfer", async () => {
  await uploadMediaViaServer({
    files: [new File(["image"], "photo.jpg", { type: "image/jpeg" })],
    area: "listing",
    fallbackMessage: "failed",
  });
  expect(fetchRetry.mock.calls[0][3]).toBeGreaterThanOrEqual(120_000);
});

it("budgets the timeout for the complete photo batch", async () => {
  const files = Array.from({ length: 5 }, (_, i) => {
    const file = new File(["photo"], `photo-${i}.jpg`, { type: "image/jpeg" });
    Object.defineProperty(file, "size", { value: 5 * 1024 * 1024 });
    return file;
  });
  fetchRetry.mockResolvedValue({
    ok: true,
    json: async () => ({ urls: files.map((f) => `https://media.example.com/${f.name}`) }),
  });
  await uploadMediaViaServer({ files, area: "listing", fallbackMessage: "failed" });
  expect(fetchRetry.mock.calls[0][3]).toBeGreaterThan(((25 * 1024 * 1024) / 62_500) * 1000);
});

it.each([
  { urls: ["https://media.example.com/photo.jpg"], errors: ["second photo rejected"] },
  { urls: ["https://media.example.com/photo.jpg"] },
  { urls: [] },
])("rejects partial or empty upload responses: %j", async (payload) => {
  fetchRetry.mockResolvedValue({ ok: true, json: async () => payload });
  await expect(
    uploadMediaViaServer({
      files: [new File(["a"], "a.jpg"), new File(["b"], "b.jpg")],
      area: "listing",
      fallbackMessage: "Some images failed",
    })
  ).rejects.toThrow("Some images failed");
});

it("sends a single video as the whole body, with how it was made in headers", async () => {
  const video = new File(["video"], "clip.mp4", { type: "video/mp4" });
  await uploadMediaViaServer({
    files: [video],
    area: "listing",
    fallbackMessage: "failed",
    videoReport: { source: "converted", encoder: "webcodecs", originalBytes: 9_000_000 },
  });
  await uploadMediaViaServer({ files: [video], area: "listing", fallbackMessage: "failed" });
  const [first, second] = fetchRetry.mock.calls.map(([, init]) => init as RequestInit);
  expect(first!.body).toBe(video);
  const headers = first!.headers as Headers;
  expect(headers.get("content-type")).toBe("video/mp4");
  expect(headers.get("x-video-source")).toBe("converted");
  expect(headers.get("x-video-encoder")).toBe("webcodecs");
  expect(headers.get("x-video-original-bytes")).toBe("9000000");
  expect(second!.body).toBe(video);
  expect((second!.headers as Headers).get("x-video-source")).toBeNull();
});

it("sends photos as a form", async () => {
  fetchRetry.mockResolvedValue({
    ok: true,
    json: async () => ({ urls: ["https://media.example.com/a.jpg"] }),
  });
  await uploadMediaViaServer({
    files: [new File(["a"], "a.jpg", { type: "image/jpeg" })],
    area: "listing",
    fallbackMessage: "failed",
  });
  const body = (fetchRetry.mock.calls[0]![1] as RequestInit).body as FormData;
  expect(body.getAll("files")).toHaveLength(1);
});

it("shows the server's reason when it cannot store a video as it is", async () => {
  const reason =
    "This video can't be stored as it is. Refresh the page and choose it again, or export it as MP4 (H.264, up to 1080p).";
  fetchRetry.mockResolvedValue({
    ok: false,
    status: 400,
    headers: new Headers(),
    json: async () => ({ success: false, urls: [], objects: [], errors: [reason] }),
  });
  await expect(
    uploadMediaViaServer({
      files: [new File(["video"], "clip.mp4", { type: "video/mp4" })],
      area: "listing",
      fallbackMessage: "Video upload failed.",
      preferPayloadError: true,
    })
  ).rejects.toThrow(reason);
});

it("uses raw-body upload for parameterized mobile video MIME types and retries busy 503 responses", async () => {
  vi.useFakeTimers();
  try {
    const video = new File(["video"], "clip.mp4", {
      type: 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
    });
    fetchRetry
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: new Headers({ "retry-after": "1" }),
        json: async () => ({ error: "Upload server is busy." }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ urls: ["https://media.example.com/retried.mp4"] }),
      });

    const uploadPromise = uploadMediaViaServer({
      files: [video],
      area: "listing",
      fallbackMessage: "failed",
    });
    await vi.advanceTimersByTimeAsync(1_100);
    const urls = await uploadPromise;

    expect(urls).toEqual(["https://media.example.com/retried.mp4"]);
    expect(fetchRetry).toHaveBeenCalledTimes(2);
    const init = fetchRetry.mock.calls[0]![1] as RequestInit;
    expect(init.body).toBe(video);
    expect((init.headers as Headers).get("content-type")).toBe("video/mp4");
  } finally {
    vi.useRealTimers();
  }
});

it("prefers actionable 4xx server messages while keeping field fallbacks on 5xx and 207 in client-error mode", async () => {
  fetchRetry.mockResolvedValueOnce({
    ok: false,
    status: 413,
    headers: new Headers(),
    json: async () => ({ error: "File exceeds the 10 MB photo limit." }),
  });
  await expect(
    uploadMediaViaServer({
      files: [new File(["img"], "huge.jpg", { type: "image/jpeg" })],
      area: "business_logo",
      fallbackMessage: "Business logo upload failed. Retry the selected image.",
      preferPayloadError: "client-error",
    })
  ).rejects.toThrow("File exceeds the 10 MB photo limit.");

  fetchRetry.mockResolvedValueOnce({
    ok: false,
    status: 500,
    headers: new Headers(),
    json: async () => ({ error: "Failed to upload media" }),
  });
  await expect(
    uploadMediaViaServer({
      files: [new File(["img"], "logo.jpg", { type: "image/jpeg" })],
      area: "business_logo",
      fallbackMessage: "Business logo upload failed. Retry the selected image.",
      preferPayloadError: "client-error",
    })
  ).rejects.toThrow("Business logo upload failed. Retry the selected image.");

  fetchRetry.mockResolvedValueOnce({
    ok: true,
    status: 207,
    headers: new Headers(),
    json: async () => ({
      urls: ["https://media.example.com/1.jpg"],
      errors: ['"2.jpg": upload failed'],
    }),
  });
  await expect(
    uploadMediaViaServer({
      files: [
        new File(["1"], "1.jpg", { type: "image/jpeg" }),
        new File(["2"], "2.jpg", { type: "image/jpeg" }),
      ],
      area: "business_gallery",
      fallbackMessage: "One or more profile photos failed to upload. Retry the selected files.",
      preferPayloadError: "client-error",
    })
  ).rejects.toThrow("One or more profile photos failed to upload. Retry the selected files.");
});
