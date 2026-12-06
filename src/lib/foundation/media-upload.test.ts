/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { syntheticMp4 } from "@/test/synthetic-video";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
import type { FoundationServiceApi } from "./service-api";
import { IMAGES_ALLOWANCE_EXHAUSTED_MESSAGE, uploadFoundationMedia } from "./media-upload";
import { getR2ObjectSize, putImmutableR2Bytes } from "../services/storage";
import { ImageReencodeError, reencodeImage } from "../utils/image-reencode";
import type * as ImageReencode from "../utils/image-reencode";
import type * as IsobmffMetadata from "../utils/isobmff-metadata";
import { scrubVideoLocationMetadata } from "../utils/isobmff-metadata";
import { openImagesAllowance, type ImagesAllowance } from "../media/images-allowance";

vi.mock("server-only", () => ({}));
vi.mock("../services/storage", () => ({
  putImmutableR2Bytes: vi.fn(async (_b, _k, bytes) => bytes),
  getR2ObjectSize: vi.fn(async () => null),
}));
vi.mock("../utils/image-reencode", async (original) => {
  const actual = await original<typeof ImageReencode>();
  return { ...actual, reencodeImage: vi.fn(actual.reencodeImage) };
});
/** The monthly Images count: open (copies allowed) unless a test says otherwise. */
const allowance = { allowsCopies: vi.fn(), add: vi.fn(), save: vi.fn(), markUsedUp: vi.fn() };
vi.mock("../media/images-allowance", () => ({ openImagesAllowance: vi.fn() }));
vi.mock("../utils/isobmff-metadata", async (original) => {
  const actual = await original<typeof IsobmffMetadata>();
  return { ...actual, scrubVideoLocationMetadata: vi.fn(actual.scrubVideoLocationMetadata) };
});
beforeEach(() => {
  allowance.allowsCopies.mockReset().mockResolvedValue(true);
  allowance.markUsedUp.mockReset().mockResolvedValue(undefined);
  allowance.add.mockReset();
  allowance.save.mockReset().mockResolvedValue(undefined);
  vi.mocked(openImagesAllowance)
    .mockReset()
    .mockResolvedValue(allowance as ImagesAllowance);
  vi.mocked(getR2ObjectSize).mockReset().mockResolvedValue(null);
});
const objectId = "00000000-0000-4000-8000-000000000001";
const key = "media/00000000-0000-4000-8000-000000000002";
/** A 30 s web-ready phone MP4 carrying a location in its user data. */
function fixture() {
  return syntheticMp4(30, { faststart: true, location: "PRIVATE GPS=-33.9,18.4" });
}
it("stores and attests scrubbed bytes, rather than the original MP4 location", async () => {
  const bytes = fixture();
  const rpc = vi.fn().mockResolvedValue({
    data: {
      object_id: objectId,
      object_key: key,
      max_bytes: 52_428_800,
      state: "intent",
      kind: "video",
      width: null,
      height: null,
      sha256: null,
      size_bytes: null,
      mime: null,
    },
    error: null,
  });
  const attest = vi.fn().mockResolvedValue({
    data: { object_id: objectId, state: "ready" },
    error: null,
  });
  let stored = new Uint8Array();
  const write = vi.fn(async (input: { key: string; file: File | Blob }) => {
    stored = new Uint8Array(await input.file.arrayBuffer());
    return { key: input.key, url: `https://media.verifymzansi.com/${input.key}` };
  });
  await uploadFoundationMedia(
    { rpc } as unknown as FoundationAuthenticatedApi,
    { rpc: attest } as unknown as FoundationServiceApi,
    new File([bytes.slice().buffer], "synthetic.mp4", { type: "video/mp4" }),
    write
  );
  expect(stored.length).toBe(bytes.length);
  expect(new TextDecoder().decode(bytes)).toContain("PRIVATE GPS");
  expect(new TextDecoder().decode(stored)).not.toContain("PRIVATE GPS");
  // A video completes with the length read from the file (30 s), which the
  // database stores and checks against each post kind's limit at submit.
  expect(attest).toHaveBeenCalledWith("complete_frontend_video_upload", {
    p_object_id: objectId,
    p_size: stored.length,
    p_sha256: createHash("sha256").update(stored).digest("hex"),
    p_mime: "video/mp4",
    p_duration_ms: 30_000,
    // What the file is, stored with it (src/lib/media/video-rule.ts).
    p_facts: {
      codec: "avc1",
      profile: 100,
      level: 30,
      width: 640,
      height: 360,
      fps: 30,
      faststart: true,
      audio: "none",
      problem: null,
    },
  });
});
it("refuses WebM (stored videos are MP4 only) before reserving quota or storing any bytes", async () => {
  const bytes = new Uint8Array(readFileSync("src/lib/utils/__fixtures__/chrome-vp9.webm"));
  const rpc = vi.fn();
  const attest = vi.fn();
  const write = vi.fn();
  await expect(
    uploadFoundationMedia(
      { rpc } as unknown as FoundationAuthenticatedApi,
      { rpc: attest } as unknown as FoundationServiceApi,
      new File([bytes], "camera.webm", { type: "video/webm" }),
      write
    )
  ).rejects.toMatchObject({
    status: 400,
    reason: "video_format",
    detail: "Videos are stored as MP4; please export it as MP4 and try again",
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(attest).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});
it("resolves a committed upload after a lost completion reply without writing or attesting twice", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  let committed = false;
  const rpc = vi.fn(async (_name, args) => ({
    data: {
      object_id: objectId,
      object_key: key,
      max_bytes: args.p_bytes,
      state: committed ? "ready" : "intent",
      kind: "video",
      width: null,
      height: null,
      sha256: committed ? args.p_digest : null,
      size_bytes: committed ? args.p_bytes : null,
      mime: committed ? "video/mp4" : null,
    },
    error: null,
  }));
  const attest = vi.fn(async () => {
    committed = true;
    throw new Error("completion reply lost");
  });
  const file = new File([fixture().slice().buffer], "fixture.mp4", { type: "video/mp4" });
  await expect(
    uploadFoundationMedia(
      { rpc } as unknown as FoundationAuthenticatedApi,
      { rpc: attest } as unknown as FoundationServiceApi,
      file
    )
  ).rejects.toThrow("reply lost");
  const retried = await uploadFoundationMedia(
    { rpc } as unknown as FoundationAuthenticatedApi,
    { rpc: attest } as unknown as FoundationServiceApi,
    file
  );
  expect(retried).toMatchObject({
    object_id: objectId,
    url: `https://media.verifymzansi.com/${key}`,
  });
  expect(putImmutableR2Bytes).toHaveBeenCalledTimes(1);
  expect(attest).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls[0][1].p_digest).toBe(rpc.mock.calls[1][1].p_digest);
});
it("keeps an uncertain transfer reserved instead of rejecting its potentially stored bytes", async () => {
  vi.mocked(putImmutableR2Bytes).mockRejectedValueOnce(new Error("transfer reply lost"));
  const rpc = vi.fn().mockResolvedValue({
    data: {
      object_id: objectId,
      object_key: key,
      max_bytes: 52428800,
      state: "intent",
      kind: "video",
      width: null,
      height: null,
      sha256: null,
      size_bytes: null,
      mime: null,
    },
    error: null,
  });
  const attest = vi.fn();
  await expect(
    uploadFoundationMedia(
      { rpc } as unknown as FoundationAuthenticatedApi,
      { rpc: attest } as unknown as FoundationServiceApi,
      new File([fixture().slice().buffer], "fixture.mp4", { type: "video/mp4" })
    )
  ).rejects.toMatchObject({ status: 503 });
  expect(attest).not.toHaveBeenCalled();
});

