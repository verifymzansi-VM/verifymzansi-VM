import { expect, it } from "vitest";
import { mapPinHref } from "./map-pin";
import { mapPinSchema } from "@/lib/validations/shared";
it.each([
  "https://maps.app.goo.gl/venue",
  "https://www.google.com/maps/search/?api=1&query=-29.858700%2C31.021800",
  "https://maps.apple.com/?q=Durban",
  "https://www.waze.com/ul?ll=-29,31",
  "https://www.openstreetmap.org/#map=14/-29/31",
  "https://www.bing.com/maps?q=Durban",
  "https://wego.here.com/directions/drive",
])("retains a shared map destination %s", (url) => {
  expect(mapPinSchema.parse(url)).toBe(url);
  expect(mapPinHref(url)).toBe(url);
});
it.each([
  "https://example.org",
  "https://www.google.com/",
  "https://name@maps.google.com/",
  "file:///maps",
  "https://maps.app.goo.gl.example.org/venue",
  "https://example.org/maps",
])("keeps non-map addresses out of the pin %s", (url) => {
  expect(mapPinSchema.safeParse(url).success).toBe(false);
  expect(mapPinHref(url)).toBeNull();
});
it("can clear a pin and accepts the standard shared link without a scheme", () => {
  expect(mapPinSchema.parse("")).toBe("");
  expect(mapPinHref("maps.app.goo.gl/venue")).toBe("https://maps.app.goo.gl/venue");
});
