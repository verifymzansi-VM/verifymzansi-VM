import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationServiceApi } from "./service-api";
import type { VideoFileFacts } from "../media/video-length";

vi.mock("server-only", () => ({}));
const storage = vi.hoisted(() => ({
  putImmutableR2Bytes: vi.fn(async (_bucket: string, _key: string, bytes: Buffer) => bytes),
  deleteManyFromR2: vi.fn(async () => []),
}));
vi.mock("../services/storage", () => storage);

const { claimVideoCopyJobs, finishVideoCopies, storeVideoCopy, videoCopyProblem } =
  await import("./video-copy-jobs");

const key = "media/0f8fad5b-d9cb-469f-a165-70867728950e";
const FIXTURES = "src/lib/media/__fixtures__/video-rule";
const fixture = (name: string) => new Uint8Array(readFileSync(`${FIXTURES}/${name}`));
const mp4Head = () => {
  const bytes = new Uint8Array(64);
  bytes.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); // ....ftypisom
  return bytes;
};
const facts = (width: number, height: number): VideoFileFacts => ({
  seconds: 10,
  faststart: true,
  video: { codec: "avc1", profile: 77, level: 31, width, height, fps: 30 },
  videoTracks: 1,
  audio: "aac",
  audioTracks: 1,
  otherTracks: 0,
});

function service(data: unknown, error: unknown = null) {
  const rpc = vi.fn(async () => ({ data, error }));
  return { api: { rpc } as unknown as FoundationServiceApi, rpc };
}

beforeEach(() => {
  storage.putImmutableR2Bytes.mockClear();
  storage.deleteManyFromR2.mockClear();
});

describe("claimVideoCopyJobs", () => {
  it("claims videos and says where the container reads each original", async () => {
    const { api, rpc } = service([
      {
        object_id: "0f8fad5b-d9cb-469f-a165-70867728950e",
        object_key: key,
        claim_token: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        size_bytes: 4_000_000,
        convert: true,
      },
    ]);
    const jobs = await claimVideoCopyJobs(api, 2, {
      NEXT_PUBLIC_MEDIA_URL: "https://media.verifymzansi.com/",
    } as unknown as NodeJS.ProcessEnv);
    expect(rpc).toHaveBeenCalledWith("claim_video_copy_jobs", { p_limit: 2 });
    expect(jobs).toEqual([
      {
        objectId: "0f8fad5b-d9cb-469f-a165-70867728950e",
        objectKey: key,
        claimToken: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        sizeBytes: 4_000_000,
        convert: true,
        sourceUrl: `https://media.verifymzansi.com/${key}`,
      },
    ]);
  });

  it("refuses more jobs than asked for, unexpected rows and failed claims", async () => {
    const row = {
      object_id: "0f8fad5b-d9cb-469f-a165-70867728950e",
      object_key: key,
      claim_token: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      size_bytes: 1,
      convert: false,
    };
    await expect(claimVideoCopyJobs(service([row, row]).api, 1)).rejects.toThrow();
    await expect(
      claimVideoCopyJobs(service([{ ...row, object_key: "listings/a.mp4" }]).api, 1)
    ).rejects.toThrow();
    await expect(claimVideoCopyJobs(service(null, { code: "42501" }).api, 1)).rejects.toThrow();
  });
});

describe("videoCopyProblem", () => {
  it("accepts a light copy that is small and smaller than its original", () => {
    expect(videoCopyProblem("light", mp4Head(), facts(540, 960), 1_000_000)).toBeNull();
    expect(videoCopyProblem("light", mp4Head(), facts(720, 1280), 1_000_000)).toBe("light_size");
    expect(videoCopyProblem("light", mp4Head(), facts(540, 960), 64)).toBe("not_smaller");
  });

  it("needs every copy to meet the keep rule", () => {
    expect(videoCopyProblem("hd", new Uint8Array(64), facts(1080, 1920), 1)).toBe("not_mp4");
    expect(videoCopyProblem("hd", mp4Head(), null, 1)).toBe("not_mp4");
    expect(videoCopyProblem("hd", mp4Head(), { ...facts(1080, 1920), faststart: false }, 1)).toBe(
      "not_faststart"
    );
    expect(videoCopyProblem("hd", mp4Head(), facts(1080, 1920), 1)).toBeNull();
  });
});

describe("storeVideoCopy", () => {
  it("stores a copy that meets the rule beside its video, cached like every file", async () => {
    const bytes = fixture("pass-1280x720-main-60fps-silent.mp4");
    expect(await storeVideoCopy(key, "hd", bytes, bytes.length)).toBeNull();
    expect(storage.putImmutableR2Bytes).toHaveBeenCalledWith(
      "verifymzansi-public",
      `${key}.hd.mp4`,
      expect.any(Buffer),
      { contentType: "video/mp4", cacheControl: "public, max-age=604800, immutable" }
    );
  });

  it("stores nothing that breaks the rule", async () => {
    const bytes = fixture("fail-moov-at-end.mp4");
    expect(await storeVideoCopy(key, "hd", bytes, bytes.length)).toBe("not_faststart");
    const light = fixture("pass-1280x720-main-60fps-silent.mp4");
    expect(await storeVideoCopy(key, "light", light, light.length * 2)).toBe("light_size");
    expect(storage.putImmutableR2Bytes).not.toHaveBeenCalled();
  });
});

describe("finishVideoCopies", () => {
  const job = {
    objectId: "0f8fad5b-d9cb-469f-a165-70867728950e",
    objectKey: key,
    claimToken: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    light: true,
    hd: false,
  };

  it("records the copies with the claim's token", async () => {
    const { api, rpc } = service(true);
    expect(await finishVideoCopies(api, job)).toBe("recorded");
    expect(rpc).toHaveBeenCalledWith("record_video_copies", {
      p_object_id: job.objectId,
      p_claim_token: job.claimToken,
      p_light: true,
      p_converted: false,
    });
    expect(storage.deleteManyFromR2).not.toHaveBeenCalled();
  });

  it("deletes the copies again when the video was removed meanwhile", async () => {
    expect(await finishVideoCopies(service(false).api, job)).toBe("removed");
    expect(storage.deleteManyFromR2).toHaveBeenCalledWith("verifymzansi-public", [
      `${key}.light.mp4`,
      `${key}.hd.mp4`,
    ]);
  });

  it("fails when the claim is gone", async () => {
    await expect(finishVideoCopies(service(null, { code: "PT409" }).api, job)).rejects.toThrow();
  });
});