it("tells the member a storage timeout took too long, not to check the format", async () => {
  vi.mocked(putImmutableR2Bytes).mockRejectedValueOnce(
    new DOMException("The operation timed out.", "TimeoutError")
  );
  const rpc = vi.fn().mockResolvedValue({
    data: {
      object_id: objectId,
      object_key: key,
      max_bytes: 52428800,
      state: "intent",
      kind: "video",
      width: null,
      height: null,
      sha256: null,
      size_bytes: null,
      mime: null,
    },
    error: null,
  });
  await expect(
    uploadFoundationMedia(
      { rpc } as unknown as FoundationAuthenticatedApi,
      { rpc: vi.fn() } as unknown as FoundationServiceApi,
      new File([fixture().slice().buffer], "fixture.mp4", { type: "video/mp4" })
    )
  ).rejects.toMatchObject({
    status: 503,
    detail: "The upload took too long. Try again on a stronger connection.",
  });
});

function imageIntent() {
  return vi.fn().mockResolvedValue({
    data: {
      object_id: objectId,
      object_key: key,
      max_bytes: 5_242_880,
      state: "intent",
      kind: "image",
      width: null,
      height: null,
      sha256: null,
      size_bytes: null,
      mime: null,
    },
    error: null,
  });
}
async function detailedJpeg(width: number, height: number) {
  const { default: sharp } = await import("sharp");
  const noise = Buffer.alloc(width * height * 3);
  for (let index = 0; index < noise.length; index++) noise[index] = (index * 7919) % 251;
  const bytes = await sharp(noise, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 90 })
    .toBuffer();
  return new File([new Uint8Array(bytes)], "photo.jpg", { type: "image/jpeg" });
}
const attested = () =>
  vi.fn().mockResolvedValue({ data: { object_id: objectId, state: "ready" }, error: null });

