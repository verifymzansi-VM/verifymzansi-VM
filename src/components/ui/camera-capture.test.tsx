import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentryMocks = vi.hoisted(() => ({
  captureMessage: vi.fn(),
  setTag: vi.fn(),
  setContext: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureMessage: sentryMocks.captureMessage,
  withScope: (
    callback: (scope: {
      setTag: typeof sentryMocks.setTag;
      setContext: typeof sentryMocks.setContext;
    }) => void
  ) => {
    callback({ setTag: sentryMocks.setTag, setContext: sentryMocks.setContext });
  },
}));

import { CameraCapture } from "./camera-capture";

const livenessMocks = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  reset: vi.fn(),
  canCapture: vi.fn(() => true),
  status: {
    phase: "challenge",
    challenge: "blink",
    instruction: "Now blink your eyes.",
    faceOk: true,
    faceCount: 1,
    livenessPassed: false,
    supported: true,
  } as {
    phase: string;
    challenge: string | null;
    instruction: string;
    faceOk: boolean;
    faceCount: number;
    livenessPassed: boolean;
    supported: boolean;
  },
}));

vi.mock("./use-face-liveness", () => ({
  useFaceLiveness: () => ({
    status: livenessMocks.status,
    start: livenessMocks.start,
    stop: livenessMocks.stop,
    reset: livenessMocks.reset,
    canCapture: livenessMocks.canCapture,
  }),
}));

