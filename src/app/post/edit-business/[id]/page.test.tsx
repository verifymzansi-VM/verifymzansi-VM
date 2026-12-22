import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  expectFoundationPostFields,
  expectTermsAcceptedBeforeSave,
  installFoundationPostFetch,
  POSTING_TERMS_TICK,
} from "@/test/foundation-post-transport";
import EditBusinessPage from "./page";
import { useParams, useRouter } from "next/navigation";
import { useToast } from "@/hooks/use-toast";
import { HELD_VIDEO_MESSAGES } from "@/lib/media/video-copies";
import { foundationMediaUrl } from "@/lib/foundation/public-media-url";
import { TOURISM_AMENITIES } from "@/lib/constants/categories";

// The member accepted the current posting terms before (the edit form shows
// no tick), unless a test serves them as not accepted yet.
const ALREADY_ACCEPTED = { acceptedAt: "2026-11-01T10:00:00.000Z" };

const { businessLayoutRouterSpy } = vi.hoisted(() => ({
  businessLayoutRouterSpy: vi.fn(),
}));

// Has its own tests; here it would take a fetch response meant for the form.
// Uploads with a progress bar use XHR; these tests stub fetch, so send them there.
vi.mock("@/lib/utils/xhr-upload", () => ({
  xhrFetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

vi.mock("@/components/business-verification/use-registered-office", () => ({
  UseRegisteredOffice: () => null,
}));

// jsdom cannot read real video headers: the test clips are 30 s long.
vi.mock("@/lib/media/video-length-client", () => ({
  checkPickedVideoLength: vi.fn(async () => null),
  readVideoLengthSeconds: vi.fn(async () => 30),
}));

vi.mock("next/navigation", () => ({
  useRouter: vi.fn(),
  useParams: vi.fn(),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: vi.fn(),
}));

// The account's verified number: Call and WhatsApp publish it.
const auth = vi.hoisted(() => ({
  profile: { phone: "0821234567" } as { phone: string } | null,
  isLoading: false,
}));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: "owner-1" }, profile: auth.profile, isLoading: auth.isLoading }),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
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
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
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

vi.mock("@/components/business/business-detail-content", () => ({
  BusinessDetailsCard: () => <div>Business Details Card</div>,
}));

vi.mock("@/components/ui/media-upload", () => ({
  MediaUpload: ({
    label,
    onChange,
    error,
  }: {
    label: string;
    onChange?: (files: File[]) => void;
    error?: string;
  }) => {
    const normalizedLabel = label.toLowerCase();
    const isThumbnail = normalizedLabel.includes("thumbnail");
    const isVideo = normalizedLabel.includes("video") && !isThumbnail;
    const createFile = (name: string, type: string) => new File(["mock"], name, { type });
    const files = normalizedLabel.includes("profile photos")
      ? [createFile("photo-1.png", "image/png"), createFile("photo-2.png", "image/png")]
      : [
          createFile(
            isVideo ? "clip.mp4" : isThumbnail ? "thumb.png" : "image.png",
            isVideo ? "video/mp4" : "image/png"
          ),
        ];

    return (
      <>
        <button type="button" onClick={() => onChange?.(files)}>
          {label}
        </button>
        {error && <p>{error}</p>}
      </>
    );
  },
}));

vi.mock("@/components/billing/plan-gate", () => ({
  usePlanEntitlements: () => ({
    maxPhotos: 5,
    maxVideos: 0,
    videoAllowed: true,
    packageRunning: false,
  }),
}));

vi.mock("@/lib/media/compress-before-upload", () => ({
  prepareVideoUpload: vi.fn(async (file: File) => ({ file, source: "kept" })),
}));

vi.mock("@/lib/constants/sa-provinces", () => ({
  getProvinceNames: () => ["Gauteng", "Western Cape"],
  getCitiesForProvince: (province: string) =>
    province === "Gauteng" ? ["Johannesburg", "Pretoria"] : [],
  getTownsForCity: (province: string, city: string) =>
    province === "Gauteng" && city === "Johannesburg" ? ["Noordwyk", "Midrand"] : [],
}));

