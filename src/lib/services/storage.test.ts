import { describe, it, expect, vi, beforeEach } from "vitest";

// Use vi.hoisted so mock references are available when vi.mock factories run
const { mockSend, mockS3ClientConfigs, mockSendClientConfigs } = vi.hoisted(() => ({
  mockSend: vi.fn().mockResolvedValue({}),
  mockS3ClientConfigs: [] as unknown[],
  /** The constructor config of the client behind each send, in call order. */
  mockSendClientConfigs: [] as unknown[],
}));

vi.mock("@aws-sdk/client-s3", () => {
  class MockS3Client {
    send: typeof mockSend;
    constructor(config?: unknown) {
      mockS3ClientConfigs.push(config);
      this.send = ((...args: unknown[]) => {
        mockSendClientConfigs.push(config);
        return mockSend(...args);
      }) as typeof mockSend;
    }
  }
  return {
    S3Client: MockS3Client,
    CopyObjectCommand: class {
      constructor(public params: unknown) {}
    },
    PutObjectCommand: class {
      constructor(public params: unknown) {}
    },
    DeleteObjectCommand: class {
      constructor(public params: unknown) {}
    },
    DeleteObjectsCommand: class {
      readonly batch = true;
      constructor(public params: unknown) {}
    },
    GetObjectCommand: class {
      constructor(public params: unknown) {}
    },
    HeadObjectCommand: class {
      constructor(public params: unknown) {}
    },
  };
});

import {
  uploadToR2,
  copyR2Object,
  deleteFromR2,
  deleteManyFromR2,
  hasR2WriteAccess,
  getR2ObjectSize,
  getR2ObjectBytes,
  putImmutableR2Bytes,
  putR2Bytes,
} from "./storage";