it("stores only the 800 px WebP copy of a photo before completing its upload", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  const order: string[] = [];
  vi.mocked(putImmutableR2Bytes).mockImplementation(async (_bucket, objectKey, bytes) => {
    order.push(objectKey);
    return bytes;
  });
  const attest = vi.fn(async () => {
    order.push("complete");
    return { data: { object_id: objectId, state: "ready" }, error: null };
  });
  const uploaded = await uploadFoundationMedia(
    { rpc: imageIntent() } as unknown as FoundationAuthenticatedApi,
    { rpc: attest } as unknown as FoundationServiceApi,
    await detailedJpeg(2000, 1500)
  );
  expect(uploaded).toMatchObject({ kind: "image", width: 2000, height: 1500 });
  expect(order).toEqual([key, `${key}.w800.webp`, "complete"]);
  // One re-encode and one copy, counted with one write.
  expect(allowance.add.mock.calls).toEqual([[1], [1]]);
  expect(allowance.allowsCopies).toHaveBeenCalledWith(1);
  expect(allowance.save).toHaveBeenCalledTimes(1);
  for (const call of vi.mocked(putImmutableR2Bytes).mock.calls.slice(1))
    expect(call[3]).toEqual({
      contentType: "image/webp",
      cacheControl: "public, max-age=604800, immutable",
    });
});

it("completes a photo upload when its copies cannot be stored", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  vi.mocked(putImmutableR2Bytes).mockImplementation(async (_bucket, objectKey, bytes) => {
    if (objectKey.endsWith(".webp")) throw new Error("storage busy");
    return bytes;
  });
  const attest = attested();
  await expect(
    uploadFoundationMedia(
      { rpc: imageIntent() } as unknown as FoundationAuthenticatedApi,
      { rpc: attest } as unknown as FoundationServiceApi,
      await detailedJpeg(1200, 900)
    )
  ).resolves.toMatchObject({ object_id: objectId, kind: "image" });
  expect(attest).toHaveBeenCalledTimes(1);
});

it("stores only the original when MEDIA_PHOTO_VARIANTS is off", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  vi.mocked(putImmutableR2Bytes).mockImplementation(async (_bucket, _key, bytes) =>
    Buffer.from(bytes)
  );
  await uploadFoundationMedia(
    { rpc: imageIntent() } as unknown as FoundationAuthenticatedApi,
    { rpc: attested() } as unknown as FoundationServiceApi,
    await detailedJpeg(1200, 900),
    undefined,
    { MEDIA_PHOTO_VARIANTS: "off" } as unknown as NodeJS.ProcessEnv
  );
  expect(vi.mocked(putImmutableR2Bytes).mock.calls.map((call) => call[1])).toEqual([key]);
});

