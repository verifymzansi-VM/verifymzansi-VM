import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationServiceApi } from "./service-api";
import type { VideoFileFacts } from "../media/video-length";
import { MAX_KEPT_VIDEO_BITS_PER_SECOND } from "../media/video-rule";

vi.mock("server-only", () => ({}));
const storage = vi.hoisted(() => ({
  copyR2Object: vi.fn(async (_from: string, _to: string, _file: string) => false),
  putR2Bytes: vi.fn(async () => undefined),
  getR2ObjectStream: vi.fn(async (_bucket: string, _key: string) => null as unknown),
  deleteFromR2: vi.fn(async () => undefined),
  deleteManyFromR2: vi.fn(async () => []),
}));
vi.mock("../services/storage", () => storage);
const edge = vi.hoisted(() => ({ purge: vi.fn(async () => undefined), on: true }));
vi.mock("./retention-jobs", () => ({
  cloudflareEdgePurge: () => (edge.on ? { purge: edge.purge } : null),
}));

const cover = vi.hoisted(() => ({
  copies: vi.fn(async () => undefined),
  save: vi.fn(async () => undefined),
  size: { width: 1080, height: 608 } as { width: number; height: number } | null,
}));
vi.mock("./media-upload", () => ({ storePhotoDisplayCopies: cover.copies }));
vi.mock("../media/images-allowance", () => ({
  openImagesAllowance: async () => ({ save: cover.save }),
}));
vi.mock("../utils/image-dimensions", () => ({ getImageDimensions: () => cover.size }));

const {
  checkVideoCopiesHealth,
  claimVideoCopyJobs,
  finishVideoCopies,
  moveWithheldVideos,
  openVideoCopySource,
  storeVideoCopy,
  storeVideoCover,
  videoCopyProblem,
  videoCoverNeeded,
} = await import("./video-copy-jobs");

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
  vi.clearAllMocks();
  storage.getR2ObjectStream.mockImplementation(async () => null);
  edge.on = true;
});

