import { describe, expect, it } from "vitest";

import {
  cleanMainActionDetails,
  mainActionAvailable,
  readMainAction,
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

describe("cleanMainActionDetails", () => {
  it("keeps a choice that can work and store links that point to the stores", () => {
    expect(
      cleanMainActionDetails(
        {
          primary_action: "app",
          app_store_url: "apps.apple.com/za/app/demo/id123",
          play_store_url: "https://example.com/not-a-store",
        },
        channels
      )
    ).toEqual({
      primary_action: "app",
      app_store_url: "https://apps.apple.com/za/app/demo/id123",
    });
  });

  it("drops an unknown choice, or one the post cannot use", () => {
    expect(cleanMainActionDetails({ primary_action: "order_now" }, channels)).toEqual({});
    expect(cleanMainActionDetails({ primary_action: "whatsapp" }, channels)).toEqual({});
    expect(cleanMainActionDetails({ primary_action: "booking" }, channels)).toEqual({});
    expect(
      cleanMainActionDetails(
        { primary_action: "booking" },
        { ...channels, bookingUrl: "https://book.example.co.za" }
      )
    ).toEqual({ primary_action: "booking" });
  });
});

describe("readMainAction", () => {
  it("reads only known choices and real store links", () => {
    expect(
      readMainAction({
        primary_action: "website",
        play_store_url: "https://play.google.com/store/apps/details?id=za.demo",
        app_store_url: "https://evil.example/app",
      })
    ).toEqual({
      action: "website",
      appStoreUrl: null,
      playStoreUrl: "https://play.google.com/store/apps/details?id=za.demo",
    });
    expect(readMainAction({ primary_action: "Order now" })).toEqual({
      action: null,
      appStoreUrl: null,
      playStoreUrl: null,
    });
    expect(readMainAction(null).action).toBeNull();
  });
});