it("still re-encodes and stores the photo when the monthly copy budget is reached", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  vi.mocked(putImmutableR2Bytes).mockImplementation(async (_bucket, _key, bytes) =>
    Buffer.from(bytes)
  );
  vi.mocked(reencodeImage).mockClear();
  allowance.allowsCopies.mockResolvedValue(false);
  const attest = attested();
  await expect(
    uploadFoundationMedia(
      { rpc: imageIntent() } as unknown as FoundationAuthenticatedApi,
      { rpc: attest } as unknown as FoundationServiceApi,
      await detailedJpeg(1200, 900)
    )
  ).resolves.toMatchObject({ object_id: objectId, kind: "image", width: 1200 });
  expect(reencodeImage).toHaveBeenCalledTimes(1);
  expect(vi.mocked(putImmutableR2Bytes).mock.calls.map((call) => call[1])).toEqual([key]);
  expect(allowance.add.mock.calls).toEqual([[1]]);
  expect(allowance.save).toHaveBeenCalledTimes(1);
  expect(attest).toHaveBeenCalledTimes(1);
});

it("does not make the copy again when a retried upload already stored it", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  vi.mocked(putImmutableR2Bytes).mockImplementation(async (_bucket, _key, bytes) =>
    Buffer.from(bytes)
  );
  vi.mocked(getR2ObjectSize).mockImplementation(async (_bucket, objectKey) =>
    objectKey === `${key}.w800.webp` ? 1234 : null
  );
  await uploadFoundationMedia(
    { rpc: imageIntent() } as unknown as FoundationAuthenticatedApi,
    { rpc: attested() } as unknown as FoundationServiceApi,
    await detailedJpeg(1200, 900)
  );
  expect(getR2ObjectSize).toHaveBeenCalledWith("verifymzansi-public", `${key}.w800.webp`);
  expect(vi.mocked(putImmutableR2Bytes).mock.calls.map((call) => call[1])).toEqual([key]);
  expect(allowance.add.mock.calls).toEqual([[1]]);
});

it("makes no copy when storage cannot say whether it exists", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  vi.mocked(putImmutableR2Bytes).mockImplementation(async (_bucket, _key, bytes) =>
    Buffer.from(bytes)
  );
  vi.mocked(getR2ObjectSize).mockRejectedValue(new Error("storage busy"));
  await expect(
    uploadFoundationMedia(
      { rpc: imageIntent() } as unknown as FoundationAuthenticatedApi,
      { rpc: attested() } as unknown as FoundationServiceApi,
      await detailedJpeg(1200, 900)
    )
  ).resolves.toMatchObject({ kind: "image" });
  expect(vi.mocked(putImmutableR2Bytes).mock.calls.map((call) => call[1])).toEqual([key]);
});

it("refuses a photo with a clear reason, storing nothing, when the Images allowance is used up", async () => {
  vi.mocked(putImmutableR2Bytes).mockClear();
  vi.mocked(reencodeImage).mockRejectedValueOnce(
    new ImageReencodeError("exhausted", "Images allowance used up: 9422")
  );
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const rpc = imageIntent();
  const attest = attested();
  const write = vi.fn();
  try {
    await expect(
      uploadFoundationMedia(
        { rpc } as unknown as FoundationAuthenticatedApi,
        { rpc: attest } as unknown as FoundationServiceApi,
        await detailedJpeg(1200, 900),
        write
      )
    ).rejects.toMatchObject({ status: 503, reason: "images_allowance_exhausted" });
    expect(errors.mock.calls.flat().join(" ")).toContain("images_allowance_exhausted");
  } finally {
    errors.mockRestore();
  }
  expect(rpc).not.toHaveBeenCalled();
  expect(attest).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(putImmutableR2Bytes).not.toHaveBeenCalled();
  expect(allowance.add).not.toHaveBeenCalled();
  expect(allowance.markUsedUp).toHaveBeenCalledTimes(1);
  expect(IMAGES_ALLOWANCE_EXHAUSTED_MESSAGE).toMatch(/paused/);
});