const mockGetUserMedia = vi.fn();
const mockStop = vi.fn();
const _mockToBlob = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  mockGetUserMedia.mockReset();
  mockStop.mockReset();

  // Reset liveness mock to a deterministic default (challenge in progress).
  livenessMocks.status.phase = "challenge";
  livenessMocks.status.challenge = "blink";
  livenessMocks.status.instruction = "Now blink your eyes.";
  livenessMocks.status.faceOk = true;
  livenessMocks.status.faceCount = 1;
  livenessMocks.status.livenessPassed = false;
  livenessMocks.status.supported = true;
  livenessMocks.canCapture.mockReturnValue(true);

  Object.defineProperty(global.navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: mockGetUserMedia },
  });

  Object.defineProperty(global.navigator, "permissions", {
    configurable: true,
    value: {
      query: vi.fn().mockResolvedValue({ state: "prompt" }),
    },
  });
  Object.defineProperty(global.navigator, "getUserMedia", {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(global.navigator, "webkitGetUserMedia", {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(global.navigator, "mozGetUserMedia", {
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(global.navigator, "msGetUserMedia", {
    configurable: true,
    value: undefined,
  });

  vi.stubGlobal(
    "URL",
    class MockURL extends URL {
      static createObjectURL = vi.fn(() => "blob:test-capture");
      static revokeObjectURL = vi.fn();
    }
  );
});

describe("full-screen selfie session", () => {
  it("requests the native camera view without forced portrait dimensions", async () => {
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
    await clickOpenCamera();
    await waitFor(() => expect(livenessMocks.start).toHaveBeenCalled());
    expect(mockGetUserMedia.mock.calls[0][0].video).toMatchObject({
      facingMode: "user",
      resizeMode: { ideal: "none" },
    });
    expect(mockGetUserMedia.mock.calls[0][0].video).not.toHaveProperty("height");
    expect(document.querySelector("video")).toHaveClass("object-contain");
    expect(document.querySelector("video")).not.toHaveClass("object-cover");
  });
  it("opens a modal and releases the camera when closed", async () => {
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
    await clickOpenCamera();
    expect(await screen.findByRole("dialog", { name: "Take a selfie" })).toBeVisible();
    await waitFor(() => expect(livenessMocks.start).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mockStop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /open camera/i })).toBeEnabled();
  });

  it.each(["close", "unmount"])("releases permission results arriving after %s", async (action) => {
    let resolve!: (stream: MediaStream) => void;
    mockGetUserMedia.mockImplementationOnce(
      () =>
        new Promise<MediaStream>((done) => {
          resolve = done;
        })
    );
    const { unmount } = render(
      <CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />
    );
    await clickOpenCamera();
    if (action === "close")
      fireEvent.click(await screen.findByRole("button", { name: "Close camera" }));
    else unmount();
    await act(async () => resolve(createMockStream()));
    expect(mockStop).toHaveBeenCalledOnce();
    expect(livenessMocks.start).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([true, false])(
    "automatically captures only a fresh eligible frame (eligible=%s)",
    async (eligible) => {
      mockGetUserMedia.mockResolvedValueOnce(createMockStream());
      const onCapture = vi.fn();
      const { rerender } = render(
        <CameraCapture onCapture={onCapture} facingMode="user" requireLiveness />
      );
      await clickOpenCamera();
      await waitFor(() => expect(livenessMocks.start).toHaveBeenCalled());
      const video = document.querySelector("video")!;
      Object.defineProperties(video, {
        videoWidth: { value: 720 },
        videoHeight: { value: 960 },
        readyState: { value: 4 },
      });
      const drawImage = vi.fn();
      const context = vi
        .spyOn(HTMLCanvasElement.prototype, "getContext")
        .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
      const encode = vi
        .spyOn(HTMLCanvasElement.prototype, "toBlob")
        .mockImplementation((done) => done(new Blob(["photo"], { type: "image/jpeg" })));
      livenessMocks.status.livenessPassed = true;
      livenessMocks.canCapture.mockReturnValue(eligible);
      rerender(<CameraCapture onCapture={onCapture} facingMode="user" requireLiveness />);
      if (eligible) {
        await waitFor(() => expect(onCapture).toHaveBeenCalledOnce());
        expect(onCapture).toHaveBeenCalledWith(expect.objectContaining({ type: "image/jpeg" }), {
          livenessPassed: true,
        });
        // The original pixels, at most 1,280 px on the long edge.
        expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 720, 960);
        expect(screen.getByRole("img", { name: "Captured photo" })).toBeVisible();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      } else {
        expect(encode).not.toHaveBeenCalled();
        expect(onCapture).not.toHaveBeenCalled();
      }
      context.mockRestore();
      encode.mockRestore();
    }
  );

  it("automatically previews a steady framed ID without sending it", async () => {
    const onCapture = vi.fn();
    const image = new Uint8ClampedArray(200 * 150 * 4);
    for (let y = 0; y < 150; y++)
      for (let x = 0; x < 200; x++) {
        const light = x > 14 && x < 186 && y > 21 && y < 129 ? 155 + ((x + y) % 2) * 45 : 40;
        image.set([light, light, light, 255], (y * 200 + x) * 4);
      }
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      getImageData: () => ({ data: image }),
    } as unknown as CanvasRenderingContext2D);
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((done) => done(new Blob(["sample"], { type: "image/jpeg" })));
    try {
      render(<CameraCapture facingMode="environment" documentGuide onCapture={onCapture} />);
      await clickOpenCamera();
      await screen.findByRole("button", { name: "Take photo" });
      let time = 1;
      Object.defineProperties(document.querySelector("video")!, {
        videoWidth: { value: 1200 },
        videoHeight: { value: 900 },
        readyState: { value: 4 },
        currentTime: { get: () => time++ },
      });
      await screen.findByAltText("Your ID photo", {}, { timeout: 5000 });
      expect(encode).toHaveBeenCalledOnce();
      expect(mockStop).toHaveBeenCalledOnce();
      expect(onCapture).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Use this photo" }));
      expect(onCapture).toHaveBeenCalledOnce();
    } finally {
      context.mockRestore();
      encode.mockRestore();
    }
  });

  it("stops tracks immediately when a member closes the ID camera during token issuance", async () => {
    let resolve!: (value: string) => void;
    const getCaptureToken = vi.fn(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        })
    );
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    render(
      <CameraCapture
        facingMode="environment"
        documentGuide
        onCapture={vi.fn()}
        getCaptureToken={getCaptureToken}
      />
    );
    await clickOpenCamera();
    await waitFor(() => expect(getCaptureToken).toHaveBeenCalledOnce());
    fireEvent.click(await screen.findByRole("button", { name: "Close camera" }));
    expect(mockStop).toHaveBeenCalledOnce();
    await act(async () => resolve("late-token"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector("video")).toBeNull();
  });

  it("holds the handoff selfie locally until the member confirms it", async () => {
    const onCapture = vi.fn();
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    const camera = (
      <CameraCapture
        facingMode="user"
        requireLiveness
        confirmSelfie
        onCapture={onCapture}
        getCaptureToken={async () => "selfie-token"}
      />
    );
    const { rerender } = render(camera);
    await clickOpenCamera();
    await waitFor(() => expect(livenessMocks.start).toHaveBeenCalled());
    Object.defineProperties(document.querySelector("video")!, {
      videoWidth: { value: 720 },
      videoHeight: { value: 960 },
      readyState: { value: 4 },
    });
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((done) => done(new Blob(["sample"], { type: "image/jpeg" })));
    livenessMocks.status.livenessPassed = true;
    rerender(<CameraCapture {...camera.props} />);
    await screen.findByAltText("Your selfie");
    expect(onCapture).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use this photo" }));
    expect(onCapture).toHaveBeenCalledExactlyOnceWith(expect.any(File), {
      captureToken: "selfie-token",
      livenessPassed: true,
    });
    context.mockRestore();
    encode.mockRestore();
  });

  it("starts speaking when the camera opens, and nothing cuts that first sentence off", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "Audio",
      class {
        src = "";
        paused = true;
        ended = false;
        play() {
          calls.push(this.src);
          return Promise.resolve();
        }
        pause() {
          calls.push("pause");
        }
      }
    );
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
    await clickOpenCamera();
    await waitFor(() => expect(livenessMocks.start).toHaveBeenCalled());
    expect(calls).toEqual(["/audio/selfie-guide/start.mp3"]);
    fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
    expect(calls.at(-1)).toBe("pause");
  });

  it("offers a plain photo for manual review when the moves can't be finished", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockGetUserMedia.mockResolvedValueOnce(createMockStream());
      render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
      await clickOpenCamera();
      await waitFor(() => expect(livenessMocks.start).toHaveBeenCalled());
      expect(screen.queryByRole("button", { name: "Take a plain photo" })).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(45_000);
      });
      fireEvent.click(screen.getByRole("button", { name: "Take a plain photo" }));
      expect(livenessMocks.stop).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /take photo for manual review/i })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("speaks when the face check can't run, and for the plain photo", async () => {
    const spoken: string[] = [];
    vi.stubGlobal(
      "Audio",
      class {
        src = "";
        paused = true;
        ended = false;
        play() {
          spoken.push(this.src);
          return Promise.resolve();
        }
        pause() {}
      }
    );
    livenessMocks.status.supported = false;
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
    await clickOpenCamera();
    await waitFor(() => expect(spoken.at(-1)).toBe("/audio/selfie-guide/check-screen.mp3"), {
      timeout: 3000,
    });
    fireEvent.click(screen.getByRole("button", { name: "Use manual review" }));
    expect(screen.getByText(/then press the round button/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Voice on" })).toBeInTheDocument();
    await waitFor(() => expect(spoken.at(-1)).toBe("/audio/selfie-guide/press-button.mp3"), {
      timeout: 3000,
    });
  });

  it("never labels a plain photo as a passed check", async () => {
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    // The last face reading had passed when the person chose the plain photo.
    livenessMocks.status.supported = false;
    const onCapture = vi.fn();
    render(<CameraCapture onCapture={onCapture} facingMode="user" requireLiveness />);
    await clickOpenCamera();
    const choose = await screen.findByRole("button", { name: "Use manual review" });
    livenessMocks.status.livenessPassed = true;
    const video = document.querySelector("video")!;
    Object.defineProperties(video, {
      videoWidth: { value: 720 },
      videoHeight: { value: 960 },
      readyState: { value: 4 },
    });
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((done) => done(new Blob(["photo"], { type: "image/jpeg" })));
    fireEvent.click(choose);
    const shutter = screen.queryByRole("button", { name: /take photo for manual review/i });
    if (shutter) fireEvent.click(shutter);
    await waitFor(() => expect(onCapture).toHaveBeenCalled());
    expect(onCapture.mock.calls[0][1]).toMatchObject({ livenessPassed: false });
    context.mockRestore();
    encode.mockRestore();
  });

  it("ignores a photo encoding callback after closing the camera", async () => {
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    livenessMocks.status.supported = false;
    const onCapture = vi.fn();
    render(<CameraCapture onCapture={onCapture} facingMode="user" requireLiveness />);
    await clickOpenCamera();
    fireEvent.click(await screen.findByRole("button", { name: "Use manual review" }));
    const video = document.querySelector("video")!;
    Object.defineProperties(video, {
      videoWidth: { value: 720 },
      videoHeight: { value: 960 },
      readyState: { value: 4 },
    });
    const context = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    let finish!: BlobCallback;
    const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => {
      finish = done;
    });
    fireEvent.click(screen.getByRole("button", { name: /take photo for manual review/i }));
    fireEvent.click(screen.getByRole("button", { name: "Close camera" }));
    await act(async () => finish(new Blob(["photo"], { type: "image/jpeg" })));
    expect(onCapture).not.toHaveBeenCalled();
    context.mockRestore();
    encode.mockRestore();
  });
});

