import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canBrowserShowVideo, needsServerCover } from "@/lib/media/video-decode-client";
import { MediaUpload } from "./media-upload";

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

/** jsdom cannot read real video headers; each test states the picked clip's length. */
const pickedLength = vi.hoisted(() => ({ seconds: 30 as number | null }));
vi.mock("@/lib/media/video-length-client", async () => {
  const { videoLengthProblem } = await import("@/lib/media/video-length");
  return {
    checkPickedVideoLength: vi.fn(async (_file: Blob, limit: number) =>
      videoLengthProblem(pickedLength.seconds, limit)
    ),
  };
});

function EventVideoHarness({ maxVideoSeconds }: { maxVideoSeconds?: number }) {
  const [files, setFiles] = useState<File[]>([]);
  return (
    <MediaUpload
      id="event-video-upload"
      label="Event video"
      files={files}
      onChange={setFiles}
      accept="video/*"
      maxFiles={1}
      maxVideoSeconds={maxVideoSeconds}
    />
  );
}

function Harness() {
  const [files, setFiles] = useState<File[]>([]);

  return (
    <MediaUpload
      id="photos-upload"
      label="Photos"
      description="Add clear photos of the item."
      error="Upload at least one photo."
      files={files}
      onChange={setFiles}
      accept="image/*"
    />
  );
}

function SingleVideoHarness() {
  const [files, setFiles] = useState<File[]>([]);

  return (
    <MediaUpload
      id="video-upload"
      label="Video"
      files={files}
      onChange={setFiles}
      accept="video/*"
      maxFiles={1}
    />
  );
}

