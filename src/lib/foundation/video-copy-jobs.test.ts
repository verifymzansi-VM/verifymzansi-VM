import { randomUUID } from "node:crypto";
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
const edge = vi.hoisted(() => ({ purge: vi.fn(async () => undefined), on: true }));
vi.mock("./retention-jobs", () => ({
  cloudflareEdgePurge: () => (edge.on ? { purge: edge.purge } : null),
}));

const { claimVideoCopyJobs, finishVideoCopies, storeVideoCopy, videoCopyProblem } =
  await import("./video-copy-jobs");

const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
const key = `media/${id}`;
// Made at run time: a claim token is a random uuid, never a fixed value here.
const token = randomUUID();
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

/** A service API answering each command with its own reply. */
function service(replies: Record<string, { data: unknown; error?: unknown }>) {
  const rpc = vi.fn(async (name: string) => ({ error: null, ...replies[name] }));
  return { api: { rpc } as unknown as FoundationServiceApi, rpc };
}

beforeEach(() => {
  storage.putImmutableR2Bytes.mockClear();
  storage.deleteManyFromR2.mockClear();
  edge.purge.mockClear();
  edge.on = true;
});

describe("claimVideoCopyJobs", () => {
  const row = { object_id: id, object_key: key, claim_token: token, size_bytes: 4_000_000 };

  it("claims a video and says where the container reads its original", async () => {
    const { api, rpc } = service({ claim_video_copy_jobs: { data: [{ ...row, convert: true }] } });
    const jobs = await claimVideoCopyJobs(api, 1, {
      NEXT_PUBLIC_MEDIA_URL: "https://media.verifymzansi.com/",
    } as unknown as NodeJS.ProcessEnv);
    expect(rpc).toHaveBeenCalledWith("claim_video_copy_jobs", { p_limit: 1 });
    expect(jobs).toEqual([
      {
        objectId: id,
        claimToken: token,
        sizeBytes: 4_000_000,
        convert: true,
        sourceUrl: `https://media.verifymzansi.com/${key}`,
      },
    ]);
  });

  it("refuses more jobs than asked for, unexpected rows and failed claims", async () => {
    const one = { ...row, convert: false };
    const claim = (data: unknown, error: unknown = null) =>
      claimVideoCopyJobs(service({ claim_video_copy_jobs: { data, error } }).api, 1);
    await expect(claim([one, one])).rejects.toThrow();
    await expect(claim([{ ...one, object_key: "listings/a.mp4" }])).rejects.toThrow();
    await expect(claim(null, { code: "42501" })).rejects.toThrow();
  });
});

describe("videoCopyProblem", () => {
  const size = (bytes: number) => ({ bytes, durationMs: null });

  it("accepts a light copy that is small and smaller than its original", () => {
    expect(videoCopyProblem("light", mp4Head(), facts(540, 960), size(1_000_000))).toBeNull();
    expect(videoCopyProblem("light", mp4Head(), facts(720, 1280), size(1_000_000))).toBe(
      "light_size"
    );
    expect(videoCopyProblem("light", mp4Head(), facts(540, 960), size(64))).toBe("not_smaller");
  });

  it("refuses a copy much shorter than its video (cut short by the size cap)", () => {
    const original = { bytes: 1_000_000, durationMs: 10_600 };
    expect(videoCopyProblem("hd", mp4Head(), facts(1080, 1920), original)).toBe("too_short");
    expect(
      videoCopyProblem("hd", mp4Head(), facts(1080, 1920), { ...original, durationMs: 10_500 })
    ).toBeNull();
  });

  it("needs every copy to meet the keep rule", () => {
    expect(videoCopyProblem("hd", new Uint8Array(64), facts(1080, 1920), size(1))).toBe("not_mp4");
    expect(videoCopyProblem("hd", mp4Head(), null, size(1))).toBe("not_mp4");
    expect(
      videoCopyProblem("hd", mp4Head(), { ...facts(1080, 1920), faststart: false }, size(1))
    ).toBe("not_faststart");
    expect(videoCopyProblem("hd", mp4Head(), facts(1080, 1920), size(1))).toBeNull();
  });
});