describe("storage service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSend.mockResolvedValue({});
    process.env.R2_ACCOUNT_ID = "test-account";
    process.env.R2_ACCESS_KEY_ID = "test-key";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret";
    process.env.R2_PUBLIC_URL = "https://cdn.verifymzansi.com";
    process.env.R2_PRIVATE_BUCKET = "verifymzansi-private";
    process.env.R2_PUBLIC_BUCKET = "verifymzansi-public";
    delete (globalThis as Record<string, unknown>).env;
    delete (globalThis as Record<string, unknown>).__env__;
  });

  describe("private storage policy", () => {
    const key = "evidence/case/document";
    const bytes = Buffer.from("ciphertext");
    const metadata = { contentType: "application/octet-stream", cacheControl: "public" };
    const upload = (bucket: string) =>
      uploadToR2({
        bucket,
        key,
        file: new Blob(["ciphertext"]),
        contentType: metadata.contentType,
      });

    it("refuses evidence writes and copies to public storage before any I/O", async () => {
      const media = "verifymzansi-public";
      await expect(upload(media)).rejects.toThrow("Evidence requires private storage");
      await expect(putImmutableR2Bytes(media, key, bytes)).rejects.toThrow("Evidence");
      await expect(putR2Bytes(media, "%65vidence/case/document", bytes, metadata)).rejects.toThrow(
        "Evidence"
      );
      await expect(copyR2Object("verifymzansi-private", media, key, metadata)).rejects.toThrow(
        "Evidence"
      );
      expect(mockSend).not.toHaveBeenCalled();
    });

    it("fails closed for unknown or shared destinations", async () => {
      await expect(upload("unknown")).rejects.toThrow("bucket configuration");
      process.env.R2_PRIVATE_BUCKET = "verifymzansi-public";
      await expect(upload("verifymzansi-public")).rejects.toThrow("bucket configuration");
      expect(mockSend).not.toHaveBeenCalled();
    });

    it("returns no media URL and overrides cache hints for private S3 writes", async () => {
      const bucket = "verifymzansi-private";
      expect(await upload(bucket)).toEqual({ key, url: "" });
      await putImmutableR2Bytes(bucket, key, bytes, metadata);
      await putR2Bytes(bucket, "media/held", bytes, metadata);
      await copyR2Object("verifymzansi-public", bucket, "media/held", metadata);
      expect(mockSend).toHaveBeenCalledTimes(4);
      for (const [command] of mockSend.mock.calls)
        expect(command.params).toMatchObject({ Bucket: bucket, CacheControl: "private, no-store" });
    });
  });

  describe("immutable evidence writes", () => {
    it("supports ordinary encrypted uploads with a native binding and no S3 credentials", async () => {
      const put = vi.fn().mockResolvedValue({ etag: "fixture" });
      (globalThis as Record<string, unknown>).__env__ = {
        PRIVATE_BUCKET: { put, get: vi.fn(), head: vi.fn(), delete: vi.fn() },
      };
      const result = await uploadToR2({
        bucket: "verifymzansi-private",
        key: "evidence/fixture/object",
        file: new Blob(["encrypted"]),
        contentType: "application/octet-stream",
      });
      expect(result.key).toBe("evidence/fixture/object");
      expect(result.url).toBe("");
      expect(put).toHaveBeenCalledWith("evidence/fixture/object", expect.any(Uint8Array), {
        httpMetadata: {
          contentType: "application/octet-stream",
          cacheControl: "private, no-store",
        },
      });
      expect(mockSend).not.toHaveBeenCalled();
    });
    it("uses the native conditional write and returns its winning ciphertext", async () => {
      const put = vi.fn().mockResolvedValue({ etag: "fixture" });
      (globalThis as Record<string, unknown>).__env__ = {
        PRIVATE_BUCKET: { put, get: vi.fn(), head: vi.fn(), delete: vi.fn() },
      };
      const bytes = Buffer.from("first ciphertext");
      expect(
        await putImmutableR2Bytes("verifymzansi-private", "evidence/fixture/object", bytes)
      ).toEqual(bytes);
      expect(put).toHaveBeenCalledWith(
        "evidence/fixture/object",
        expect.any(Uint8Array),
        expect.objectContaining({
          onlyIf: { etagDoesNotMatch: "*" },
          httpMetadata: {
            contentType: "application/octet-stream",
            cacheControl: "private, no-store",
          },
        })
      );
      expect(mockSend).not.toHaveBeenCalled();
    });
    it("reads the existing winner on a conditional conflict without overwriting it", async () => {
      const old = Buffer.from("winning ciphertext");
      const put = vi.fn().mockResolvedValue(null),
        get = vi.fn().mockResolvedValue({ arrayBuffer: async () => new Uint8Array(old).buffer });
      (globalThis as Record<string, unknown>).__env__ = {
        PRIVATE_BUCKET: { put, get, head: vi.fn(), delete: vi.fn() },
      };
      expect(
        await putImmutableR2Bytes(
          "verifymzansi-private",
          "evidence/fixture/object",
          Buffer.from("loser")
        )
      ).toEqual(old);
      expect(put).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith("evidence/fixture/object");
    });
    it("verifies an existing winner via streaming SHA-256 without buffering when expectedSha256 is supplied", async () => {
      const { createHash } = await import("node:crypto");
      const bytes = Buffer.from("large-video-payload-chunk-1-chunk-2");
      const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
      const arrayBuffer = vi.fn();
      const put = vi.fn().mockResolvedValue(null);
      const get = vi.fn().mockImplementation(async () => ({
        size: bytes.byteLength,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(bytes.subarray(0, 10)));
            controller.enqueue(new Uint8Array(bytes.subarray(10)));
            controller.close();
          },
        }),
        arrayBuffer,
      }));
      (globalThis as Record<string, unknown>).__env__ = {
        PUBLIC_BUCKET: { put, get, head: vi.fn(), delete: vi.fn() },
      };

      const actual = await putImmutableR2Bytes(
        "verifymzansi-public",
        "media/fixture/video.mp4",
        bytes,
        { contentType: "video/mp4", expectedSha256 }
      );
      expect(actual).not.toBe(bytes);
      expect(actual.buffer).toBe(bytes.buffer);
      expect(actual.equals(bytes)).toBe(true);
      expect(arrayBuffer).not.toHaveBeenCalled();

      // Different digest returns an empty buffer without throwing.
      const mismatch = await putImmutableR2Bytes(
        "verifymzansi-public",
        "media/fixture/video.mp4",
        bytes,
        { contentType: "video/mp4", expectedSha256: "0".repeat(64) }
      );
      expect(mismatch.byteLength).toBe(0);
    });
  });

  describe("uploadToR2", () => {
    it("uploads file and returns URL with public URL", async () => {
      const file = new Blob(["file content"], { type: "image/jpeg" });
      const result = await uploadToR2({
        bucket: "verifymzansi-public",
        key: "listings/s1/photo.jpg",
        file,
        contentType: "image/jpeg",
      });

      expect(mockSend).toHaveBeenCalled();
      expect(result.url).toBe("https://cdn.verifymzansi.com/listings/s1/photo.jpg");
      expect(result.key).toBe("listings/s1/photo.jpg");
    });

    it("falls back to bucket URL when R2_PUBLIC_URL not set", async () => {
      delete process.env.R2_PUBLIC_URL;
      process.env.R2_PUBLIC_BUCKET = "my-bucket";
      const file = new Blob(["data"]);
      const result = await uploadToR2({
        bucket: "my-bucket",
        key: "test.jpg",
        file,
        contentType: "image/jpeg",
      });

      expect(result.url).toContain("my-bucket");
      expect(result.url).toContain("test.jpg");
    });
  });

  describe("deleteFromR2", () => {
    it("sends DeleteObjectCommand", async () => {
      await deleteFromR2("my-bucket", "some/key.jpg");
      expect(mockSend).toHaveBeenCalled();
    });

    it("single-attempt deletes use a client without SDK retries; ordinary deletes keep them", async () => {
      process.env.R2_ACCOUNT_ID = "attempts-account";
      mockSendClientConfigs.length = 0;
      await deleteFromR2("my-bucket", "some/key.jpg");
      await deleteFromR2("my-bucket", "some/key.jpg", { attempts: "single-attempt" });
      await deleteFromR2("my-bucket", "some/key.jpg", { attempts: "single-attempt" });
      expect(mockSendClientConfigs).toHaveLength(3);
      expect(mockSendClientConfigs[0]).not.toHaveProperty("maxAttempts");
      expect(mockSendClientConfigs[1]).toMatchObject({
        maxAttempts: 1,
        requestChecksumCalculation: "WHEN_REQUIRED",
      });
      // Both clients are cached: no new client for the repeated call.
      expect(mockSendClientConfigs[2]).toBe(mockSendClientConfigs[1]);
    });

    it("single-attempt deletes honour the caller's signal and report busy storage", async () => {
      const caller = new AbortController();
      const slowDown = () => Object.assign(new Error("slow"), { name: "SlowDown", $metadata: {} });
      let signalled = false;
      mockSend.mockImplementationOnce(async (_command, options) => {
        caller.abort();
        signalled = options.abortSignal.aborted;
        throw slowDown();
      });
      await expect(
        deleteFromR2("my-bucket", "some/key.jpg", {
          attempts: "single-attempt",
          signal: caller.signal,
        })
      ).rejects.toMatchObject({ retryLater: true, name: "StorageRetryLaterError" });
      expect(signalled).toBe(true);
      // Ordinary deletes keep the original error.
      mockSend.mockRejectedValueOnce(slowDown());
      await expect(deleteFromR2("my-bucket", "some/key.jpg")).rejects.toMatchObject({
        name: "SlowDown",
      });
    });
  });

  describe("deleteManyFromR2", () => {
    const keys = ["media/a", "media/a.w400.webp", "media/a.w800.webp"];
    const allDeleted = { Deleted: keys.map((Key) => ({ Key })) };

    it("deletes the keys with one DeleteObjects request that lists them, and no SDK retries", async () => {
      process.env.R2_ACCOUNT_ID = "batch-account";
      mockSendClientConfigs.length = 0;
      mockSend.mockResolvedValue(allDeleted);
      expect(await deleteManyFromR2("my-bucket", keys)).toEqual([]);
      expect(mockSend).toHaveBeenCalledOnce();
      const [command, options] = mockSend.mock.calls[0]!;
      expect(command).toMatchObject({
        batch: true,
        params: {
          Bucket: "my-bucket",
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: false },
        },
      });
      expect(options?.abortSignal).toBeInstanceOf(AbortSignal);
      expect(mockSendClientConfigs[0]).toMatchObject({ maxAttempts: 1 });
    });

    it("passes the caller's signal to the request", async () => {
      const caller = new AbortController();
      let signalled = false;
      mockSend.mockImplementationOnce(async (_command, options) => {
        caller.abort();
        signalled = options.abortSignal.aborted;
        throw Object.assign(new Error("aborted"), { name: "AbortError" });
      });
      await expect(
        deleteManyFromR2("my-bucket", keys, { signal: caller.signal })
      ).rejects.toMatchObject({ retryLater: true });
      expect(signalled).toBe(true);
    });

    it("lets a failed request throw so the caller can retry or fall back", async () => {
      mockSend.mockRejectedValue(new Error("network unavailable"));
      await expect(deleteManyFromR2("my-bucket", keys)).rejects.toThrow("network unavailable");
    });

    it("refuses oversized, duplicated or unsafe batches before any request", async () => {
      const tooMany = Array.from({ length: 1001 }, (_, index) => `media/${index}`);
      await expect(deleteManyFromR2("my-bucket", tooMany)).rejects.toThrow();
      await expect(deleteManyFromR2("my-bucket", ["media/a", "media/a"])).rejects.toThrow();
      await expect(deleteManyFromR2("my-bucket", ["media/a", "../private"])).rejects.toThrow();
      expect(await deleteManyFromR2("my-bucket", [])).toEqual([]);
      expect(mockSend).not.toHaveBeenCalled();
    });

    it("accepts exactly 1,000 keys in one request", async () => {
      const limit = Array.from({ length: 1000 }, (_, index) => `media/${index}`);
      mockSend.mockResolvedValue({ Deleted: limit.map((Key) => ({ Key })) });
      expect(await deleteManyFromR2("my-bucket", limit)).toEqual([]);
      expect(mockSend).toHaveBeenCalledOnce();
    });

    it("uses one native binding call when the bucket is bound", async () => {
      const remove = vi.fn().mockResolvedValue(undefined);
      (globalThis as Record<string, unknown>).__env__ = {
        PUBLIC_BUCKET: { put: vi.fn(), get: vi.fn(), head: vi.fn(), delete: remove },
      };
      const bucket = process.env.R2_PUBLIC_BUCKET || "verifymzansi-public";
      expect(await deleteManyFromR2(bucket, keys)).toEqual([]);
      expect(remove).toHaveBeenCalledExactlyOnceWith(keys);
      expect(mockSend).not.toHaveBeenCalled();
    });
  });

  describe("S3 request timeouts", () => {
    it("passes an abortSignal to every S3 send call", async () => {
      mockSend.mockResolvedValue({
        ContentLength: 3,
        Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) },
      });

      await uploadToR2({
        bucket: "verifymzansi-public",
        key: "k/a.jpg",
        file: new Blob(["x"]),
        contentType: "image/jpeg",
      });
      await deleteFromR2("b", "k/a.jpg");
      await getR2ObjectSize("b", "k/a.jpg");
      await getR2ObjectBytes("b", "k/a.jpg");

      expect(mockSend).toHaveBeenCalledTimes(4);
      for (const call of mockSend.mock.calls) {
        expect(call[1]?.abortSignal).toBeInstanceOf(AbortSignal);
      }
    });
  });

  describe("R2 transfer deadline", () => {
    it("gives a 50 MB write far longer than two minutes, capped at ten", async () => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      const bytes = Buffer.alloc(50 * 1024 * 1024);
      await putImmutableR2Bytes("verifymzansi-public", "media/fixture/video.mp4", bytes);
      await uploadToR2({
        bucket: "verifymzansi-public",
        key: "k/a.jpg",
        file: new Blob(["x"]),
        contentType: "image/jpeg",
      });
      const [bigWrite, smallWrite] = timeout.mock.calls.map(([ms]) => ms);
      expect(bigWrite).toBe(120_000 + 420 * 1000);
      expect(bigWrite).toBeLessThanOrEqual(600_000);
      expect(smallWrite).toBe(121_000);
      timeout.mockRestore();
    });
  });

  describe("R2 client configuration", () => {
    it("disables SDK default checksums for R2 compatibility", async () => {
      // Force a fresh client construction (the singleton is keyed by credentials)
      process.env.R2_ACCOUNT_ID = "checksum-account";
      await deleteFromR2("my-bucket", "some/key.jpg");

      expect(mockS3ClientConfigs.at(-1)).toMatchObject({
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
    });
  });

  describe("hasR2WriteAccess", () => {
    it("returns true when a native Cloudflare R2 binding exists on global env", async () => {
      (globalThis as Record<string, unknown>).env = {
        PRIVATE_BUCKET: {
          put: vi.fn(),
          get: vi.fn(),
          delete: vi.fn(),
          head: vi.fn(),
        },
      };

      delete process.env.R2_ACCOUNT_ID;
      delete process.env.R2_ACCESS_KEY_ID;
      delete process.env.R2_SECRET_ACCESS_KEY;

      await expect(hasR2WriteAccess("verifymzansi-private")).resolves.toBe(true);
    });
  });

  describe("path traversal protection", () => {
    it("rejects keys with parent directory traversal", async () => {
      await expect(getR2ObjectBytes("b", "../etc/passwd")).rejects.toThrow("Invalid storage key");
    });

    it("rejects keys with URL-encoded traversal", async () => {
      await expect(getR2ObjectBytes("b", "evidence/%2e%2e/etc/passwd")).rejects.toThrow(
        "Invalid storage key"
      );
    });

    it("rejects keys with null bytes", async () => {
      await expect(getR2ObjectBytes("b", "evidence/file\0.bin")).rejects.toThrow(
        "Invalid storage key"
      );
    });

    it("rejects keys with URL-encoded null bytes", async () => {
      await expect(getR2ObjectBytes("b", "evidence/file%00.bin")).rejects.toThrow(
        "Invalid storage key"
      );
    });

    it("rejects keys with backslashes", async () => {
      await expect(getR2ObjectBytes("b", "evidence\\file.bin")).rejects.toThrow(
        "Invalid storage key"
      );
    });

    it("allows valid storage keys", async () => {
      const chunks = [new Uint8Array([1, 2, 3])];
      mockSend.mockResolvedValueOnce({
        Body: {
          async transformToByteArray() {
            return new Uint8Array(chunks[0]);
          },
        },
      });
      // Should not throw for valid key
      const object = await getR2ObjectBytes("b", "evidence/case-1/object-1");
      expect(object?.bytes).toEqual(new Uint8Array([1, 2, 3]));
    });
  });

  describe("Workers S3 handler, 404 reads, and server-side video copies", () => {
    it("configures FetchHttpHandler on the S3 client for Cloudflare Workers compatibility", async () => {
      process.env.R2_ACCOUNT_ID = "workers-handler-account";
      mockSendClientConfigs.length = 0;
      await deleteFromR2("my-bucket", "media/test");
      expect(mockSendClientConfigs[0]).toMatchObject({
        requestHandler: expect.any(Object),
      });
    });

    it("returns null from getR2ObjectBytes on 404 / NoSuchKey instead of throwing", async () => {
      mockSend.mockRejectedValueOnce(
        Object.assign(new Error("NoSuchKey"), {
          name: "NoSuchKey",
          $metadata: { httpStatusCode: 404 },
        })
      );
      await expect(getR2ObjectBytes("my-bucket", "media/missing")).resolves.toBeNull();
    });

    it("copies objects server-side via CopyObjectCommand and returns false when missing", async () => {
      process.env.R2_PUBLIC_BUCKET = "pub-bucket";
      process.env.R2_PRIVATE_BUCKET = "priv-bucket";
      mockSend.mockResolvedValueOnce({});
      await expect(
        copyR2Object("pub-bucket", "priv-bucket", "media/clip", {
          contentType: "video/mp4",
          cacheControl: "private, no-store",
        })
      ).resolves.toBe(true);
      const [command] = mockSend.mock.calls[0] as [{ params: Record<string, unknown> }];
      expect(command.params).toMatchObject({
        Bucket: "priv-bucket",
        Key: "media/clip",
        CopySource: "pub-bucket/media/clip",
        MetadataDirective: "REPLACE",
        ContentType: "video/mp4",
        CacheControl: "private, no-store",
      });

      mockSend.mockRejectedValueOnce(
        Object.assign(new Error("NoSuchKey"), {
          name: "NoSuchKey",
          $metadata: { httpStatusCode: 404 },
        })
      );
      await expect(
        copyR2Object("pub-bucket", "priv-bucket", "media/already-moved", {
          contentType: "video/mp4",
          cacheControl: "private, no-store",
        })
      ).resolves.toBe(false);
    });

    it("streams directly between native R2 bindings without arrayBuffer buffering", async () => {
      const body = new ReadableStream();
      const get = vi.fn().mockResolvedValue({
        body,
        httpMetadata: { contentType: "video/mp4" },
      });
      const put = vi.fn().mockResolvedValue({ etag: "copied" });
      (globalThis as Record<string, unknown>).__env__ = {
        PUBLIC_BUCKET: { get, put: vi.fn(), head: vi.fn(), delete: vi.fn() },
        PRIVATE_BUCKET: { get: vi.fn(), put, head: vi.fn(), delete: vi.fn() },
      };

      await expect(
        copyR2Object("verifymzansi-public", "verifymzansi-private", "media/clip", {
          contentType: "video/mp4",
          cacheControl: "private, no-store",
        })
      ).resolves.toBe(true);
      expect(put).toHaveBeenCalledWith("media/clip", body, {
        httpMetadata: { contentType: "video/mp4", cacheControl: "private, no-store" },
      });
      expect(mockSend).not.toHaveBeenCalled();
    });
  });
});
