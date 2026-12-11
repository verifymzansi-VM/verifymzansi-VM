#!/usr/bin/env node
// Behaviour checks for 20261211133000_clearer_notices_and_emails.sql: a
// business check notice records which badge and what happened; a post or a
// change that is not approved is also emailed; the email-only kinds (badge
// renewal reminder, paid term ending, free credits ending, package team
// invitation, organisation membership ending or ended by its date, institution
// registration decision) also reach the bell.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks and moderation decisions are written as the staff commands
// leave them (as the database owner), so the triggers under test run as they
// do live. The bell is read through api.list_my_frontend_notices as the member
// and the email job claims through api.claim_supported_notification_outbox as
// `service_role`. No email is sent.
//
// It checks the read-only preflight and the update's refusals (drifted bodies,
// a drifted kind check, a premature rollback), applies the update, proves
// apply -> rollback -> apply returns the same fingerprints, then the new
// behaviour, the claim's 37 kinds, the rollback's refusal once a notice of a
// new kind is recorded and that who may run the commands is unchanged. Any
// later updates are applied at the end.
//
//   node --import tsx scripts/test-foundation-clearer-notices.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { assertClaimKinds, CLAIM } from "./lib/foundation-outbox-notice-checks.mjs";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261211133000_clearer_notices_and_emails.sql";
const MIRROR = "internal.notify_member_of_outbox_event()";
const CHECK = "internal.notify_frontend_business_check()";
const MODERATION = "internal.notify_post_moderation()";
const LIST = "internal.list_my_frontend_notices(integer,boolean,timestamp with time zone)";
// [reviewed md5, this update's md5]
const BODIES = {
  [CLAIM]: ["42ae45458ea73d1a02da1817d2476306", "1f2ebe5b0d3f4a9a282bde0fb3f1e95c"],
  [MIRROR]: ["70fa6485fc415af7ad8120a8698a08fe", "e1b87b506ce413c862bd794bef4e3725"],
  [CHECK]: ["5efb7f8b5ac8b062492d64397a34b1a4", "66ce11088c892e7405f2ddde3e899d6b"],
  [MODERATION]: ["910884e45c0034cb341a553c92276833", "0043150d7481865cad2a91f51ca61c49"],
  [LIST]: ["41bfd244490705f170915168499d2951", "c48c7fc88183a3da3b8bafbca1541f61"],
};
const LABEL = "clearer notices";
// One business check notice exists before the update (approved below).
const NOT_APPLIED =
  /^clearer notices: update not applied; business check notices: 1; rejected post emails: 0$/;
const ALREADY_APPLIED =
  /^clearer notices: already applied; business check notices: 1; rejected post emails: 0$/;