describe("MediaUpload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pickedLength.seconds = 30;
    global.URL.createObjectURL = vi.fn(() => "blob:preview-url");
    global.URL.revokeObjectURL = vi.fn();
  });

  describe("video length (M4.4)", () => {
    const pick = (name = "clip.mp4", type = "video/mp4") => {
      fireEvent.change(screen.getByLabelText("Event video"), {
        target: { files: [new File(["video"], name, { type })] },
      });
    };

    it("accepts 119 s and refuses 121 s with the real length in the message", async () => {
      pickedLength.seconds = 121;
      render(<EventVideoHarness />);
      pick("long.mp4");
      expect(
        await screen.findByText('"long.mp4": Your video is 2 min 1 s; the limit is 2 minutes.')
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remove long.mp4" })).not.toBeInTheDocument();

      pickedLength.seconds = 119;
      pick("ok.mp4");
      expect(await screen.findByRole("button", { name: "Remove ok.mp4" })).toBeInTheDocument();
    });

    it("uses the event limit: 59 s accepted, 61 s refused", async () => {
      pickedLength.seconds = 61;
      render(<EventVideoHarness maxVideoSeconds={60} />);
      pick("event.mp4");
      expect(
        await screen.findByText('"event.mp4": Your video is 1 min 1 s; the limit is 1 minute.')
      ).toBeInTheDocument();

      pickedLength.seconds = 59;
      pick("short.mp4");
      expect(await screen.findByRole("button", { name: "Remove short.mp4" })).toBeInTheDocument();
    });

    it("refuses a video whose length cannot be read", async () => {
      pickedLength.seconds = null;
      render(<EventVideoHarness />);
      pick("unknown.mp4");
      expect(
        await screen.findByText(
          "\"unknown.mp4\": We couldn't read this video's length; please export it as MP4."
        )
      ).toBeInTheDocument();
    });

    it("accepts an MP4 up to 50 MB that cannot be shown: the server converts it and makes its cover", async () => {
      vi.mocked(canBrowserShowVideo).mockResolvedValueOnce(false);
      const onChange = vi.fn();
      render(
        <MediaUpload
          id="video-upload"
          label="Video"
          files={[]}
          onChange={onChange}
          accept="video/*"
          maxFiles={1}
        />
      );
      fireEvent.change(screen.getByLabelText("Video"), {
        target: { files: [new File(["video"], "hevc.mp4", { type: "video/mp4" })] },
      });
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      const [picked] = onChange.mock.calls[0]![0] as File[];
      expect(needsServerCover(picked)).toBe(true);
      expect(
        screen.queryByText("This video format isn't supported. Try saving it as MP4.")
      ).not.toBeInTheDocument();
    });

    it("refuses a video that cannot be shown and is not an MP4 or MOV, at the field and without adding it", async () => {
      vi.mocked(canBrowserShowVideo).mockResolvedValueOnce(false);
      render(<EventVideoHarness />);
      pick("broken.webm", "video/webm");
      expect(
        await screen.findByText("This video format isn't supported. Try saving it as MP4.")
      ).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remove broken.webm" })).not.toBeInTheDocument();
    });

    it("a shown video is not marked for a server-made cover", async () => {
      const onChange = vi.fn();
      render(
        <MediaUpload
          id="video-upload"
          label="Video"
          files={[]}
          onChange={onChange}
          accept="video/*"
          maxFiles={1}
        />
      );
      fireEvent.change(screen.getByLabelText("Video"), {
        target: { files: [new File(["video"], "ok.mp4", { type: "video/mp4" })] },
      });
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      expect(needsServerCover((onChange.mock.calls[0]![0] as File[])[0])).toBe(false);
    });

    it("does not refuse a MOV the converter will handle, even if the browser cannot show it", async () => {
      vi.mocked(canBrowserShowVideo).mockResolvedValue(false);
      try {
        render(<EventVideoHarness />);
        pick("iphone.mov", "video/quicktime");
        expect(
          await screen.findByRole("button", { name: "Remove iphone.mov" })
        ).toBeInTheDocument();
        expect(
          screen.queryByText("This video format isn't supported. Try saving it as MP4.")
        ).not.toBeInTheDocument();
      } finally {
        vi.mocked(canBrowserShowVideo).mockResolvedValue(true);
      }
    });

    it("accepts a phone original over 50 MB so it can be converted before upload", async () => {
      render(<EventVideoHarness />);
      const original = new File(["video"], "phone.mp4", { type: "video/mp4" });
      Object.defineProperty(original, "size", { value: 120 * 1024 * 1024 });
      fireEvent.change(screen.getByLabelText("Event video"), { target: { files: [original] } });
      expect(await screen.findByRole("button", { name: "Remove phone.mp4" })).toBeInTheDocument();
    });
  });

  it("LIM-APP-media-image-precheck: accepts a 5 MB photo, refuses one byte more", async () => {
    render(<Harness />);
    const pick = (name: string, bytes: number) => {
      const file = new File(["jpeg-binary"], name, { type: "image/jpeg" });
      Object.defineProperty(file, "size", { value: bytes });
      fireEvent.change(screen.getByLabelText("Photos"), { target: { files: [file] } });
    };
    pick("over.jpg", 5 * 1024 * 1024 + 1);
    expect(await screen.findByText('"over.jpg" exceeds the 5 MB image limit.')).toBeInTheDocument();
    expect(screen.queryByAltText("over.jpg")).not.toBeInTheDocument();
    pick("at-limit.jpg", 5 * 1024 * 1024);
    expect(await screen.findByAltText("at-limit.jpg")).toBeInTheDocument();
  });

  it("normalizes extensionless mobile filenames before storing them in form state", async () => {
    render(<Harness />);

    const input = screen.getByLabelText("Photos");
    const file = new File(["jpeg-binary"], "1000061870", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByAltText("1000061870.jpg")).toBeInTheDocument();
    });
  });

  it("shows an inline preview message when the browser cannot render a selected file", async () => {
    render(<Harness />);

    const input = screen.getByLabelText("Photos");
    const file = new File(["jpeg-binary"], "1000061870", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByAltText("1000061870.jpg")).toBeInTheDocument();
    });

    fireEvent.error(screen.getByAltText("1000061870.jpg"));

    expect(screen.getByText(/Preview unavailable for "1000061870\.jpg"/i)).toBeInTheDocument();
    expect(screen.getByText("Preview unavailable")).toBeInTheDocument();
  });

  it("associates labels, guidance, counts, and errors with the file input", () => {
    render(<Harness />);

    const input = screen.getByLabelText("Photos");

    expect(input).toHaveAttribute("id", "photos-upload");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.getAttribute("aria-describedby")).toContain("photos-upload-description");
    expect(input.getAttribute("aria-describedby")).toContain("photos-upload-count");
    expect(input.getAttribute("aria-describedby")).toContain("photos-upload-error");
    expect(screen.getByText("Add clear photos of the item.")).toBeInTheDocument();
    expect(screen.getByText("Upload at least one photo.")).toBeInTheDocument();
    expect(screen.getByText("0 of 10 added. 10 remaining.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add photos/ })).toBeInTheDocument();
  });

  it("shows rejected files inline", async () => {
    render(<Harness />);

    const input = screen.getByLabelText("Photos");
    const file = new File(["plain"], "notes.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText("Some files were not added")).toBeInTheDocument();
    });
    expect(screen.getByText(/notes\.txt/)).toBeInTheDocument();
  });

  it("keeps visible remove and replace controls when a maxFiles=1 video is selected", async () => {
    render(<SingleVideoHarness />);

    const input = screen.getByLabelText("Video");
    const file = new File(["video"], "clip.mp4", { type: "video/mp4" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove clip.mp4" })).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: "Change clip.mp4" })).toBeInTheDocument();
    expect(screen.getByText("clip.mp4")).toBeInTheDocument();
  });

  it("shows the running count, an add tile, and an always-visible remove button per photo", async () => {
    render(<Harness />);

    const input = screen.getByLabelText("Photos");
    fireEvent.change(input, {
      target: {
        files: [
          new File(["a"], "a.jpg", { type: "image/jpeg" }),
          new File(["b"], "b.jpg", { type: "image/jpeg" }),
        ],
      },
    });

    await waitFor(() => {
      expect(screen.getByText("2 / 10")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Remove a.jpg" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add more/ })).toBeInTheDocument();
    expect(screen.getByText("Cover")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove a.jpg" }));
    await waitFor(() => {
      expect(screen.getByText("1 / 10")).toBeInTheDocument();
    });
  });

  it("shows saved media with the new picks and counts both toward the limit", () => {
    const onRemoveExisting = vi.fn();
    render(
      <MediaUpload
        id="edit-photos"
        label="Photos"
        files={[]}
        onChange={vi.fn()}
        accept="image/*"
        maxFiles={2}
        existing={[{ url: "https://cdn.example/1.jpg" }, { url: "https://cdn.example/2.jpg" }]}
        onRemoveExisting={onRemoveExisting}
      />
    );

    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add more/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Limit reached/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove Photo 2" }));
    expect(onRemoveExisting).toHaveBeenCalledWith(1);
  });

  it("accepts MOV files in video mode so submit can transcode them", async () => {
    render(<SingleVideoHarness />);

    const input = screen.getByLabelText("Video");
    const file = new File(["video"], "clip.mov", { type: "video/quicktime" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove clip.mov" })).toBeInTheDocument();
    });

    expect(screen.queryByText("Some files were not added")).not.toBeInTheDocument();
  });

  it("can remove and re-select the same maxFiles=1 video", async () => {
    render(<SingleVideoHarness />);

    const input = screen.getByLabelText("Video");
    const file = new File(["video"], "clip.mp4", { type: "video/mp4" });

    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove clip.mp4" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove clip.mp4" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Remove clip.mp4" })).not.toBeInTheDocument();
    });

    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove clip.mp4" })).toBeInTheDocument();
    });
  });

  it("probes large phone videos with a tiny slice instead of buffering up to 300 MB in RAM", async () => {
    render(<SingleVideoHarness />);
    const input = screen.getByLabelText("Video");
    const bigVideo = new File([new Uint8Array(128)], "4k-clip.mp4", { type: "video/mp4" });
    Object.defineProperty(bigVideo, "size", { value: 120 * 1024 * 1024 });
    const fullBufferSpy = vi.spyOn(bigVideo, "arrayBuffer");

    fireEvent.change(input, { target: { files: [bigVideo] } });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove 4k-clip.mp4" })).toBeInTheDocument();
    });
    expect(fullBufferSpy).not.toHaveBeenCalled();
  });

  it("accepts Android picker videos with empty or parameterized MIME types and paints iOS preview frame", async () => {
    const { container } = render(<SingleVideoHarness />);
    const input = screen.getByLabelText("Video");
    const emptyMimeVideo = new File(["video"], "whatsapp-clip.mp4", { type: "" });
    fireEvent.change(input, { target: { files: [emptyMimeVideo] } });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove whatsapp-clip.mp4" })).toBeInTheDocument();
    });
    expect(container.querySelector("video")?.getAttribute("src")).toBe("blob:preview-url#t=0.001");

    const paramMimeVideo = new File(["video"], "camera.mp4", {
      type: "video/mp4; codecs=avc1.64001f",
    });
    fireEvent.change(input, { target: { files: [paramMimeVideo] } });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove camera.mp4" })).toBeInTheDocument();
    });
  });

  it("strips #light and appends #t=0.001 on saved video previews for iOS Safari thumbnail rendering", () => {
    const { container } = render(
      <MediaUpload
        id="edit-video"
        label="Video"
        files={[]}
        onChange={vi.fn()}
        accept="video/*"
        maxFiles={1}
        existing={[
          {
            url: "https://media.verifymzansi.com/media/12345678-1234-1234-1234-1234567890ab#light",
            isVideo: true,
            label: "Current video",
          },
        ]}
      />
    );
    expect(container.querySelector("video")?.getAttribute("src")).toBe(
      "https://media.verifymzansi.com/media/12345678-1234-1234-1234-1234567890ab#t=0.001"
    );
  });

  it("omits image/heic and image/heif from default accept so iOS Safari converts HEIC natively", () => {
    render(<MediaUpload id="mixed-upload" label="Media" files={[]} onChange={vi.fn()} />);
    const input = screen.getByLabelText("Media") as HTMLInputElement;
    expect(input.accept).toContain("image/jpeg");
    expect(input.accept).toContain("video/mp4");
    expect(input.accept).not.toContain("image/heic");
    expect(input.accept).not.toContain("image/heif");
  });
});
