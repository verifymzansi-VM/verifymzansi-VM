import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  SOCIAL_SHARE_WORDING,
  SOCIAL_SHARE_WORDING_VERSION,
  socialShareOffered,
} from "@/lib/social-share";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  expectFoundationPostFields,
  installFoundationPostFetch,
  SERVED_POSTING_TERMS,
} from "@/test/foundation-post-transport";
import CreateBusinessPage from "./page";
import { prepareVideoUpload } from "@/lib/media/compress-before-upload";
import { extractVideoFrame } from "@/lib/media/video-frame";
import { useRouter, useSearchParams } from "next/navigation";
import { useToast } from "@/hooks/use-toast";
import { BUSINESS_CATEGORIES } from "@/lib/constants/categories";
import { checkUploadServiceReachable } from "@/lib/utils/upload-preflight";

type MockAuthState = {
  user: { id: string; email?: string | null } | null;
  profile: Record<string, unknown> | null;
  isLoading: boolean;
};

const { useAuthMock } = vi.hoisted(() => ({
  useAuthMock: vi.fn<() => MockAuthState>(() => ({ user: null, profile: null, isLoading: false })),
}));
const { businessLayoutRouterSpy } = vi.hoisted(() => ({
  businessLayoutRouterSpy: vi.fn(),
}));