const COMMANDS = [
  "api.list_my_frontend_notices(integer,boolean,timestamp with time zone)",
  "api.claim_supported_notification_outbox(text[],integer)",
];

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "notices", title: "Clearer notices" },
  async ({ database, check, kit, world, admin }) => {
    const { q, json, fails, staff, service } = kit;
    /** A member with a verified authenticator app and a second-step session:
     * an owner with an approved badge must have one (internal.member_second_step). */
    const owner = (label) => {
      const person = world.user(label);
      q(`insert into auth.mfa_factors(user_id,factor_type,status) values('${person.id}','totp','verified');
        update auth.sessions set aal='aal2' where id='${person.session}';`);
      return person;
    };
    /** A pending check of `kind` on a new business of `owner`. */
    const pendingCheck = (owner, kind) => {
      const business = world.post(owner, "business", "business");
      const id = randomUUID();
      q(`insert into private.evidence_cases(id,subject_id,kind) values('${id}','${owner.id}','business');
        insert into private.frontend_business_checks(id,business_id,owner_id,kind,seen_method,available_slots,
            screenshots_consent_at,visit_address)
          values('${id}','${business}','${owner.id}','${kind}',
            ${kind === "seen" ? "'visit',array['Monday morning'],now(),'12 Main Road, Empangeni'" : "null,null,null,null"});`);
      return { id, business };
    };
    const decide = (id, status) =>
      q(`update private.frontend_business_checks set status='${status}',decided_at=now(),reviewed_by='${admin.id}',
          expires_at=${status === "approved" ? "now()+interval '365 days'" : "null"},
          reason_code=${status === "rejected" ? "'unreadable'" : "null"} where id='${id}';`);
    const bell = (owner) =>
      json(staff(owner, "select api.list_my_frontend_notices(50,false,null);")).items;
    const notices = (owner, kind) =>
      json(`select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'subject',subject_id,'post',post_id,
          'organisation',organisation_id) order by created_at,id),'[]')
        from private.notifications where account_id='${owner.id}' and kind='${kind}';`);
    const outbox = (owner, kind) =>
      json(`select coalesce(jsonb_agg(jsonb_build_object('subject',subject_id,'key',dedupe_key)
          order by created_at,id),'[]') from private.outbox_events where owner_id='${owner.id}' and kind='${kind}';`);

    // ------------------------------------------------------------ before
    const early = owner("notices-early");
    const earlyCheck = pendingCheck(early, "cipc");
    decide(earlyCheck.id, "approved");
    const grants = executeGrants(json, COMMANDS);
    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: BODIES,
      notApplied: NOT_APPLIED,
      applied: ALREADY_APPLIED,
      rows: 2,
    });
    await check("a drifted kind check is refused", () => {
      for (const [table, name] of [
        ["private.outbox_events", "outbox_events_kind_check"],
        ["private.notifications", "notifications_kind_check"],
      ]) {
        applySteps(database, [{ label: `${LABEL} rollback`, sql: kit.rollbackSql }]);
        const live = q(
          `select pg_get_constraintdef(oid) from pg_constraint where conrelid='${table}'::regclass and conname='${name}';`
        );
        q(`alter table ${table} drop constraint ${name};
          alter table ${table} add constraint ${name} check (kind <> '');`);
        const rows = kit.preflight();
        assert.ok(rows[0][1].startsWith(`${LABEL}: unexpected state;`), rows[0][1]);
        assert.ok(rows[1][1].startsWith(`${name} is neither the reviewed body`), rows[1][1]);
        assert.ok(fails(kit.step.sql, "55000").includes(`${LABEL} precondition`));
        q(`alter table ${table} drop constraint ${name};
          alter table ${table} add constraint ${name} ${live};`);
        assert.match(kit.preflight()[0][1], NOT_APPLIED);
        applySteps(database, [kit.step]);
        assert.match(kit.preflight()[0][1], ALREADY_APPLIED);
      }
    });

    // ------------------------------------------------------------ after
    const thandi = owner("notices-thandi");
    await check("a notice made before the update keeps the general wording (no details)", () => {
      const [item] = bell(early);
      assert.equal(item.kind, "business_check_update");
      assert.equal(item.post_id, earlyCheck.business);
      assert.equal(item.check_outcome, null);
      assert.equal(item.check_kind, null);
    });
    const cipc = pendingCheck(thandi, "cipc");
    const seen = pendingCheck(thandi, "seen");
    await check("each business check notice records its badge and what happened", () => {
      q(`insert into private.frontend_business_check_messages(check_id,author_role,author_id,body)
          values('${cipc.id}','staff','${admin.id}','Please send the full COR14.3.');`);
      decide(cipc.id, "approved");
      const when = q(
        "select to_char(date_trunc('minute',now()+interval '3 days'),'YYYY-MM-DD\"T\"HH24:MI:SS');"
      );
      q(
        `update private.frontend_business_checks set scheduled_for='${when}+00' where id='${seen.id}';`
      );
      q(`update private.frontend_business_checks set scheduled_for=null where id='${seen.id}';`);
      decide(seen.id, "rejected");
      const items = bell(thandi).filter((n) => n.kind === "business_check_update");
      const shown = items.map((n) => [n.check_kind, n.check_outcome, n.post_id]).reverse();
      assert.deepEqual(shown, [
        ["cipc", "message", cipc.business],
        ["cipc", "approved", cipc.business],
        ["seen", "visit_booked", seen.business],
        ["seen", "visit_cancelled", seen.business],
        ["seen", "not_approved", seen.business],
      ]);
      const booked = items.find((n) => n.check_outcome === "visit_booked");
      assert.equal(Date.parse(booked.check_visit_at), Date.parse(`${when}Z`));
      for (const n of items.filter((x) => x.check_outcome !== "visit_booked"))
        assert.equal(n.check_visit_at, null);
      // One email per notice, as before.
      assert.equal(outbox(thandi, "business_check_update").length, 5);
    });
    await check("a removed badge is recorded as removed", () => {
      q(`update private.frontend_business_checks set status='withdrawn',revoked_at=now(),expires_at=null
          where id='${cipc.id}';`);
      const [latest] = bell(thandi);
      assert.deepEqual([latest.check_kind, latest.check_outcome], ["cipc", "removed"]);
    });
    await check("the email job hands out a business check's details", () => {
      const claimed = json(
        service(
          "select api.claim_supported_notification_outbox(array['business_check_update'],50);"
        )
      ).filter((item) => item.owner_id === thandi.id);
      assert.equal(claimed.length, 6, JSON.stringify(claimed));
      const approved = claimed.find((item) => item.check_outcome === "approved");
      assert.equal(approved.check_kind, "cipc");
      assert.equal(approved.check_business_id, cipc.business);
      assert.match(approved.check_business_title, /\S/);
      assert.equal(approved.recipient, thandi.email);
      assert.ok(claimed.find((item) => item.check_outcome === "visit_booked").check_visit_at);
    });
    await check("a post or a change that is not approved is also emailed, once", () => {
      const post = world.post(thandi, "listing", "market");
      const edit = world.post(thandi, "listing", "market");
      const log = (decision, editId) =>
        q(`with x as (insert into private.moderation_log(post_id,edit_id,staff_id,decision,post_revision,reason)
            values('${post}',${editId ? `'${editId}'` : "null"},'${admin.id}','${decision}',1,
              ${decision === "reject" ? "'Photos show another product.'" : "null"}) returning id) select id from x;`);
      const rejected = log("reject");
      log("approve");
      const changes = log("reject", edit);
      assert.deepEqual(outbox(thandi, "post_rejected"), [
        { subject: post, key: `post_moderation:${rejected}` },
      ]);
      assert.deepEqual(outbox(thandi, "post_changes_rejected"), [
        { subject: post, key: `post_moderation:${changes}` },
      ]);
      // The bell notices are unchanged: one per decision, none added by the email.
      assert.equal(notices(thandi, "post_rejected").length, 1);
      assert.equal(notices(thandi, "post_changes_rejected").length, 1);
      assert.equal(notices(thandi, "post_approved").length, 1);
      const claimed = json(
        service(
          "select api.claim_supported_notification_outbox(array['post_rejected','post_changes_rejected'],50);"
        )
      ).filter((item) => item.owner_id === thandi.id);
      assert.deepEqual(claimed.map((item) => item.kind).sort(), [
        "post_changes_rejected",
        "post_rejected",
      ]);
      for (const item of claimed) {
        assert.equal(item.post_id, post);
        assert.match(item.post_title, /\S/);
        assert.equal(item.recipient, thandi.email);
      }
    });
    await check("the email-only kinds also reach the bell", () => {
      const lerato = owner("notices-lerato");
      const badge = pendingCheck(lerato, "seen");
      decide(badge.id, "approved");
      const queue = (kind, subject, key = `${kind}:${subject}`) =>
        q(`insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
            values('${kind}','${subject}','${lerato.id}','${key}');`);
      queue("sticker_renewal_reminder", badge.id);
      for (const kind of [
        "term_ending_notice",
        "free_credit_reminder",
        "package_team_invite",
        "organisation_membership_ending",
        "organisation_registration_decided",
      ])
        queue(kind, randomUUID());
      const [reminder] = notices(lerato, "sticker_renewal_reminder");
      assert.deepEqual(reminder, {
        kind: "sticker_renewal_reminder",
        subject: badge.id,
        post: badge.business,
        organisation: null,
      });
      for (const kind of [
        "term_ending_notice",
        "free_credit_reminder",
        "package_team_invite",
        "organisation_membership_ending",
        "organisation_registration_decided",
      ])
        assert.equal(notices(lerato, kind).length, 1, kind);
      const listed = bell(lerato).find((n) => n.kind === "sticker_renewal_reminder");
      assert.equal(listed.check_kind, "seen");
      assert.ok(listed.check_ends_at);
      assert.equal(listed.post_id, badge.business);
    });
    await check("a membership ended by its date is shown once; others add their own notice", () => {
      const sipho = world.user("notices-sipho");
      const byDate = randomUUID();
      const byOrganisation = randomUUID();
      const place = randomUUID();
      q(`insert into private.notifications(account_id,kind,subject_id)
          values('${sipho.id}','organisation_affiliation_ended','${byOrganisation}');`);
      for (const [subject, key] of [
        [byDate, `organisation_membership_ended:${byDate}`],
        [byOrganisation, `organisation_membership_ended:${byOrganisation}`],
        [place, `organisation_place_ended:${place}`],
      ])
        q(`insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
            values('organisation_membership_ended','${subject}','${sipho.id}','${key}');`);
      const ended = notices(sipho, "organisation_affiliation_ended").map((n) => n.subject);
      assert.deepEqual(ended.sort(), [byDate, byOrganisation].sort());
      assert.equal(
        q(`select count(*) from private.notifications where account_id='${sipho.id}';`),
        "2",
        "no notice for the sponsored place, none twice for the organisation's own"
      );
    });
    await check("the business check details are private", () => {
      for (const role of ["anon", "authenticated", "service_role"])
        assert.equal(
          q(
            `select has_table_privilege('${role}','private.business_check_notices','select,insert,update,delete');`
          ),
          "f",
          role
        );
      assert.equal(
        q(
          "select relrowsecurity::text from pg_class where oid='private.business_check_notices'::regclass;"
        ),
        "true"
      );
      // It goes with its check.
      q(`delete from private.frontend_business_checks where id='${seen.id}';
        delete from private.evidence_cases where id='${seen.id}';`);
      assert.equal(
        q(`select count(*) from private.business_check_notices where check_id='${seen.id}';`),
        "0"
      );
    });
    await check("the claim takes 37 kinds", () => assertClaimKinds(kit, 37));
    await check("the rollback refuses once a notice of a new kind is recorded", () => {
      assert.match(
        fails(kit.rollbackSql, "55000"),
        /notices of the new kinds were already recorded/
      );
    });
    await check("who may run the commands is unchanged", () => {
      assert.deepEqual(executeGrants(json, COMMANDS), grants);
      for (const signature of Object.keys(BODIES))
        assert.equal(
          q(`select proowner::regrole::text from pg_proc where oid='${signature}'::regprocedure;`),
          "postgres"
        );
    });

    applySteps(database, kit.steps.slice(kit.index + 1));
  }
);