afterEach(() => {
  cleanup();
});

function createMockStream() {
  return {
    getTracks: () => [{ stop: mockStop }],
  } as unknown as MediaStream;
}

/** Click "Open Camera", which should directly call getUserMedia. */
async function clickOpenCamera() {
  fireEvent.click(screen.getByRole("button", { name: /open camera/i }));
}

describe("CameraCapture", () => {
  it("renders Open Camera button initially", () => {
    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    expect(screen.getByRole("button", { name: /open camera/i })).toBeInTheDocument();
  });

  it("requests browser camera access when Open Camera is clicked", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" telemetryContext="selfie" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
    });
  });

  it("requests camera access through the legacy API when mediaDevices is unavailable", async () => {
    const stream = createMockStream();
    const legacyGetUserMedia = vi.fn(
      (
        _constraints: MediaStreamConstraints,
        onSuccess: (stream: MediaStream) => void,
        _onError: (error: unknown) => void
      ) => {
        onSuccess(stream);
      }
    );

    Object.defineProperty(global.navigator, "mediaDevices", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(global.navigator, "webkitGetUserMedia", {
      configurable: true,
      value: legacyGetUserMedia,
    });

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" telemetryContext="selfie" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(legacyGetUserMedia).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: /take photo/i })).toBeInTheDocument();
    });
    expect(mockGetUserMedia).not.toHaveBeenCalled();
  });

  it("requests camera access even if the Permissions API lookup stalls", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);

    Object.defineProperty(global.navigator, "permissions", {
      configurable: true,
      value: {
        query: vi.fn(
          () =>
            new Promise(() => {
              // Intentionally unresolved: getUserMedia must still run.
            })
        ),
      },
    });

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" telemetryContext="selfie" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
    });
  });

  it("starts camera stream after browser permission is granted", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(mockGetUserMedia).toHaveBeenCalledWith(
        expect.objectContaining({
          video: expect.objectContaining({ facingMode: "user" }),
        })
      );
    });
  });

  it("keeps Take Photo disabled until the liveness challenge passes", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);
    livenessMocks.status.livenessPassed = false;
    livenessMocks.status.supported = true;

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/now blink your eyes/i)).toBeInTheDocument();
    });

    const btn = screen.getByRole("button", { name: /complete quick face check/i });
    expect(btn).toBeDisabled();
  });

  it("enables Take Photo once the liveness challenge has passed", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);
    livenessMocks.status.livenessPassed = true;
    livenessMocks.status.supported = true;
    livenessMocks.status.instruction = "Liveness confirmed — you can take the photo.";

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
    await clickOpenCamera();

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: /take photo/i });
      expect(btn).toBeEnabled();
    });
  });

  it("allows plain capture when liveness is not required", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);
    livenessMocks.status.livenessPassed = false;
    livenessMocks.status.supported = true;

    render(<CameraCapture onCapture={vi.fn()} facingMode="environment" />);
    await clickOpenCamera();

    await waitFor(() => {
      const btn = screen.getByRole("button", { name: /take photo/i });
      expect(btn).toBeEnabled();
    });
  });

  it("requires an explicit manual-review choice when the face check is unavailable", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);
    livenessMocks.status.livenessPassed = false;
    livenessMocks.status.supported = false;

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" requireLiveness />);
    await clickOpenCamera();

    expect(
      await screen.findByRole("button", { name: /complete quick face check/i })
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /use manual review/i }));
    expect(screen.getByRole("button", { name: /take photo for manual review/i })).toBeEnabled();
    expect(screen.getByText(/a still photo alone cannot confirm/i)).toBeInTheDocument();
  });

  it("shows error message when camera access is denied", async () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    mockGetUserMedia.mockRejectedValueOnce(err);

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/your camera is blocked for verifymzansi/i)).toBeInTheDocument();
    });
    // Per-browser steps, including in-app browsers.
    expect(screen.getByText("Android (Chrome)")).toBeInTheDocument();
    expect(screen.getByText("iPhone (Safari)")).toBeInTheDocument();
    expect(screen.getByText(/inside whatsapp, facebook or instagram/i)).toBeInTheDocument();
  });

  it("shows blocked-for-site guidance when permission state is denied", async () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    mockGetUserMedia.mockRejectedValueOnce(err);

    const query = vi.fn().mockResolvedValue({ state: "denied" });
    Object.defineProperty(global.navigator, "permissions", {
      configurable: true,
      value: { query },
    });

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/your camera is blocked for verifymzansi/i)).toBeInTheDocument();
    });

    expect(query).toHaveBeenCalled();
    expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/photos from your gallery can't be used/i)).toBeInTheDocument();
  });

  it("falls back to denied guidance when permission query fails", async () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    mockGetUserMedia.mockRejectedValueOnce(err);

    const query = vi.fn().mockRejectedValue(new Error("unsupported"));
    Object.defineProperty(global.navigator, "permissions", {
      configurable: true,
      value: { query },
    });

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/your camera is blocked for verifymzansi/i)).toBeInTheDocument();
    });

    expect(query).toHaveBeenCalled();
    expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
  });

  it("shows denied guidance when permission query stalls after camera access is denied", async () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    mockGetUserMedia.mockRejectedValueOnce(err);

    const query = vi.fn(
      () =>
        new Promise(() => {
          // Intentionally unresolved to verify the error UI is not blocked.
        })
    );
    Object.defineProperty(global.navigator, "permissions", {
      configurable: true,
      value: { query },
    });

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(
      () => {
        expect(screen.getByText(/your camera is blocked for verifymzansi/i)).toBeInTheDocument();
      },
      { timeout: 2_000 }
    );

    expect(query).toHaveBeenCalled();
    expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
  });

  it("shows timeout guidance when camera start takes too long", async () => {
    mockGetUserMedia.mockImplementationOnce(
      () =>
        new Promise<MediaStream>(() => {
          // Intentionally unresolved to trigger timeout path
        })
    );

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" cameraStartTimeoutMs={1} />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/your camera didn't start/i)).toBeInTheDocument();
      expect(screen.getByText(/close other apps or tabs using the camera/i)).toBeInTheDocument();
    });
  });

  it("handles a synchronous camera API failure without waiting for timeout", async () => {
    const err = new Error("sync failure");
    err.name = "NotReadableError";
    mockGetUserMedia.mockImplementationOnce(() => {
      throw err;
    });

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" cameraStartTimeoutMs={60_000} />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/close other apps or tabs using the camera/i)).toBeInTheDocument();
    });
    expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
  });

  it("stops late camera stream after timeout", async () => {
    let resolveStream: ((stream: MediaStream) => void) | undefined;
    mockGetUserMedia.mockImplementationOnce(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveStream = resolve;
        })
    );

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" cameraStartTimeoutMs={1} />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/your camera didn't start/i)).toBeInTheDocument();
    });

    const stream = createMockStream();
    if (!resolveStream) {
      throw new Error("Expected getUserMedia resolver to be captured");
    }
    resolveStream(stream);

    await waitFor(() => {
      expect(mockStop).toHaveBeenCalled();
    });
  });

  it("prevents duplicate camera-start attempts while one is in progress", async () => {
    mockGetUserMedia.mockImplementation(
      () =>
        new Promise<MediaStream>(() => {
          // Keep pending to simulate a long-running camera start
        })
    );

    render(<CameraCapture onCapture={vi.fn()} facingMode="environment" />);
    await clickOpenCamera();

    // Wait for getUserMedia to be called once
    await waitFor(() => {
      expect(mockGetUserMedia).toHaveBeenCalledTimes(1);
    });
  });

  it("shows error message when no camera found", async () => {
    const err = new Error("not found");
    err.name = "NotFoundError";
    mockGetUserMedia.mockRejectedValue(err);

    render(<CameraCapture onCapture={vi.fn()} facingMode="environment" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/can't find a camera on this device/i)).toBeInTheDocument();
    });

    expect(mockGetUserMedia).toHaveBeenCalledTimes(3);
  });

  it("falls back to any available camera when the requested facing mode is missing", async () => {
    const err = new Error("not found");
    err.name = "NotFoundError";
    const stream = createMockStream();
    mockGetUserMedia.mockRejectedValueOnce(err);
    mockGetUserMedia.mockRejectedValueOnce(err);
    mockGetUserMedia.mockResolvedValueOnce(stream);

    render(<CameraCapture onCapture={vi.fn()} facingMode="environment" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /take photo/i })).toBeInTheDocument();
    });

    expect(mockGetUserMedia).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        video: expect.objectContaining({ facingMode: "environment" }),
      })
    );
    expect(mockGetUserMedia).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        video: true,
      })
    );
  });

  it("never offers a file or gallery upload when the camera fails", async () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    mockGetUserMedia.mockRejectedValueOnce(err);

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/your camera is blocked for verifymzansi/i)).toBeInTheDocument();
    });
    expect(document.querySelector("input[type='file']")).toBeNull();
    expect(screen.queryByText(/upload/i)).toBeNull();
    const helpLink = screen.getByRole("link", { name: /verification help/i });
    expect(helpLink).toHaveAttribute("href", "/help/verification");
  });

  it("offers Continue on your phone on a computer without a camera", async () => {
    const err = new Error("not found");
    err.name = "NotFoundError";
    mockGetUserMedia.mockRejectedValue(err);
    const onContinueOnPhone = vi.fn();

    render(
      <CameraCapture
        onCapture={vi.fn()}
        facingMode="environment"
        documentGuide
        onContinueOnPhone={onContinueOnPhone}
      />
    );
    await clickOpenCamera();

    const phone = await screen.findByRole("button", { name: /continue on your phone/i });
    fireEvent.click(phone);
    expect(onContinueOnPhone).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /try the camera again/i })).toBeInTheDocument();
  });

  it("does not offer Continue on your phone on a phone", async () => {
    const agent = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36");
    const err = new Error("not found");
    err.name = "NotFoundError";
    mockGetUserMedia.mockRejectedValue(err);

    render(
      <CameraCapture
        onCapture={vi.fn()}
        facingMode="environment"
        documentGuide
        onContinueOnPhone={vi.fn()}
      />
    );
    await clickOpenCamera();

    await screen.findByText(/can't find a camera on this device/i);
    expect(screen.queryByRole("button", { name: /continue on your phone/i })).toBeNull();
    agent.mockRestore();
  });

  it("tells members inside an in-app browser how to open the page in their browser", async () => {
    const agent = vi
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue("Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 300.0");
    render(<CameraCapture onCapture={vi.fn()} facingMode="environment" documentGuide />);
    expect(await screen.findByText(/inside an app such as whatsapp/i)).toBeInTheDocument();
    agent.mockRestore();
  });

  it("stops stream on unmount", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);

    const { unmount } = render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(mockGetUserMedia).toHaveBeenCalled();
    });

    unmount();
    expect(mockStop).toHaveBeenCalled();
  });

  it("disables buttons when disabled prop is true", () => {
    render(<CameraCapture onCapture={vi.fn()} facingMode="user" disabled />);
    expect(screen.getByRole("button", { name: /open camera/i })).toBeDisabled();
  });

  it("shows Try Again button on camera error and requests camera again on click", async () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    mockGetUserMedia.mockRejectedValueOnce(err);

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    await waitFor(() => {
      expect(screen.getByText(/your camera is blocked for verifymzansi/i)).toBeInTheDocument();
    });

    const retryBtn = screen.getByRole("button", { name: /try the camera again/i });
    expect(retryBtn).toBeInTheDocument();

    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(mockGetUserMedia).toHaveBeenCalledTimes(2);
    });
  });

  it("requests camera again when Retake is clicked", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);
    mockGetUserMedia.mockResolvedValueOnce(stream);

    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
    } as unknown as CanvasRenderingContext2D);

    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((callback) => {
        callback(new Blob(["img"], { type: "image/jpeg" }));
      });

    // Simulate a video stream that has loaded its first frame.
    const videoWidthSpy = vi
      .spyOn(HTMLVideoElement.prototype, "videoWidth", "get")
      .mockReturnValue(640);
    const videoHeightSpy = vi
      .spyOn(HTMLVideoElement.prototype, "videoHeight", "get")
      .mockReturnValue(480);
    const readyStateSpy = vi
      .spyOn(HTMLVideoElement.prototype, "readyState", "get")
      .mockReturnValue(4);

    render(<CameraCapture onCapture={vi.fn()} facingMode="user" />);
    await clickOpenCamera();

    const takePhotoBtn = await screen.findByRole("button", { name: /take photo/i });
    fireEvent.click(takePhotoBtn);

    const retakeBtn = await screen.findByRole("button", { name: /retake/i });
    fireEvent.click(retakeBtn);

    await waitFor(() => {
      expect(mockGetUserMedia).toHaveBeenCalledTimes(2);
    });

    getContextSpy.mockRestore();
    toBlobSpy.mockRestore();
    videoWidthSpy.mockRestore();
    videoHeightSpy.mockRestore();
    readyStateSpy.mockRestore();
  });

  it("does not capture a photo before the video stream has a frame", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);

    const onCapture = vi.fn();
    render(<CameraCapture onCapture={onCapture} facingMode="user" />);
    await clickOpenCamera();

    const takePhotoBtn = await screen.findByRole("button", { name: /take photo/i });
    fireEvent.click(takePhotoBtn);

    // jsdom videos never load (videoWidth 0 / readyState 0), so the capture
    // guard must block the blank-frame capture.
    expect(onCapture).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /retake/i })).not.toBeInTheDocument();
    // The member is told why nothing happened.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The camera is still starting. Try again in a moment."
    );
  });

  it("asks for a capture token when the camera starts and stops the camera without one", async () => {
    mockGetUserMedia.mockResolvedValueOnce(createMockStream());
    const getCaptureToken = vi.fn().mockResolvedValue(null);
    render(
      <CameraCapture
        onCapture={vi.fn()}
        facingMode="environment"
        documentGuide
        getCaptureToken={getCaptureToken}
      />
    );
    await clickOpenCamera();
    expect(await screen.findByText(/couldn't prepare the camera/i)).toBeInTheDocument();
    expect(getCaptureToken).toHaveBeenCalledTimes(1);
    expect(mockStop).toHaveBeenCalled();
    expect(document.querySelector("video")).toBeNull();
  });

  it("asks the member to check an ID photo before it is used, as a 0.85 JPEG", async () => {
    const stream = createMockStream();
    mockGetUserMedia.mockResolvedValueOnce(stream);
    mockGetUserMedia.mockResolvedValueOnce(stream);
    const drawImage = vi.fn();
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
      getImageData: () => ({ data: new Uint8ClampedArray(4 * 320 * 180).fill(120) }),
    } as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((callback) => {
        callback(new Blob(["img"], { type: "image/jpeg" }));
      });
    const widthSpy = vi
      .spyOn(HTMLVideoElement.prototype, "videoWidth", "get")
      .mockReturnValue(3840);
    const heightSpy = vi
      .spyOn(HTMLVideoElement.prototype, "videoHeight", "get")
      .mockReturnValue(2160);
    const readySpy = vi.spyOn(HTMLVideoElement.prototype, "readyState", "get").mockReturnValue(4);
    const onCapture = vi.fn();
    const onReviewChange = vi.fn();

    render(
      <CameraCapture
        onCapture={onCapture}
        facingMode="environment"
        documentGuide
        onReviewChange={onReviewChange}
        getCaptureToken={async () => "token-from-camera-start"}
      />
    );
    await clickOpenCamera();
    expect(mockGetUserMedia.mock.calls[0][0].video).toMatchObject({
      facingMode: { ideal: "environment" },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    });
    fireEvent.click(await screen.findByRole("button", { name: /take photo/i }));

    expect(await screen.findByText("Photo taken")).toBeInTheDocument();
    expect(screen.getByText(/can you read your name and id number/i)).toBeInTheDocument();
    expect(onCapture).not.toHaveBeenCalled();
    expect(onReviewChange).toHaveBeenLastCalledWith(true);
    expect(toBlobSpy.mock.calls[0][1]).toBe("image/jpeg");
    expect(toBlobSpy.mock.calls[0][2]).toBe(0.85);
    // The long edge is capped at 2,000 px.
    expect(drawImage).toHaveBeenCalledWith(expect.any(HTMLVideoElement), 0, 0, 2000, 1125);

    fireEvent.click(screen.getByRole("button", { name: /use this photo/i }));
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture.mock.calls[0][0]).toBeInstanceOf(File);
    expect(onCapture.mock.calls[0][0].type).toBe("image/jpeg");
    expect(onCapture.mock.calls[0][1]).toEqual({
      livenessPassed: false,
      captureToken: "token-from-camera-start",
    });

    getContextSpy.mockRestore();
    toBlobSpy.mockRestore();
    widthSpy.mockRestore();
    heightSpy.mockRestore();
    readySpy.mockRestore();
  });
});