describe("claimVideoCopyJobs", () => {
  const row = { object_id: id, object_key: key, claim_token: token, size_bytes: 4_000_000 };

  it("claims a video with its claim token, size and whether it is converted", async () => {
    const { api, rpc } = service({ claim_video_copy_jobs: { data: [{ ...row, convert: true }] } });
    const jobs = await claimVideoCopyJobs(api, 1);
    expect(rpc).toHaveBeenCalledWith("claim_video_copy_jobs", { p_limit: 1 });
    expect(jobs).toEqual([
      { objectId: id, claimToken: token, sizeBytes: 4_000_000, convert: true },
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

describe("openVideoCopySource", () => {
  const live = { video_copy_claim: { data: { object_key: key, duration_ms: null } } };
  const file = { body: {} as ReadableStream<Uint8Array>, size: 1 };

  it("reads a held original from the private bucket first, the played file from the public one", async () => {
    storage.getR2ObjectStream.mockImplementation(async (bucket: string) =>
      bucket === "verifymzansi-private" ? file : null
    );
    const { api } = service(live);
    const claim = { objectId: id, claimToken: token };
    expect(await openVideoCopySource(api, { ...claim, source: "original" })).toBe(file);
    expect(storage.getR2ObjectStream).toHaveBeenCalledWith("verifymzansi-private", key);
    storage.getR2ObjectStream.mockClear();
    expect(await openVideoCopySource(api, { ...claim, source: "played" })).toBeNull();
    expect(storage.getR2ObjectStream).toHaveBeenCalledExactlyOnceWith("verifymzansi-public", key);
  });

  it("reads nothing once the claim is gone", async () => {
    const { api } = service({ video_copy_claim: { data: null } });
    expect(
      await openVideoCopySource(api, { objectId: id, claimToken: token, source: "original" })
    ).toBeNull();
    expect(storage.getR2ObjectStream).not.toHaveBeenCalled();
  });
});

describe("videoCopyProblem", () => {
  const size = (bytes: number) => ({ bytes, durationMs: null });

  it("accepts a light copy that is small and smaller than its source", () => {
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

describe("the container's encoder settings", () => {
  // The container (containers/video-copies/server.mjs) caps each copy's video
  // with a maxrate and a buffer: over any stretch of T seconds it writes at
  // most maxrate x T + buffer bits. With the audio (10% over its nominal rate)
  // and room for the MP4 boxes, a clip of 1 second or more stays under the
  // keep rule's average, so videoCopyProblem never refuses a copy for it.
  const server = readFileSync("containers/video-copies/server.mjs", "utf8");
  it.each(["hd", "light"])(
    "%s: even a 1-second clip stays under the keep rule's average bitrate",
    (mode) => {
      // The mode's own settings (its line in MODES, then the first of each flag).
      const block = server.slice(server.indexOf(`  ${mode}: [`));
      const bits = (flag: string) => {
        const start = block.indexOf(`"${flag}", "`) + flag.length + 5;
        const value = Number(block.slice(start, block.indexOf('k"', start)));
        expect(value).toBeGreaterThan(0);
        return value * 1000;
      };
      const worst = bits("-maxrate") + bits("-bufsize") + bits("-b:a") * 1.1 + 64_000;
      expect(worst).toBeLessThanOrEqual(MAX_KEPT_VIDEO_BITS_PER_SECOND);
    }
  );

  it("hd: a server conversion never targets more than the source's own bitrate (finding 268)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { hdMaxrateKbps } = await import("../../../containers/video-copies/server.mjs");
    // A 2.3 MB, 11 s iPhone HEVC clip (about 1.7 Mbps) is capped at its own rate.
    expect(hdMaxrateKbps(2_300_000, 11)).toBe(1673);
    // A tiny original still gets a watchable 600 kbps; a large one the 3 Mbps cap.
    expect(hdMaxrateKbps(900_000, 60)).toBe(600);
    expect(hdMaxrateKbps(150_000_000, 120)).toBe(3000);
    // A length that cannot be read keeps the 3 Mbps cap.
    expect(hdMaxrateKbps(2_300_000, 0)).toBe(3000);
  });

  it("writes 2-second keyframes, caps light-copy long edge for Level 3.1, uses CRF-capped VBR for light while preserving HD CRF 23, and tone-maps HDR covers to full range", () => {
    expect(server).toContain('"-g", "60"');
    expect(server).toContain("if(gte(iw,ih),1280,540)");
    expect(server).toContain('"-crf", "26", "-maxrate", "900k", "-bufsize", "1800k"');
    expect(server).toContain('"-crf", "23", "-maxrate", "3000k", "-bufsize", "750k"');
    expect(server).toContain("r=pc,format=yuvj420p");
    expect(server).toContain("pin=bt2020");
  });
});

describe("storeVideoCopy", () => {
  const claim = { objectId: id, claimToken: token, copy: "hd" as const, originalBytes: 1 };
  const live = { video_copy_claim: { data: { object_key: key, duration_ms: null } } };

  it("stores a converted file in place of the original, replacing what is there, then purges it", async () => {
    const bytes = fixture("pass-1280x720-main-60fps-silent.mp4");
    const { api, rpc } = service(live);
    expect(await storeVideoCopy(api, { ...claim, originalBytes: bytes.length }, bytes)).toBeNull();
    expect(rpc).toHaveBeenCalledWith("video_copy_claim", {
      p_object_id: id,
      p_claim_token: token,
    });
    expect(storage.putR2Bytes).toHaveBeenCalledWith("verifymzansi-public", key, bytes, {
      contentType: "video/mp4",
      cacheControl: "public, max-age=604800, immutable",
    });
    expect(edge.purge).toHaveBeenCalledWith([key], expect.any(AbortSignal));
  });

  it("refuses a light copy over 540p before storing anything", async () => {
    const light = fixture("pass-1280x720-main-60fps-silent.mp4");
    const { api } = service(live);
    // A 720p file is too large for a light copy; the rule is checked first.
    expect(
      await storeVideoCopy(api, { ...claim, copy: "light", originalBytes: light.length * 2 }, light)
    ).toBe("light_size");
    expect(storage.putR2Bytes).not.toHaveBeenCalled();
  });

  it("fails the attempt when the converted file's edge purge fails (a retry purges again)", async () => {
    const bytes = fixture("pass-1280x720-main-60fps-silent.mp4");
    edge.purge.mockRejectedValueOnce(new Error("purge refused"));
    const { api } = service(live);
    await expect(
      storeVideoCopy(api, { ...claim, originalBytes: bytes.length }, bytes)
    ).rejects.toThrow("purge refused");
  });

  it("fails when storage does not confirm the write", async () => {
    const bytes = fixture("pass-1280x720-main-60fps-silent.mp4");
    storage.putR2Bytes.mockRejectedValueOnce(new Error("R2 write was not confirmed"));
    const { api } = service(live);
    await expect(
      storeVideoCopy(api, { ...claim, originalBytes: bytes.length }, bytes)
    ).rejects.toThrow();
  });

  it("stores nothing once the claim is gone (the post was deleted, or another run took it)", async () => {
    const bytes = fixture("pass-1280x720-main-60fps-silent.mp4");
    const { api } = service({ video_copy_claim: { data: null } });
    expect(await storeVideoCopy(api, claim, bytes)).toBe("claim_gone");
    expect(storage.putR2Bytes).not.toHaveBeenCalled();
  });

  it("stores nothing that breaks the rule", async () => {
    const { api } = service(live);
    expect(await storeVideoCopy(api, claim, fixture("fail-moov-at-end.mp4"))).toBe("not_faststart");
    expect(storage.putR2Bytes).not.toHaveBeenCalled();
  });
});

describe("finishVideoCopies", () => {
  const job = { objectId: id, claimToken: token, light: true, hd: false };
  const finish = (
    status: string,
    outcome: "done" | "busy" | "failed" = "done",
    more: Partial<typeof job> = {}
  ) => {
    const replies = { record_video_copies: { data: { status, object_key: key } } };
    const { api, rpc } = service(replies);
    return { result: finishVideoCopies(api, { ...job, ...more, outcome }), rpc };
  };

  it("records the copies with the claim's token (a converted file is never a separate copy)", async () => {
    const { result, rpc } = finish("recorded", "done", { hd: true });
    expect(await result).toBe("recorded");
    expect(rpc).toHaveBeenCalledWith("record_video_copies", {
      p_object_id: id,
      p_claim_token: token,
      p_light: true,
      p_converted: false,
      p_outcome: "done",
    });
  });

  it("once a conversion is recorded, deletes the held original only", async () => {
    expect(await finish("recorded", "done", { hd: true }).result).toBe("recorded");
    expect(storage.deleteFromR2).toHaveBeenCalledExactlyOnceWith("verifymzansi-private", key);
    expect(storage.deleteManyFromR2).not.toHaveBeenCalled();
  });

  it("deletes nothing when only a light copy was made", async () => {
    expect(await finish("recorded").result).toBe("recorded");
    expect(storage.deleteFromR2).not.toHaveBeenCalled();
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

  it("removed: deletes and purges the copies under the database's key", async () => {
    expect(await finish("removed", "done").result).toBe("removed");
    const copies = [`${key}.light.mp4`];
    expect(storage.deleteManyFromR2).toHaveBeenCalledWith("verifymzansi-public", copies);
    expect(edge.purge).toHaveBeenCalledWith(copies, expect.any(AbortSignal));
  });

  it.each(["done", "failed", "busy"] as const)(
    "removed during a conversion job (%s): deletes the file at the video's address too",
    async (outcome) => {
      // The converted file may have been stored there even when a later step
      // failed (its purge, say); the original is private.
      expect(await finish("removed", outcome, { light: false, hd: true }).result).toBe("removed");
      const keys = [`${key}.light.mp4`, key];
      expect(storage.deleteManyFromR2).toHaveBeenCalledWith("verifymzansi-public", keys);
      expect(edge.purge).toHaveBeenCalledWith(keys, expect.any(AbortSignal));
    }
  );

  it.each(["failed", "gave_up"])(
    "%s: deletes nothing (recorded copies keep playing; a later attempt replaces what this one stored)",
    async (status) => {
      expect(await finish(status, "failed").result).toBe(status);
      expect(storage.deleteManyFromR2).not.toHaveBeenCalled();
      expect(storage.deleteFromR2).not.toHaveBeenCalled();
    }
  );

  it("fails when the claim is gone", async () => {
    const { api } = service({ record_video_copies: { data: null, error: { code: "PT409" } } });
    await expect(finishVideoCopies(api, { ...job, outcome: "done" })).rejects.toThrow();
  });
});

describe("checkVideoCopiesHealth", () => {
  const error = vi.spyOn(console, "error");
  beforeEach(() => error.mockImplementation(() => {}));
  const alerts = () =>
    error.mock.calls.map(([line]) => String(line)).filter((l) => /ALERT/.test(l));

  it("alerts when posted videos wait over an hour or gave up", async () => {
    const { api, rpc } = service({ video_copies_health: { data: { waiting: 2, gave_up: 1 } } });
    expect(await checkVideoCopiesHealth(api)).toEqual({ waiting: 2, gave_up: 1 });
    expect(rpc).toHaveBeenCalledWith("video_copies_health", {});
    expect(alerts()).toEqual([expect.stringContaining("ALERT posted videos without copies")]);
    expect(alerts()[0]).toContain("select api.requeue_video_copies();");
  });

  it("stays quiet when nothing waits, and never fails the job", async () => {
    const quiet = service({ video_copies_health: { data: { waiting: 0, gave_up: 0 } } });
    expect(await checkVideoCopiesHealth(quiet.api)).toEqual({ waiting: 0, gave_up: 0 });
    const broken = service({ video_copies_health: { data: null, error: { code: "42883" } } });
    expect(await checkVideoCopiesHealth(broken.api)).toBeNull();
    expect(alerts()).toEqual([]);
  });
});

describe("moveWithheldVideos", () => {
  const env = {
    R2_PUBLIC_BUCKET: "pub",
    R2_PRIVATE_BUCKET: "priv",
  } as unknown as NodeJS.ProcessEnv;
  const light = `${key}.light.mp4`;
  const moveRow = (
    move: "withhold" | "restore",
    extra: { light?: boolean; held?: boolean } = {}
  ) => ({
    object_id: id,
    object_key: key,
    move,
    light: true,
    held: false,
    ...extra,
  });
  /** Storage holding these bucket/key files. */
  const files = (...stored: string[]) => {
    storage.copyR2Object.mockImplementation(async (from: string, _to: string, file: string) =>
      stored.includes(`${from}/${file}`)
    );
  };
  const moves = (rows: unknown[], status = "withheld") =>
    service({
      claim_withheld_video_moves: { data: rows },
      record_withheld_video_move: { data: { status } },
    });

  it("withholds: copies the video and its light copy to the private bucket, deletes them, purges, records", async () => {
    files(`pub/${key}`, `pub/${light}`);
    const { api, rpc } = moves([moveRow("withhold")]);
    expect(await moveWithheldVideos(api, env)).toBe(1);
    expect(rpc).toHaveBeenCalledWith("claim_withheld_video_moves", { p_limit: 2 });
    for (const file of [key, light]) {
      expect(storage.copyR2Object).toHaveBeenCalledWith("pub", "priv", file, {
        contentType: "video/mp4",
        cacheControl: "private, no-store",
      });
      expect(storage.deleteFromR2).toHaveBeenCalledWith("pub", file);
    }
    // Copied before deleted: nothing is lost when a step fails.
    expect(storage.copyR2Object.mock.invocationCallOrder[0]).toBeLessThan(
      storage.deleteFromR2.mock.invocationCallOrder[0]!
    );
    expect(edge.purge).toHaveBeenCalledWith([key, light], expect.any(AbortSignal));
    expect(rpc).toHaveBeenCalledWith("record_withheld_video_move", {
      p_object_id: id,
      p_move: "withhold",
      p_moved: true,
    });
  });

  it("restores to the public bucket and purges the key; a held video's own key never moves", async () => {
    files(`priv/${key}`, `priv/${light}`);
    const { api } = moves([moveRow("restore", { held: true })], "restored");
    expect(await moveWithheldVideos(api, env)).toBe(1);
    expect(storage.copyR2Object).toHaveBeenCalledExactlyOnceWith(
      "priv",
      "pub",
      light,
      expect.objectContaining({ contentType: "video/mp4" })
    );
    expect(storage.deleteFromR2).toHaveBeenCalledExactlyOnceWith("priv", light);
    // A cached "not found" of the public address goes.
    expect(edge.purge).toHaveBeenCalledWith([light], expect.any(AbortSignal));
  });

  it("a file already moved is skipped; a held video with no light copy only records", async () => {
    files();
    const { api, rpc } = moves([moveRow("withhold", { held: true, light: false })]);
    expect(await moveWithheldVideos(api, env)).toBe(1);
    expect(storage.copyR2Object).not.toHaveBeenCalled();
    expect(edge.purge).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "record_withheld_video_move",
      expect.objectContaining({ p_moved: true })
    );
  });

  it("a failed purge fails the move, so the next run purges again", async () => {
    files(`pub/${key}`);
    edge.purge.mockRejectedValueOnce(new Error("purge refused"));
    const { api, rpc } = moves([moveRow("withhold", { light: false })], "failed");
    expect(await moveWithheldVideos(api, env)).toBe(0);
    expect(rpc).toHaveBeenCalledWith("record_withheld_video_move", {
      p_object_id: id,
      p_move: "withhold",
      p_moved: false,
    });
  });

  it("refuses unexpected rows and failed claims", async () => {
    await expect(
      moveWithheldVideos(moves([{ ...moveRow("withhold"), object_key: "listings/a.mp4" }]).api, env)
    ).rejects.toThrow();
    await expect(
      moveWithheldVideos(
        service({ claim_withheld_video_moves: { data: null, error: { code: "x" } } }).api,
        env
      )
    ).rejects.toThrow();
  });
});

describe("storeVideoCover", () => {
  const live = { video_cover_needed: { data: true } };
  const jpeg = (bytes = 64) => {
    const file = new Uint8Array(bytes);
    file.set([0xff, 0xd8, 0xff, 0xe0]);
    return file;
  };
  const env = { R2_PUBLIC_BUCKET: "pub" } as unknown as NodeJS.ProcessEnv;
  beforeEach(() => {
    cover.size = { width: 1080, height: 608 };
  });

  it("stores the JPEG and its display copies at a new photo key, then records it", async () => {
    const { api, rpc } = service({
      ...live,
      record_video_cover: { data: { status: "recorded", posts: 2 } },
    });
    const bytes = jpeg();
    expect(await storeVideoCover(api, { objectId: id, claimToken: token }, bytes, env)).toBeNull();
    const [, stored] = storage.putR2Bytes.mock.calls[0] as unknown as [string, string];
    expect(stored).toMatch(/^media\/[0-9a-f-]{36}$/);
    expect(storage.putR2Bytes).toHaveBeenCalledWith("pub", stored, bytes, {
      contentType: "image/jpeg",
      cacheControl: expect.any(String),
    });
    expect(cover.copies).toHaveBeenCalledWith(stored, bytes, 1080, expect.anything(), env);
    expect(cover.save).toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("record_video_cover", {
      p_object_id: id,
      p_claim_token: token,
      p_cover_key: stored,
      p_size: 64,
      p_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      p_width: 1080,
      p_height: 608,
    });
    expect(storage.deleteManyFromR2).not.toHaveBeenCalled();
  });

  it("makes nothing when no post needs a cover: no check, no storage, no record", async () => {
    const { api, rpc } = service({ video_cover_needed: { data: false } });
    // Even a picture that would be refused does not fail the attempt then.
    expect(
      await storeVideoCover(api, { objectId: id, claimToken: token }, new Uint8Array(64), env)
    ).toBeNull();
    expect(rpc).toHaveBeenCalledWith("video_cover_needed", {
      p_object_id: id,
      p_claim_token: token,
    });
    expect(rpc).not.toHaveBeenCalledWith("record_video_cover", expect.anything());
    expect(storage.putR2Bytes).not.toHaveBeenCalled();
    expect(cover.copies).not.toHaveBeenCalled();
    expect(cover.save).not.toHaveBeenCalled();
  });

  it("asks the database whether a cover is needed, while the claim is live", async () => {
    const claim = { objectId: id, claimToken: token };
    expect(await videoCoverNeeded(service({ video_cover_needed: { data: true } }).api, claim)).toBe(
      true
    );
    expect(
      await videoCoverNeeded(
        service({ video_cover_needed: { data: null, error: { code: "PT409" } } }).api,
        claim
      )
    ).toBe("claim_gone");
    await expect(
      videoCoverNeeded(
        service({ video_cover_needed: { data: null, error: { code: "XX000" } } }).api,
        claim
      )
    ).rejects.toThrow();
  });

  it("deletes what it stored when no post needs it, or when the claim is gone", async () => {
    const notNeeded = service({ ...live, record_video_cover: { data: { status: "not_needed" } } });
    expect(
      await storeVideoCover(notNeeded.api, { objectId: id, claimToken: token }, jpeg(), env)
    ).toBeNull();
    expect(storage.deleteManyFromR2).toHaveBeenCalledWith("pub", [
      expect.stringMatching(/^media\//),
      expect.stringMatching(/\.w800\.webp$/),
    ]);
    vi.clearAllMocks();
    const gone = service({ ...live, record_video_cover: { data: null, error: { code: "PT409" } } });
    expect(await storeVideoCover(gone.api, { objectId: id, claimToken: token }, jpeg(), env)).toBe(
      "claim_gone"
    );
    expect(storage.deleteManyFromR2).toHaveBeenCalledOnce();
    const before = service({ video_cover_needed: { data: null, error: { code: "PT409" } } });
    expect(
      await storeVideoCover(before.api, { objectId: id, claimToken: token }, jpeg(), env)
    ).toBe("claim_gone");
  });

  it("fails the attempt but keeps the files when the record call fails (its answer may be lost)", async () => {
    const broken = service({
      ...live,
      record_video_cover: { data: null, error: { code: "XX000" } },
    });
    await expect(
      storeVideoCover(broken.api, { objectId: id, claimToken: token }, jpeg(), env)
    ).rejects.toThrow();
    expect(storage.putR2Bytes).toHaveBeenCalledOnce();
    expect(storage.deleteManyFromR2).not.toHaveBeenCalled();
  });

  it("LIM-APP-video-cover-size: refuses a picture over 5 MB, over 1080 px or not a JPEG", async () => {
    const { api } = service({ ...live, record_video_cover: { data: { status: "recorded" } } });
    const store = (bytes: Uint8Array) =>
      storeVideoCover(api, { objectId: id, claimToken: token }, bytes, env);
    expect(await store(jpeg(5_242_880))).toBeNull();
    expect(await store(jpeg(5_242_881))).toBe("not_jpeg");
    expect(await store(new Uint8Array(64))).toBe("not_jpeg");
    cover.size = { width: 1081, height: 600 };
    expect(await store(jpeg())).toBe("not_jpeg");
  });
});
