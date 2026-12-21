import { describe, expect, it } from "vitest";

import {
  followLink,
  AREA_ACTIONS,
  orderedActions,
  cleanMainActionDetails,
  defaultMainAction,
  isAreaAction,
  mainActionAvailable,
  mainActionLabel,
  readMainAction,
  resolveMainAction,
  storeLink,
} from "./main-action";

const channels = {
  contactMethods: ["call", "form"],
  website: "https://example.co.za",
  bookingUrl: "",
};

describe("storeLink", () => {
  it("keeps App Store and Google Play pages, as https", () => {
    expect(storeLink("app_store_url", "apps.apple.com/za/app/demo/id123")).toBe(
      "https://apps.apple.com/za/app/demo/id123"
    );
    expect(
      storeLink("play_store_url", "http://play.google.com/store/apps/details?id=za.demo")
    ).toBe("https://play.google.com/store/apps/details?id=za.demo");
  });

  it("refuses other sites, the wrong store, and odd addresses", () => {
    expect(
      storeLink("app_store_url", "https://play.google.com/store/apps/details?id=x")
    ).toBeNull();
    expect(storeLink("play_store_url", "https://example.com/play.google.com")).toBeNull();
    expect(storeLink("app_store_url", "https://apps.apple.com.evil.example/app")).toBeNull();
    expect(storeLink("app_store_url", "javascript:alert(1)")).toBeNull();
    expect(storeLink("app_store_url", "https://user:pw@apps.apple.com/app")).toBeNull();
    expect(storeLink("app_store_url", "")).toBeNull();
    expect(storeLink("app_store_url", 42)).toBeNull();
  });
});

describe("mainActionAvailable", () => {
  it("treats a Market listing's private enquiry as enquiries switched on", () => {
    expect(mainActionAvailable("enquiry", { contactMethods: ["call", "in_app"] })).toBe(true);
    expect(mainActionAvailable("enquiry", { contactMethods: ["call"] })).toBe(false);
  });

  it("needs the contact option or the link the button uses", () => {
    expect(mainActionAvailable("call", { ...channels, appStoreUrl: "", playStoreUrl: "" })).toBe(
      true
    );
    expect(
      mainActionAvailable("whatsapp", { ...channels, appStoreUrl: "", playStoreUrl: "" })
    ).toBe(false);
    expect(mainActionAvailable("enquiry", { ...channels, appStoreUrl: "", playStoreUrl: "" })).toBe(
      true
    );
    expect(mainActionAvailable("website", { ...channels, appStoreUrl: "", playStoreUrl: "" })).toBe(
      true
    );
    expect(mainActionAvailable("booking", { ...channels, appStoreUrl: "", playStoreUrl: "" })).toBe(
      false
    );
    expect(
      mainActionAvailable("app", {
        ...channels,
        appStoreUrl: "",
        playStoreUrl: "https://play.google.com/store/apps/details?id=za.demo",
      })
    ).toBe(true);
    expect(
      mainActionAvailable("app", {
        ...channels,
        appStoreUrl: "https://example.com/app",
        playStoreUrl: "",
      })
    ).toBe(false);
  });
});

const link = (value: unknown) =>
  typeof value === "string" && value.startsWith("https://") ? value : null;

describe("cleanMainActionDetails", () => {
  it("keeps a choice that can work and store links that point to the stores", () => {
    expect(
      cleanMainActionDetails(
        "business",
        {
          primary_action: "app",
          app_store_url: "apps.apple.com/za/app/demo/id123",
          play_store_url: "https://example.com/not-a-store",
        },
        channels,
        link
      )
    ).toEqual({
      primary_action: "app",
      app_store_url: "https://apps.apple.com/za/app/demo/id123",
    });
  });

  it("keeps Order online only with an order link", () => {
    expect(cleanMainActionDetails("business", { primary_action: "order" }, channels, link)).toEqual(
      {}
    );
    expect(
      cleanMainActionDetails(
        "business",
        { primary_action: "order", order_url: "https://order.example.co.za" },
        channels,
        link
      )
    ).toEqual({ primary_action: "order", order_url: "https://order.example.co.za" });
  });

  it("drops an unknown choice, one the post cannot use, or one its area does not offer", () => {
    const clean = (area: "business" | "tourism", details: Record<string, unknown>, extra = {}) =>
      cleanMainActionDetails(area, details, { ...channels, ...extra }, link);
    expect(clean("business", { primary_action: "order_now" })).toEqual({});
    expect(clean("business", { primary_action: "whatsapp" })).toEqual({});
    expect(clean("business", { primary_action: "booking" })).toEqual({});
    expect(
      clean("business", { primary_action: "booking" }, { bookingUrl: "https://book.example.co.za" })
    ).toEqual({ primary_action: "booking" });
    // Tourism offers no app or order button, and keeps no store or order links.
    expect(
      clean("tourism", {
        primary_action: "app",
        play_store_url: "https://play.google.com/store/apps/details?id=za.demo",
        order_url: "https://order.example.co.za",
      })
    ).toEqual({});
    expect(clean("business", { primary_action: "tickets" })).toEqual({});
  });
});

