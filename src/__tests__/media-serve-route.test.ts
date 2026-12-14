import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { mockSend, s3Configs } = vi.hoisted(() => ({
  mockSend: vi.fn(),
  s3Configs: [] as Array<Record<string, unknown>>,
}));

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    send = mockSend;
    constructor(config: Record<string, unknown>) {
      s3Configs.push(config);
    }
  },
  GetObjectCommand: class {
    constructor(public input: Record<string, unknown>) {}
  },
  HeadObjectCommand: class {
    constructor(public input: Record<string, unknown>) {}
  },
}));

const { mockCheckLocalRateLimit } = vi.hoisted(() => ({
  mockCheckLocalRateLimit: vi.fn().mockReturnValue({ limited: false }),
}));

vi.mock("@/lib/utils/rate-limit", () => ({
  checkLocalRateLimit: mockCheckLocalRateLimit,
  checkPublicReadLimit: mockCheckLocalRateLimit,
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

import { FetchHttpHandler } from "@smithy/fetch-http-handler";
import { GET } from "@/app/api/media/serve/[...key]/route";

function createRequest(headers: Record<string, string> = {}, search = "") {
  return {
    headers: new Headers(headers),
    ...(search ? { url: `https://verifymzansi.com/api/media/serve/media/x${search}` } : {}),
  } as unknown as NextRequest;
}

describe("GET /api/media/serve/[...key]", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.clearAllMocks();
    mockSend.mockReset();
    process.env.R2_ACCOUNT_ID = "account";
    process.env.R2_ACCESS_KEY_ID = "access";
    process.env.R2_SECRET_ACCESS_KEY = "secret";
    process.env.R2_PUBLIC_BUCKET = "public-bucket";
    delete process.env.R2_PUBLIC_URL;
    delete process.env.NEXT_PUBLIC_MEDIA_URL;
    delete process.env.PLAYWRIGHT_TEST_MODE;
    delete process.env.FOUNDATION_PROJECT_REF;
    delete process.env.FOUNDATION_SUPABASE_URL;
    delete (process.env as unknown as Record<string, unknown>).PUBLIC_BUCKET;
  });

  it("serves foundation test copy uploads from the local filesystem without hitting S3", async () => {
    // The test copy check runs on the server only.
    vi.stubGlobal("window", undefined);
    process.env.PLAYWRIGHT_TEST_MODE = "1";
    process.env.FOUNDATION_PROJECT_REF = "local-foundation";
    process.env.FOUNDATION_SUPABASE_URL = "http://127.0.0.1:55443";
    // Point the copy's public/e2e-media root at a temp dir with a known file.
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vmz-media-"));
    const mediaDir = path.join(tmpRoot, "public", "e2e-media", "media", "listing", "u1");
    await fs.mkdir(mediaDir, { recursive: true });
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    await fs.writeFile(path.join(mediaDir, "123-photo.png"), pngBytes);
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(tmpRoot);
    try {
      const res = await GET(createRequest(), {
        params: Promise.resolve({ key: ["media", "listing", "u1", "123-photo.png"] }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/png");
      expect(res.headers.get("Content-Length")).toBe(String(pngBytes.length));
      // S3 must never be touched by the test copy.
      expect(mockSend).not.toHaveBeenCalled();
    } finally {
      cwdSpy.mockRestore();
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("returns 404 in the test copy when the local file is missing", async () => {
    // The test copy check runs on the server only.
    vi.stubGlobal("window", undefined);
    process.env.PLAYWRIGHT_TEST_MODE = "1";
    process.env.FOUNDATION_PROJECT_REF = "local-foundation";
    process.env.FOUNDATION_SUPABASE_URL = "http://127.0.0.1:55443";
    const res = await GET(createRequest(), {
      params: Promise.resolve({
        key: ["media", "listing", "u1", `missing-${Date.now()}.png`],
      }),
    });
    expect(res.status).toBe(404);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("rejects invalid storage keys", async () => {
    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["..", "evil.svg"] }),
    });

    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("reads R2 through the fetch-based handler, not the Node http layer", async () => {
    mockSend.mockRejectedValue(Object.assign(new Error("missing"), { name: "NoSuchKey" }));
    await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "1730000-photo.jpg"] }),
    });

    expect(s3Configs.at(-1)?.requestHandler).toBeInstanceOf(FetchHttpHandler);
  });

  it("rejects keys outside the media prefix", async () => {
    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["listings", "old-photo.jpg"] }),
    });

    expect(res.status).toBe(400);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("forces SVG downloads and adds defensive CSP", async () => {
    mockSend.mockResolvedValue({
      ContentType: "image/svg+xml",
      ETag: '"etag-1"',
      Body: {
        transformToWebStream: vi.fn().mockImplementation(
          () =>
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array([60, 115, 118, 103, 62]));
                controller.close();
              },
            })
        ),
      },
    });

    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "1730000-logo.svg"] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
  });

  it("prefers the extension MIME over stored object metadata (S3 path)", async () => {
    // A direct upload could have stored text/html on a .jpg key — serving it
    // inline would be stored XSS, so the extension mapping must win.
    mockSend.mockResolvedValue({
      ContentType: "text/html",
      ETag: '"etag-html"',
      Body: {
        transformToWebStream: vi.fn().mockImplementation(
          () =>
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array([1, 2, 3]));
                controller.close();
              },
            })
        ),
      },
    });

    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "1730000-photo.jpg"] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
  });

  it("prefers the extension MIME over stored object metadata (R2 binding path)", async () => {
    const obj = {
      key: "media/listing/abc/1730000-photo.jpg",
      size: 3,
      etag: '"etag-binding"',
      httpMetadata: { contentType: "text/html" },
      body: new ReadableStream(),
      arrayBuffer: vi.fn().mockResolvedValue(new Uint8Array([1, 2, 3]).buffer),
    };
    vi.stubGlobal("env", {
      PUBLIC_BUCKET: {
        get: vi.fn().mockResolvedValue(obj),
        head: vi.fn().mockResolvedValue(obj),
      },
    });

    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "1730000-photo.jpg"] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
  });

  it("returns partial content for ranged video requests", async () => {
    mockSend
      .mockResolvedValueOnce({
        ContentLength: 1024,
        ContentType: "video/mp4",
        ETag: '"etag-2"',
      })
      .mockResolvedValueOnce({
        Body: {
          transformToWebStream: vi.fn().mockReturnValue(new ReadableStream()),
        },
      });

    const res = await GET(createRequest({ range: "bytes=0-99" }), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "clip.mp4"] }),
    });

    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe("bytes 0-99/1024");
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
  });

  it("streams images without buffering the whole R2 object", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const arrayBuffer = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    vi.stubGlobal("env", {
      PUBLIC_BUCKET: {
        get: async () => ({ size: bytes.length, etag: '"image"', body, arrayBuffer }),
        head: vi.fn(),
      },
    });
    const response = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "photo.jpg"] }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe("3");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("lets the edge and browsers keep a published photo for 7 days", async () => {
    vi.stubGlobal("env", {
      PUBLIC_BUCKET: {
        get: async () => ({
          size: 1,
          etag: '"p"',
          body: new ReadableStream({ start: (c) => c.close() }),
          arrayBuffer: vi.fn(),
        }),
        head: vi.fn(),
      },
    });
    const response = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "photo.jpg"] }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=604800, immutable");
  });

  it("never lets a missing file or a storage failure be kept", async () => {
    vi.stubGlobal("env", { PUBLIC_BUCKET: { get: async () => null, head: vi.fn() } });
    // Outside production a binding miss is retried over the S3 API: missing there too.
    mockSend.mockRejectedValue(Object.assign(new Error("missing"), { name: "NoSuchKey" }));
    const missing = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "gone.jpg"] }),
    });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("Cache-Control")).toBe("private, no-store");

    vi.stubGlobal("env", {
      PUBLIC_BUCKET: {
        get: async () => {
          throw new Error("R2 down");
        },
        head: vi.fn(),
      },
    });
    const failed = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "photo.jpg"] }),
    });
    expect(failed.status).toBe(500);
    expect(failed.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("releases the R2 body on a conditional cache hit", async () => {
    const cancel = vi.fn();
    vi.stubGlobal("env", {
      PUBLIC_BUCKET: {
        get: async () => ({ size: 3, etag: '"image"', body: new ReadableStream({ cancel }) }),
        head: vi.fn(),
      },
    });
    const response = await GET(createRequest({ "if-none-match": '"image"' }), {
      params: Promise.resolve({ key: ["media", "photo.jpg"] }),
    });
    expect(response.status).toBe(304);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(response.headers.get("ETag")).toBe('"image"');
  });

  it("releases the S3 body on a conditional cache hit", async () => {
    const cancel = vi.fn();
    mockSend.mockResolvedValue({
      ETag: '"image"',
      Body: {
        transformToWebStream: () => new ReadableStream({ cancel }),
      },
    });
    const response = await GET(createRequest({ "if-none-match": '"image"' }), {
      params: Promise.resolve({ key: ["media", "photo.jpg"] }),
    });
    expect(response.status).toBe(304);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("serves a live-backend photo without its copy from its own extensionless key", async () => {
    const stem = "media/0f6c2a8e-1b7d-4e0a-9a51-3c2d9e7b1a01";
    const asked: string[] = [];
    mockSend.mockImplementation(async (command: { input: { Key: string } }) => {
      asked.push(command.input.Key);
      if (command.input.Key === stem) {
        return {
          ContentType: "image/jpeg",
          Body: {
            transformToWebStream: () =>
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array([1, 2, 3]));
                  controller.close();
                },
              }),
          },
        };
      }
      throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
    });

    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "0f6c2a8e-1b7d-4e0a-9a51-3c2d9e7b1a01.w800.webp"] }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=86400, s-maxage=86400");
    // Only the copy and the extensionless original are looked up.
    expect(asked).toEqual([`${stem}.w800.webp`, stem]);
    await res.body?.cancel();
  });

  it("looks for no other original when a copy of any other key is missing", async () => {
    const asked: string[] = [];
    mockSend.mockImplementation(async (command: { input: { Key: string } }) => {
      asked.push(command.input.Key);
      throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
    });
    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "photo.w400.webp"] }),
    });
    expect(res.status).toBe(404);
    expect(asked).toEqual(["media/listing/abc/photo.w400.webp"]);
  });

  it("redirects to R2_PUBLIC_URL when credentials are missing", async () => {
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    process.env.R2_PUBLIC_URL = "https://cdn.example.com";

    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "photo.jpg"] }),
    });

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://cdn.example.com/media/listing/abc/photo.jpg");
  });

  it("returns 503 when credentials and fallback origins are missing", async () => {
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    delete process.env.R2_PUBLIC_URL;
    delete process.env.NEXT_PUBLIC_MEDIA_URL;
    delete process.env.R2_ACCOUNT_ID;

    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "photo.jpg"] }),
    });

    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("returns 429 when rate-limited", async () => {
    mockCheckLocalRateLimit.mockReturnValueOnce({ limited: true, retryAfter: 60 });

    const res = await GET(createRequest(), {
      params: Promise.resolve({ key: ["media", "listing", "abc", "photo.jpg"] }),
    });

    expect(res.status).toBe(429);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  describe("?download=<name> (staff social sharing downloads)", () => {
    const photo = () =>
      mockSend.mockResolvedValue({
        ContentType: "image/jpeg",
        ContentLength: 3,
        ETag: '"etag-photo"',
        Body: {
          transformToWebStream: vi.fn().mockReturnValue(new ReadableStream()),
        },
      });
    const key = { key: ["media", "11111111-1111-4111-8111-111111111111"] };

    it("sends a photo as an attachment named after the post, with its type's extension", async () => {
      photo();
      const res = await GET(createRequest({}, "?download=ridges-village-photo-1"), {
        params: Promise.resolve(key),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Disposition")).toBe(
        'attachment; filename="ridges-village-photo-1.jpg"'
      );
      expect(res.headers.get("Content-Type")).toBe("image/jpeg");
      expect(res.headers.get("Content-Security-Policy")).toContain("sandbox");
    });

    it("names part of a video the same way", async () => {
      mockSend
        .mockResolvedValueOnce({ ContentLength: 1024, ContentType: "video/mp4", ETag: '"v"' })
        .mockResolvedValueOnce({
          Body: { transformToWebStream: vi.fn().mockReturnValue(new ReadableStream()) },
        });
      const res = await GET(createRequest({ range: "bytes=0-99" }, "?download=jazz-video-1"), {
        params: Promise.resolve({ key: ["media", "listing", "abc", "clip.mp4"] }),
      });
      expect(res.status).toBe(206);
      expect(res.headers.get("Content-Disposition")).toBe(
        'attachment; filename="jazz-video-1.mp4"'
      );
    });

    it.each([
      ["no name", ""],
      ["an unsafe name", '?download=a"b'],
      ["a path", "?download=../x"],
      ["capitals", "?download=Photo-1"],
      ["a name that is too long", `?download=${"a".repeat(81)}`],
    ])("keeps the inline answer for %s", async (_name, search) => {
      photo();
      const res = await GET(createRequest({}, search), { params: Promise.resolve(key) });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Disposition")).toMatch(/^inline; filename="/);
    });

    it("leaves a refusal alone", async () => {
      const res = await GET(createRequest({}, "?download=photo-1"), {
        params: Promise.resolve({ key: ["other", "x.jpg"] }),
      });
      expect(res.status).toBe(400);
      expect(res.headers.get("Content-Disposition")).toBeNull();
    });
  });

  describe("Cloudflare Workers edge cache (caches.default)", () => {
    it("caches public 200 photo responses on miss and serves subsequent reads from edge cache without hitting S3", async () => {
      const store = new Map<string, Response>();
      const waitUntil = vi.fn();
      const cache = {
        match: vi.fn(async (req: Request) => store.get(req.url)?.clone()),
        put: vi.fn(async (req: Request, res: Response) => {
          store.set(req.url, res);
        }),
      };
      vi.stubGlobal("caches", { default: cache });
      const ctxSym = Symbol.for("__cloudflare-context__");
      const globalRecord = globalThis as Record<PropertyKey, unknown>;
      const prevCtx = globalRecord[ctxSym];
      globalRecord[ctxSym] = { ctx: { waitUntil } };

      try {
        const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
        mockSend.mockResolvedValueOnce({
          ContentType: "image/jpeg",
          ContentLength: bytes.length,
          ETag: '"etag-edge-1"',
          Body: {
            transformToWebStream: () =>
              new ReadableStream({
                start(controller) {
                  controller.enqueue(bytes);
                  controller.close();
                },
              }),
          },
        });

        const params = { params: Promise.resolve({ key: ["media", "edge-photo.jpg"] }) };
        const first = await GET(createRequest(), params);
        expect(first.status).toBe(200);
        expect(first.headers.get("X-Media-Edge-Cache")).toBe("MISS");
        expect(mockSend).toHaveBeenCalledTimes(1);
        expect(cache.put).toHaveBeenCalledTimes(1);
        expect(waitUntil).toHaveBeenCalledTimes(1);
        await first.arrayBuffer();

        // Second request hits the edge cache and never calls S3.
        const second = await GET(createRequest(), params);
        expect(second.status).toBe(200);
        expect(second.headers.get("X-Media-Edge-Cache")).toBe("HIT");
        expect(mockSend).toHaveBeenCalledTimes(1);

        // Conditional If-None-Match on an edge-cached item returns 304 without S3,
        // carries baseline security headers, and cancels the unused cached body stream.
        const cancelCachedBody = vi.fn().mockResolvedValue(undefined);
        cache.match.mockResolvedValueOnce({
          status: 200,
          headers: new Headers({
            ETag: '"etag-edge-1"',
            "Cache-Control": "public, max-age=604800",
          }),
          body: { cancel: cancelCachedBody },
        } as unknown as Response);
        const third = await GET(createRequest({ "if-none-match": '"etag-edge-1"' }), params);
        expect(third.status).toBe(304);
        expect(third.headers.get("X-Media-Edge-Cache")).toBe("HIT");
        expect(third.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(third.headers.get("X-Frame-Options")).toBe("DENY");
        expect(third.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
        expect(third.headers.get("Content-Security-Policy")).toContain("sandbox");
        expect(cancelCachedBody).toHaveBeenCalledTimes(1);
        expect(mockSend).toHaveBeenCalledTimes(1);
      } finally {
        if (prevCtx === undefined) delete globalRecord[ctxSym];
        else globalRecord[ctxSym] = prevCtx;
      }
    });

    it("never caches 404 errors or ?download= attachments in caches.default", async () => {
      const cache = {
        match: vi.fn(async () => undefined),
        put: vi.fn(async () => {}),
      };
      vi.stubGlobal("caches", { default: cache });

      mockSend.mockRejectedValueOnce(Object.assign(new Error("missing"), { name: "NoSuchKey" }));
      const notFound = await GET(createRequest(), {
        params: Promise.resolve({ key: ["media", "missing-edge.jpg"] }),
      });
      expect(notFound.status).toBe(404);
      expect(cache.put).not.toHaveBeenCalled();

      mockSend.mockResolvedValueOnce({
        ContentType: "image/jpeg",
        ContentLength: 3,
        ETag: '"etag-dl"',
        Body: { transformToWebStream: () => new ReadableStream() },
      });
      const download = await GET(createRequest({}, "?download=post-photo-1"), {
        params: Promise.resolve({ key: ["media", "11111111-1111-4111-8111-111111111111"] }),
      });
      expect(download.status).toBe(200);
      expect(cache.match).toHaveBeenCalledTimes(1); // Only the first request checked edge cache.
      expect(cache.put).not.toHaveBeenCalled();
    });
  });
});
