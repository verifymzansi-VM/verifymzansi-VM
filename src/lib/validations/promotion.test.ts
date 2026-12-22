import { afterEach, describe, it, expect, vi } from "vitest";
import { promotionSchema } from "./promotion";

const VALID_IMAGE = "https://media.verifymzansi.com/promotions/photo.jpg";
const VALID_VIDEO = "https://media.verifymzansi.com/promotions/video.mp4";
const VALID_INPUT = {
  title: "Great Deal on Electronics",
  description:
    "This is a detailed description of our amazing promotion with at least 20 characters.",
  promotion_type: "event" as const,
  province: "Gauteng",
  city: "Johannesburg",
  contact_methods: ["call" as const],
  images: [VALID_IMAGE],
};

const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();

describe("promotionSchema", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["2026-03-01T19:00:00.000Z", "2026-03-01T21:59:00.000Z"],
    ["2026-03-01T21:59:00.000Z", "2026-03-01T22:00:00.000Z"],
  ])("defaults an event starting at %s to a later end", (start_date, end) => {
    const post = promotionSchema.parse({
      ...VALID_INPUT,
      form_version: 2,
      start_date,
      price_zar: 0,
      event_details: { event_type: "festival_concert" },
    });
    expect(post.end_date).toBe(end);
  });

  it("accepts valid input", () => {
    const result = promotionSchema.safeParse(VALID_INPUT);
    expect(result.success).toBe(true);
  });

  it("only accepts event promotion type", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, promotion_type: "event" });
    expect(result.success).toBe(true);

    for (const type of ["product", "service", "deal", "general"]) {
      const rejected = promotionSchema.safeParse({ ...VALID_INPUT, promotion_type: type });
      expect(rejected.success).toBe(false);
    }
  });

  it("rejects invalid promotion type", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, promotion_type: "invalid" });
    expect(result.success).toBe(false);
  });

  // Title validation
  it("rejects title shorter than 5 characters", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, title: "Abc" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain("5 characters");
    }
  });

  it("rejects title longer than 120 characters", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, title: "A".repeat(121) });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain("120 characters");
    }
  });

  // Description validation
  it("rejects description shorter than 20 characters", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, description: "Too short" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].message).toContain("20 characters");
    }
  });

  it("rejects description longer than 5000 characters", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, description: "A".repeat(5001) });
    expect(result.success).toBe(false);
  });

  // Province/city required
  it("rejects empty province", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, province: "" });
    expect(result.success).toBe(false);
  });

  it("rejects empty city", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, city: "" });
    expect(result.success).toBe(false);
  });

  // Contact methods
  it("rejects empty contact_methods array", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, contact_methods: [] });
    expect(result.success).toBe(false);
  });

  it("accepts multiple contact methods", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      contact_methods: ["call", "whatsapp", "form"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid contact method", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      contact_methods: ["email"],
    });
    expect(result.success).toBe(false);
  });

  // Images validation
  it("rejects submissions without any photos or videos", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, images: [] });
    expect(result.success).toBe(false);
  });

  it("accepts video-only submissions", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      images: [],
      videos: [VALID_VIDEO],
    });
    expect(result.success).toBe(true);
  });

  it("rejects more than 10 images", () => {
    const images = Array.from(
      { length: 11 },
      (_, i) => `https://media.verifymzansi.com/promotions/photo${i}.jpg`
    );
    const result = promotionSchema.safeParse({ ...VALID_INPUT, images });
    expect(result.success).toBe(false);
  });

  it("rejects images not hosted on platform", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      images: ["https://example.com/photo.jpg"],
    });
    expect(result.success).toBe(false);
  });

  it("accepts images from this project's supabase storage", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      images: ["https://abc.supabase.co/storage/v1/object/public/media/photo.jpg"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects images from a foreign supabase project", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      images: ["https://attacker.supabase.co/storage/v1/object/public/media/photo.jpg"],
    });
    expect(result.success).toBe(false);
  });

  it("accepts images from this account's R2 storage", () => {
    vi.stubEnv("R2_ACCOUNT_ID", "bucket");
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      images: ["https://bucket.r2.cloudflarestorage.com/photo.jpg"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects images from a foreign R2 account", () => {
    vi.stubEnv("R2_ACCOUNT_ID", "bucket");
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      images: ["https://other-account.r2.cloudflarestorage.com/photo.jpg"],
    });
    expect(result.success).toBe(false);
  });

  // Videos
  it("defaults videos to empty array", () => {
    const result = promotionSchema.safeParse(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.videos).toEqual([]);
    }
  });

  it("rejects more than 3 videos", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      videos: [
        "https://media.verifymzansi.com/v1.mp4",
        "https://media.verifymzansi.com/v2.mp4",
        "https://media.verifymzansi.com/v3.mp4",
        "https://media.verifymzansi.com/v4.mp4",
      ],
    });
    expect(result.success).toBe(false);
  });

  it("rejects videos not hosted on platform", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      videos: ["https://example.com/promo.mp4"],
    });
    expect(result.success).toBe(false);
  });

  it("accepts platform-hosted videos", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      videos: [VALID_VIDEO],
    });
    expect(result.success).toBe(true);
  });

  // Optional fields
  it("accepts optional price_zar", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, price_zar: 99.99 });
    expect(result.success).toBe(true);
  });

  it("defaults negotiable to false", () => {
    const result = promotionSchema.safeParse(VALID_INPUT);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.negotiable).toBe(false);
    }
  });

  it("accepts optional start_date and end_date", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      start_date: "2026-03-01T00:00:00.000Z",
      end_date: "2026-04-01T00:00:00.000Z",
    });
    expect(result.success).toBe(true);
  });

  it("accepts events starting up to 365 days ahead", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      start_date: daysFromNow(360),
      end_date: daysFromNow(364),
    });
    expect(result.success).toBe(true);
  });

  it("rejects a start_date more than 365 days ahead", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      start_date: daysFromNow(370),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path[0] === "start_date")).toBe(true);
    }
  });

  it("rejects an end_date more than 365 days ahead", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      start_date: daysFromNow(300),
      end_date: daysFromNow(370),
    });
    expect(result.success).toBe(false);
  });

  it("accepts an event spanning exactly 90 days", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      start_date: "2026-03-01T00:00:00.000Z",
      end_date: new Date(Date.parse("2026-03-01T00:00:00.000Z") + 90 * DAY_MS).toISOString(),
    });
    expect(result.success).toBe(true);
  });

  it("rejects an event spanning more than 90 days", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      start_date: "2026-03-01T00:00:00.000Z",
      end_date: new Date(Date.parse("2026-03-01T00:00:00.000Z") + 91 * DAY_MS).toISOString(),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path[0] === "end_date")).toBe(true);
    }
  });

  it("accepts optional category", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, category: "electronics" });
    expect(result.success).toBe(true);
  });

  it("accepts optional video_thumbnail", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      video_thumbnail: "https://media.verifymzansi.com/thumb.jpg",
    });
    expect(result.success).toBe(true);
  });

  it("rejects video_thumbnail not hosted on platform", () => {
    const result = promotionSchema.safeParse({
      ...VALID_INPUT,
      video_thumbnail: "https://example.com/thumb.jpg",
    });
    expect(result.success).toBe(false);
  });

  // Regression: empty-string guard on optional trimmed fields
  it("rejects empty-string category after trimming", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, category: "  " });
    expect(result.success).toBe(false);
  });

  it("rejects empty-string location_town after trimming", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, location_town: "" });
    expect(result.success).toBe(false);
  });

  it("rejects empty-string location_address after trimming", () => {
    const result = promotionSchema.safeParse({ ...VALID_INPUT, location_address: "   " });
    expect(result.success).toBe(false);
  });
  describe("event entry details (doors, refunds, tickets, YouTube)", () => {
    const paidEvent = (eventDetails: Record<string, unknown>, priceZar = 150) =>
      promotionSchema.safeParse({
        ...VALID_INPUT,
        form_version: 2,
        price_zar: priceZar,
        start_date: daysFromNow(10),
        event_details: { event_type: "festival_concert", ...eventDetails },
      });

    it("keeps doors open, ticket sales, door payment, refunds and a YouTube link", () => {
      const result = paidEvent({
        doors_open: "17:30",
        ticket_sales: "both",
        gate_payment: ["cash", "card"],
        refund_policy: "full_until_days",
        refund_days: 7,
        social_links: { youtube: "https://youtube.com/@jazz" },
      });
      expect(result.success).toBe(true);
      expect(result.success && result.data.event_details).toMatchObject({
        doors_open: "17:30",
        ticket_sales: "both",
        gate_payment: ["cash", "card"],
        refund_policy: "full_until_days",
        refund_days: 7,
        social_links: { youtube: "https://youtube.com/@jazz" },
      });
    });

    it("rejects a bad doors-open time, unknown choices and a bad YouTube link", () => {
      expect(paidEvent({ doors_open: "25:00" }).success).toBe(false);
      expect(paidEvent({ refund_policy: "sometimes" }).success).toBe(false);
      expect(paidEvent({ ticket_sales: "radio" }).success).toBe(false);
      expect(paidEvent({ ticket_sales: "door", gate_payment: ["crypto"] }).success).toBe(false);
      expect(paidEvent({ social_links: { youtube: "javascript:alert(1)" } }).success).toBe(false);
    });

    it("needs the days for a full-refund-until policy", () => {
      const result = paidEvent({ refund_policy: "full_until_days" });
      expect(result.success).toBe(false);
      expect(
        result.success ? [] : result.error.issues.map((issue) => issue.path.join("."))
      ).toContain("event_details.refund_days");
    });

    it("drops answers that do not belong to the choices made", () => {
      const result = paidEvent({
        ticket_sales: "online",
        gate_payment: ["cash"],
        refund_policy: "no_refunds",
        refund_days: 3,
      });
      expect(result.success).toBe(true);
      const details = result.success ? result.data.event_details : undefined;
      expect(details).not.toHaveProperty("gate_payment");
      expect(details).not.toHaveProperty("refund_days");
      expect(details).toMatchObject({ ticket_sales: "online", refund_policy: "no_refunds" });
    });

    it("drops ticket and refund answers for a free event, but keeps doors open", () => {
      const result = paidEvent(
        {
          doors_open: "09:00",
          ticket_sales: "door",
          gate_payment: ["cash"],
          refund_policy: "full_until_days",
          refund_days: 2,
        },
        0
      );
      expect(result.success).toBe(true);
      const details = result.success ? result.data.event_details : undefined;
      expect(details).toEqual({ event_type: "festival_concert", doors_open: "09:00" });
    });

    it("clears ticket buttons as well as the link when switching to free entry", () => {
      const result = paidEvent(
        {
          tickets_url: "https://tickets.example.org/show",
          primary_action: "tickets",
          action_order: ["tickets", "enquiry"],
        },
        0
      );
      expect(result.success).toBe(true);
      const details = result.success ? result.data.event_details : undefined;
      expect(details).not.toHaveProperty("tickets_url");
      expect(details).not.toHaveProperty("primary_action");
      expect(details?.action_order).toEqual([null, "enquiry"]);
    });
    it("still accepts the older keys the form no longer asks, so old posts load", () => {
      const result = paidEvent({
        dress_code: "Smart casual",
        recurring: "monthly",
        group_discount_available: true,
      });
      expect(result.success).toBe(true);
      expect(result.success && result.data.event_details).toMatchObject({
        dress_code: "Smart casual",
        recurring: "monthly",
        group_discount_available: true,
      });
    });
  });
});