describe("per-area choices", () => {
  it("each area offers only its own buttons", () => {
    expect(AREA_ACTIONS.market).toEqual(["whatsapp", "call", "enquiry", "website"]);
    expect(AREA_ACTIONS.business).toEqual([
      "whatsapp",
      "call",
      "enquiry",
      "website",
      "booking",
      "order",
      "app",
      "follow",
    ]);
    expect(AREA_ACTIONS.tourism[0]).toBe("booking");
    expect(AREA_ACTIONS.events[0]).toBe("tickets");
    expect(isAreaAction("market", "booking")).toBe(false);
    expect(isAreaAction("events", "tickets")).toBe(true);
  });

  it("names each button by what it does", () => {
    expect(mainActionLabel("booking", "tourism")).toBe("Book now");
    expect(mainActionLabel("booking", "business")).toBe("Book online");
    expect(mainActionLabel("order", "business")).toBe("Order online");
    expect(mainActionLabel("tickets", "events")).toBe("Buy tickets");
  });

  it("each area and category starts with a sensible button", () => {
    expect(defaultMainAction("market")).toBe("whatsapp");
    expect(defaultMainAction("tourism")).toBe("booking");
    expect(defaultMainAction("events")).toBe("tickets");
    expect(defaultMainAction("business", "food_dining")).toBe("order");
    expect(defaultMainAction("business", "health_beauty")).toBe("booking");
    expect(defaultMainAction("business", "fashion_accessories")).toBe("website");
    expect(defaultMainAction("business", "trade_maintenance")).toBe("whatsapp");
    expect(defaultMainAction("business", "something_new")).toBeNull();
    expect(defaultMainAction("business", null)).toBeNull();
  });
});

describe("resolveMainAction", () => {
  const base = { contactMethods: ["call", "whatsapp", "form"] };
  it("uses the poster's choice when the post can use it", () => {
    expect(resolveMainAction("market", "electronics", "call", base)).toBe("call");
  });

  it("falls back to the default, and to nothing when the post cannot use it", () => {
    expect(resolveMainAction("market", "electronics", null, base)).toBe("whatsapp");
    expect(
      resolveMainAction("market", "electronics", null, { contactMethods: ["call"] })
    ).toBeNull();
    // An event without a tickets link keeps its usual buttons.
    expect(resolveMainAction("events", null, null, base)).toBeNull();
    expect(
      resolveMainAction("events", null, null, { ...base, ticketsUrl: "https://t.example" })
    ).toBe("tickets");
    // A food business without an order link keeps its usual buttons.
    expect(resolveMainAction("business", "food_dining", null, base)).toBeNull();
    expect(
      resolveMainAction("business", "food_dining", null, { ...base, orderUrl: "https://o.example" })
    ).toBe("order");
  });

  it("ignores a choice from another area", () => {
    expect(
      resolveMainAction("market", "electronics", "booking", { ...base, bookingUrl: "https://b" })
    ).toBe("whatsapp");
  });
});

describe("readMainAction", () => {
  it("reads only known choices and real store links", () => {
    expect(
      readMainAction({
        primary_action: "website",
        play_store_url: "https://play.google.com/store/apps/details?id=za.demo",
        app_store_url: "https://evil.example/app",
        order_url: "https://order.example.co.za",
      })
    ).toEqual({
      action: "website",
      appStoreUrl: null,
      playStoreUrl: "https://play.google.com/store/apps/details?id=za.demo",
      orderUrl: "https://order.example.co.za",
    });
    expect(readMainAction({ primary_action: "Order now" })).toEqual({
      action: null,
      appStoreUrl: null,
      playStoreUrl: null,
      orderUrl: null,
    });
    expect(readMainAction(null).action).toBeNull();
  });
});

it("keeps chosen positions and replaces disabled or duplicate actions", () => {
  const options = ["whatsapp", "call", "booking", "website"] as const;
  expect(orderedActions("website", ["whatsapp", "booking"], options)).toEqual([
    "website",
    "whatsapp",
    "booking",
  ]);
  expect(orderedActions("whatsapp", ["booking", "call"], options)).toEqual([
    "whatsapp",
    "booking",
    "call",
  ]);
  expect(orderedActions("call", ["call", "website"], options)).toEqual([
    "call",
    "whatsapp",
    "website",
  ]);
  expect(orderedActions("website", ["booking", "call"], ["whatsapp", "call"])).toEqual([
    "whatsapp",
    "call",
  ]);
});

it("uses the selected social network for Follow us", () => {
  const page = { follow_network: "instagram" };
  expect(followLink(page, { instagram: "www.instagram.com/studio" })).toBe(
    "https://www.instagram.com/studio"
  );
  expect(followLink(page, { instagram: "https://www.example.org/studio" })).toBeNull();
  expect(followLink(page, { facebook: "https://facebook.com/studio" })).toBeNull();
});
