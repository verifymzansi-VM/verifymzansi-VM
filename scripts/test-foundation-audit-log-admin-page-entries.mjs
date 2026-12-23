#!/usr/bin/env node
// Behaviour checks for 20261223192600_audit_log_admin_page_entries.sql: the
// staff audit log shows entries from pages only admins open to admins only, in
// the list, the total and every filter; every other entry stays as it was.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks.
//
//   node --import tsx scripts/test-foundation-audit-log-admin-page-entries.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { executeGrants, sqlLiteral } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const LABEL = "audit log admin page entries";
const HELPER = "internal.audit_action_needs_payments(text)";
const BODIES = {
  [HELPER]: ["2fb26839e79bedf984b47e3ce646942e", "25d0426e889d9e24c61955564a8b943d"],
};
const SETUP = {
  update: "20261223192600_audit_log_admin_page_entries.sql",
  label: "auditadmin",
  title: "Audit log admin page entries",
};

await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world, admin }) => {
  const { q, json, staff } = kit;
  const governor = world.staffUser("auditadmin-governor", "governor");
  const member = world.verified("auditadmin-member", admin);
  const read = (who, request = {}) =>
    json(
      staff(
        who,
        `select api.get_frontend_staff_audit_page(${sqlLiteral(JSON.stringify(request))}::jsonb);`
      )
    );
  const add = (table, record) => {
    const columns = Object.keys(record).join(",");
    q(`set session_replication_role=replica;
      insert into private.${table}(${columns}) select ${columns}
        from jsonb_populate_record(null::private.${table},${sqlLiteral(JSON.stringify(record))}::jsonb);`);
  };
  const by = admin.id;
  const now = new Date(Date.now() - 60_000).toISOString();
  const organisation = randomUUID();
  add("organisations", { id: organisation, slug: "admin-pages", name: "Admin Pages Chamber" });

  /** Entries from pages only admins open: id -> action. */
  const adminOnly = new Map();
  const seed = (table, prefix, action, record) => {
    const id = randomUUID();
    add(table, { id, ...record });
    adminOnly.set(`${prefix}:${id}`, action);
  };
  seed("member_invitation_events", "member_invitation", "member_invitation_sent", {
    email: "someone@example.co.za",
    action: "invite",
    actor_id: by,
    created_at: now,
  });
  seed("social_share_posting_events", "social_share", "social_share_posted", {
    post_id: randomUUID(),
    platform: "facebook",
    action: "posted",
    staff_id: by,
    recorded_at: now,
  });
  seed("cost_alarms", "cost_alarm", "cost_alarm_acknowledged", {
    metric: "workers_requests",
    level: "warning",
    period: "2026-11",
    used: 9,
    free_quantity: 10,
    acknowledged_by: by,
    acknowledged_at: now,
  });
  seed("organisation_notes", "organisation_note", "organisation_note_added", {
    organisation_id: organisation,
    author_id: by,
    note: "A staff note",
    created_at: now,
  });
  seed(
    "organisation_registrations",
    "organisation_registration",
    "organisation_registration_refused",
    {
      applicant_id: member.id,
      name: "Refused Institute",
      organisation_type: "professional_body",
      official_email: "office@example.co.za",
      letter_mime: "application/pdf",
      letter_digest: "b".repeat(64),
      status: "refused",
      decided_by: by,
      decided_at: now,
      decision_reason: "The letter was not signed",
    }
  );
  for (const [table, prefix, from, to] of [
    ["identity_check_mode_events", "identity_check_mode", "manual", "staff_final"],
    ["signup_mode_events", "signup_mode", "invite_only", "open"],
  ])
    seed(table, prefix, `${prefix}_changed`, {
      from_mode: from,
      to_mode: to,
      changed_by: by,
      reason: "A planned change",
      changed_at: now,
    });

  /** Entries that stay: a hold, and organisation and partner events as before. */
  const kept = [];
  const keep = (table, prefix, record) => {
    const id = randomUUID();
    add(table, { id, ...record });
    kept.push(`${prefix}:${id}`);
  };
  keep("legal_holds", "legal_hold_placed", {
    subject_id: member.id,
    reason: "A court case is pending",
    placed_by: by,
    placed_at: now,
  });
  keep("organisation_events", "organisation", {
    organisation_id: organisation,
    actor_id: by,
    action: "organisation_updated",
    subject_id: organisation,
    created_at: now,
  });
  keep("partner_events", "partner", {
    partner_id: randomUUID(),
    actor_id: by,
    action: "partner_approve",
    reason: "A synthetic reason",
    created_at: now,
  });

  const ids = (who, request) => {
    const answer = read(who, request);
    assert.equal(answer.items.length, answer.total, "one page holds them all");
    return answer.items.map((item) => item.id);
  };
  const adminBefore = ids(admin);
  await check("before the update: a governor sees the entries", () => {
    const seen = ids(governor);
    assert.deepEqual(seen, adminBefore);
    for (const id of [...adminOnly.keys(), ...kept]) assert.ok(seen.includes(id), id);
  });

  const grants = executeGrants(json, [HELPER]);
  await checkBodiesPreflightAndApply(kit, database, check, {
    label: LABEL,
    bodies: BODIES,
    notApplied: new RegExp(`^${LABEL}: update not applied; roles that see these entries: admin$`),
    applied: new RegExp(`^${LABEL}: already applied; roles that see these entries: admin$`),
    rows: 2,
  });

  await check("a governor no longer sees them; nothing else changed", () => {
    assert.deepEqual(ids(admin), adminBefore);
    assert.deepEqual(
      ids(governor),
      adminBefore.filter((id) => !adminOnly.has(id))
    );
    for (const id of kept) assert.ok(ids(governor).includes(id), id);
  });
  await check("nor through a filter or a total", () => {
    for (const item of read(admin).items.filter((i) => adminOnly.has(i.id))) {
      assert.equal(item.action, adminOnly.get(item.id));
      const requests = [
        { action: item.action },
        { type: item.target_type, action: item.action },
        { actor: item.actor_id, action: item.action },
        ...(item.target_id ? [{ target: item.target_id, action: item.action }] : []),
        ...(item.reason ? [{ q: item.reason, action: item.action }] : []),
      ];
      for (const request of requests) {
        assert.ok(ids(admin, request).includes(item.id), JSON.stringify(request));
        assert.equal(read(governor, request).total, 0, JSON.stringify(request));
      }
    }
  });
  await check("the helper stays closed to every API role", () => {
    assert.deepEqual(executeGrants(json, [HELPER]), grants);
    assert.deepEqual(Object.values(grants), [
      { anon: false, authenticated: false, service_role: false },
    ]);
  });

  const later = kit.steps.slice(kit.index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep the list of entries", () =>
      assert.equal(functionBodyMd5(kit, HELPER), BODIES[HELPER][1])
    );
  }
});