describe("video length and stored size at upload (M4.4)", () => {
  const videoIntent = () =>
    vi.fn(async (_name: string, args: { p_bytes: number }) => ({
      data: {
        object_id: objectId,
        object_key: key,
        max_bytes: args.p_bytes,
        state: "intent",
        kind: "video",
        width: null,
        height: null,
        sha256: null,
        size_bytes: null,
        mime: null,
      },
      error: null,
    }));
  const send = (
    bytes: Uint8Array,
    rpc: ReturnType<typeof videoIntent>,
    attest: ReturnType<typeof vi.fn> = attested()
  ) =>
    uploadFoundationMedia(
      { rpc } as unknown as FoundationAuthenticatedApi,
      { rpc: attest } as unknown as FoundationServiceApi,
      new File([bytes.slice().buffer], "clip.mp4", { type: "video/mp4" }),
      vi.fn(async (input: { key: string }) => ({
        key: input.key,
        url: `https://media.verifymzansi.com/${input.key}`,
      }))
    );

  it("refuses a 121 s video before reserving storage, with the real length", async () => {
    const rpc = videoIntent();
    await expect(send(syntheticMp4(121), rpc)).rejects.toMatchObject({
      status: 400,
      reason: "video_length",
      detail: "Your video is 2 min 1 s; the limit is 2 minutes",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("measures the samples, so a header declaring 30 s does not hide 150 s", async () => {
    const rpc = videoIntent();
    await expect(send(syntheticMp4(150, { declaredSeconds: 30 }), rpc)).rejects.toMatchObject({
      detail: "Your video is 2 min 30 s; the limit is 2 minutes",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("stores a 119 s video with its length", async () => {
    const rpc = videoIntent();
    const attest = attested();
    await expect(send(syntheticMp4(119, { faststart: true }), rpc, attest)).resolves.toMatchObject({
      kind: "video",
    });
    expect(rpc).toHaveBeenCalledWith(
      "reserve_frontend_media_upload",
      expect.objectContaining({ p_kind: "video" })
    );
    expect(attest).toHaveBeenCalledWith(
      "complete_frontend_video_upload",
      expect.objectContaining({ p_duration_ms: 119_000 })
    );
  });

  it("passes a refused video completion on as a refusal", async () => {
    const attest = vi.fn().mockResolvedValue({
      data: null,
      error: {
        code: "22023",
        details: "video_length_invalid",
        message: "video length outside the limit",
      },
    });
    await expect(
      send(syntheticMp4(60, { faststart: true }), videoIntent(), attest)
    ).rejects.toMatchObject({
      status: 400,
    });
  });

  it("refuses a video whose length cannot be read (no movie header; fragmented; forged sample table)", async () => {
    const rpc = videoIntent();
    const noHeader = syntheticMp4(30).slice(0, 80);
    await expect(send(noHeader, rpc)).rejects.toMatchObject({
      reason: "video_length",
      detail: "We couldn't read this video's length; please export it as MP4",
    });
    for (const forged of [
      syntheticMp4(30, { fragmented: true }),
      syntheticMp4(30, { badSizes: true }),
    ]) {
      await expect(send(forged, rpc)).rejects.toMatchObject({ reason: "video_length" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a video outside the keep rule before reserving storage, with what to do", async () => {
    const rpc = videoIntent();
    for (const bytes of [
      syntheticMp4(30),
      syntheticMp4(30, { faststart: true, video: { codec: "hvc1" } }),
    ]) {
      await expect(send(bytes, rpc)).rejects.toMatchObject({
        status: 400,
        reason: "video_format",
        detail:
          "This video can't be stored as it is. Refresh the page and choose it again, or export it as MP4 (H.264, up to 1080p).",
      });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("in log mode stores a video outside the rule and records the rule it broke", async () => {
    const rpc = videoIntent();
    const attest = attested();
    await expect(
      uploadFoundationMedia(
        { rpc } as unknown as FoundationAuthenticatedApi,
        { rpc: attest } as unknown as FoundationServiceApi,
        new File([syntheticMp4(30, { audioSeconds: 30 }).slice().buffer], "clip.mp4", {
          type: "video/mp4",
        }),
        vi.fn(async (input: { key: string }) => ({
          key: input.key,
          url: `https://media.verifymzansi.com/${input.key}`,
        })),
        { VIDEO_UPLOAD_RULE: "log" } as unknown as NodeJS.ProcessEnv
      )
    ).resolves.toMatchObject({ kind: "video" });
    expect(attest).toHaveBeenCalledWith(
      "complete_frontend_video_upload",
      expect.objectContaining({
        p_duration_ms: 30_000,
        p_facts: expect.objectContaining({
          faststart: false,
          audio: "aac",
          problem: "not_faststart",
        }),
      })
    );
  });

  it("in log mode tells the member what to do when the location scrub cannot read the file (finding 223)", async () => {
    vi.mocked(scrubVideoLocationMetadata).mockImplementationOnce(() => {
      throw new Error("Malformed atom");
    });
    await expect(
      uploadFoundationMedia(
        { rpc: videoIntent() } as unknown as FoundationAuthenticatedApi,
        { rpc: attested() } as unknown as FoundationServiceApi,
        new File([syntheticMp4(30, { audioSeconds: 30 }).slice().buffer], "clip.mp4", {
          type: "video/mp4",
        }),
        vi.fn(),
        { VIDEO_UPLOAD_RULE: "log" } as unknown as NodeJS.ProcessEnv
      )
    ).rejects.toMatchObject({
      status: 400,
      reason: "video_format",
      detail:
        "This video can't be stored as it is. Refresh the page and choose it again, or export it as MP4 (H.264, up to 1080p).",
    });
  });

  describe("convert mode keeps a video the server converts private", () => {
    const convert = { VIDEO_UPLOAD_RULE: "convert" } as unknown as NodeJS.ProcessEnv;
    const upload = (file: File, environment = convert) => {
      const rpc = videoIntent();
      const attest = attested();
      const write = vi.fn(async (input: { bucket: string; key: string }) => ({
        key: input.key,
        url:
          input.bucket === "verifymzansi-private"
            ? ""
            : `https://media.verifymzansi.com/${input.key}`,
      }));
      const result = uploadFoundationMedia(
        { rpc } as unknown as FoundationAuthenticatedApi,
        { rpc: attest } as unknown as FoundationServiceApi,
        file,
        write,
        environment
      );
      return { result, write, attest };
    };
    const mp4 = (bytes: Uint8Array) =>
      new File([bytes.slice().buffer], "clip.mp4", { type: "video/mp4" });
    const mov = () =>
      new File(
        [readFileSync("src/lib/media/__fixtures__/video-rule/remux-h264-aac.mov")],
        "clip.mov",
        { type: "video/quicktime" }
      );

    it("stores a video outside the rule (any extra track included) in the private bucket, at its public address", async () => {
      const { result, write } = upload(mp4(syntheticMp4(30, { audioSeconds: 30 })));
      await expect(result).resolves.toEqual(
        expect.objectContaining({ url: `https://media.verifymzansi.com/${key}` })
      );
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ bucket: "verifymzansi-private", key })
      );
    });

    it("stores a video inside the rule publicly, as before", async () => {
      const { result, write } = upload(mp4(fixture()));
      await expect(result).resolves.toMatchObject({ kind: "video" });
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ bucket: "verifymzansi-public", key })
      );
    });

    it("takes a MOV the phone could not convert, privately, marked for conversion", async () => {
      const { result, write, attest } = upload(mov());
      await expect(result).resolves.toMatchObject({ kind: "video" });
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ bucket: "verifymzansi-private", contentType: "video/quicktime" })
      );
      expect(attest).toHaveBeenCalledWith(
        "complete_frontend_video_upload",
        expect.objectContaining({
          p_mime: "video/quicktime",
          p_facts: expect.objectContaining({ problem: expect.any(String), held: true }),
        })
      );
    });

    it("refuses a MOV when the rule is enforced", async () => {
      const { result, write } = upload(mov(), {} as NodeJS.ProcessEnv);
      await expect(result).rejects.toMatchObject({ reason: "video_format" });
      expect(write).not.toHaveBeenCalled();
    });
  });

  it("stores how the posting form prepared the video with its facts", async () => {
    const attest = attested();
    await expect(
      uploadFoundationMedia(
        { rpc: videoIntent() } as unknown as FoundationAuthenticatedApi,
        { rpc: attest } as unknown as FoundationServiceApi,
        new File(
          [syntheticMp4(30, { faststart: true, audioSeconds: 30 }).slice().buffer],
          "clip.mp4",
          { type: "video/mp4" }
        ),
        vi.fn(async (input: { key: string }) => ({
          key: input.key,
          url: `https://media.verifymzansi.com/${input.key}`,
        })),
        {} as NodeJS.ProcessEnv,
        { source: "remuxed" }
      )
    ).resolves.toMatchObject({ kind: "video" });
    expect(attest).toHaveBeenCalledWith(
      "complete_frontend_video_upload",
      expect.objectContaining({
        p_facts: expect.objectContaining({ source: "remuxed", problem: null }),
      })
    );
  });

  it("LOAD: two 50 MB, 2-minute videos upload at once through the production storage path", async () => {
    // The largest file the keep rule stores: exactly 50 MiB over 2 minutes
    // (about 3.5 Mbps), faststart, H.264 and AAC.
    const header = syntheticMp4(120, { faststart: true, audioSeconds: 120, padding: 0 });
    const bytes = syntheticMp4(120, {
      faststart: true,
      audioSeconds: 120,
      padding: 52_428_800 - header.length,
    });
    expect(bytes.length).toBe(52_428_800);
    const stored: number[] = [];
    vi.mocked(putImmutableR2Bytes).mockImplementation(async (_bucket, _key, body) => {
      stored.push(body.length);
      return body;
    });
    const upload = () => {
      const attest = attested();
      return uploadFoundationMedia(
        { rpc: videoIntent() } as unknown as FoundationAuthenticatedApi,
        { rpc: attest } as unknown as FoundationServiceApi,
        new File([bytes.slice().buffer], "clip.mp4", { type: "video/mp4" }),
        undefined,
        { VIDEO_UPLOAD_RULE: "enforce" } as unknown as NodeJS.ProcessEnv,
        { source: "kept" }
      ).then((result) => ({ result, attest }));
    };
    const done = await Promise.all([upload(), upload()]);
    expect(stored).toEqual([52_428_800, 52_428_800]);
    for (const { result, attest } of done) {
      expect(result).toMatchObject({ kind: "video" });
      expect(attest).toHaveBeenCalledWith(
        "complete_frontend_video_upload",
        expect.objectContaining({
          p_size: 52_428_800,
          p_duration_ms: 120_000,
          p_facts: expect.objectContaining({ problem: null, source: "kept" }),
        })
      );
    }
  }, 60_000);

  it("tells the member when the package's storage is full, with the database's reason", async () => {
    const full = vi.fn(async () => ({
      data: null,
      error: {
        code: "PT409",
        message: "storage for your package is full; delete unused posts or drafts",
      },
    })) as unknown as ReturnType<typeof videoIntent>;
    await expect(
      send(syntheticMp4(30, { faststart: true, audioSeconds: 30 }), full)
    ).rejects.toMatchObject({
      status: 409,
      reason: "storage_full",
      detail:
        "Your storage allowance is full. Delete posts or drafts you no longer need, then try again.",
    });
    // Another conflict keeps the neutral refusal.
    const other = vi.fn(async () => ({
      data: null,
      error: { code: "PT409", message: "x" },
    })) as unknown as ReturnType<typeof videoIntent>;
    const refusal = await send(
      syntheticMp4(30, { faststart: true, audioSeconds: 30 }),
      other
    ).catch((error: unknown) => error);
    expect(refusal).toMatchObject({ status: 409 });
    expect(refusal).not.toHaveProperty("detail", expect.any(String));
  });

  it("refuses a converted file over 50 MB before reserving storage", async () => {
    const rpc = videoIntent();
    const oversized = syntheticMp4(60, { padding: 50 * 1024 * 1024 });
    await expect(send(oversized, rpc)).rejects.toMatchObject({ status: 400 });
    expect(rpc).not.toHaveBeenCalled();
  });
});

it("passes other re-encode failures on unchanged", async () => {
  const failure = new ImageReencodeError("unavailable", "outage");
  vi.mocked(reencodeImage).mockRejectedValueOnce(failure);
  await expect(
    uploadFoundationMedia(
      { rpc: imageIntent() } as unknown as FoundationAuthenticatedApi,
      { rpc: attested() } as unknown as FoundationServiceApi,
      await detailedJpeg(1200, 900)
    )
  ).rejects.toBe(failure);
});
