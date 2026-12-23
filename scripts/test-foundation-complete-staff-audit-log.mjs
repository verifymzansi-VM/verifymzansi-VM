#!/usr/bin/env node
// Behaviour checks for 20261223171000_complete_staff_audit_log.sql: the staff
// audit log lists every added record once, with the right person, time and
// words; names every authority request type; shows payment entries only to staff
// with payments:view, in the list, the total and every filter; and never shows
// an email address or a phone or ID number.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. Shows the gaps
// before the update, checks the read-only preflight, a premature rollback and
// drifted definitions, and proves apply -> rollback -> apply. Records are
// written as the database owner with fixed ids and times; a few more come from
// the production commands.
//
//   node --import tsx scripts/test-foundation-complete-staff-audit-log.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { executeGrants, sqlLiteral } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  fingerprintOf,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";
import { auditActionLabel } from "../src/lib/admin/action-labels.ts";

const UPDATE = "20261223171000_complete_staff_audit_log.sql";
const LABEL = "complete staff audit log";
const PAGE = "internal.get_frontend_staff_audit_page(jsonb)";
const CURSOR_PAGE = "internal.staff_audit_page(jsonb)";
const BODIES = {
  [PAGE]: ["eb8432ce7dcb17510868435a35562c50", "a8e6215a584d4d16dcc5ab8c9e728500"],
  [CURSOR_PAGE]: ["444e420d9958b85e01271da2e31be420", "f48598fe159ecac495f08a5e20b9dbdd"],
};
const VIEWS = ["frontend_staff_nonpayment_audit_events", "frontend_staff_audit_events"];
const HELPERS = [
  "internal.audit_reason(text)",
  "internal.audit_action_needs_payments(text)",
  "internal.audit_organisation_label(text,uuid)",
];
/** What a staff member might type into a reason; none of it may be shown. */
const PRIVATE = ["thandi@example.co.za", "082 123 4567", "+27821234567", "8001015009087"];
const TYPED = `Asked by ${PRIVATE.join(" or ")} today`;
const SHOWN = "Asked by [email] or [number] or [number] or [number] today";
const md5 = (text) => createHash("md5").update(text).digest("hex");

