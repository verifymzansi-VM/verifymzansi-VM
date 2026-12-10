#!/usr/bin/env node
// Behaviour checks for 20261210020922_quieter_scheduled_jobs.sql: payment
// checks back off with the payment's age, the email claim hands out payment
// messages first, and the job catalogue lists the hourly clean-ups.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks the read-only preflight, premature rollback and drifted body
// refusals, and that apply -> rollback -> apply returns identical fingerprints.
//
//   node --import tsx scripts/test-foundation-quieter-scheduled-jobs.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  ozowOpen,
  psqlSessions,
  P30,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261210020922_quieter_scheduled_jobs.sql";
const BODIES = {
  "internal.list_reconcilable_payments(integer)": [
    "1b57a44a8df95030317a71e46d90d2b7",
    "6401cd19f7ca9ddbd3c73432f4dfb4a6",
  ],
  "internal.claim_supported_notification_outbox(text[],integer)": [
    "9fcd14913cb3c2c214b7b4c7eb88c296",
    "99fed9b1e005267a26bd402a04471132",
  ],
  "internal.scheduled_job_catalogue()": [
    "64487ac2aa106de196e413992e126488",
    "69cac13a017bb7ee1f654e9befa946c3",
  ],
};
const LABEL = "quieter scheduled jobs";
const KINDS = [
  "payment_completed",
  "payment_reversed",
  "payment_reconciliation_required",
  "trial_started",
  "post_expired",
  "post_expiry_reminder",
  "draft_deletion_warning",
  "post_deleted",
  "verification_phone_confirmed",
  "identity_accepted",
  "enquiry_received",
  "account_warning",
  "content_hidden",
  "account_suspended",
  "account_banned",
  "appeal_decided",
  "business_check_update",
  "post_sold",
  "post_kept",
  "verification_returned",
  "slot_renewal_reminder",
  "term_ending_notice",
  "free_credit_reminder",
  "staff_privacy_request",
  "staff_appeal",
  "staff_report",
  "sticker_renewal_reminder",
  "invoice_issued",
  "package_team_invite",
  "organisation_application_received",
  "organisation_application_decided",
  "organisation_membership_ended",
  "organisation_membership_ending",
  "organisation_registration_decided",
  "event_ended",
];

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "qsj", title: "Quieter scheduled jobs", pgCron: true },
  async ({ database, check, kit, world, admin }) => {
    const { q, json, member, service, steps, index } = kit;

    // Pending payments opened at Ozow (each then closed as failed, so the
    // next checkout starts afresh), made before the update.
    const owner = world.verified("qsj-owner", admin);
    const payments = Array.from({ length: 7 }, () => {
      const quoted = json(
        member(owner, `select api.start_slot_checkout('${P30.id}',1,${P30.cents},true);`)
      );
      ozowOpen(kit, owner, quoted.payment_id);
      q(`update private.payments set status='failed' where id='${quoted.payment_id}';`);
      return quoted.payment_id;
    });

    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: BODIES,
      notApplied:
        /^quieter scheduled jobs: update not applied; payments to check: \d+; database sweeps scheduled: 0$/,
      applied:
        /^quieter scheduled jobs: already applied; payments to check: \d+; database sweeps scheduled: 2$/,
      rows: 2,
    });

    await check("grants are unchanged: the service role only", () => {
      for (const signature of Object.keys(BODIES))
        for (const role of ["anon", "authenticated"])
          assert.equal(
            q(`select has_function_privilege('${role}','${signature}','execute');`),
            "f",
            `${role} ${signature}`
          );
      for (const signature of [
        "internal.list_reconcilable_payments(integer)",
        "internal.claim_supported_notification_outbox(text[],integer)",
      ])
        assert.equal(
          q(`select has_function_privilege('service_role','${signature}','execute');`),
          "t"
        );
    });

    await check("pg_cron schedules the database-only sweeps as postgres", () => {
      const jobs = json(
        `select jsonb_object_agg(jobname, jsonb_build_array(schedule, command, username, database, active)) from cron.job;`
      );
      assert.deepEqual(jobs, {
        vm_database_sweeps: [
          "1-59/5 * * * *",
          "select internal.run_database_sweeps(false)",
          "postgres",
          "postgres",
          true,
        ],
        vm_database_cleanups: [
          "7 * * * *",
          "select internal.run_database_sweeps(true); delete from cron.job_run_details where end_time < now() - interval '7 days'",
          "postgres",
          "postgres",
          true,
        ],
      });
      // The rest of the checks run the sweeps by hand, never on the clock.
      q(`update cron.job set active=false;`);
      for (const role of ["anon", "authenticated", "service_role"])
        assert.equal(
          q(
            `select has_function_privilege('${role}','internal.run_database_sweeps(boolean)','execute');`
          ),
          "f",
          role
        );
    });

    await check("each database sweep runs and records its run for the operations page", () => {
      const recorded = () =>
        json(`select coalesce(jsonb_agg(job order by job), '[]') from private.scheduled_job_runs;`);
      q(`delete from private.scheduled_job_runs;`);
      assert.deepEqual(json(`select internal.run_database_sweeps(false);`), { failed: [] });
      assert.deepEqual(recorded(), [
        "bank_transfer_expiry",
        "commissions",
        "intro_trials",
        "package_add_invoices",
        "post_lifecycle",
        "sponsorships",
      ]);
      q(`delete from private.scheduled_job_runs;`);
      assert.deepEqual(json(`select internal.run_database_sweeps(true);`), { failed: [] });
      assert.deepEqual(recorded(), ["engagement_purge", "form_drafts", "inbox_purge", "retention"]);
      // The cleanup job's own statement runs too.
      q(`delete from cron.job_run_details where end_time < now() - interval '7 days';`);
    });

    await check("one run of each schedule at a time", async () => {
      const { session, sessionAfter } = psqlSessions(database);
      const [held, second] = await Promise.all([
        session(
          `begin; select pg_advisory_xact_lock(hashtext('internal.run_database_sweeps'), 0); select pg_sleep(3); commit;`
        ),
        sessionAfter(1000, `select internal.run_database_sweeps(false);`),
      ]);
      assert.equal(held.status, 0, held.stderr);
      assert.equal(second.status, 0, second.stderr);
      assert.match(second.stdout, /"skipped": true/);
    });

    await check("payment checks back off with the payment's age", () => {
      // [created ago, last checked ago (null: never), listed?]
      const cases = [
        ["30 minutes", "6 minutes", true],
        ["30 minutes", "2 minutes", false],
        ["5 hours", "20 minutes", false],
        ["5 hours", "56 minutes", true],
        ["4 days", "5 hours", false],
        ["4 days", "23 hours 30 minutes", true],
        ["15 days", null, false],
      ];
      cases.forEach(([created, checked], i) =>
        q(`update private.payments set created_at=statement_timestamp()-interval '${created}',
          reconciliation_checked_at=${checked ? `statement_timestamp()-interval '${checked}'` : "null"}
          where id='${payments[i]}';`)
      );
      const listed = new Set(
        json(service(`select api.list_reconcilable_payments(50);`)).map((p) => p.id)
      );
      cases.forEach(([created, checked, expected], i) =>
        assert.equal(listed.has(payments[i]), expected, `created ${created}, checked ${checked}`)
      );
      // Never checked: listed at any age inside the 14 days.
      q(`update private.payments set created_at=statement_timestamp()-interval '13 days',
        reconciliation_checked_at=null where id='${payments[6]}';`);
      assert.ok(
        json(service(`select api.list_reconcilable_payments(50);`)).some(
          (p) => p.id === payments[6]
        )
      );
    });

    await check("the email claim hands out payment messages first, then oldest first", () => {
      const other = world.user("qsj-other");
      q(`set session_replication_role=replica;
        insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key,created_at) values
          ('enquiry_received',gen_random_uuid(),'${other.id}','qsj:1',now()-interval '3 minutes'),
          ('trial_started',gen_random_uuid(),'${other.id}','qsj:2',now()-interval '2 minutes'),
          ('payment_reversed',gen_random_uuid(),'${other.id}','qsj:3',now()-interval '1 minute'),
          ('payment_completed',gen_random_uuid(),'${other.id}','qsj:4',now());
        set session_replication_role=origin;`);
      // Only this check's messages are due.
      q(
        `update private.outbox_events set processed_at=now() where owner_id<>'${other.id}' and processed_at is null;`
      );
      const kinds = `array[${KINDS.map((k) => `'${k}'`).join(",")}]`;
      const order = [];
      for (let i = 0; i < 5; i++) {
        const rows = json(service(`select api.claim_supported_notification_outbox(${kinds},1);`));
        if (rows.length) order.push(rows[0].kind);
      }
      assert.deepEqual(order, [
        "payment_reversed",
        "payment_completed",
        "enquiry_received",
        "trial_started",
      ]);
    });

    await check("the job catalogue lists the hourly clean-ups", () => {
      const jobs = json(
        `select jsonb_object_agg(job, jsonb_build_array(every, late_after::text)) from internal.scheduled_job_catalogue();`
      );
      for (const job of [
        "inbox_purge",
        "engagement_purge",
        "retention",
        "form_drafts",
        "evidence_cleanup",
        "media_cleanup",
      ])
        assert.deepEqual(jobs[job], ["hour", "02:00:00"], job);
      for (const job of ["slot_renewals", "payment_alerts", "privacy_notices"])
        assert.deepEqual(jobs[job], ["5_minutes", "00:10:00"], job);
      assert.deepEqual(jobs.email_delivery, ["5_minutes", "00:10:00"]);
      assert.deepEqual(jobs.payment_checks, ["10_minutes", "00:40:00"]);
      assert.equal(Object.keys(jobs).length, 18);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
