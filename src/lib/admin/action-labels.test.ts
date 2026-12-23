import { describe, expect, it } from "vitest";
import { actionTodayLabel, auditActionLabel } from "./action-labels";

describe("actionTodayLabel", () => {
  it.each([
    ["approve", "Content approved"],
    ["reject", "Content rejected"],
    ["dismiss", "Report dismissed"],
    ["resolve", "Report resolved"],
  ])("labels %s as %s", (key, label) => {
    expect(actionTodayLabel(key)).toBe(label);
  });

  it("never shows an unknown or inherited key", () => {
    expect(actionTodayLabel("request_changes")).toBe("Other action");
    expect(actionTodayLabel("constructor")).toBe("Other action");
  });
});

describe("auditActionLabel", () => {
  it.each([
    ["evidence_read", "ID evidence opened"],
    ["account_looked_up", "Account looked up"],
    ["privacy_credit_recorded", "Closure credit recorded"],
    ["decision_approved", "Decision approved"],
    ["payment_refunded_recorded", "Payment refunded recorded"],
    ["free_credit_given", "Free credit given"],
    ["member_invitation_sent", "Member invited"],
    ["identity_check_mode_changed", "ID check setting changed"],
    ["phone_release_proposed", "Release of blocked phone number requested"],
    ["house_slot_granted", "House slot given"],
  ])("words %s as %s", (key, label) => {
    expect(auditActionLabel(key)).toBe(label);
  });

  it("never shows an inherited key or an empty label", () => {
    expect(auditActionLabel("constructor")).toBe("Constructor");
    expect(auditActionLabel("")).toBe("Other action");
  });
});
