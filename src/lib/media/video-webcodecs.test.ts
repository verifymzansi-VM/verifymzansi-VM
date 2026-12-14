/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { convertedSize, transcodeWithWebCodecs, webCodecsAvailable } from "./video-webcodecs";

const media = vi.hoisted(() => ({
  conversion: null as null | Record<string, unknown>,
  init: vi.fn(),
  audio: null as unknown,
  output: new Uint8Array([1, 2, 3]).buffer as ArrayBuffer | null,
  disposed: 0,
}));
vi.mock("mediabunny", () => {
  class Input {
    getPrimaryAudioTrack = async () => media.audio;
    dispose = () => void media.disposed++;
  }
  class BufferTarget {
    get buffer() {
      return media.output;
    }
  }
  class Quality {
    constructor(readonly options: unknown) {}
  }
  class Passthrough {
    constructor(readonly options?: unknown) {}
  }
  return {
    ALL_FORMATS: [],
    BlobSource: Passthrough,
    BufferTarget,
    Input,
    Mp4OutputFormat: Passthrough,
    Output: Passthrough,
    Quality,
    Conversion: { init: media.init },
  };
});

const track = (video: boolean) => ({ isVideoTrack: () => video, isAudioTrack: () => !video });
function conversion(tracks = [track(true), track(false)]) {
  const value = {
    isValid: true,
    utilizedTracks: tracks,
    onProgress: undefined as undefined | ((p: number) => void),
    execute: vi.fn(async () => value.onProgress?.(0.5)),
    cancel: vi.fn(),
  };
  return value;
}
const picked = new File([new Uint8Array(10)], "clip.MOV", { type: "video/quicktime" });

beforeEach(() => {
  media.init.mockReset();
  media.audio = { sound: true };
  media.output = new Uint8Array([1, 2, 3]).buffer;
  media.disposed = 0;
});

describe("convertedSize", () => {
  it("fits 1920 x 1080 either way, keeps the shape, never upscales, stays even", () => {
    expect(convertedSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(convertedSize(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(convertedSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(convertedSize(2160, 3840)).toEqual({ width: 1080, height: 1920 });
    expect(convertedSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect(convertedSize(1201, 1201)).toEqual({ width: 1080, height: 1080 });
    expect(convertedSize(853, 479)).toEqual({ width: 854, height: 480 });
    expect(convertedSize(0, 1080)).toEqual({ width: 2, height: 2 });
  });
});

describe("transcodeWithWebCodecs", () => {
  it("is not available in a runtime without WebCodecs", () => {
    expect(webCodecsAvailable()).toBe(false);
  });

  it("converts to H.264, copies AAC audio without re-encoding, and strips metadata", async () => {
    const work = conversion();
    media.init.mockResolvedValue(work);
    const onProgress = vi.fn();
    const output = await transcodeWithWebCodecs(picked, {
      mode: "converted",
      facts: null,
      bitrate: 900_000,
      onProgress,
    });
    expect(output).toMatchObject({ name: "clip.mp4", type: "video/mp4", size: 3 });
    expect(onProgress).toHaveBeenCalledWith(50);
    const options = media.init.mock.calls[0]![0];
    expect(options.tracks).toBe("primary");
    expect(options.tags).toEqual({});
    expect(options.showWarnings).toBe(false);
    const video = await options.video({
      getDisplayWidth: async () => 1080,
      getDisplayHeight: async () => 1920,
    });
    expect(video).toMatchObject({
      width: 1080,
      height: 1920,
      codec: "avc",
      keyFrameInterval: 2,
      frameRate: 30,
      allowRotationMetadata: false,
      forceTranscode: true,
    });
    expect(video.hardwareAcceleration).toBeUndefined();
    expect(video.quality.options).toEqual({ bitrate: 900_000 });
    expect(await options.audio({ getCodec: async () => "aac" })).toEqual({});
    const nonAac = await options.audio({ getCodec: async () => "opus" });
    expect(nonAac).toMatchObject({ codec: "aac" });
    expect(nonAac.quality.options).toEqual({ bitrate: 128_000 });
    expect(media.disposed).toBe(1);
  });

  it("forces stream copying with shift tolerance for a remux", async () => {
    media.init.mockResolvedValue(conversion());
    await transcodeWithWebCodecs(picked, { mode: "remuxed", facts: null });
    const options = media.init.mock.calls[0]![0];
    expect(options.video).toBeUndefined();
    expect(options.audio).toBeUndefined();
    expect(options.copy).toEqual({ mode: "forced", shiftTolerance: 0.5 });
    expect(options.tags).toEqual({});
  });

  it("never drops the sound or the picture: it throws so FFmpeg can try", async () => {
    media.init.mockResolvedValue(conversion([track(true)]));
    await expect(
      transcodeWithWebCodecs(picked, { mode: "converted", facts: null })
    ).rejects.toThrow("cannot convert");
    media.audio = null;
    media.init.mockResolvedValue(conversion([track(false)]));
    await expect(
      transcodeWithWebCodecs(picked, { mode: "converted", facts: null })
    ).rejects.toThrow("cannot convert");
    expect(media.disposed).toBe(2);
  });

  it("stops when the preparation is cancelled", async () => {
    const work = conversion();
    media.init.mockResolvedValue(work);
    const controller = new AbortController();
    controller.abort();
    await expect(
      transcodeWithWebCodecs(picked, {
        mode: "converted",
        facts: null,
        signal: controller.signal,
      })
    ).rejects.toThrow("aborted");
    expect(work.execute).not.toHaveBeenCalled();
  });
});
