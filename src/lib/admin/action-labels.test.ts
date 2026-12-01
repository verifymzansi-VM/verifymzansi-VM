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
  ])("words %s as %s", (key, label) => {
    expect(auditActionLabel(key)).toBe(label);
  });

  it("never shows an inherited key or an empty label", () => {
    expect(auditActionLabel("constructor")).toBe("Constructor");
    expect(auditActionLabel("")).toBe("Other action");
  });
});
