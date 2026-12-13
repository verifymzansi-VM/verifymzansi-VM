import { describe, expect, it } from "vitest";

import {
  checkAction,
  checkChip,
  checkDetail,
  checkPriority,
  deriveCheckStatus,
  type CheckCase,
  type CheckStickers,
} from "./check-status";

const NOW = Date.parse("2026-12-11T08:00:00Z");
const day = 86_400_000;
const iso = (offsetDays: number) => new Date(NOW + offsetDays * day).toISOString();

const none: CheckStickers = { idReviewed: true, cipc: null, seen: null };
const kase = (over: Partial<CheckCase>): CheckCase => ({
  kind: "cipc",
  status: "pending",
  route: "director",
  reasonCode: null,
  note: null,
  createdAt: iso(-1),
  decidedAt: null,
  expiresAt: null,
  ...over,
});

describe("deriveCheckStatus", () => {
  it("is not started with no case and locked before the ID is reviewed", () => {
    expect(deriveCheckStatus(none, [], "cipc", NOW).state).toBe("not_started");
    expect(deriveCheckStatus({ ...none, idReviewed: false }, [], "seen", NOW).state).toBe("locked");
    expect(checkAction(deriveCheckStatus({ ...none, idReviewed: false }, [], "seen", NOW))).toBe(
      null
    );
  });

  it("is done with the badge, and renew soon within 60 days", () => {
    const later = { ...none, cipc: { verifiedAt: iso(-300), expiresAt: iso(65) } };
    const soon = { ...none, cipc: { verifiedAt: iso(-320), expiresAt: iso(30) } };
    const done = deriveCheckStatus(later, [], "cipc", NOW);
    expect(done).toMatchObject({ state: "done", earned: true, renewSoon: false });
    expect(checkChip(done).label).toBe("Done");
    const renew = deriveCheckStatus(soon, [], "cipc", NOW);
    expect(renew.renewSoon).toBe(true);
    expect(checkChip(renew).label).toBe("Renew soon");
    expect(checkAction(renew)).toBe("Renew");
    expect(checkDetail("cipc", renew)).toMatch(/renew by/);
  });

  it("uses the newest case: an open request is in review, info requested needs you", () => {
    const older = kase({ status: "rejected", createdAt: iso(-20), reasonCode: "unreadable" });
    expect(deriveCheckStatus(none, [older, kase({})], "cipc", NOW).state).toBe("in_review");
    const asked = deriveCheckStatus(none, [kase({ status: "info_requested" })], "cipc", NOW);
    expect(asked.state).toBe("needs_you");
    expect(checkAction(asked)).toBe("Reply");
  });

  it("asks a representative to confirm their work email", () => {
    const status = deriveCheckStatus(
      none,
      [kase({ route: "representative", representative: { emailVerified: false } })],
      "cipc",
      NOW
    );
    expect(status).toMatchObject({ state: "needs_you", workEmail: true });
    expect(checkAction(status)).toBe("Continue");
  });

  it("shows a booked Seen check as in review with its time", () => {
    const status = deriveCheckStatus(
      none,
      [kase({ kind: "seen", seenMethod: "video", seenScheduledFor: "2026-12-12T08:00:00Z" })],
      "seen",
      NOW
    );
    expect(status.state).toBe("in_review");
    expect(checkDetail("seen", status)).toBe("Video call booked for 12 Dec, 10:00");
    expect(checkDetail("seen", { ...status, callerPhone: "+27810000001" })).toContain(
      "VerifyMzansi will call from 081 000 0001"
    );
  });

  it("is expired when the newest approved case ended and the badge is gone", () => {
    const status = deriveCheckStatus(
      none,
      [kase({ status: "approved", decidedAt: iso(-370), expiresAt: iso(-5) })],
      "cipc",
      NOW
    );
    expect(status.state).toBe("expired");
    expect(checkAction(status)).toBe("Renew");
  });

  it("is paused when approved and not ended but the badge is gone (ID needs review again)", () => {
    const status = deriveCheckStatus(
      { ...none, idReviewed: false },
      [kase({ kind: "seen", status: "approved", expiresAt: iso(100) })],
      "seen",
      NOW
    );
    expect(status.state).toBe("paused");
    expect(checkDetail("seen", status)).toMatch(/ID needs to be reviewed again/);
  });

  it("explains a rejected Seen check, and shows the team's note for other", () => {
    const visit = deriveCheckStatus(
      none,
      [kase({ kind: "seen", status: "rejected", reasonCode: "visit_not_confirmed" })],
      "seen",
      NOW
    );
    expect(visit.state).toBe("not_approved");
    expect(checkDetail("seen", visit)).toMatch(/couldn't confirm the business/);
    const other = deriveCheckStatus(
      none,
      [
        kase({
          kind: "seen",
          status: "rejected",
          reasonCode: "other",
          note: "The sign was not visible.",
        }),
      ],
      "seen",
      NOW
    );
    expect(other.reason).toBeNull();
    expect(checkDetail("seen", other)).toBe("The sign was not visible.");
  });

  it("is removed when revoked and cancelled when withdrawn or closed for no reply", () => {
    expect(deriveCheckStatus(none, [kase({ status: "revoked" })], "cipc", NOW).state).toBe(
      "removed"
    );
    expect(deriveCheckStatus(none, [kase({ status: "withdrawn" })], "cipc", NOW).state).toBe(
      "cancelled"
    );
    const quiet = deriveCheckStatus(
      none,
      [kase({ status: "rejected", reasonCode: "no_reply" })],
      "cipc",
      NOW
    );
    expect(quiet.state).toBe("cancelled");
    expect(checkDetail("cipc", quiet)).toMatch(/didn't hear back/);
  });

  it("marks a linked CIPC badge as linked to the account", () => {
    const status = deriveCheckStatus(
      { ...none, cipc: { verifiedAt: iso(-300), expiresAt: iso(20) } },
      [kase({ kind: "cipc_link", status: "approved", expiresAt: iso(20) })],
      "cipc",
      NOW
    );
    expect(status).toMatchObject({ state: "done", linked: true });
    expect(checkChip(status).label).toBe("Done");
    expect(checkDetail("cipc", status)).toMatch(/linked to a verified company on your account/);
  });

  it("keeps CIPC and Seen cases apart", () => {
    const cases = [kase({ kind: "seen", status: "info_requested" })];
    expect(deriveCheckStatus(none, cases, "cipc", NOW).state).toBe("not_started");
    expect(deriveCheckStatus(none, cases, "seen", NOW).state).toBe("needs_you");
  });

  it("orders needs you, renew soon, in review, then the rest", () => {
    const needs = deriveCheckStatus(none, [kase({ status: "info_requested" })], "cipc", NOW);
    const review = deriveCheckStatus(none, [kase({})], "cipc", NOW);
    const fresh = deriveCheckStatus(none, [], "cipc", NOW);
    expect(checkPriority(needs)).toBeLessThan(checkPriority(review));
    expect(checkPriority(review)).toBeLessThan(checkPriority(fresh));
  });
});