describe("storeVideoCopy", () => {
  const claim = { objectId: id, claimToken: token, copy: "hd" as const, originalBytes: 1 };

  it("stores a copy beside the video the live claim names, cached like every file", async () => {
    const bytes = fixture("pass-1280x720-main-60fps-silent.mp4");
    const { api, rpc } = service({
      video_copy_claim: { data: { object_key: key, duration_ms: null } },
    });
    expect(await storeVideoCopy(api, { ...claim, originalBytes: bytes.length }, bytes)).toBeNull();
    expect(rpc).toHaveBeenCalledWith("video_copy_claim", {
      p_object_id: id,
      p_claim_token: token,
    });
    expect(storage.putImmutableR2Bytes).toHaveBeenCalledWith(
      "verifymzansi-public",
      `${key}.hd.mp4`,
      expect.any(Buffer),
      { contentType: "video/mp4", cacheControl: "public, max-age=604800, immutable" }
    );
  });

  it("stores nothing once the claim is gone (the post was deleted, or another run took it)", async () => {
    const bytes = fixture("pass-1280x720-main-60fps-silent.mp4");
    const { api } = service({ video_copy_claim: { data: null } });
    expect(await storeVideoCopy(api, claim, bytes)).toBe("claim_gone");
    expect(storage.putImmutableR2Bytes).not.toHaveBeenCalled();
  });

  it("stores nothing that breaks the rule", async () => {
    const { api } = service({ video_copy_claim: { data: { object_key: key, duration_ms: null } } });
    expect(await storeVideoCopy(api, claim, fixture("fail-moov-at-end.mp4"))).toBe("not_faststart");
    const light = fixture("pass-1280x720-main-60fps-silent.mp4");
    expect(
      await storeVideoCopy(api, { ...claim, copy: "light", originalBytes: light.length * 2 }, light)
    ).toBe("light_size");
    expect(storage.putImmutableR2Bytes).not.toHaveBeenCalled();
  });
});

describe("finishVideoCopies", () => {
  const job = { objectId: id, claimToken: token, light: true, hd: false };
  const finish = (status: string, outcome: "done" | "busy" | "failed" = "done") => {
    const replies = { record_video_copies: { data: { status, object_key: key } } };
    const { api, rpc } = service(replies);
    return { result: finishVideoCopies(api, { ...job, outcome }), rpc };
  };

  it("records the copies with the claim's token", async () => {
    const { result, rpc } = finish("recorded");
    expect(await result).toBe("recorded");
    expect(rpc).toHaveBeenCalledWith("record_video_copies", {
      p_object_id: id,
      p_claim_token: token,
      p_light: true,
      p_converted: false,
      p_outcome: "done",
    });
    expect(storage.deleteManyFromR2).not.toHaveBeenCalled();
  });

  it("gives a busy attempt back without claiming copies", async () => {
    const { result, rpc } = finish("released", "busy");
    expect(await result).toBe("released");
    expect(rpc).toHaveBeenCalledWith(
      "record_video_copies",
      expect.objectContaining({ p_light: false, p_converted: false, p_outcome: "busy" })
    );
    expect(storage.deleteManyFromR2).not.toHaveBeenCalled();
  });

  it.each(["removed", "failed", "gave_up"])(
    "%s: deletes and purges the copies under the database's key",
    async (status) => {
      expect(await finish(status, status === "removed" ? "done" : "failed").result).toBe(status);
      const copies = [`${key}.light.mp4`, `${key}.hd.mp4`];
      expect(storage.deleteManyFromR2).toHaveBeenCalledWith("verifymzansi-public", copies);
      expect(edge.purge).toHaveBeenCalledWith(copies, expect.any(AbortSignal));
    }
  );

  it("fails when the claim is gone", async () => {
    const { api } = service({ record_video_copies: { data: null, error: { code: "PT409" } } });
    await expect(finishVideoCopies(api, { ...job, outcome: "done" })).rejects.toThrow();
  });
});
