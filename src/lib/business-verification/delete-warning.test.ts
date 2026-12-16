import { describe, expect, it } from "vitest";
import { businessDeleteLosses, businessDeleteWarning } from "./delete-warning";
import type { CheckCase, CheckStickers } from "./check-status";

const now = Date.parse("2026-12-16T10:00:00Z");
const noBadges: CheckStickers = { idReviewed: true, cipc: null, seen: null };
const openSeen: CheckCase = {
  kind: "seen",
  status: "pending",
  reasonCode: null,
  note: null,
  createdAt: "2026-12-10T10:00:00Z",
  decidedAt: null,
  expiresAt: null,
};

describe("businessDeleteLosses", () => {
  it("lists nothing for a business with no badge and nothing open", () => {
    expect(businessDeleteLosses(noBadges, [], now)).toEqual([]);
    expect(businessDeleteWarning([])).toBeNull();
  });

  it("lists an open Viewed by VerifyMzansi request", () => {
    const losses = businessDeleteLosses(noBadges, [openSeen], now);
    expect(losses).toEqual(["a Viewed by VerifyMzansi check in progress"]);
    expect(businessDeleteWarning(losses)).toBe(
      "This business has a Viewed by VerifyMzansi check in progress. Deleting it removes it from this business."
    );
  });

  it("lists earned badges", () => {
    const stickers: CheckStickers = {
      idReviewed: true,
      cipc: { verifiedAt: "2026-12-01T10:00:00Z", expiresAt: "2027-12-01T10:00:00Z" },
      seen: { verifiedAt: "2026-12-01T10:00:00Z", expiresAt: "2027-06-01T10:00:00Z" },
    };
    expect(businessDeleteWarning(businessDeleteLosses(stickers, [], now))).toBe(
      "This business has the CIPC registered badge and the Viewed by VerifyMzansi badge. Deleting it removes them from this business."
    );
  });
});
