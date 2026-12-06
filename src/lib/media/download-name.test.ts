/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { downloadDisposition, requestedDownloadName } from "./download-name";

describe("requestedDownloadName", () => {
  it("accepts lower-case letters, digits and single hyphens up to 80 characters", () => {
    expect(requestedDownloadName("ridges-village-cabin-stay-photo-1")).toBe(
      "ridges-village-cabin-stay-photo-1"
    );
    expect(requestedDownloadName("a".repeat(80))).toBe("a".repeat(80));
  });

  it.each([
    null,
    "",
    "a".repeat(81),
    "Photo",
    "a--b",
    "-a",
    "a-",
    "a b",
    'a"b',
    "a.jpg",
    "../a",
    "a\r\nb",
  ])("refuses %j", (value) => expect(requestedDownloadName(value)).toBeNull());
});

describe("downloadDisposition", () => {
  it("adds the extension of the real type", () => {
    expect(downloadDisposition("p-1", "image/jpeg")).toBe('attachment; filename="p-1.jpg"');
    expect(downloadDisposition("p-1", "image/webp; charset=binary")).toBe(
      'attachment; filename="p-1.webp"'
    );
    expect(downloadDisposition("v-1", "video/quicktime")).toBe('attachment; filename="v-1.mov"');
  });

  it("leaves any other type alone", () => {
    expect(downloadDisposition("p-1", "image/svg+xml")).toBeNull();
    expect(downloadDisposition("p-1", "application/octet-stream")).toBeNull();
    expect(downloadDisposition("p-1", null)).toBeNull();
    expect(downloadDisposition("p-1", "constructor")).toBeNull();
  });
});
