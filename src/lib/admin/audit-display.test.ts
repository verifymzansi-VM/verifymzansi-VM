import { describe, expect, it } from "vitest";
import { auditTargetName, auditTargetTypeLabel, groupAuditEntries } from "./audit-display";
import type { AuditLogEntry } from "@/lib/utils/admin-queries";

const row = (id: string, overrides: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id,
  actor_id: "staff-1",
  action: "kyc_evidence_opened",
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
    expect(auditTargetTypeLabel("something_new")).toBe("Something new");
    expect(auditTargetName(row("a"))).toBe("Verification case 1a2b3c4d");
    expect(auditTargetName(row("b", { target_type: "post", target_label: "Nike sneakers" }))).toBe(
      "Nike sneakers"
    );
  });

  it("groups a run of identical rows and keeps rows with a reason apart", () => {
    const groups = groupAuditEntries([
      row("1"),
      row("2"),
      row("3"),
      row("4", { reason: "Checked again" }),
      row("5"),
      row("6", { action: "post_approve", target_type: "post" }),
    ]);
    expect(groups.map((g) => [g.entry.id, g.count])).toEqual([
      ["1", 3],
      ["4", 1],
      ["5", 1],
      ["6", 1],
    ]);
  });
});