describe("EditBusinessPage", () => {
  const mockPush = vi.fn();
  const mockToast = vi.fn();
  let fetchMock: Mock;
  let termsLoaded: () => Promise<void>;
  let serveAcceptedAt: (value: string | null) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    auth.profile = { phone: "0821234567" };
    auth.isLoading = false;
    (useRouter as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ push: mockPush });
    (useParams as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ id: "business-1" });
    (useToast as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ toast: mockToast });
    global.URL.createObjectURL = vi.fn(() => "blob:business-media-preview");
    global.URL.revokeObjectURL = vi.fn();

    ({
      api: fetchMock,
      termsLoaded,
      serveAcceptedAt,
    } = installFoundationPostFetch(
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            business: {
              id: "business-1",
              status: "live",
              revision: 3,
              business_type: "home_business",
              business_name: "Nomsa Home Studio",
              slug: "nomsa-home-studio",
              description: "A home-based studio.",
              category: "health_beauty",
              location_province: "Gauteng",
              location_city: "Johannesburg",
              store_number: null,
              map_directions: "https://maps.example.com/home-studio",
              phone: "0821234567",
              whatsapp: "",
              email: "hello@example.com",
              website: "",
              logo_url: "",
              cover_photo: "",
              cover_video: "",
              video_thumbnail: "",
              gallery_photos: [],
              services_offered: ["Braids"],
              payment_methods_accepted: [],
              delivery_options: [],
              social_links: {},
              operating_hours: {},
              service_areas: null,
              business_details: {
                type: "home_business",
                service_suburb: "Noordwyk",
                appointment_required: true,
                customer_pickup_allowed: false,
                visitor_notes: "Visits by appointment only.",
              },
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ success: true, pendingReview: true }),
        }),
      ALREADY_ACCEPTED
    ));
  });

  function jsonResponse(body: unknown, init?: { ok?: boolean; status?: number }) {
    return {
      ok: init?.ok ?? true,
      status: init?.status ?? 200,
      json: async () => body,
    };
  }

  it("shows no posting-terms tick while the current terms are accepted", async () => {
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument());
    expect(screen.queryByLabelText(POSTING_TERMS_TICK)).toBeNull();
  });

  it("asks for the current terms when not accepted yet, and accepts them before saving", async () => {
    serveAcceptedAt(null);
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument());
    fetchMock
      .mockReset()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    expect(
      (await screen.findAllByText("Accept the posting terms before submitting.")).length
    ).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText(POSTING_TERMS_TICK));
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Business updated!" })
      )
    );
    expectTermsAcceptedBeforeSave("/api/businesses/business-1");
  });

  it("does not claim a saved update was submitted without server confirmation", async () => {
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument());
    fetchMock
      .mockReset()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true }) });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Business updated!" })
      )
    );
    expect(mockToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "Edit submitted for review" })
    );
  });

  it("reports a business loaded without its revision as a failed load", async () => {
    fetchMock.mockReset().mockResolvedValueOnce(
      jsonResponse({
        business: { id: "business-1", status: "live", business_name: "Nomsa Home Studio" },
      })
    );

    render(<EditBusinessPage />);

    // The page keeps its restored layout and shows the load error above the form.
    expect(await screen.findByText("Failed to load business")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Nomsa Home Studio")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("hydrates the saved type-specific details and sends business_details on save", async () => {
    render(<EditBusinessPage />);
    await termsLoaded();

    await waitFor(() => {
      expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument();
    });

    expect(screen.getByText("Profile preview")).toBeInTheDocument();
    expect(screen.getByTestId("layout-router")).toBeInTheDocument();
    expect(businessLayoutRouterSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ layoutMode: "review" })
    );
    expect(screen.getByTestId("layout-router")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    const secondCall = fetchMock.mock.calls[1];
    const payload = JSON.parse(secondCall[1].body as string);

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Edit submitted for review", variant: "success" })
    );
    expect(mockPush).toHaveBeenCalledWith(
      "/dashboard/listings?area=MZANSI_BUSINESS&updated=business&review=pending"
    );
    // A previously private pin needs an explicit opt-in.
    expect(payload.map_directions).toBeUndefined();
    expect(payload.publicPin).toBe(false);
    expect(screen.getByPlaceholderText(/maps.app.goo.gl/)).toHaveValue("");
    expect(payload.business_details).toMatchObject({
      type: "home_business",
      service_suburb: "Noordwyk",
      appointment_required: true,
      customer_pickup_allowed: false,
    });
    expectFoundationPostFields(payload, { expectedRevision: 3 });
  });

  function serveSavedBusiness(overrides: Record<string, unknown>) {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          business: {
            id: "business-9",
            status: "live",
            revision: 5,
            business_type: "home_business",
            business_name: "Lerato Nails",
            slug: "lerato-nails",
            description: "Nails at home.",
            category: "beauty_personal",
            location_province: "Gauteng",
            location_city: "Johannesburg",
            store_number: null,
            map_directions: null,
            phone: "0831112222",
            whatsapp: "0831112222",
            website: "",
            logo_url: "",
            cover_photo: "",
            cover_video: "",
            video_thumbnail: "",
            gallery_photos: [],
            services_offered: [],
            payment_methods_accepted: [],
            delivery_options: [],
            social_links: {},
            operating_hours: {},
            service_areas: null,
            business_details: null,
            category_details: {
              customer_access: {
                version: 2,
                methods: ["visit"],
                premises: "home_business",
                publishAddress: false,
              },
              contact_methods: ["call", "whatsapp"],
            },
            ...overrides,
          },
        })
      )
      .mockResolvedValueOnce(jsonResponse({ success: true, pendingReview: true }));
  }

  it("shows the verified number masked over an older typed one, and saves the verified number", async () => {
    serveSavedBusiness({});
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Lerato Nails")).toBeInTheDocument());
    expect(screen.queryByDisplayValue("0831112222")).not.toBeInTheDocument();
    expect(screen.getAllByText(/Your verified number 08/).length).toBe(2);
    expect(screen.getByRole("switch", { name: "Call" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "WhatsApp" })).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.phone).toBe("0821234567");
    expect(payload.whatsapp).toBe("0821234567");
    expect(payload.contact_methods).toEqual(["call", "whatsapp"]);
  });

  it("waits for the verified number before saving, so Call and WhatsApp are not dropped", async () => {
    auth.profile = null;
    auth.isLoading = true;
    serveSavedBusiness({});
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Lerato Nails")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Save Changes/i })).toBeDisabled();
  });

  it("says a held video is processing and saves its stored address", async () => {
    const objectUuid = "0b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b";
    serveSavedBusiness({
      cover_photo: "https://media.verifymzansi.com/media/1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b",
      cover_video: `/api/media/held/11111111-2222-4333-8444-555555555555/${objectUuid}`,
      video_status: "processing",
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    expect(await screen.findByText(HELD_VIDEO_MESSAGES.processing)).toHaveAttribute(
      "role",
      "status"
    );

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.cover_video).toBe(foundationMediaUrl(`media/${objectUuid}`));
  });

  it("asks for a cover before saving a profile with only a video and no photo (finding 233)", async () => {
    serveSavedBusiness({
      cover_photo: "",
      cover_video: "https://media.verifymzansi.com/media/0b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b",
      video_thumbnail: "",
      gallery_photos: [],
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Lerato Nails")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    expect(
      (await screen.findAllByText("Add a photo, or a cover image for the video.")).length
    ).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks a tourism stay's From price in rand and hides the dropped star and band fields", async () => {
    serveSavedBusiness({
      category: "tourism_hospitality",
      category_details: { price_from_cents: 45000, price_unit: "night" },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Lerato Nails")).toBeInTheDocument());
    const price = await screen.findByLabelText(/^Price from \(R\)/);
    expect(price).toHaveValue("450");
    expect(screen.queryByText(/in cents/)).toBeNull();
    expect(screen.queryByLabelText(/star/i)).toBeNull();
    expect(screen.queryByLabelText(/price range/i)).toBeNull();
    fireEvent.change(price, { target: { value: "15000" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.category_details.price_from_cents).toBe(1_500_000);
  });

  it("gives a tourism stay its check-in and check-out times and no weekly hours", async () => {
    serveSavedBusiness({
      area: "PROMOTIONS_EVENTS",
      category: "tourism_hospitality",
      subcategory: "guest_house_bnb",
      operating_hours: { Mon_Fri: "08:00 - 17:00" },
      category_details: {
        customer_access: {
          version: 2,
          methods: ["visit"],
          premises: "standalone_shop",
          publishAddress: false,
        },
        contact_methods: ["call"],
        check_in_time: "14:00",
        check_out_time: "10:00",
      },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    expect(await screen.findByLabelText(/^Check-in time/)).toHaveValue("14:00");
    expect(screen.getByLabelText(/^Check-out time/)).toHaveValue("10:00");
    expect(screen.queryByLabelText("Mon – Fri opens")).toBeNull();
    expect(screen.queryByText(/How do visitors join/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Check-in time/), { target: { value: "15:00" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.category_details).toMatchObject({
      check_in_time: "15:00",
      check_out_time: "10:00",
    });
    expect(payload.operating_hours).toEqual({});
  });

  it("asks a tour how visitors join, as the create form did, and saves the meeting point", async () => {
    serveSavedBusiness({
      area: "PROMOTIONS_EVENTS",
      category: "tourism_hospitality",
      subcategory: "tour_operator",
      category_details: {
        customer_access: {
          version: 2,
          methods: ["visit", "travel"],
          premises: "standalone_shop",
          serviceAreas: "Sandton",
          publishAddress: false,
        },
        contact_methods: ["call"],
        meeting_point: "Outside the museum",
      },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    expect(await screen.findByText(/How do visitors join your tour/)).toBeInTheDocument();
    expect(screen.getByLabelText("At a meeting point")).toBeChecked();
    expect(screen.getByLabelText("I collect visitors")).toBeChecked();
    expect(screen.getByLabelText("Visitors come to our venue")).not.toBeChecked();
    expect(screen.getByLabelText(/^Pickup areas/)).toHaveValue("Sandton");
    fireEvent.change(screen.getByLabelText(/^Meeting point/), {
      target: { value: "Gate 2 of the museum" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.category_details.meeting_point).toBe("Gate 2 of the museum");
    expect(payload.category_details.customer_access).toMatchObject({
      methods: ["visit", "travel"],
      serviceAreas: "Sandton",
    });
  });

  it("shows a stay's saved lists as the posting form's tick boxes and keeps typed answers", async () => {
    serveSavedBusiness({
      area: "PROMOTIONS_EVENTS",
      category: "tourism_hospitality",
      subcategory: "guest_house_bnb",
      category_details: {
        amenities: ["free wi-fi", "PARKING", "Free wifi"],
        meal_options: ["Half-board"],
        backup_utilities: ["inverter_solar"],
      },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    const amenities = within(await screen.findByRole("group", { name: "Amenities" }));
    expect(amenities.getAllByRole("checkbox")).toHaveLength(TOURISM_AMENITIES.length + 1);
    expect(amenities.getByLabelText("Free Wi-Fi")).toBeChecked();
    expect(amenities.getByLabelText("Parking")).toBeChecked();
    expect(amenities.getByLabelText("Free wifi")).toBeChecked();
    expect(amenities.getByLabelText("Garden")).not.toBeChecked();
    expect(screen.getByLabelText("Half-board")).toBeChecked();
    expect(screen.getByRole("group", { name: "Accommodation types" })).toBeInTheDocument();
    // Another tourism category's questions stay hidden.
    expect(screen.queryByRole("group", { name: "Vehicle types" })).toBeNull();

    const backup = within(screen.getByRole("group", { name: "Backup power and water" }));
    expect(backup.getAllByRole("checkbox")).toHaveLength(4);
    expect(backup.getByLabelText("Inverter or solar")).toBeChecked();
    fireEvent.click(backup.getByLabelText("Borehole"));

    fireEvent.click(amenities.getByLabelText("Garden"));
    fireEvent.click(amenities.getByLabelText("Parking"));
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.category_details.amenities).toEqual(["free wi-fi", "Free wifi", "Garden"]);
    expect(payload.category_details.meal_options).toEqual(["Half-board"]);
    expect(payload.category_details.backup_utilities).toEqual(["inverter_solar", "borehole"]);
  });

  it("offers the activities of the chosen tour category and keeps the earlier ones", async () => {
    serveSavedBusiness({
      area: "PROMOTIONS_EVENTS",
      category: "tourism_hospitality",
      subcategory: "tour_operator",
      category_details: { activity_types: ["City Tours"] },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    const activities = () => within(screen.getByRole("group", { name: "Activity types" }));
    await screen.findByRole("group", { name: "Activity types" });
    expect(activities().getByLabelText("City Tours")).toBeChecked();
    expect(activities().queryByLabelText("Big 5 Safari")).toBeNull();
    fireEvent.change(screen.getByLabelText("Subcategory"), {
      target: { value: "safari_wildlife" },
    });
    expect(activities().getByLabelText("Big 5 Safari")).not.toBeChecked();
    expect(activities().queryByLabelText("Wine Tours")).toBeNull();
    expect(activities().getByLabelText("City Tours")).toBeChecked();
    fireEvent.click(activities().getByLabelText("Big 5 Safari"));
    fireEvent.click(screen.getByLabelText("At a meeting point"));
    fireEvent.change(screen.getByLabelText(/^Meeting point/), { target: { value: "Gate 2" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.category_details.activity_types).toEqual(["City Tours", "Big 5 Safari"]);
  });

  it("keeps the typed lists of other business categories", async () => {
    serveSavedBusiness({
      category: "food_dining",
      category_details: { dietary_options: ["Halal", "Vegan"] },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    expect(await screen.findByLabelText(/^Dietary options/)).toHaveValue("Halal, Vegan");
  });

  it("keeps a business that is not tourism on its own questions", async () => {
    serveSavedBusiness({});
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Lerato Nails")).toBeInTheDocument());
    expect(screen.queryByText(/How do visitors join/)).toBeNull();
    expect(screen.getByLabelText("Mon – Fri opens")).toBeInTheDocument();
  });

  it("keeps typed rand decimals and saves them as cents", async () => {
    serveSavedBusiness({
      category: "tourism_hospitality",
      category_details: { price_from_cents: 45000, price_unit: "night" },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    const price = await screen.findByLabelText(/^Price from \(R\)/);
    // Typed one key at a time, as a person does: "450." and "450.0" must stay.
    for (const typed of ["450", "450.", "450.0", "450.05"]) {
      fireEvent.change(price, { target: { value: typed } });
      expect(price).toHaveValue(typed);
    }
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.category_details.price_from_cents).toBe(45005);
  });

  it("does not save a From price above R1 000 000", async () => {
    serveSavedBusiness({
      category: "tourism_hospitality",
      category_details: { price_from_cents: 45000, price_unit: "night" },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    const price = await screen.findByLabelText(/^Price from \(R\)/);
    fireEvent.change(price, { target: { value: "1000001" } });
    expect(screen.getAllByText("Enter a price up to R1 000 000.").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() =>
      expect(screen.getAllByText("Enter a price up to R1 000 000.").length).toBeGreaterThan(0)
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("loads and saves back the hours, booking, visitor, payment and YouTube details", async () => {
    serveSavedBusiness({
      operating_hours: {
        Mon_Fri: "08:15 - 17:45",
        Sat: "Closed",
        Public_holidays: "10:00 - 14:00",
        By_appointment: true,
      },
      payment_methods_accepted: ["zapper", "card_machine"],
      social_links: { youtube: "https://youtube.com/@lerato" },
      business_details: {
        type: "home_business",
        walk_in_policy: "walk_ins_welcome",
        visitor_features: ["wheelchair_access"],
      },
      category_details: {
        customer_access: {
          version: 2,
          methods: ["visit"],
          premises: "home_business",
          publishAddress: false,
        },
        contact_methods: ["form"],
        booking_url: "https://book.example.com/lerato",
      },
    });
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => expect(screen.getByDisplayValue("Lerato Nails")).toBeInTheDocument());

    expect(screen.getByLabelText("Mon – Fri opens")).toHaveValue("08:15");
    expect(screen.getByLabelText("Saturday closed")).toBeChecked();
    expect(screen.getByLabelText("Public holidays closes")).toHaveValue("14:00");
    expect(screen.getByLabelText("By appointment")).toBeChecked();
    expect(screen.getByLabelText(/Booking link/)).toHaveValue("https://book.example.com/lerato");
    expect(screen.getByLabelText("Walk-ins welcome")).toBeChecked();
    expect(screen.getByLabelText("Wheelchair access")).toBeChecked();
    expect(screen.getByLabelText("Zapper")).toBeChecked();
    expect(screen.getByLabelText("YouTube (Optional)")).toHaveValue("https://youtube.com/@lerato");
    expect(screen.getByRole("textbox", { name: /Custom profile link/ })).toHaveValue(
      "lerato-nails"
    );
    expect(
      screen.getByText("Photos up to 5 MB · Video up to 2 min, up to 300 MB")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.operating_hours).toEqual({
      Mon_Fri: "08:15 - 17:45",
      Sat: "Closed",
      Public_holidays: "10:00 - 14:00",
      By_appointment: true,
    });
    expect(payload.payment_methods_accepted).toEqual(["zapper", "card_machine"]);
    expect(payload.social_links).toEqual({ youtube: "https://youtube.com/@lerato" });
    expect(payload.business_details).toEqual({
      type: "home_business",
      walk_in_policy: "walk_ins_welcome",
      visitor_features: ["wheelchair_access"],
    });
    expect(payload.category_details.booking_url).toBe("https://book.example.com/lerato");
    expect(payload.slug).toBe("lerato-nails");
  });

  it("keeps unsaved changes on the form when an earlier business edit is pending", async () => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          business: {
            id: "business-1",
            status: "live",
            revision: 3,
            business_type: "home_business",
            business_name: "Nomsa Home Studio",
            slug: "nomsa-home-studio",
            description: "A home-based studio.",
            category: "health_beauty",
            location_province: "Gauteng",
            location_city: "Johannesburg",
            phone: "0821234567",
            logo_url: "",
            cover_photo: "",
            cover_video: "",
            video_thumbnail: "",
            gallery_photos: [],
            services_offered: ["Braids"],
            payment_methods_accepted: [],
            delivery_options: [],
            social_links: {},
            operating_hours: {},
            service_areas: null,
            business_details: {
              type: "home_business",
              service_suburb: "Noordwyk",
              appointment_required: true,
              customer_pickup_allowed: false,
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({
          error: "You can edit this post after it has been reviewed.",
          reason: "post_in_review",
        }),
      });

    render(<EditBusinessPage />);
    await termsLoaded();

    await waitFor(() => {
      expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(
        screen.getByText("You can edit this post after it has been reviewed.")
      ).toBeInTheDocument();
    });
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("saves the service areas typed for a business that travels to customers", async () => {
    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() => {
      expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("checkbox", { name: "I travel to customers" }));
    fireEvent.change(screen.getByLabelText(/Service areas/), {
      target: { value: "Soweto, Sandton" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.service_areas).toEqual({ areas: ["Soweto", "Sandton"] });
    expect(payload.category_details.customer_access).toMatchObject({
      methods: expect.arrayContaining(["travel"]),
      serviceAreas: "Soweto, Sandton",
    });
  });

  it("keeps the saved service areas when an edit leaves them untouched", async () => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          business: {
            id: "business-3",
            status: "live",
            revision: 4,
            business_type: "mobile_service",
            business_name: "Thando Mobile Salon",
            slug: "thando-mobile-salon",
            description: "A salon that comes to you.",
            category: "health_beauty",
            location_province: "Gauteng",
            location_city: "Johannesburg",
            store_number: null,
            map_directions: null,
            phone: "0821234567",
            whatsapp: "",
            email: "hello@example.com",
            website: "",
            logo_url: "",
            cover_photo: "",
            cover_video: "",
            video_thumbnail: "",
            gallery_photos: [],
            services_offered: [],
            payment_methods_accepted: [],
            delivery_options: [],
            social_links: {},
            operating_hours: {},
            service_areas: { areas: ["Soweto", "Sandton"] },
            business_details: null,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, pendingReview: true }),
      });

    render(<EditBusinessPage />);
    await termsLoaded();
    await waitFor(() =>
      expect(screen.getByDisplayValue("Thando Mobile Salon")).toBeInTheDocument()
    );
    expect(screen.getByLabelText(/Service areas/)).toHaveValue("Soweto, Sandton");

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const payload = JSON.parse(fetchMock.mock.calls[1][1].body as string);
    expect(payload.service_areas).toEqual({ areas: ["Soweto", "Sandton"] });
  });

  it("collapses legacy online delivery details into simple delivery availability on save", async () => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          business: {
            id: "business-2",
            status: "live",
            revision: 9,
            business_type: "online_only",
            business_name: "Mzansi Online",
            slug: "mzansi-online",
            description: "Online store.",
            category: "electronics_tech",
            location_province: "Gauteng",
            location_city: "Johannesburg",
            store_number: null,
            map_directions: null,
            phone: "",
            whatsapp: "",
            email: "hello@orders.example.com",
            website: "https://orders.example.com",
            logo_url: "",
            cover_photo: "",
            cover_video: "",
            video_thumbnail: "",
            gallery_photos: [],
            services_offered: [],
            payment_methods_accepted: [],
            delivery_options: [],
            social_links: {},
            operating_hours: {},
            service_areas: null,
            business_details: {
              type: "online_only",
              primary_order_channel: "website",
              order_url: "https://orders.example.com",
              delivery_regions: ["Nationwide"],
              support_response_time: "Within 2 hours",
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, pendingReview: true }),
      });

    render(<EditBusinessPage />);
    await termsLoaded();

    await waitFor(() => {
      expect(screen.getByDisplayValue("Mzansi Online")).toBeInTheDocument();
    });

    expect(screen.getByRole("checkbox", { name: /I deliver orders/i })).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    const secondCall = fetchMock.mock.calls[1];
    const payload = JSON.parse(secondCall[1].body as string);

    expect(payload.delivery_options).toEqual(["delivery"]);
    expect(payload.category_details.customer_access).toMatchObject({
      methods: expect.arrayContaining(["online", "delivery"]),
      nationwide: true,
    });
    expect(payload.business_details).toMatchObject({
      type: "online_only",
      order_url: "https://orders.example.com",
      support_response_time: "Within 2 hours",
    });
    expectFoundationPostFields(payload, { expectedRevision: 9 });
  });

  it("blocks saving when replacement gallery photos upload only partially succeeds", async () => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          business: {
            id: "business-1",
            status: "live",
            revision: 3,
            business_type: "home_business",
            business_name: "Nomsa Home Studio",
            slug: "nomsa-home-studio",
            description: "A home-based studio.",
            category: "health_beauty",
            location_province: "Gauteng",
            location_city: "Johannesburg",
            store_number: null,
            map_directions: "",
            phone: "0821234567",
            whatsapp: "",
            email: "",
            website: "",
            logo_url: "",
            cover_photo: "",
            cover_video: "",
            video_thumbnail: "",
            gallery_photos: [],
            services_offered: [],
            payment_methods_accepted: [],
            delivery_options: [],
            social_links: {},
            operating_hours: {},
            service_areas: null,
            business_details: {
              type: "home_business",
              service_suburb: "Noordwyk",
              appointment_required: true,
              customer_pickup_allowed: false,
              visitor_notes: "",
            },
          },
        })
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            urls: ["https://media.verifymzansi.com/media/business_gallery/user/photo-1.png"],
            errors: ['"photo-2.png": upload failed'],
          },
          { ok: true, status: 207 }
        )
      );

    render(<EditBusinessPage />);
    await termsLoaded();

    await waitFor(() => {
      expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Profile photos$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    expect(
      await screen.findByText(
        "One or more profile photos failed to upload. Retry the selected files."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Selected business media could not be uploaded. Retry the highlighted files and try again."
      )
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("falls back to the server upload path when a replacement promo video upload fails", async () => {
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (input === "/api/businesses/business-1?owner=1") {
        const existingBusiness = {
          business: {
            id: "business-1",
            status: "live",
            revision: 3,
            business_type: "home_business",
            business_name: "Nomsa Home Studio",
            slug: "nomsa-home-studio",
            description: "A home-based studio.",
            category: "health_beauty",
            location_province: "Gauteng",
            location_city: "Johannesburg",
            store_number: null,
            map_directions: "",
            phone: "0821234567",
            whatsapp: "",
            email: "",
            website: "",
            logo_url: "",
            // A photo already saved: a video-only profile would need a cover first.
            cover_photo:
              "https://media.verifymzansi.com/media/1b2c3d4e-5f60-4718-9a2b-3c4d5e6f7a8b",
            cover_video: "",
            video_thumbnail: "",
            gallery_photos: [],
            services_offered: [],
            payment_methods_accepted: [],
            delivery_options: [],
            social_links: {},
            operating_hours: {},
            service_areas: null,
            business_details: {
              type: "home_business",
              service_suburb: "Noordwyk",
              appointment_required: true,
              customer_pickup_allowed: false,
              visitor_notes: "",
            },
          },
        };

        return jsonResponse(existingBusiness, { status: 200 });
      }

      if (input === "/api/media/upload") {
        return jsonResponse({
          urls: ["https://media.verifymzansi.com/media/business_cover/user/video-fallback.mp4"],
        });
      }

      return jsonResponse({ success: true }, { status: 200 });
    });

    render(<EditBusinessPage />);
    await termsLoaded();

    await waitFor(() => {
      expect(screen.getByDisplayValue("Nomsa Home Studio")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Video$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save Changes/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/businesses/business-1",
        expect.objectContaining({
          method: "PATCH",
          body: expect.stringContaining(
            '"cover_video":"https://media.verifymzansi.com/media/business_cover/user/video-fallback.mp4"'
          ),
        })
      );
    });

    expect(screen.queryByText("Promo video upload failed. Retry the selected file.")).toBeNull();
    expect(mockPush).toHaveBeenCalled();
  });
});