const SETUP = { update: UPDATE, label: "auditlog", title: "Complete staff audit log" };
await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world, admin, admin2 }) => {
  const { q, json, fails, member, staff } = kit;
  const governor = world.staffUser("auditlog-governor", "governor");
  const moderator = world.staffUser("auditlog-moderator", "moderator");
  const owner = world.verified("auditlog-owner", admin);
  const invited = "invited-person@example.co.za";

  const pageSql = (request = {}) =>
    `select api.get_frontend_staff_audit_page(${sqlLiteral(JSON.stringify(request))}::jsonb);`;
  const page = (who, request) => json(staff(who, pageSql(request)));
  /** Every entry, page by page, with each page's total. */
  const all = (who, request = {}) => {
    const items = [];
    for (let number = 1; ; number++) {
      const answer = page(who, { ...request, page: number });
      items.push(...answer.items);
      if (items.length >= answer.total || answer.items.length === 0) {
        assert.equal(items.length, answer.total);
        return items;
      }
    }
  };
  /** Adds a record as the database owner, without the triggers and foreign keys. */
  const add = (table, record) => {
    const columns = Object.keys(record).join(",");
    q(`set session_replication_role=replica;
      insert into private.${table}(${columns}) select ${columns}
        from jsonb_populate_record(null::private.${table},${sqlLiteral(JSON.stringify(record))}::jsonb);`);
  };
  const start = Date.now() - 3 * 86_400_000;
  let minute = 0;
  const at = () => new Date(start + ++minute * 60_000).toISOString();

  // ------------------------------------------------------------ records
  /** What the log must say after the update, per entry id. */
  const expected = new Map();
  const expectEntry = (id, actor, when, action, type, target, reason, payment = false) =>
    expected.set(id, { actor: actor?.id ?? null, when, action, type, target, reason, payment });

  const post = world.post(owner, "business", "business");
  const caseId = randomUUID();
  {
    for (const [action, word] of [
      ["invite", "sent"],
      ["renew", "renewed"],
      ["revoke", "withdrawn"],
    ]) {
      const [id, when] = [randomUUID(), at()];
      add("member_invitation_events", {
        id,
        email: invited,
        action,
        actor_id: admin.id,
        created_at: when,
      });
      expectEntry(
        `member_invitation:${id}`,
        admin,
        when,
        `member_invitation_${word}`,
        "member_invitation",
        null,
        null
      );
    }
  }
  for (const [table, prefix, action, from, to, words] of [
    [
      "identity_check_mode_events",
      "identity_check_mode",
      "identity_check_mode_changed",
      "manual",
      "staff_final",
      "manual to staff final",
    ],
    [
      "signup_mode_events",
      "signup_mode",
      "signup_mode_changed",
      "invite_only",
      "open",
      "invite only to open",
    ],
  ]) {
    const [id, when] = [randomUUID(), at()];
    add(table, {
      id,
      from_mode: from,
      to_mode: to,
      changed_by: admin.id,
      reason: TYPED,
      changed_at: when,
    });
    expectEntry(`${prefix}:${id}`, admin, when, action, "setting", null, `${words}: ${SHOWN}`);
  }
  const ticket = randomUUID();
  add("support_tickets", {
    id: ticket,
    name: "Private Sender",
    email: "sender@example.co.za",
    category: "payment_refund",
    message: "A private message nobody may read here",
  });
  for (const [revision, status, words] of [
    [2, "in_progress", "in progress"],
    [3, "resolved", "resolved"],
  ]) {
    const when = at();
    add("support_ticket_events", {
      ticket_id: ticket,
      revision,
      actor_id: moderator.id,
      status,
      created_at: when,
    });
    expectEntry(
      `support_ticket:${md5(`${ticket}:${revision}`)}`,
      moderator,
      when,
      "support_ticket_status_changed",
      "support_ticket",
      ticket,
      `Status: ${words}`
    );
  }
  for (const [platform, action, words] of [
    ["facebook", "posted", "Facebook"],
    ["tiktok", "removed", "TikTok"],
  ]) {
    const [id, when] = [randomUUID(), at()];
    add("social_share_posting_events", {
      id,
      post_id: post,
      platform,
      action,
      staff_id: admin.id,
      recorded_at: when,
    });
    expectEntry(`social_share:${id}`, admin, when, `social_share_${action}`, "post", post, words);
  }
  // One released number under two bans, one with a request still waiting.
  const phoneTimes = [at(), at()];
  for (const label of ["ban-a", "ban-b"])
    add("banned_phone_numbers", {
      identity_hmac: fingerprintOf(label),
      phone: PRIVATE[2],
      release_reason: TYPED,
      release_proposed_by: governor.id,
      release_proposed_at: phoneTimes[0],
      released_by: admin.id,
      released_at: phoneTimes[1],
    });
  add("banned_phone_numbers", {
    identity_hmac: fingerprintOf("ban-c"),
    phone: "+27821234999",
    release_reason: TYPED,
    release_proposed_by: governor.id,
    release_proposed_at: at(),
  });
  const releaseKey = q(
    `select distinct md5(extract(epoch from release_proposed_at)::text) from private.banned_phone_numbers where phone='${PRIVATE[2]}';`
  );
  expectEntry(
    `phone_release_proposed:${releaseKey}`,
    governor,
    phoneTimes[0],
    "phone_release_proposed",
    "phone_number",
    null,
    null
  );
  expectEntry(
    `phone_release_approved:${releaseKey}`,
    admin,
    phoneTimes[1],
    "phone_release_approved",
    "phone_number",
    null,
    null
  );
  {
    const [submission, one, two, automatic, when] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      at(),
    ];
    add("evidence_cases", { id: caseId, subject_id: owner.id, kind: "kyc", status: "decided" });
    add("verification_identity_submissions", {
      id: submission,
      case_id: caseId,
      owner_id: owner.id,
      case_version: 1,
      id_artifact_id: randomUUID(),
      selfie_artifact_id: randomUUID(),
      identity_hmac: owner.fingerprint,
      identity_key_id: "identity-match-v1",
      number_ciphertext: "a".repeat(26),
      number_iv: "b".repeat(24),
      number_tag: "c".repeat(32),
      encryption_key_id: "identity-number-v1",
      receipt_id: randomUUID(),
      recipe: "manual-id-selfie-v1",
      risk_score: 10,
    });
    const fact = {
      submission_id: submission,
      identity_hmac: owner.fingerprint,
      reviewed_at: when,
      revoked_at: when,
      owner_id: owner.id,
    };
    // submission_id is unique, so the three facts use it one after another.
    add("accepted_identity_facts", { ...fact, id: one, reviewed_by: moderator.id });
    expectEntry(
      `identity_accepted:${one}`,
      moderator,
      when,
      "verification_identity_accepted",
      "case",
      caseId,
      null
    );
    // A second reviewer (its decision is listed) and an automatic check: not here.
    add("accepted_identity_facts", {
      ...fact,
      id: two,
      submission_id: randomUUID(),
      reviewed_by: moderator.id,
      second_reviewer: admin.id,
      decision_id: randomUUID(),
    });
    add("accepted_identity_facts", {
      ...fact,
      id: automatic,
      submission_id: randomUUID(),
      automatic_check_id: randomUUID(),
    });
  }
  for (const [decision, word, version] of [
    ["needs_resubmission", "returned", 2],
    ["rejected", "rejected", 3],
  ]) {
    const [id, when] = [randomUUID(), at()];
    add("verification_return_requests", {
      id,
      case_id: caseId,
      case_version: version,
      reason: "Words for the member",
      reviewer_id: moderator.id,
      decision,
      created_at: when,
    });
    expectEntry(
      `verification_return:${id}`,
      moderator,
      when,
      `verification_${word}`,
      "case",
      caseId,
      null
    );
  }
  let endings = 0;
  for (const [status, word, extra] of [
    ["approved", "approved", { expires_at: new Date(Date.now() + 86_400_000).toISOString() }],
    ["rejected", "rejected", { review_note: "Words for the member" }],
    ["withdrawn", "approved", { revoked_at: at() }],
    ["withdrawn", "approved", { revoked_at: at() }],
    // Closed without a decision after more was asked for, and closed by age.
    ["withdrawn", null, {}],
    ["rejected", null, { reason_code: "documents_expired" }],
  ]) {
    const [id, when] = [randomUUID(), at()];
    add("frontend_business_checks", {
      id,
      business_id: post,
      owner_id: owner.id,
      kind: "cipc",
      status,
      reviewed_by: moderator.id,
      decided_at: when,
      ...extra,
    });
    if (!word) continue;
    if (extra.revoked_at) {
      // Who ended an approval is only in the message sent with it.
      const known = !endings++;
      if (known)
        for (const author of [admin.id, governor.id])
          add("frontend_business_check_messages", {
            id: randomUUID(),
            check_id: id,
            author_id: author,
            author_role: "staff",
            body: "Words for the member",
            created_at: author === admin.id ? extra.revoked_at : at(),
          });
      expectEntry(
        `business_check_ended:${id}`,
        known ? admin : null,
        extra.revoked_at,
        "business_check_ended",
        "case",
        id,
        `Company registration${known ? "" : ". The staff member is no longer on record"}`
      );
    }
    expectEntry(
      `business_check:${id}`,
      moderator,
      when,
      `business_check_${word}`,
      "case",
      id,
      "Company registration"
    );
  }
  {
    // Undecided and closed without a reviewer: no staff decision to list.
    add("frontend_business_checks", {
      id: randomUUID(),
      business_id: post,
      owner_id: owner.id,
      kind: "cipc",
      status: "rejected",
      decided_at: at(),
    });
    const [id, placed, released] = [randomUUID(), at(), at()];
    add("frontend_content_holds", {
      id,
      post_id: post,
      account_id: owner.id,
      actor_id: moderator.id,
      reason: "Reported post hidden",
      applied_at: placed,
      released_at: released,
      released_by: governor.id,
      release_reason: TYPED,
      version: 2,
    });
    expectEntry(
      `content_hold_release:${id}`,
      governor,
      released,
      "post_hold_released",
      "post",
      post,
      SHOWN
    );
  }
  {
    const [id, placed, released] = [randomUUID(), at(), at()];
    add("legal_holds", {
      id,
      subject_id: owner.id,
      reason: TYPED,
      placed_by: governor.id,
      placed_at: placed,
      released_by: admin.id,
      released_at: released,
    });
    expectEntry(
      `legal_hold_placed:${id}`,
      governor,
      placed,
      "legal_hold_placed",
      "account",
      owner.id,
      SHOWN
    );
    expectEntry(
      `legal_hold_released:${id}`,
      admin,
      released,
      "legal_hold_released",
      "account",
      owner.id,
      null
    );
  }
  {
    const [id, placed, closed] = [randomUUID(), at(), at()];
    add("evidence_fraud_holds", {
      id,
      case_id: caseId,
      reason: TYPED,
      placed_by: governor.id,
      placed_at: placed,
      closed_by: admin.id,
      closed_at: closed,
      close_reason: "No fraud found",
    });
    expectEntry(
      `fraud_hold_placed:${id}`,
      governor,
      placed,
      "fraud_hold_placed",
      "case",
      caseId,
      SHOWN
    );
    expectEntry(
      `fraud_hold_closed:${id}`,
      admin,
      closed,
      "fraud_hold_closed",
      "case",
      caseId,
      "No fraud found"
    );
  }
  {
    const [id, when] = [randomUUID(), at()];
    add("cost_alarms", {
      id,
      metric: q(
        "select coalesce((select min(metric) from private.cost_alarms),'workers_requests');"
      ),
      level: "warning",
      period: "2026-11",
      used: 9,
      free_quantity: 10,
      acknowledged_by: admin.id,
      acknowledged_at: when,
    });
    const metric = q(`select replace(metric,'_',' ') from private.cost_alarms where id='${id}';`);
    expectEntry(
      `cost_alarm:${id}`,
      admin,
      when,
      "cost_alarm_acknowledged",
      "cost_alarm",
      id,
      `${metric}, warning, 2026-11`
    );
  }
  const flagged = {
    post_id: post,
    subject_account_id: owner.id,
    category: "duplicate_event",
    description: `The same event twice. ${TYPED}`,
    reporter_id: admin.id,
    report_origin: "staff",
    duplicate_post_a: post,
    duplicate_post_b: randomUUID(),
    duplicate_revision_a: 1,
    duplicate_revision_b: 1,
    duplicate_owner_b: owner.id,
    duplicate_created_by: admin.id,
  };
  {
    const [id, made, resolved] = [randomUUID(), at(), at()];
    // The lower id is always the first of the pair.
    const pair = [flagged.duplicate_post_a, flagged.duplicate_post_b].sort();
    add("reports", {
      ...flagged,
      id,
      post_id: pair[0],
      duplicate_post_a: pair[0],
      duplicate_post_b: pair[1],
      created_at: made,
      status: "dismissed",
      resolved_by: moderator.id,
      resolved_at: resolved,
      resolution_note: "Two different dates",
    });
    expectEntry(
      `duplicate_flag:${id}`,
      admin,
      made,
      "report_duplicate_flagged",
      "report",
      id,
      `The same event twice. ${SHOWN}`
    );
    expectEntry(
      `duplicate_flag_outcome:${id}`,
      moderator,
      resolved,
      "report_dismissed",
      "report",
      id,
      "Two different dates"
    );
  }

  // An organisation, and an event about each kind of subject.
  const organisation = randomUUID();
  const title = q(`select title from private.posts where id='${post}';`);
  const ownerName = q(
    `select internal.profile_public_name(display_name) from private.profiles where account_id='${owner.id}';`
  );
  add("organisations", { id: organisation, slug: "audit-chamber", name: "Audit Chamber" });
  const [application, affiliation, invite] = [randomUUID(), randomUUID(), randomUUID()];
  add("organisation_applications", {
    id: application,
    organisation_id: organisation,
    post_id: post,
    applicant_id: owner.id,
    share_representative_name: true,
    consented_at: at(),
  });
  add("organisation_affiliations", {
    id: affiliation,
    organisation_id: organisation,
    account_id: owner.id,
    confirmed_by: admin.id,
  });
  add("organisation_invites", {
    id: invite,
    organisation_id: organisation,
    email: invited,
    token_hash: "a".repeat(64),
    invited_by: admin.id,
    expires_at: at(),
  });
  /** What the page says each organisation entry was about, for an admin. */
  const organisationLabels = new Map();
  for (const [action, subject, about] of [
    ["applicant_contact_revealed", application, `Audit Chamber: ${title.slice(0, 48)}`],
    ["affiliation_left", affiliation, `Audit Chamber: ${ownerName}`],
    ["admin_removed", owner.id, `Audit Chamber: ${ownerName}`],
    ["admin_invited", invite, "Audit Chamber"],
    ["organisation_updated", organisation, "Audit Chamber"],
    ["invoice_paid", randomUUID(), "Audit Chamber"],
  ]) {
    const id = randomUUID();
    add("organisation_events", {
      id,
      organisation_id: organisation,
      actor_id: admin.id,
      action,
      subject_id: subject,
      created_at: at(),
    });
    organisationLabels.set(`organisation:${id}`, about);
  }
  {
    const [note, noted] = [randomUUID(), at()];
    add("organisation_notes", {
      id: note,
      organisation_id: organisation,
      author_id: admin.id,
      note: "A private staff note",
      created_at: noted,
    });
    expectEntry(
      `organisation_note:${note}`,
      admin,
      noted,
      "organisation_note_added",
      "organisation",
      organisation,
      null
    );
    organisationLabels.set(`organisation_note:${note}`, "Audit Chamber");
    const registration = (id, status, when, reason) =>
      add("organisation_registrations", {
        id,
        applicant_id: owner.id,
        name: "Refused Institute",
        organisation_type: "professional_body",
        official_email: invited,
        letter_mime: "application/pdf",
        letter_digest: "b".repeat(64),
        status,
        decided_by: admin.id,
        decided_at: when,
        decision_reason: reason,
      });
    const [refused, when] = [randomUUID(), at()];
    registration(refused, "refused", when, TYPED);
    registration(randomUUID(), "approved", at(), null); // its organisation event says it
    expectEntry(
      `organisation_registration:${refused}`,
      admin,
      when,
      "organisation_registration_refused",
      "organisation_registration",
      refused,
      SHOWN
    );
  }

  // Payment entries this update adds.
  const grant = (source) => {
    const id = randomUUID();
    add("entitlements", {
      id,
      owner_id: owner.id,
      source,
      ...(source === "staff_grant" ? { granted_by: admin.id } : {}),
      slot_capacity: 1,
      max_photos: 10,
      max_videos: 1,
      starts_at: new Date(start).toISOString(),
      ends_at: new Date(start + 86_400_000).toISOString(),
    });
    return id;
  };
  {
    const [credit, house] = [grant("staff_grant"), grant("staff_grant")];
    for (const [action, posts, days, words] of [
      ["given", 3, 30, "3 posts, 30 days"],
      ["extended", 1, 1, "1 post, 1 day"],
    ]) {
      const [id, when] = [randomUUID(), at()];
      add("free_credit_events", {
        id,
        entitlement_id: credit,
        action,
        actor_id: admin.id,
        posts,
        days,
        ends_at: when,
        reason: TYPED,
        created_at: when,
      });
      expectEntry(
        `free_credit:${id}`,
        admin,
        when,
        `free_credit_${action}`,
        "account",
        owner.id,
        `${words}: ${SHOWN}`,
        true
      );
    }
    // One request over two terms is one entry.
    const [request, when] = [randomUUID(), at()];
    for (const entitlement of [credit, house])
      add("lost_day_additions", {
        request_id: request,
        entitlement_id: entitlement,
        actor_id: admin.id,
        days: 2,
        starts_before: when,
        starts_after: when,
        ends_before: when,
        ends_after: new Date(Date.parse(when) + 1000).toISOString(),
        reason: TYPED,
        created_at: when,
      });
    expectEntry(
      `lost_days:${request}`,
      admin,
      when,
      "lost_days_added",
      "account",
      owner.id,
      `2 days: ${SHOWN}`,
      true
    );
    for (const [action, approver, own] of [
      ["granted", admin, false],
      ["extended", admin, true],
      ["ended", null, false],
    ]) {
      const [id, moment] = [randomUUID(), at()];
      add("house_slot_events", {
        id,
        entitlement_id: house,
        action,
        ends_at: moment,
        ...(approver ? { approved_by: approver.id } : {}),
        reason: TYPED,
        recorded_at: moment,
        self_granted: own,
      });
      expectEntry(
        `house_slot:${id}`,
        approver,
        moment,
        `house_slot_${action}`,
        "account",
        owner.id,
        `${own ? "Own slot. " : ""}${SHOWN}`,
        true
      );
    }
    const [limit, raised, ended] = [randomUUID(), at(), at()];
    add("individual_slot_limits", {
      id: limit,
      identity_hmac: owner.fingerprint,
      account_id: owner.id,
      slot_limit: 10,
      ends_at: new Date(Date.parse(raised) + 86_400_000).toISOString(),
      reason: TYPED,
      granted_by: admin.id,
      granted_at: raised,
      revoked_at: ended,
      revoked_by: admin2.id,
      revoke_reason: "No longer needed",
    });
    expectEntry(
      `slot_limit_raised:${limit}`,
      admin,
      raised,
      "slot_limit_raised",
      "account",
      owner.id,
      `Up to 10 slots: ${SHOWN}`,
      true
    );
    expectEntry(
      `slot_limit_ended:${limit}`,
      admin2,
      ended,
      "slot_limit_ended",
      "account",
      owner.id,
      "No longer needed",
      true
    );
  }
  {
    const request = (extra) => {
      const id = randomUUID();
      add("package_invoice_requests", {
        id,
        account_id: owner.id,
        member_request_id: randomUUID(),
        plan_version_id: randomUUID(),
        term_days: 30,
        slots: 5,
        unit_price_cents: 10000,
        total_cents: 50000,
        consent_at: at(),
        consent_version: "invoice-cooling-off-v1",
        due_days: 7,
        staff_reason: TYPED,
        prepared_by: admin.id,
        ...extra,
      });
      return id;
    };
    const invoiceEntry = (kind, id, who, when, reason) =>
      expectEntry(
        `package_invoice_${kind}:${id}`,
        who,
        when,
        `payment_package_invoice_${kind}`,
        "payment",
        id,
        reason,
        true
      );
    const [prepared, approved, other, closed] = [at(), at(), at(), at()];
    const issued = request({
      status: "issued",
      prepared_at: prepared,
      approved_by: admin2.id,
      approved_at: approved,
      invoice_id: randomUUID(),
    });
    invoiceEntry("prepared", issued, admin, prepared, SHOWN);
    invoiceEntry("approved", issued, admin2, approved, null);
    const declined = request({
      status: "declined",
      prepared_at: other,
      closed_by: admin2.id,
      closed_at: closed,
      close_reason: "Customer changed plans",
    });
    invoiceEntry("prepared", declined, admin, other, SHOWN);
    invoiceEntry("declined", declined, admin2, closed, "Customer changed plans");
    // Issued by one person: the invoice's own entry says it.
    request({ status: "issued", prepared_at: at(), invoice_id: randomUUID() });
  }
  {
    const [id, payment, asked, closed] = [randomUUID(), randomUUID(), at(), at()];
    add("payment_refund_requests", {
      id,
      payment_id: payment,
      account_id: owner.id,
      kind: "refunded",
      reason_code: "billing_error",
      reason: "Charged twice for one slot",
      ozow_reference: `vm-refund-${id}`,
      ozow_transaction_id: randomUUID(),
      amount_cents: 6900,
      recorded_before_cents: 0,
      needs_approval: false,
      status: "failed",
      requested_by: admin.id,
      requested_at: asked,
      approved_at: asked,
      channel: "api",
      failed_at: closed,
      failure_reason: "closed_by_staff",
      closed_by: admin2.id,
      close_reason: "It never reached Ozow",
    });
    expectEntry(
      `payment_refund_closed:${id}`,
      admin2,
      closed,
      "payment_refund_closed",
      "payment",
      payment,
      "It never reached Ozow",
      true
    );
  }
  {
    // A raise replaced in one step is not listed as ended.
    const common = {
      identity_hmac: fingerprintOf("replaced"),
      account_id: owner.id,
      ends_at: new Date(Date.now() + 86_400_000).toISOString(),
      reason: "A second branch",
      granted_by: admin.id,
    };
    const [first, second, one, two] = [randomUUID(), randomUUID(), at(), at()];
    add("individual_slot_limits", {
      ...common,
      id: first,
      slot_limit: 10,
      granted_at: one,
      revoked_at: new Date(Date.parse(two) + 5).toISOString(),
      revoked_by: admin.id,
      revoke_reason: "A second branch",
    });
    add("individual_slot_limits", { ...common, id: second, slot_limit: 15, granted_at: two });
    for (const [id, when, slots] of [
      [first, one, 10],
      [second, two, 15],
    ])
      expectEntry(
        `slot_limit_raised:${id}`,
        admin,
        when,
        "slot_limit_raised",
        "account",
        owner.id,
        `Up to ${slots} slots: A second branch`,
        true
      );
  }
  // A refund a second admin approved, not completed yet: no applied time.
  const waiting = { id: randomUUID(), approved: at() };
  add("payment_refund_requests", {
    id: waiting.id,
    payment_id: randomUUID(),
    account_id: owner.id,
    kind: "refunded",
    reason_code: "billing_error",
    reason: "Charged twice for one package",
    ozow_reference: `vm-refund-${waiting.id}`,
    ozow_transaction_id: randomUUID(),
    amount_cents: 200000,
    recorded_before_cents: 0,
    needs_approval: true,
    status: "approved",
    requested_by: admin.id,
    requested_at: waiting.approved,
    approved_by: admin2.id,
    approved_at: waiting.approved,
    channel: "api",
  });
  // Payment entries the log already listed under other names.
  const partner = randomUUID();
  const partnerEntries = {};
  for (const action of ["commission_approve", "payout_recorded", "partner_approve"]) {
    partnerEntries[action] = `partner:${randomUUID()}`;
    add("partner_events", {
      id: partnerEntries[action].slice(8),
      partner_id: partner,
      actor_id: admin.id,
      action,
      reason: "Synthetic partner reason",
      created_at: at(),
    });
  }
  const closures = {};
  for (const action of ["credit_recorded", "no_credit_due", "erasure_ordered"]) {
    closures[action] = `privacy_request:${randomUUID()}`;
    add("privacy_request_events", {
      id: closures[action].slice(16),
      request_id: randomUUID(),
      actor_id: admin.id,
      action,
      represented_revision: 1,
      occurred_at: at(),
    });
  }
  // One authority request of each type the table allows.
  const REQUEST_TYPES = {
    subpoena: "subpoena",
    court_order: "court order",
    search_warrant: "search warrant",
    urgent_life_risk: "urgent police request, a life at risk",
    warrant: "warrant",
    police_case: "police request",
    regulator: "regulator request",
  };
  const disclose = (type) => ({
    id: randomUUID(),
    opened_by: governor.id,
    request_type: type,
    request_reference: `REF-${type}`,
    reason: "Synthetic authority request",
    attested: true,
    lookup_kind: "email",
    lookup_value: PRIVATE[0],
    outcome: "record",
    subject_ids: [owner.id],
    match_count: 1,
    issued_by: "Synthetic court",
    confirmed_number: PRIVATE[1],
    confirmed_by: "Synthetic clerk",
  });
  for (const type of Object.keys(REQUEST_TYPES)) {
    const opened = at();
    add("identity_disclosures", {
      ...disclose(type),
      opened_at: opened,
      closes_at: new Date(Date.parse(opened) + 15 * 60_000).toISOString(),
    });
  }

  const paymentWords = /^(payment|free_credit|lost_days|house_slot|slot_limit)_/;
  const isPayment = (item) =>
    paymentWords.test(item.action) ||
    [...Object.values(partnerEntries).slice(0, 2)].includes(item.id) ||
    [closures.credit_recorded, closures.no_credit_due].includes(item.id) ||
    item.action.startsWith("organisation_invoice_");

  // ------------------------------------------------------------ before
  const signatures = [
    "api.get_frontend_staff_audit_page(jsonb)",
    "api.staff_audit_page(jsonb)",
    PAGE,
    CURSOR_PAGE,
  ];
  const grantsBefore = executeGrants(json, signatures);
  const before = all(admin);
  await check("before the update: the gaps", () => {
    const ids = new Set(before.map((item) => item.id));
    for (const id of expected.keys()) assert.ok(!ids.has(id), id);
    assert.ok(all(governor).some(isPayment));
    const words = before.filter((i) => i.action === "identity_disclosure_record");
    assert.equal(words.filter((i) => i.reason.includes("regulator request")).length, 3);
    for (const item of before)
      if (item.target_type === "organisation") assert.equal(item.target_label, null);
  });

  await checkBodiesPreflightAndApply(kit, database, check, {
    label: LABEL,
    bodies: BODIES,
    notApplied: new RegExp(`^${LABEL}: update not applied; roles that see payment entries: admin$`),
    applied: new RegExp(`^${LABEL}: already applied; roles that see payment entries: admin$`),
    rows: 2,
  });
  await check("a changed view is refused by the update, the preflight and the rollback", () => {
    for (const view of VIEWS) {
      const sql = q(`select pg_get_viewdef('private.${view}'::regclass);`).replace(/;\s*$/, "");
      const replace = (body) =>
        q(`create or replace view private.${view} with (security_invoker=true) as ${body};`);
      const was = kit.fingerprint();
      replace(`select * from (${sql}) x where true`);
      const rows = kit.preflight();
      assert.match(rows[0][1], /unexpected state/);
      assert.ok(rows.some((r) => r[0] === "problem" && r[1].startsWith(`private.${view} is`)));
      fails(kit.step.sql, "55000", /precondition/);
      fails(kit.rollbackSql, "55000", /rollback precondition/);
      replace(sql);
      assert.equal(kit.fingerprint(), was);
    }
  });

  // ------------------------------------------------------------- after
  const adminItems = all(admin);
  const governorItems = all(governor);
  await check("each added record is listed once: person, time and words", () => {
    for (const [id, want] of expected) {
      const found = adminItems.filter((item) => item.id === id);
      assert.equal(found.length, 1, id);
      const [item] = found;
      assert.deepEqual(
        {
          actor: item.actor_id,
          when: new Date(item.occurred_at).toISOString(),
          action: item.action,
          type: item.target_type,
          target: item.target_id,
          reason: item.reason,
        },
        {
          actor: want.actor,
          when: want.when,
          action: want.action,
          type: want.type,
          target: want.target,
          reason: want.reason,
        },
        id
      );
      assert.equal(isPayment(item), want.payment, `${id} payment`);
    }
  });
  await check("nothing else is added and nothing listed before changed", () => {
    const now = new Map(adminItems.map((item) => [item.id, item]));
    assert.equal(now.size, before.length + expected.size);
    for (const old of before) {
      const item = now.get(old.id);
      assert.ok(item, old.id);
      if (old.id === `payment_refund_approved:${waiting.id}`) {
        assert.equal(old.occurred_at, null);
        assert.equal(new Date(item.occurred_at).toISOString(), waiting.approved);
        continue;
      }
      assert.deepEqual(
        { ...item, target_label: null, reason: null },
        { ...old, target_label: null, reason: null }
      );
      if (old.action !== "identity_disclosure_record") assert.equal(item.reason, old.reason);
      if (old.target_type !== "organisation") assert.equal(item.target_label, old.target_label);
    }
  });
  await check("every authority request type is named; an unknown one is honest", () => {
    const allowed = q(
      "select pg_get_constraintdef(oid) from pg_constraint where conname='identity_disclosures_request_type_check';"
    );
    assert.deepEqual(
      [...allowed.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort(),
      Object.keys(REQUEST_TYPES).sort()
    );
    for (const items of [adminItems, governorItems])
      for (const [type, words] of Object.entries(REQUEST_TYPES)) {
        const rows = items.filter((i) => i.reason?.includes(`REF-${type},`));
        assert.equal(rows.length, 1, type);
        assert.match(
          rows[0].reason,
          new RegExp(`^D-\\d{4}: ${words} REF-${type}, searched by email$`)
        );
      }
    const opened = new Date().toISOString();
    const unknown = {
      ...disclose("treaty_request"),
      opened_at: opened,
      closes_at: new Date(Date.parse(opened) + 15 * 60_000).toISOString(),
    };
    const columns = Object.keys(unknown).join(",");
    const text = q(`begin;
      alter table private.identity_disclosures drop constraint identity_disclosures_request_type_check;
      set local session_replication_role=replica;
      insert into private.identity_disclosures(${columns}) select ${columns}
        from jsonb_populate_record(null::private.identity_disclosures,${sqlLiteral(JSON.stringify(unknown))}::jsonb);
      ${staff(governor, pageSql({ q: "treaty" }))}
      reset role;
      rollback;`);
    assert.match(JSON.parse(text).items[0].reason, /: other request REF-treaty_request,/);
  });

  await check("a governor gets no payment entry: list, total and every filter", () => {
    const hidden = adminItems.filter(isPayment);
    assert.ok(hidden.length >= 15);
    assert.deepEqual(
      governorItems.map((i) => i.id),
      adminItems.filter((i) => !isPayment(i)).map((i) => i.id)
    );
    const wanted = new Map(); // filter -> an entry it must find for an admin
    for (const item of hidden)
      for (const request of [
        { action: item.action },
        { type: item.target_type, action: item.action },
        { target: item.target_id },
        { actor: item.actor_id, action: item.action },
        { q: item.reason?.slice(0, 100) },
      ])
        if (Object.values(request).every(Boolean)) wanted.set(JSON.stringify(request), item.id);
    /** The first two pages for every filter, in one call. */
    const answers = (who) =>
      json(
        staff(
          who,
          `select jsonb_agg(jsonb_build_array(
             api.get_frontend_staff_audit_page(r||'{"page":1}'::jsonb),
             api.get_frontend_staff_audit_page(r||'{"page":2}'::jsonb)) order by n)
           from jsonb_array_elements(${sqlLiteral(`[${[...wanted.keys()].join(",")}]`)}::jsonb)
             with ordinality x(r,n);`
        )
      ).map((pages) => ({
        total: pages[0].total,
        items: pages.flatMap((answer) => answer.items),
      }));
    const [forAdmin, forGovernor] = [answers(admin), answers(governor)];
    [...wanted].forEach(([filter, id], index) => {
      const full = forAdmin[index];
      assert.equal(full.items.length, full.total, `${filter} fits two pages`);
      assert.ok(
        full.items.some((i) => i.id === id),
        `${id} ${filter}`
      );
      const left = full.items.filter((i) => !isPayment(i)).map((i) => i.id);
      assert.deepEqual(
        forGovernor[index].items.map((i) => i.id),
        left,
        filter
      );
      assert.equal(forGovernor[index].total, left.length, filter);
    });
    assert.equal(page(governor, { type: "payment" }).total, 0);
    assert.ok(page(admin, { type: "payment" }).total > 0);
    // The other partner and privacy entries stay.
    for (const id of [partnerEntries.partner_approve, closures.erasure_ordered])
      assert.ok(governorItems.some((i) => i.id === id));
  });
  await check("the cursor page follows the same rule", () => {
    const read = (who) =>
      json(staff(who, `select api.staff_audit_page('{"limit":100}'::jsonb);`)).items;
    const wanted = read(admin);
    const money = (i) => /^(partner:(commission|payout)_|organisation:invoice_)/.test(i.action);
    assert.equal(wanted.filter(money).length, 3);
    assert.deepEqual(
      read(governor).map((i) => i.id),
      wanted.filter((i) => !money(i)).map((i) => i.id)
    );
    assert.equal(
      json(
        staff(governor, `select api.staff_audit_page('{"action":"partner:commission"}'::jsonb);`)
      ).items.length,
      0
    );
  });
  await check("organisation entries say what they were about, to an admin only", () => {
    for (const [id, about] of organisationLabels) {
      assert.equal(adminItems.find((i) => i.id === id).target_label, about);
      const seen = governorItems.find((i) => i.id === id);
      if (seen) assert.equal(seen.target_label, null);
    }
    const refused = (items) => items.find((i) => i.action === "organisation_registration_refused");
    assert.equal(refused(adminItems).target_label, "Refused Institute");
    assert.equal(refused(governorItems).target_label, null);
  });
  await check("no email address, phone or ID number, message or note is returned", () => {
    const text = JSON.stringify([adminItems, governorItems]);
    for (const secret of [
      ...PRIVATE,
      invited,
      "sender@example.co.za",
      "Private Sender",
      "nobody may read",
      "Words for the member",
      "private staff note",
      "821234999",
      owner.email,
      owner.fingerprint,
    ])
      assert.ok(!text.includes(secret), secret);
    assert.ok(!/[^\s"]@[^\s"]/.test(text));
    const clean = (value) => q(`select internal.audit_reason(${sqlLiteral(value)});`);
    for (const [typed, shown] of [
      ["Call 0821234567.", "Call [number]."],
      ["Call (082) 123-4567 now", "Call ([number] now"],
      ["Call 082/123/4567 or 082 - 123 - 4567", "Call [number] or [number]"],
      ["tel0821234567", "tel[number]"],
      ["Seen 01-12-2026 14:30", "Seen 01-12-2026 14:30"],
      ["ID 800101/5009/087", "ID [number]"],
      ["ID 800101 5009 087", "ID [number]"],
      ["SMS 0027 82 123 4567", "SMS [number]"],
      ["Write to a.b+c@d.co.za, please", "Write to [email] please"],
      [
        "Invoice VM-2026-000123 of 2026-12-23, R12 500",
        "Invoice VM-2026-000123 of 2026-12-23, R12 500",
      ],
    ])
      assert.equal(clean(typed), shown);
  });
  await check("pages hold every entry once, in order, with ids the website accepts", () => {
    assert.ok(adminItems.length > 50);
    assert.equal(new Set(adminItems.map((i) => i.id)).size, adminItems.length);
    for (const item of adminItems) assert.match(item.id, /^[a-z_]+:[a-zA-Z0-9-]{1,40}$/);
    assert.deepEqual(
      adminItems.map((i) => i.id),
      all(admin).map((i) => i.id)
    );
    const times = adminItems.map((i) => Date.parse(i.occurred_at));
    assert.deepEqual(
      times,
      [...times].sort((a, b) => b - a)
    );
    assert.deepEqual(Object.keys(adminItems[0]).sort(), Object.keys(before[0]).sort());
  });
  await check("released numbers keep valid, separate ids when a person is cleared", () => {
    /** The page's phone entries for an admin after `change`, which is undone. */
    const phones = (change = "") =>
      JSON.parse(
        q(`begin;
          set local session_replication_role=replica;
          ${change}
          ${staff(admin, pageSql({ action: "phone_release" }))}
          reset role;
          rollback;`)
      ).items;
    const valid = (items) => {
      for (const { id } of items) assert.match(id ?? "null", /^[a-z_]+:[a-zA-Z0-9-]{1,40}$/);
      assert.equal(new Set(items.map((i) => i.id)).size, items.length);
      return items.map((i) => i.id).sort();
    };
    const listed = valid(phones());
    assert.equal(listed.length, 2);
    for (const column of ["release_proposed_by", "released_by"]) {
      const cleared = phones(`update private.banned_phone_numbers set ${column}=null;`);
      assert.deepEqual(valid(cleared), listed);
      assert.equal(cleared.filter((i) => i.actor_id === null).length, 1);
    }
    // The number stays listed under the same ids when one of its bans is lifted.
    for (const pick of ["min", "max"])
      assert.deepEqual(
        valid(
          phones(`delete from private.banned_phone_numbers where identity_hmac=(select
            ${pick}(identity_hmac) from private.banned_phone_numbers where phone='${PRIVATE[2]}');`)
        ),
        listed
      );
    // Another number of the same person, asked for by the same staff member at
    // the same instant, also once nobody is recorded any more.
    const twin = `insert into private.banned_phone_numbers(identity_hmac,phone,release_reason,
        release_proposed_by,release_proposed_at,released_by,released_at)
      select identity_hmac,'+27831234567',release_reason,release_proposed_by,release_proposed_at,
        released_by,released_at from private.banned_phone_numbers where phone='${PRIVATE[2]}';`;
    const both = valid(phones(twin));
    assert.equal(both.length, 4);
    assert.deepEqual(
      valid(
        phones(
          `${twin} update private.banned_phone_numbers set release_proposed_by=null,released_by=null;`
        )
      ),
      both
    );
    // The number, and a plain hash of it, are never part of an id.
    for (const number of [PRIVATE[2], "+27831234567"])
      for (const id of [...listed, ...both])
        assert.ok(!id.includes(number.slice(1)) && !id.includes(md5(number)));
  });
  await check("no entry loses its id or time when people are cleared", () => {
    const entries = (change) =>
      q(`begin;
        set local session_replication_role=replica;
        ${change}
        select count(*)||' '||count(distinct id)||' '||count(id)||' '||count(occurred_at)
          from private.frontend_staff_audit_events;
        rollback;`);
    // Every person column of the private tables that a deleted account clears.
    const columns = json(`select jsonb_agg(jsonb_build_array(c.conrelid::regclass::text,a.attname))
      from pg_constraint c join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
      where c.contype='f' and c.confdeltype='n' and c.confrelid='auth.users'::regclass
        and c.connamespace='private'::regnamespace;`);
    const names = columns.map(([table, column]) => `${table}.${column}`);
    for (const name of ["support_ticket_events.actor_id", "banned_phone_numbers.released_by"])
      assert.ok(names.includes(`private.${name}`), name);
    const counts = entries(
      columns
        .map(([table, column]) => `update ${table} set ${column}=null where ${column} is not null;`)
        .join("\n")
    ).split(" ");
    assert.ok(Number(counts[0]) > 50);
    assert.equal(new Set(counts).size, 1, counts.join(" "));
  });
  await check("every action has plain words", () => {
    // Target names: src/lib/admin/audit-display.test.ts.
    for (const item of adminItems)
      assert.match(auditActionLabel(item.action), /^[A-Z][A-Za-z ,'-]+$/);
    for (const { action } of expected.values())
      assert.notEqual(auditActionLabel(action).toLowerCase(), action);
  });

  await check("the commands' own records are listed", () => {
    const giver = admin;
    const gift = world.verified("auditlog-gift", admin2);
    const newest = (who, action) => page(who, { action }).items[0];
    q(staff(giver, `select api.give_free_credit('${gift.email}',2,7,'Founding business');`));
    assert.equal(newest(admin, "free_credit").reason, "2 posts, 7 days: Founding business");
    assert.equal(newest(admin, "free_credit").target_id, gift.id);
    assert.equal(newest(governor, "free_credit"), undefined);
    q(staff(admin, "select api.invite_member('someone-new@example.co.za');"));
    assert.equal(newest(governor, "member_invitation").action, "member_invitation_sent");
    assert.equal(newest(governor, "member_invitation").actor_id, admin.id);
    q(staff(governor, `select api.place_legal_hold('${gift.id}','Court case pending');`));
    assert.equal(newest(admin, "legal_hold").target_id, gift.id);
  });

  await check("who may read the log is unchanged", () => {
    for (const call of [pageSql(), "select api.staff_audit_page('{}'::jsonb);"]) {
      fails(staff(moderator, call), "42501", /capability not granted/);
      fails(member(owner, call), "42501");
      for (const role of ["anon", "service_role"]) fails(kit.asRole(role, call), "42501");
      // A code older than 15 minutes is refused, as before; one within is enough.
      const now = Math.floor(Date.now() / 1000);
      for (const who of [admin, governor]) {
        fails(staff(who, call, now - 16 * 60), "42501", /recent second-factor/);
        q(staff(who, call, now - 14 * 60));
      }
    }
    assert.deepEqual(executeGrants(json, signatures), grantsBefore);
    for (const grants of Object.values(executeGrants(json, HELPERS)))
      assert.deepEqual(grants, { anon: false, authenticated: false, service_role: false });
    for (const view of VIEWS)
      for (const role of ["anon", "authenticated", "service_role"])
        assert.equal(q(`select has_table_privilege('${role}','private.${view}','select');`), "f");
  });

  const later = kit.steps.slice(kit.index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep both pages", () => {
      for (const [signature, [, applied]] of Object.entries(BODIES))
        assert.equal(functionBodyMd5(kit, signature), applied, signature);
    });
  }
});