// Uploads with a progress bar use XHR; these tests stub fetch, so send them there.
vi.mock("@/lib/utils/xhr-upload", () => ({
  xhrFetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

vi.mock("next/navigation", () => ({
  useRouter: vi.fn(),
  usePathname: vi.fn().mockReturnValue("/post/create-business"),
  useSearchParams: vi.fn(),
}));

// jsdom cannot read real video headers: the test clips are 30 s long.
vi.mock("@/lib/media/video-length-client", () => ({
  checkPickedVideoLength: vi.fn(async () => null),
  readVideoLengthSeconds: vi.fn(async () => 30),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: useAuthMock,
}));

vi.mock("@/lib/utils/csrf-client", () => ({
  ensureCsrfTokenReady: vi.fn().mockResolvedValue("test-csrf-token"),
  withCsrfHeaders: (headers?: HeadersInit) => new Headers(headers),
}));

vi.mock("@/lib/utils/upload-preflight", () => ({
  checkUploadServiceReachable: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/media/compress-before-upload", () => ({
  prepareVideoUpload: vi.fn(async (file: File) => ({ file, source: "kept" })),
}));

// A submit made before a cover was chosen takes a frame from the prepared video.
vi.mock("@/lib/media/video-frame", () => ({
  extractVideoFrame: vi.fn(
    async (file: File) => new File(["frame"], `${file.name}_poster.jpg`, { type: "image/jpeg" })
  ),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    prefetch?: boolean;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/layout/header", () => ({
  Header: () => <header data-testid="header">Header</header>,
}));

vi.mock("@/components/layout/footer", () => ({
  Footer: () => <footer data-testid="footer">Footer</footer>,
}));

vi.mock("@/components/layout/page-header", () => ({
  PageHeader: ({ title, description }: { title: string; description?: string }) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
  ),
}));

vi.mock("@/components/billing/plan-gate", () => ({
  PlanGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  usePlanEntitlements: () => ({
    maxPhotos: 5,
    maxVideos: 0,
    videoAllowed: true,
    packageRunning: false,
  }),
}));

vi.mock("@/components/ui/media-upload", () => ({
  MediaUpload: ({
    label,
    error,
    onChange,
  }: {
    label: string;
    error?: string;
    onChange?: (files: File[]) => void;
  }) => {
    const normalizedLabel = label.toLowerCase();
    const isThumbnail = normalizedLabel.includes("thumbnail");
    const isVideo = normalizedLabel.includes("video") && !isThumbnail;
    const createFile = (name: string, type: string) => new File(["mock"], name, { type });
    const files =
      normalizedLabel.includes("profile photos") || normalizedLabel.includes("mall photos")
        ? [createFile("photo-1.png", "image/png"), createFile("photo-2.png", "image/png")]
        : [
            createFile(
              isVideo ? "clip.mp4" : isThumbnail ? "thumb.png" : "image.png",
              isVideo ? "video/mp4" : "image/png"
            ),
          ];

    return (
      <div>
        <button type="button" onClick={() => onChange?.(files)}>
          {label}
        </button>
        {error ? <p>{error}</p> : null}
      </div>
    );
  },
}));

vi.mock("@/lib/constants/sa-provinces", () => ({
  getProvinceNames: () => ["Gauteng", "Western Cape"],
  getCitiesForProvince: (province: string) =>
    province === "Gauteng" ? ["Johannesburg", "Pretoria"] : [],
  getTownsForCity: () => [],
}));

vi.mock("@/components/business/layouts/business-layout-router", () => ({
  BusinessLayoutRouter: (props: {
    business: { business_name: string };
    layoutMode?: "public" | "review";
  }) => {
    businessLayoutRouterSpy(props);
    return <div data-testid="layout-router">{props.business.business_name}</div>;
  },
}));

describe("CreateBusinessPage", () => {
  const mockPush = vi.fn();
  const mockToast = vi.fn();
  let fetchMock: Mock;
  let postingTermsFetch: Mock;
  let termsLoaded: () => Promise<void>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    (useRouter as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ push: mockPush });
    (useToast as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ toast: mockToast });
    (useSearchParams as unknown as ReturnType<typeof vi.fn>).mockReturnValue(new URLSearchParams());
    // The account's verified number: Call and WhatsApp publish it.
    useAuthMock.mockReturnValue({
      user: null,
      profile: { phone: "0821234567" },
      isLoading: false,
    });
    global.URL.createObjectURL = vi.fn(() => "blob:business-media-preview");
    global.URL.revokeObjectURL = vi.fn();
    ({
      api: fetchMock,
      terms: postingTermsFetch,
      termsLoaded,
    } = installFoundationPostFetch(vi.fn()));
  });

  // Ticks the terms and answers the social media sharing question, which the
  // form asks while the served terms offer sharing (src/lib/social-share.ts).
  function acceptBusinessTerms() {
    fireEvent.click(screen.getByLabelText(/I accept the VerifyMzansi posting terms/i));
    answerSharing();
  }

  // The question shows once the served terms have loaded and offer sharing.
  function answerSharing(granted = false) {
    if (!socialShareOffered(SERVED_POSTING_TERMS.version)) return;
    const answer = screen.queryByLabelText(
      granted ? SOCIAL_SHARE_WORDING.yes : SOCIAL_SHARE_WORDING.no
    );
    if (answer) fireEvent.click(answer);
  }

  function fillCoreBusinessFields({
    businessName = "Nomsa Fashion",
    category = "fashion_accessories",
  } = {}) {
    fireEvent.change(screen.getByLabelText(/Business Name/i), {
      target: { value: businessName },
    });
    // Description is required (min 20 chars) since the create-flow unification.
    fireEvent.change(screen.getByLabelText(/About Your Business/i), {
      target: { value: "A proudly South African business serving our local community." },
    });
    const catDef = BUSINESS_CATEGORIES.find((c) => c.value === category);
    if (!catDef) throw new Error(`Unknown test category: ${category}`);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(catDef.label, "i") }));
  }

  async function completeStandaloneStepOne() {
    fillCoreBusinessFields();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
  }

  async function completeAccessStep() {
    fireEvent.click(screen.getByRole("checkbox", { name: "Customers visit me" }));
    fireEvent.change(screen.getByLabelText(/Where do customers visit you/), {
      target: { value: "standalone_shop" },
    });
    fireEvent.change(screen.getByLabelText(/Province/i), { target: { value: "Gauteng" } });
    fireEvent.change(screen.getByLabelText(/^City or town$/i), {
      target: { value: "Johannesburg" },
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getByRole("switch", { name: "Call" })).not.toBeChecked();
  }

  async function completeLocationStep() {
    await completeAccessStep();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
  }

  function jsonResponse(body: unknown, init?: { ok?: boolean; status?: number }) {
    return {
      ok: init?.ok ?? true,
      status: init?.status ?? 200,
      json: async () => body,
    };
  }

  it("asks about the business before customer access", async () => {
    render(<CreateBusinessPage />);
    expect(
      screen.getByRole("group", { name: /What does your business mainly do/ })
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Customers visit me" })).not.toBeInTheDocument();
    await completeStandaloneStepOne();
    expect(screen.getByRole("checkbox", { name: "Customers visit me" })).toBeInTheDocument();
    expect(screen.getByText(/Step 2 of 4/i)).toBeInTheDocument();
  });

  it("preselects a category-specific link", async () => {
    (useSearchParams as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      new URLSearchParams("category=beauty_personal")
    );
    render(<CreateBusinessPage />);
    expect(screen.getByRole("button", { name: /Beauty & Personal Care/ })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("retains an ambiguous legacy category until the owner chooses", async () => {
    (useSearchParams as unknown as ReturnType<typeof vi.fn>).mockReturnValue(
      new URLSearchParams("category=health_beauty")
    );
    render(<CreateBusinessPage />);
    expect(
      screen.getByText(/previous category; choose a more specific category/)
    ).toBeInTheDocument();
  });

  it("requires service areas when the business travels to customers", async () => {
    render(<CreateBusinessPage />);
    await completeStandaloneStepOne();
    fireEvent.click(screen.getByRole("checkbox", { name: "I travel to customers" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getAllByText("Add at least one service area.").length).toBeGreaterThan(0);
  });

  it("shows the area errors, not Optional, when customers visit and no area is chosen", async () => {
    render(<CreateBusinessPage />);
    await completeStandaloneStepOne();
    fireEvent.click(screen.getByRole("checkbox", { name: "Customers visit me" }));
    // Premises not chosen yet: the area is still required, so it is not marked Optional.
    expect(screen.queryByText("Add an area to show up in local searches.")).not.toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getAllByText("Select a province.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Select a city.").length).toBeGreaterThan(0);
  });

  async function completeTravelAccessStep() {
    fireEvent.click(screen.getByRole("checkbox", { name: "I travel to customers" }));
    fireEvent.change(screen.getByLabelText(/Service areas/), {
      target: { value: "Soweto, Sandton" },
    });
    fireEvent.change(screen.getByLabelText(/Province/i), { target: { value: "Gauteng" } });
    fireEvent.change(screen.getByLabelText(/^City or town$/i), {
      target: { value: "Johannesburg" },
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getByRole("switch", { name: "Call" })).not.toBeChecked();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
  }

  it("submits the service areas typed for a business that travels to customers", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));
    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeTravelAccessStep();
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.business_type).toBe("mobile_service");
    expect(payload.service_areas).toEqual({ areas: ["Soweto", "Sandton"] });
  });

  it("names the location step and a plain label for a server service-area error", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: "Add at least one service area.",
          reason: "invalid_post",
          issues: [{ path: "service_areas.areas", message: "Add at least one service area." }],
        },
        { ok: false, status: 422 }
      )
    );
    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeTravelAccessStep();
    acceptBusinessTerms();
    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    expect(await screen.findByText(/Please fix 1 field on Step 2/i)).toBeInTheDocument();
    expect(screen.getByText(/Step 2 of 4/i)).toBeInTheDocument();
    expect(screen.getByText("Service areas:")).toBeInTheDocument();
    expect(screen.queryByText(/Service Areas\.areas/)).not.toBeInTheDocument();
  });

  it("allows online consulting without a physical address or checkout URL", async () => {
    render(<CreateBusinessPage />);
    await completeStandaloneStepOne();
    fireEvent.click(screen.getByRole("checkbox", { name: "I sell or provide services online" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/Step 3 of 4/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Order URL/)).not.toBeInTheDocument();
  });

  it("progresses through the wizard and shows the review step", async () => {
    render(<CreateBusinessPage />);

    await completeStandaloneStepOne();
    await completeLocationStep();

    expect(screen.getByText(/Profile preview/i)).toBeInTheDocument();
    expect(screen.getByText(/Step 4 of 4/i)).toBeInTheDocument();
    expect(businessLayoutRouterSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ layoutMode: "review" })
    );
  });

  it("does not submit while advancing into the media review step", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });

    render(<CreateBusinessPage />);

    await completeStandaloneStepOne();
    await completeLocationStep();

    expect(screen.getByText(/Step 4 of 4/i)).toBeInTheDocument();
    expect(screen.getByText("Business logo (optional)")).toBeInTheDocument();
    expect(screen.getByText("Profile banner (optional)")).toBeInTheDocument();
    expect(screen.getByText(/Profile photos \(up to 5\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Video \(optional\)/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("submits successfully without any media uploads", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const submitCall = fetchMock.mock.calls[0];
    expect(submitCall[0]).toBe("/api/businesses");

    const payload = JSON.parse(submitCall[1].body as string);
    expect(payload.logo_url).toBeUndefined();
    expect(payload.cover_photo).toBeUndefined();
    expect(payload.gallery_photos).toBeUndefined();
    expect(payload.cover_video).toBeUndefined();
    expect(payload.video_thumbnail).toBeUndefined();
    expect(payload.termsAccepted).toBe(true);
    expectFoundationPostFields(payload);
    // The sharing answer travels with the new post, with the wording version.
    if (socialShareOffered(SERVED_POSTING_TERMS.version))
      expect(payload.socialShare).toEqual({
        granted: false,
        wording_version: SOCIAL_SHARE_WORDING_VERSION,
      });
    else expect(payload).not.toHaveProperty("socialShare");
    expect(postingTermsFetch).toHaveBeenCalledTimes(1);
  });

  it("does not submit before the posting terms have loaded", async () => {
    postingTermsFetch.mockReturnValue(new Promise(() => {}));
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));

    render(<CreateBusinessPage />);

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    expect(await screen.findByText(/Posting terms are still loading/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("submits selected business media only after uploads succeed", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ urls: ["https://media.verifymzansi.com/media/business_logo/user/logo.png"] })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          urls: ["https://media.verifymzansi.com/media/business_cover/user/cover.png"],
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          urls: [
            "https://media.verifymzansi.com/media/business_gallery/user/photo-1.png",
            "https://media.verifymzansi.com/media/business_gallery/user/photo-2.png",
          ],
        })
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }));

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Business logo (optional)" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Profile banner (optional)" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Profile photos \(up to 5\)/i }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    await waitFor(() => {
      const calls = fetchMock.mock.calls;
      expect(calls.some((call) => call[0] === "/api/businesses")).toBe(true);
    });

    const submitCall = fetchMock.mock.calls.find((call) => call[0] === "/api/businesses");
    expect(submitCall).toBeDefined();
    if (!submitCall) {
      throw new Error("Expected /api/businesses submission call");
    }
    expect(submitCall[0]).toBe("/api/businesses");

    const payload = JSON.parse(submitCall[1].body as string);
    expect(payload.logo_url).toBe(
      "https://media.verifymzansi.com/media/business_logo/user/logo.png"
    );
    expect(payload.cover_photo).toBe(
      "https://media.verifymzansi.com/media/business_cover/user/cover.png"
    );
    expect(payload.gallery_photos).toEqual([
      "https://media.verifymzansi.com/media/business_gallery/user/photo-1.png",
      "https://media.verifymzansi.com/media/business_gallery/user/photo-2.png",
    ]);
    expectFoundationPostFields(payload);
  });

  it("blocks submission when a selected image upload fails", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "Failed to upload media" }, { ok: false, status: 500 })
    );

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Business logo (optional)" }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    expect(
      (await screen.findAllByText("Business logo upload failed. Retry the selected image.")).length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText(
        "Selected business media could not be uploaded. Retry the highlighted files and try again."
      ).length
    ).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("blocks submission when profile photo upload returns partial success", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          urls: ["https://media.verifymzansi.com/media/business_gallery/user/photo-1.png"],
          errors: ['"photo-2.png": upload failed'],
        },
        { ok: true, status: 207 }
      )
    );

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Profile photos \(up to 5\)/i }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    expect(
      (
        await screen.findAllByText(
          "One or more profile photos failed to upload. Retry the selected files."
        )
      ).length
    ).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps business image upload network failures back to the media step", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Business logo (optional)" }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    await waitFor(
      () => {
        expect(
          screen.getAllByText(
            "We couldn't reach the upload service. Check your connection and try again."
          ).length
        ).toBeGreaterThan(0);
        expect(
          screen.getAllByText(
            "Selected business media could not be uploaded. Retry the highlighted files and try again."
          ).length
        ).toBeGreaterThan(0);
      },
      { timeout: 3000 }
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("starts uploads without waiting for the preflight check to finish", async () => {
    (checkUploadServiceReachable as unknown as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise(() => undefined)
    );
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (input === "/api/media/upload") {
        return jsonResponse({
          urls: ["https://media.verifymzansi.com/media/business_logo/user/logo.png"],
          errors: [],
        });
      }

      if (input === "/api/businesses") {
        return jsonResponse({ success: true, business: { id: "biz-1" } }, { status: 201 });
      }

      return jsonResponse({});
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Business logo \(optional\)/i }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/media/upload",
        expect.objectContaining({ method: "POST" })
      );
    });
  });

  it("marks photos complete while video is pending and ignores repeated submit events", async () => {
    let finishVideo!: (response: ReturnType<typeof jsonResponse>) => void;
    const videoResponse = new Promise<ReturnType<typeof jsonResponse>>((resolve) => {
      finishVideo = resolve;
    });
    const calls = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === "/api/media/upload") {
        const file =
          init?.body instanceof FormData ? (init.body.get("files") as File) : (init?.body as File);
        if (file.type.startsWith("video/")) return videoResponse;
        return jsonResponse({ urls: ["https://media.verifymzansi.com/photo.png"] });
      }
      if (input === "/api/businesses") return jsonResponse({ success: true });
      return jsonResponse({});
    });
    ({ termsLoaded } = installFoundationPostFetch(calls));
    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeLocationStep();
    fireEvent.click(screen.getByRole("button", { name: "Profile banner (optional)" }));
    fireEvent.click(screen.getByRole("button", { name: /Video \(optional\)/i }));
    acceptBusinessTerms();
    const form = screen.getByRole("button", { name: /Submit for review/i }).closest("form")!;
    await act(async () => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(await screen.findByText("Photos uploaded")).toBeInTheDocument();
    expect(screen.getByText("Preparing and verifying video...")).toBeInTheDocument();
    expect(calls.mock.calls.filter(([input]) => input === "/api/businesses")).toHaveLength(0);
    await act(async () => {
      finishVideo(jsonResponse({ urls: ["https://media.verifymzansi.com/video.mp4"] }));
    });
    await waitFor(() =>
      expect(calls.mock.calls.filter(([input]) => input === "/api/businesses")).toHaveLength(1)
    );
    // The photo, the video and its cover frame (taken at submit: none was chosen).
    expect(calls.mock.calls.filter(([input]) => input === "/api/media/upload")).toHaveLength(3);
  });

  it("uploads promo video through the validated server upload path", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (input === "/api/media/upload") {
        return jsonResponse({
          urls: ["https://media.verifymzansi.com/media/business_cover/user/video-fallback.mp4"],
        });
      }

      if (input === "/api/businesses") {
        return jsonResponse({ success: true, business: { id: "biz-1" } }, { status: 201 });
      }

      return jsonResponse({});
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Video \(optional\)/i }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/businesses",
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining(
            '"cover_video":"https://media.verifymzansi.com/media/business_cover/user/video-fallback.mp4"'
          ),
        })
      );
    });

    expect(screen.queryByText("Promo video upload failed. Retry the selected file.")).toBeNull();
    expect(await screen.findByRole("heading", { name: "Submitted" })).toBeInTheDocument();
  });

  it("video only, submitted while the video is still being prepared: the frame becomes the cover photo", async () => {
    const videoUrl = "https://media.verifymzansi.com/media/business_cover/user/clip.mp4";
    const frameUrl = "https://media.verifymzansi.com/media/business_cover/user/frame.jpg";
    let finish: () => void = () => {};
    vi.mocked(prepareVideoUpload).mockImplementationOnce(
      (file: File) =>
        new Promise((resolve) => (finish = () => resolve({ file, source: "converted" })))
    );
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input === "/api/media/upload") {
        const file =
          init?.body instanceof FormData ? (init.body.get("files") as File) : (init?.body as File);
        return jsonResponse({ urls: [file?.type === "image/jpeg" ? frameUrl : videoUrl] });
      }
      if (input === "/api/businesses") {
        return jsonResponse({ success: true, business: { id: "biz-1" } }, { status: 201 });
      }
      return jsonResponse({});
    });

    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeLocationStep();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Video \(optional\)/i }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });
    expect(fetchMock.mock.calls.some((call) => call[0] === "/api/businesses")).toBe(false);
    await act(async () => finish());

    await waitFor(() =>
      expect(fetchMock.mock.calls.some((call) => call[0] === "/api/businesses")).toBe(true)
    );
    const request = fetchMock.mock.calls.find((call) => call[0] === "/api/businesses")!;
    const payload = JSON.parse(request[1].body as string);
    expect(payload.cover_video).toBe(videoUrl);
    expect(payload.video_thumbnail).toBe(frameUrl);
    expect(payload.cover_photo).toBe(frameUrl);
  });

  it("video only with no cover frame to take: stops and asks for a cover, saving nothing (finding 233)", async () => {
    vi.mocked(extractVideoFrame).mockResolvedValueOnce(null);
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (input === "/api/media/upload") {
        return jsonResponse({
          urls: ["https://media.verifymzansi.com/media/business_cover/user/clip.mp4"],
        });
      }
      if (input === "/api/businesses") {
        return jsonResponse({ success: true, business: { id: "biz-1" } }, { status: 201 });
      }
      return jsonResponse({});
    });

    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeLocationStep();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Video \(optional\)/i }));
    });
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });

    expect(
      (await screen.findAllByText("Add a photo, or a cover image for the video.")).length
    ).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.some((call) => call[0] === "/api/businesses")).toBe(false);
  });

  it("reviews the structured customer access choices", async () => {
    render(<CreateBusinessPage />);
    await completeStandaloneStepOne();
    await completeLocationStep();
    expect(businessLayoutRouterSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        business: expect.objectContaining({
          category_details: expect.objectContaining({
            customer_access: expect.objectContaining({ methods: ["visit"] }),
          }),
        }),
      })
    );
  });

  it("blocks advancing and final submit when optional social URLs are invalid", async () => {
    render(<CreateBusinessPage />);

    await completeStandaloneStepOne();
    await completeAccessStep();

    // Social links sit in the always-visible section on Step 3 (Contact).
    expect(screen.getByText(/Step 3 of 4/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Facebook (Optional)"), {
      target: { value: "not-a-url" },
    });

    // Invalid social URL blocks advancing from Step 2.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    });

    expect(screen.getAllByText("Enter a valid Facebook URL.").length).toBeGreaterThan(0);
    const alerts = screen.getAllByRole("alert");
    expect(alerts.some((el) => el.textContent?.includes("Please fix 1 field on Step 3"))).toBe(
      true
    );
    expect(screen.getByText(/Step 3 of 4/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows website, social media and location pin fields openly on the contact step", async () => {
    render(<CreateBusinessPage />);

    await completeStandaloneStepOne();
    await completeAccessStep();

    expect(screen.getByText(/Step 3 of 4/i)).toBeInTheDocument();
    expect(screen.queryByText("Optional extras")).not.toBeInTheDocument();
    expect(screen.getByText("Location and website")).toBeVisible();
    for (const name of ["Website", "Facebook", "Instagram", "X (Twitter)", "TikTok", "YouTube"]) {
      const label = `${name} (Optional)`;
      expect(screen.getByLabelText(label)).toBeVisible();
    }
  });

  it("shows a taken profile link on the business name, made fresh on the next submit", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({
        error: "Business slug already in use",
        reason: "Choose a different URL slug for this business.",
        details: { slug: "This URL slug is already taken." },
      }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    expect(
      (await screen.findAllByText("This business link is already taken. Submit again.")).length
    ).toBeGreaterThan(0);
    expect(screen.getByText(/Please fix 1 field on Step 1/i)).toBeInTheDocument();
    expect(screen.getByText(/Step 1 of 4/i)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("maps API 422 photo-limit errors to business media field errors", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ error: "Maximum 5 gallery photos allowed on your plan" }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    expect(
      (await screen.findAllByText("Maximum 5 gallery photos allowed on your plan")).length
    ).toBeGreaterThan(0);
    expect(screen.getByText(/Please fix 1 field on Step 4/i)).toBeInTheDocument();
    expect(screen.getByText(/Step 4 of 4/i)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("maps API 422 video-limit errors to business media field errors", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ error: "Video upload is not available on your current plan." }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    expect(
      (await screen.findAllByText("Video upload is not available on your current plan.")).length
    ).toBeGreaterThan(0);
    expect(screen.getByText(/Please fix 1 field on Step 4/i)).toBeInTheDocument();
    expect(screen.getByText(/Step 4 of 4/i)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("redirects to complete profile when API returns phone-gate 403 redirectUrl", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ redirectUrl: "/dashboard/complete-profile" }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/dashboard/complete-profile");
    });
  });

  it("shows plan-limit reason when API returns 403 reason", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ reason: "You reached your plan posting limit." }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    await waitFor(() => {
      expect(screen.getByText("You reached your plan posting limit.")).toBeInTheDocument();
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("offers a sign-in link back to this page when the session expired (401)", async () => {
    window.history.pushState({}, "", "/post/create-business");
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: "Unauthorized" }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();
    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    const signIn = await screen.findByRole("link", { name: "Sign in" });
    expect(signIn).toHaveAttribute(
      "href",
      `/login?returnUrl=${encodeURIComponent("/post/create-business")}`
    );
    expect(screen.getByText(/re-attach your photos and videos/i)).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
    window.history.pushState({}, "", "/");
  });

  it("does not follow an off-site server redirectUrl", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({ redirectUrl: "https://evil.example/phish" }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();
    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/dashboard/listings");
    });
    expect(mockPush).not.toHaveBeenCalledWith("https://evil.example/phish");
  });

  it("shows the submitted screen in place of the form after submit", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });

    render(<CreateBusinessPage />);
    await termsLoaded();

    await completeStandaloneStepOne();
    await completeLocationStep();
    acceptBusinessTerms();

    fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));

    expect(await screen.findByRole("heading", { name: "Submitted" })).toBeInTheDocument();
    expect(screen.getByText("Nomsa Fashion")).toBeInTheDocument();
    expect(screen.getByText("In review")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to My posts" })).toHaveAttribute(
      "href",
      "/dashboard/listings?area=MZANSI_BUSINESS&tab=pending"
    );
    expect(screen.queryByRole("button", { name: /Submit for review/i })).not.toBeInTheDocument();
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "Business submitted for review." })
    );
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("keeps delivery areas separate from online customer access", async () => {
    render(<CreateBusinessPage />);
    await completeStandaloneStepOne();
    fireEvent.click(screen.getByRole("checkbox", { name: "I sell or provide services online" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "I deliver orders" }));
    expect(screen.getByLabelText(/Delivery areas/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Delivery areas/), { target: { value: "Soweto" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "I deliver orders" }));
    expect(screen.queryByLabelText(/Delivery areas/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "I deliver orders" }));
    expect(screen.getByLabelText(/Delivery areas/)).toHaveValue("Soweto");
  });

  it("shows one line under the title and no profile-link field", () => {
    render(<CreateBusinessPage />);
    expect(screen.getByText("Required fields are marked.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Custom profile link/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/customise your link/i)).not.toBeInTheDocument();
    // No help is offered twice.
    const helpNames = screen
      .getAllByRole("button", { name: /Help with/ })
      .map((button) => button.getAttribute("aria-label"));
    expect(new Set(helpNames).size).toBe(helpNames.length);
    expect(screen.getAllByRole("button", { name: "Help with business category" })).toHaveLength(1);
  });

  it("shows short category names and labels the suggestion chips", () => {
    render(<CreateBusinessPage />);
    const withChips = BUSINESS_CATEGORIES.find((c) => c.serviceSuggestions.length > 0)!;
    const card = screen.getByRole("button", { name: withChips.label });
    expect(card.textContent).toBe(withChips.label);
    expect(screen.queryByText(withChips.description)).not.toBeInTheDocument();
    fireEvent.click(card);
    expect(screen.getByText("Tap to add")).toBeInTheDocument();
  });

  it("publishes the verified number for Call and WhatsApp, with nothing to type", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));
    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeAccessStep();
    expect(screen.queryByLabelText(/Phone Number/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Your verified number 08/).length).toBe(2);
    // Only opt in to calls.
    expect(screen.getByRole("switch", { name: "VerifyMzansi inbox" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "WhatsApp" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: "Call" }));
    expect(screen.getByText("Enquiries arrive in your account")).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.contact_methods).toEqual(["form", "call"]);
    expect(payload.phone).toBe("0821234567");
    expect(payload.whatsapp).toBeUndefined();
    expect(payload.slug).toMatch(/^nomsa-fashion-[a-z0-9]{4}$/);
  });

  it("keeps Call and WhatsApp off without a verified number", async () => {
    useAuthMock.mockReturnValue({ user: null, profile: null, isLoading: false });
    render(<CreateBusinessPage />);
    await completeStandaloneStepOne();
    fireEvent.click(screen.getByRole("checkbox", { name: "Customers visit me" }));
    fireEvent.change(screen.getByLabelText(/Where do customers visit you/), {
      target: { value: "standalone_shop" },
    });
    fireEvent.change(screen.getByLabelText(/Province/i), { target: { value: "Gauteng" } });
    fireEvent.change(screen.getByLabelText(/^City or town$/i), {
      target: { value: "Johannesburg" },
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getByRole("switch", { name: "Call" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Call" })).not.toBeChecked();
    // The inbox needs no number, so it stays on; switched off, nothing is left.
    fireEvent.click(screen.getByRole("switch", { name: "VerifyMzansi inbox" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getAllByText("Choose at least one contact method.").length).toBeGreaterThan(0);
  });

  it("submits hours, booking, visitors, payment methods and YouTube", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));
    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeAccessStep();

    expect(screen.queryByRole("combobox", { name: /Mon - Fri/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Mon – Fri opens"), { target: { value: "08:00" } });
    fireEvent.change(screen.getByLabelText("Mon – Fri closes"), { target: { value: "17:30" } });
    fireEvent.change(screen.getByLabelText("Public holidays opens"), {
      target: { value: "09:00" },
    });
    fireEvent.change(screen.getByLabelText("Public holidays closes"), {
      target: { value: "13:00" },
    });
    fireEvent.click(screen.getByLabelText("By appointment"));
    fireEvent.change(screen.getByLabelText(/Booking link/), {
      target: { value: "https://book.example.com/nomsa" },
    });
    fireEvent.click(screen.getByLabelText("Walk-ins welcome"));
    fireEvent.click(screen.getByLabelText("Parking"));
    fireEvent.click(screen.getByLabelText("Kid-friendly"));
    fireEvent.click(screen.getByLabelText("Zapper"));
    fireEvent.click(screen.getByLabelText("Instant EFT"));
    fireEvent.change(screen.getByLabelText("YouTube (Optional)"), {
      target: { value: "https://youtube.com/@nomsa" },
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(
      screen.getByText("Photos up to 5 MB · Video up to 2 min, up to 300 MB")
    ).toBeInTheDocument();
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.operating_hours).toEqual({
      Mon_Fri: "08:00 - 17:30",
      Public_holidays: "09:00 - 13:00",
      By_appointment: true,
    });
    expect(payload.category_details.booking_url).toBe("https://book.example.com/nomsa");
    expect(payload.business_details).toEqual({
      type: "standalone_shop",
      walk_in_policy: "walk_ins_welcome",
      visitor_features: ["parking", "kid_friendly"],
    });
    expect(payload.payment_methods_accepted).toEqual(["zapper", "instant_eft"]);
    expect(payload.social_links).toEqual({ youtube: "https://youtube.com/@nomsa" });
  });

  it("stores only the 24-hour flag and checks the booking link", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));
    render(<CreateBusinessPage />);
    await termsLoaded();
    await completeStandaloneStepOne();
    await completeAccessStep();
    fireEvent.click(screen.getByLabelText("Open 24 hours"));
    expect(screen.queryByLabelText("Mon – Fri opens")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Booking link/), { target: { value: "not a link" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    expect(screen.getAllByText("Enter a valid booking link.").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText(/Booking link/), { target: { value: "" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
    acceptBusinessTerms();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit for review/i }));
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(payload.operating_hours).toEqual({ Open_24_hours: true });
    expect(payload.business_details).toBeUndefined();
  });

  describe("draft restore", () => {
    const DRAFT_USER_ID = "user-draft-biz-123";

    function seedDraft(overrides: Record<string, unknown> = {}) {
      const data = {
        businessType: "mall_store",
        businessName: "Saved Boutique",
        slug: "saved-boutique",
        slugManual: false,
        description: "A saved business description that is long enough to pass validation.",
        category: "fashion",
        province: "Gauteng",
        city: "Johannesburg",
        locationTown: "",
        locationAddress: "",
        storeNumber: "",
        serviceAreasInput: "",
        mapDirections: "",
        phone: "",
        whatsapp: "",
        website: "",
        hoursMonFri: "",
        hoursSat: "",
        hoursSun: "",
        socialFacebook: "",
        socialInstagram: "",
        socialTwitter: "",
        socialTiktok: "",
        servicesInput: "",
        services: [],
        paymentMethods: [],
        deliveryOptions: [],
        businessDetails: null,
        selectedLayout: "",
        ...overrides,
      };
      localStorage.setItem(
        `vm-draft:business:${DRAFT_USER_ID}`,
        JSON.stringify({ v: 1, savedAt: Date.now(), step: 0, data })
      );
    }

    /** The saved draft is offered first; the poster chooses Continue. */
    async function continueDraft() {
      fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    }

    beforeEach(() => {
      useAuthMock.mockReturnValue({
        user: { id: DRAFT_USER_ID, email: "draft@test.com" },
        profile: null,
        isLoading: false,
      });
    });

    it("asks before restoring a saved draft, then fills the business name on Continue", async () => {
      seedDraft();
      render(<CreateBusinessPage />);

      expect(
        await screen.findByText(/"Saved Boutique" is saved on this device/)
      ).toBeInTheDocument();
      expect(screen.getByLabelText(/Business Name/)).toHaveValue("");
      await continueDraft();
      await waitFor(() => {
        expect(screen.getByLabelText(/Business Name/)).toHaveValue("Saved Boutique");
      });
    });

    it("typing before the draft question: Continue keeps the typed name, the rest comes back", async () => {
      seedDraft();
      render(<CreateBusinessPage />);
      fireEvent.change(screen.getByLabelText(/Business Name/), {
        target: { value: "Typed early" },
      });
      await continueDraft();
      await waitFor(() =>
        expect(
          screen.getByDisplayValue(
            "A saved business description that is long enough to pass validation."
          )
        ).toBeInTheDocument()
      );
      expect(screen.getByLabelText(/Business Name/)).toHaveValue("Typed early");
    });

    it("saves early typing with no further change, and never an untouched form", async () => {
      const stored = () => localStorage.getItem(`vm-draft:business:${DRAFT_USER_ID}`);
      const untouched = render(<CreateBusinessPage />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      });
      expect(stored()).toBeNull();
      untouched.unmount();

      render(<CreateBusinessPage />);
      fireEvent.change(screen.getByLabelText(/Business Name/), {
        target: { value: "Typed early" },
      });
      await waitFor(() => expect(stored()).toContain("Typed early"), { timeout: 3000 });
    });

    it("restores service areas typed into an old draft's serviceAreasInput", async () => {
      seedDraft({ businessType: "mobile_service", serviceAreasInput: "Soweto, Sandton" });
      render(<CreateBusinessPage />);
      await continueDraft();
      await waitFor(() => {
        expect(screen.getByLabelText(/Business Name/)).toHaveValue("Saved Boutique");
      });
      await completeStandaloneStepOne();
      expect(screen.getByRole("checkbox", { name: "I travel to customers" })).toBeChecked();
      expect(screen.getByLabelText(/Service areas/)).toHaveValue("Soweto, Sandton");
    });

    it("clears restored fields when discard draft is clicked", async () => {
      seedDraft();
      render(<CreateBusinessPage />);
      await continueDraft();

      await waitFor(() => {
        expect(screen.getByLabelText(/Business Name/)).toHaveValue("Saved Boutique");
      });

      fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));

      expect(screen.getByLabelText(/Business Name/)).toHaveValue("");
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Draft discarded" }));
    });
  });
});
