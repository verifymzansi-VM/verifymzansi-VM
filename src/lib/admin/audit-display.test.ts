import { describe, expect, it } from "vitest";
import {
  auditTargetName,
  auditTargetTypeLabel,
  auditTime,
  groupAuditEntries,
} from "./audit-display";
import type { AuditLogEntry } from "@/lib/utils/admin-queries";

const row = (id: string, overrides: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id,
  actor_id: "staff-1",
  action: "account_looked_up",
  target_type: "case",
  target_id: "1a2b3c4d-0000-4000-8000-000000000000",
  area: null,
  metadata: {},
  created_at: "2026-12-16T10:00:00Z",
  ...overrides,
});

describe("audit display", () => {
  it("names target types in words and gives an unnamed case a short name", () => {
    expect(auditTargetTypeLabel("case")).toBe("Verification case");
    expect(auditTargetTypeLabel("post")).toBe("Post");
    expect(auditTargetTypeLabel("support_ticket")).toBe("Support message");
    expect(auditTargetTypeLabel("cost_alarm")).toBe("Usage alert");
    expect(auditTargetTypeLabel("setting")).toBe("Setting");
    expect(auditTargetTypeLabel("member_invitation")).toBe("Member invitation");
    expect(auditTargetTypeLabel("phone_number")).toBe("Phone number");
    expect(auditTargetTypeLabel("organisation_registration")).toBe("Institution registration");
    expect(auditTargetTypeLabel("something_new")).toBe("Something new");
    expect(auditTargetName(row("a"))).toBe("Verification case 1a2b3c4d");
    expect(auditTargetName(row("b", { target_type: "post", target_label: "Nike sneakers" }))).toBe(
      "Nike sneakers"
    );
  });
});

/** A moment `seconds` before the newest row, as the log lists newest first. */
const before = (seconds: number) =>
  new Date(Date.parse("2026-12-16T10:00:00Z") - seconds * 1000).toISOString();
const read = (id: string, overrides: Partial<AuditLogEntry> = {}) =>
  row(id, { action: "evidence_read", reason: "routine_review", ...overrides });
const ids = (entries: AuditLogEntry[]) =>
  groupAuditEntries(entries).map((group) => group.entries.map((entry) => entry.id));

describe("groupAuditEntries", () => {
  it("groups a run of identical rows without a reason", () => {
    expect(
      ids([row("1"), row("2"), row("3"), row("4", { action: "post_approve", target_type: "post" })])
    ).toEqual([["1", "2", "3"], ["4"]]);
  });

  it("groups evidence views with the same reason, newest first, with every record", () => {
    const entries = Array.from({ length: 13 }, (_, i) =>
      read(`r${i}`, { created_at: before(i * 5) })
    );
    const groups = groupAuditEntries(entries);
    expect(groups).toHaveLength(1);
    expect(groups[0].entries).toEqual(entries);
  });

  it.each<[string, Partial<AuditLogEntry>]>([
    ["staff member", { actor_id: "staff-2" }],
    ["action", { action: "account_looked_up" }],
    ["subject", { target_id: "9a2b3c4d-0000-4000-8000-000000000000" }],
    ["kind of subject", { target_type: "report" }],
    ["reason", { reason: "appeal_review" }],
    ["missing reason", { reason: null }],
    ["previous value", { previous_value: { a: 1 } }],
    ["new value", { new_value: false }],
  ])("keeps rows with a different %s apart", (_, difference) => {
    expect(ids([read("1"), read("2", difference), read("3")])).toEqual([["1"], ["2"], ["3"]]);
  });

  it("keeps rows apart when the person or the subject is not known", () => {
    for (const unknown of [{ actor_id: null }, { target_id: null }])
      for (const make of [row, read])
        expect(ids([make("1", unknown), make("2", unknown)])).toEqual([["1"], ["2"]]);
  });

  it("groups only neighbours, so the order of the log never changes", () => {
    expect(ids([read("1"), read("2"), read("3", { reason: "x" }), read("4"), read("5")])).toEqual([
      ["1", "2"],
      ["3"],
      ["4", "5"],
    ]);
  });

  it("covers at most 15 minutes, measured from the newest row of the group", () => {
    const at = (id: string, seconds: number) => read(id, { created_at: before(seconds) });
    expect(ids([at("1", 0), at("2", 900)])).toEqual([["1", "2"]]);
    expect(ids([at("1", 0), at("2", 901)])).toEqual([["1"], ["2"]]);
    // A steady trickle does not stretch a group past the limit.
    expect(ids([at("1", 0), at("2", 600), at("3", 1200), at("4", 1800)])).toEqual([
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("keeps rows apart when their times are unreadable or out of order", () => {
    expect(ids([read("1"), read("2", { created_at: "not a time" })])).toEqual([["1"], ["2"]]);
    expect(ids([read("1", { created_at: before(60) }), read("2")])).toEqual([["1"], ["2"]]);
  });

  it.each([
    "staff_granted",
    "staff_revoked",
    "staff_role_proposed",
    "restriction_lifted",
    "report_suspend",
    "report_ban_emergency",
    "decision_proposed",
    "decision_approved",
    "governance_approve",
    "post_approve",
    "post_reject",
    "post_self_approved",
    "post_taken_down",
    "queue_released_by_staff",
    "appeal_submitted",
    "organisation_applicant_contact_revealed",
    "organisation_application_approve",
    "organisation_business_invited",
    "privacy_exported",
    "privacy_rejected",
    "privacy_erasure_ordered",
    "privacy_credit_recorded",
    "identity_disclosure_printed",
    "payment_refunded_approved",
    "payment_invoice_declined",
    "an_action_added_later",
  ])("never groups %s, with or without a reason", (action) => {
    for (const reason of [null, "Same reason"])
      expect(ids([row("1", { action, reason }), row("2", { action, reason })])).toEqual([
        ["1"],
        ["2"],
      ]);
  });

  it("returns every row exactly once and in order, whatever it is given", () => {
    const entries = Array.from({ length: 50 }, (_, i) =>
      read(`m${i}`, {
        created_at: before(i * 130),
        actor_id: i % 11 === 0 ? "staff-2" : "staff-1",
        reason: i % 7 === 0 ? null : "routine_review",
        action: i % 13 === 0 ? "payment_refunded_approved" : "evidence_read",
      })
    );
    expect(groupAuditEntries(entries).flatMap((group) => group.entries)).toEqual(entries);
    expect(groupAuditEntries([])).toEqual([]);
  });

  it("says where a group touches the edge of a page that has a neighbour", () => {
    const page = [
      read("1"),
      read("2"),
      row("3", { action: "post_approved" }),
      read("4"),
      read("5"),
    ];
    const edges = (options?: { hasNewer: boolean; hasOlder: boolean }) =>
      groupAuditEntries(page, options).map((group) => group.mayContinue);
    expect(edges()).toEqual([false, false, false]);
    expect(edges({ hasNewer: false, hasOlder: true })).toEqual([false, false, true]);
    expect(edges({ hasNewer: true, hasOlder: false })).toEqual([true, false, false]);
  });
});

describe("auditTime", () => {
  it("gives the exact South African time, to the second", () => {
    expect(auditTime("2026-12-16T22:00:05.123456+00:00")).toBe("17 Dec 2026, 00:00:05");
  });
});
