#!/usr/bin/env node
// Behaviour checks for 20261205185608_staff_governance_accounts_alerts_retention.sql
// (launch checklist item 56, package DB-2): staff role proposals, identity
// bans of a person who is also an admin, ID check consent, gift reminders,
// lost-email alerts, the staff deadline emails, phone release reasons,
// appeals during the daily clean-up, invoice emails, and the retention of a
// closed account's place and undecided business checks.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks (members and
// staff written directly as the database owner; staff with a verified
// authenticator app and an AAL2 session; members and staff acting through the
// production API commands). A drifted body and a half-recorded consent are
// refused, the update applies and applies again unchanged; then each
// follow-up, including the races: an appeal holding its warning while the
// clean-up runs, an appeal sent while the clean-up deletes the warning, and
// the retention sweep skipping an account another transaction holds.
//
//   node scripts/test-foundation-staff-governance-follow-ups.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Nothing
// contacts an email provider.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  psqlSessions,
  runTwoAdminUpdateCheck,
  sqlValue,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261205185608_staff_governance_accounts_alerts_retention.sql";
const REASON = "Thank you for helping us test";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "gov56", title: "Staff governance follow-ups", companions: false },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { step, q, json, fails, member, staff, service, run } = kit;
    const admin3 = world.staffUser("gov56-admin3", "admin");
    world.review(admin3, admin, "gov56-admin3");
    const { session } = psqlSessions(database);
    const replica = (sql) =>
      q(`set session_replication_role=replica;\n${sql}\nset session_replication_role=origin;`);
    const detail = (stderr) => /DETAIL:\s+(\S+)/.exec(stderr)?.[1];
    const exists = (table, where) =>
      q(`select exists(select 1 from private.${table} where ${where});`) === "t";
    /** An unfinished-then-unavailable ID check with the given consent fields. */
    const idCheck = (owner, version, at) => {
      const caseId = randomUUID();
      const id = randomUUID();
      replica(`insert into private.evidence_cases(id,subject_id,kind,status,version) values('${caseId}','${owner.id}','kyc','open',1);
      insert into private.identity_checks(id,owner_id,case_id,status,created_at,expires_at,finished_at,consent_version,consented_at)
        values('${id}','${owner.id}','${caseId}','unavailable',now(),now()+interval '24 hours',now(),${sqlValue(version)},${at});`);
      return id;
    };
    const close = (who, ago = "40 days") =>
      replica(`insert into private.account_closures(user_id,closed_at,evidence_delete_after)
      values('${who.id}',now()-interval '${ago}',now()-interval '${ago}'+interval '90 days');`);

    // ------------------------------------------------------------ apply
    await check("a drifted body and a half-recorded consent are refused; applies twice", () => {
      const drift = (from, to) =>
        q(`do $d$ declare d text:=pg_get_functiondef('internal.prepare_invoice_email(uuid,text)'::regprocedure);
        begin execute replace(d,'${from}','${to}'); end $d$;`);
      drift("AS $function$", "AS $function$ ");
      const refused = run(step.sql);
      assert.notEqual(refused.status, 0);
      assert.match(refused.stderr, /55000/);
      assert.match(refused.stderr, /prepare_invoice_email\(uuid,text\) is not the reviewed body/);
      drift("AS $function$ ", "AS $function$");
      const half = idCheck(world.user("gov-half"), "identity-check-consent-v2", "null");
      const halfRefused = run(step.sql);
      assert.notEqual(halfRefused.status, 0);
      assert.match(halfRefused.stderr, /holds only one consent field/);
      replica(`update private.identity_checks set consented_at=created_at where id='${half}';`);
      applySteps(database, [step]);
      applySteps(database, [step]);
      assert.equal(
        q(`select count(*) from pg_trigger where tgname='identity_check_consent_fixed';`),
        "1"
      );
    });

    // ------------------------------------------------------ 66, 69
    await check("66/69: consent fields are set together and never change", () => {
      const owner = world.user("gov-consent");
      const id = idCheck(owner, "identity-check-consent-v2", "now()");
      // 66: one field without the other is refused even with triggers off.
      const caseId = randomUUID();
      const one = fails(
        `set session_replication_role=replica;
       insert into private.evidence_cases(id,subject_id,kind,status,version) values('${caseId}','${owner.id}','kyc','open',1);
       insert into private.identity_checks(owner_id,case_id,status,created_at,expires_at,finished_at,consent_version)
         values('${owner.id}','${caseId}','unavailable',now(),now()+interval '24 hours',now(),'identity-check-consent-v2');`,
        "23514"
      );
      assert.match(one, /identity_checks_consent_pair_check/);
      // 69: changing either field is refused; other fields still change.
      for (const set of [
        "consented_at=consented_at-interval '1 day'",
        "consent_version=null, consented_at=null",
      ]) {
        const err = fails(`update private.identity_checks set ${set} where id='${id}';`, "55000");
        assert.equal(detail(err), "identity_check_consent_fixed");
      }
      q(`update private.identity_checks set reasons=array['provider_declined'] where id='${id}';`);
    });

    // ------------------------------------------------------------- 12
    await check("12: a gift reminder skipped during a short suspension is sent after it", () => {
      const person = world.verified("gov-gift", admin);
      const gift = json(
        staff(admin, `select api.give_free_credit(${sqlValue(person.email)},1,30,'${REASON}');`)
      ).id;
      replica(
        `update private.entitlements set ends_at=now()+interval '2 days' where id='${gift}';`
      );
      const sweep = () => json(service("select api.run_slot_renewals(100);"));
      const claim = () =>
        json(
          service(
            "select api.claim_supported_notification_outbox(array['free_credit_reminder'],50);"
          )
        ).find((j) => j.subject_id === gift);
      const complete = (job, error) =>
        q(
          service(
            `select api.complete_notification_outbox('${job.id}','${job.claim_token}',true,${sqlValue(error)});`
          )
        );
      sweep();
      // Suspended before the email job ran: the reminder is skipped.
      replica(
        `update auth.users set banned_until=now()+interval '2 days' where id='${person.id}';`
      );
      const skipped = claim();
      assert.equal(skipped.recipient, null);
      complete(skipped, "skipped");
      sweep();
      assert.equal(claim(), undefined, "not offered while the member cannot sign in");
      // The suspension ends: the next sweep sends the same reminder again.
      replica(`update auth.users set banned_until=null where id='${person.id}';`);
      sweep();
      const again = claim();
      assert.equal(again.id, skipped.id);
      assert.equal(again.recipient, person.email);
      complete(again, null);
      sweep();
      assert.equal(claim(), undefined, "a sent reminder is never re-opened");
      assert.equal(
        q(
          `select count(*) from private.outbox_events where kind='free_credit_reminder' and subject_id='${gift}';`
        ),
        "1"
      );
      // At most 6 tries: a reminder skipped on its 7th attempt stays skipped
      // (LIM-F-queue_free_credit_reminders-attempts).
      replica(`update private.outbox_events set processed_at=now(),delivery_error='skipped',delivery_attempts=7
      where id='${skipped.id}';`);
      sweep();
      assert.equal(claim(), undefined);
    });

    // ------------------------------------------------------------ 127
    await check("127: a staff deadline email that cannot be queued never fails the insert", () => {
      q(`create table vmtest.t127(id uuid primary key default gen_random_uuid());
      create trigger t127 after insert on vmtest.t127 for each row
        execute function internal.queue_staff_deadline_emails('no_such_kind');`);
      const result = run("insert into vmtest.t127 default values;");
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stderr, /staff deadline emails not queued \(22023\)/);
      assert.equal(q("select count(*) from vmtest.t127;"), "1");
    });

    // ------------------------------------------------------- 131, 134
    await check(
      "131/134: an alert backs off after 3 tries, staff see it; stale notices are lost",
      () => {
        const changed = world.user("gov-notice-changed");
        const matching = world.user("gov-notice-matching");
        const ids =
          json(`select jsonb_build_object('lost',gen_random_uuid(),'stale',gen_random_uuid(),
      'fresh',gen_random_uuid(),'ok',gen_random_uuid());`);
        replica(`insert into private.outbox_events(id,kind,subject_id,owner_id,dedupe_key,created_at,delivery_attempts,delivery_error)
        values('${ids.lost}','enquiry_received',gen_random_uuid(),'${matching.id}','gov-lost-1',now()-interval '2 hours',8,'delivery_failed');
      insert into private.privacy_requests(id,type,requester_email,description,identity_check,received_at,due_by,legal_basis,subject_user_id) values
        ('${ids.stale}','access','old-${changed.id}@example.invalid','Fixture request','session',now()-interval '3 days',now()+interval '27 days','POPIA s23','${changed.id}'),
        ('${ids.fresh}','access','old2-${changed.id}@example.invalid','Fixture request','session',now()-interval '3 hours',now()+interval '27 days','POPIA s23','${changed.id}'),
        ('${ids.ok}','access','${matching.email}','Fixture request','session',now()-interval '3 days',now()+interval '27 days','POPIA s23','${matching.id}');
      insert into private.privacy_notice_jobs(request_id,kind,created_at,attempts) values
        ('${ids.stale}','submitted',now()-interval '2 days',0),
        ('${ids.fresh}','submitted',now()-interval '2 hours',0),
        ('${ids.ok}','submitted',now()-interval '2 days',1);`);
        const claim = () => json(service("select api.claim_lost_email_alert(10);"));
        const giveBack = (id) => q(service(`select api.complete_lost_email_alert('${id}',false);`));
        const first = claim();
        assert.ok(first.claim);
        assert.equal(first.total, 2, JSON.stringify(first));
        const errors = Object.fromEntries(first.items.map((i) => [i.source, i.last_error]));
        assert.deepEqual(errors, { outbox: "delivery_failed", privacy_notice: "address_changed" });
        giveBack(first.claim);
        assert.equal(claim().claim, first.claim);
        giveBack(first.claim);
        assert.equal(claim().claim, first.claim);
        giveBack(first.claim);
        // Three tries: not offered again, and it holds nothing back
        // (LIM-F-claim_lost_email_alert-3). The stale privacy notice whose
        // address changed is lost too (LIM-F-claim_lost_email_alert-2).
        assert.equal(claim().claim, null);
        const health = json(staff(admin, "select api.get_staff_operations_health();"));
        assert.deepEqual(health.emails.items[0], {
          kind: "lost_email_alert",
          attempts: 3,
          queued_at: health.emails.items[0].queued_at,
          last_error: "alert_not_sent",
        });
        assert.ok(health.emails.stuck >= 2, JSON.stringify(health.emails));
        replica(`insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key,created_at,delivery_attempts,delivery_error)
      values('post_expired',gen_random_uuid(),'${matching.id}','gov-lost-2',now()-interval '1 hour',8,'delivery_failed');`);
        const next = claim();
        assert.ok(next.claim && next.claim !== first.claim);
        assert.equal(next.total, 1, JSON.stringify(next));
        assert.equal(next.items[0].kind, "post_expired");
      }
    );

    // ------------------------------------------------------- 171, 172
    const proposeSql = (actor, target, to) =>
      staff(
        actor,
        `select api.propose_frontend_staff_role('${target.email}','${to}','Synthetic staff role change');`
      );
    const propose = (actor, target, to) => json(proposeSql(actor, target, to));
    const approve = (actor, id) =>
      json(staff(actor, `select api.review_frontend_staff_role('${id}','approve',1,null);`));
    const roleOf = (who) =>
      q(
        `select coalesce((select role from private.staff_roles where user_id='${who.id}' and revoked_at is null),'member');`
      );

    await check("171: an admin lowered by approval is not removed at once for 7 days", () => {
      const b = world.staffUser("gov-admin-b", "admin");
      world.review(b, admin, "gov-admin-b");
      // 173: b holds a house slot (written directly, as the grant command writes it).
      const house = json(`begin; set local session_replication_role=replica;
      with e as (insert into private.entitlements(owner_id,source,granted_by,slot_capacity,activations_per_period,
          max_photos,max_videos,starts_at,ends_at)
        values('${b.id}','staff_grant','${admin.id}',1,4,10,1,now(),now()+interval '30 days') returning id),
      h as (insert into private.house_slot_events(entitlement_id,action,ends_at,approved_by,reason)
        select id,'granted',now()+interval '30 days','${admin2.id}','Fixture house slot' from e returning entitlement_id)
      select to_jsonb(entitlement_id) from h; commit;`);
      const lower = propose(admin, b, "governor");
      assert.equal(lower.status, "proposed");
      // 173: a governor cannot review an admin's lowering.
      const governor = world.staffUser("gov-governor", "governor");
      world.review(governor, admin, "gov-governor");
      fails(
        staff(governor, `select api.review_frontend_staff_role('${lower.id}','approve',1,null);`),
        "42501"
      );
      assert.equal(roleOf(b), "admin");
      assert.equal(approve(admin2, lower.id).status, "applied");
      assert.equal(roleOf(b), "governor");
      // 173: the approved lowering ends the house slot.
      assert.equal(
        q(`select status||'|'||revoked_reason from private.entitlements where id='${house}';`),
        "revoked|house_slot_ended"
      );
      const removal = propose(admin, b, "member");
      assert.equal(removal.status, "proposed", "a second admin decides");
      assert.equal(roleOf(b), "governor");
      assert.equal(approve(admin3, removal.id).status, "applied");
      assert.equal(roleOf(b), "member");
      // After 7 days a governor is lowered at once again.
      const g = world.staffUser("gov-old-admin", "governor");
      replica(`insert into private.frontend_staff_role_changes(target_id,from_role,to_role,proposer_id,reviewer_id,reason,status,created_at,expires_at,decided_at)
      values('${g.id}','admin','governor','${admin.id}','${admin2.id}','Earlier lowering',
        'applied',now()-interval '9 days',now()-interval '2 days',now()-interval '8 days');`);
      assert.equal(propose(admin, g, "member").status, "applied");
    });

    await check(
      "173: after a proposal expires, a fresh one for the same person is accepted",
      () => {
        const x = world.staffUser("gov-expiry-admin", "admin");
        const lower = propose(admin, x, "member");
        assert.equal(lower.status, "proposed");
        fails(proposeSql(admin3, x, "governor"), "PT409", /already pending/);
        replica(`update private.frontend_staff_role_changes
      set created_at=now()-interval '8 days',expires_at=now()-interval '1 day' where id='${lower.id}';`);
        const fresh = propose(admin3, x, "governor");
        assert.equal(fresh.status, "proposed");
        assert.notEqual(fresh.id, lower.id);
        assert.equal(roleOf(x), "admin");
      }
    );

    await check(
      "172: a proposal whose proposer lost authority is withdrawn by the next one",
      () => {
        const t = world.user("gov-target");
        const proposer = world.staffUser("gov-proposer", "admin");
        world.review(proposer, admin, "gov-proposer");
        const old = propose(proposer, t, "moderator");
        assert.equal(old.status, "proposed");
        // Still an admin: a new proposal is refused, as before.
        fails(proposeSql(admin, t, "governor"), "PT409", /already pending/);
        // The proposer can no longer sign in: the next proposal replaces it.
        replica(
          `update auth.users set banned_until=now()+interval '3 days' where id='${proposer.id}';`
        );
        const fresh = propose(admin, t, "governor");
        assert.equal(fresh.status, "proposed");
        assert.deepEqual(
          json(
            `select jsonb_build_array(status,note) from private.frontend_staff_role_changes where id='${old.id}';`
          ),
          ["withdrawn", "Withdrawn: the proposer no longer has the authority"]
        );
      }
    );

    // ------------------------------------------------------------ 190
    await check(
      "190: an identity ban is refused while the same identity holds an admin role",
      () => {
        const banned = world.verified("gov-banned", admin);
        const shared = world.staffUser("gov-shared-admin", "admin");
        world.review(shared, admin2, "gov-shared-admin");
        world.pastIdentity(shared, admin2, banned.fingerprint);
        const fact = q(
          `select id from private.accepted_identity_facts where owner_id='${banned.id}' and revoked_at is null;`
        );
        const proposal = json(
          staff(
            admin2,
            `select api.propose_verified_identity_ban('${banned.id}','${fact}','fraud','${randomUUID()}');`
          )
        );
        const approveSql = staff(admin3, `select api.approve_decision('${proposal.decision_id}');`);
        assert.equal(detail(fails(approveSql, "PT409", /admin role first/)), "subject_is_admin");
        assert.equal(
          q(
            `select count(*) from private.banned_identities where identity_hmac='${banned.fingerprint}';`
          ),
          "0"
        );
        // Once that admin role has ended, the same approval goes through.
        replica(
          `update private.staff_roles set revoked_at=now(),revoked_by='${admin.id}' where user_id='${shared.id}';`
        );
        assert.equal(json(approveSql).status, "approved");
        assert.equal(
          q(
            `select count(*) from private.banned_identities where identity_hmac='${banned.fingerprint}';`
          ),
          "1"
        );
      }
    );

    await check("break: the service-only close command never closes an admin", () => {
      const err = fails(service(`select api.close_account_evidence('${admin.id}');`), "PT409");
      assert.equal(detail(err), "staff_account");
      assert.ok(!exists("account_closures", `user_id='${admin.id}'`));
    });

    // ------------------------------------------------------------ 204
    await check("204: a release reason with no visible text is refused", () => {
      const releaseSql = (reason) =>
        staff(
          admin,
          `select api.propose_phone_number_release('+27820000001',${sqlValue(reason)});`
        );
      for (const blank of [" ".repeat(12), `${"​".repeat(12)}abc`, `${" 　".repeat(6)}`]) {
        fails(releaseSql(blank), "22023", /check the request text/);
      }
      // Ten visible characters pass the text check (the number is not blocked).
      assert.equal(detail(fails(releaseSql("Reissued by network"), "PT404")), "phone_not_blocked");
    });

    // ------------------------------------------------------------ 207
    await check(
      "207: own-ban conflict; members told nothing; lift through the command; re-ban",
      () => {
        const person = world.verified("gov-release-person", admin);
        const [held, spare] = ["+27740000011", "+27740000012"];
        replica(`insert into private.verification_phone_proofs(owner_id,challenge_id,phone,verified_at,contact_changed_at,revoked_at)
        select '${person.id}',gen_random_uuid(),n,now()-interval '60 days',now()-interval '60 days',now()-interval '20 days'
        from unnest(array['${held}','${spare}']) n;`);
        const isBanned = (phone) => q(`select internal.phone_number_banned('${phone}');`) === "t";
        const banPerson = () => {
          const fact = q(
            `select id from private.accepted_identity_facts where owner_id='${person.id}' and revoked_at is null;`
          );
          const proposal = json(
            staff(
              admin2,
              `select api.propose_verified_identity_ban('${person.id}','${fact}','fraud','${randomUUID()}');`
            )
          );
          assert.equal(
            json(staff(admin3, `select api.approve_decision('${proposal.decision_id}');`)).status,
            "approved"
          );
        };
        banPerson();
        assert.ok(isBanned(held) && isBanned(spare));
        // A governor whose own earlier identity is the banned one cannot ask.
        const governor = world.staffUser("gov-release-governor", "governor");
        world.review(governor, admin, "gov-release-governor");
        world.pastIdentity(governor, admin, person.fingerprint);
        const releaseSql = (who, phone) =>
          staff(
            who,
            `select api.propose_phone_number_release('${phone}',${sqlValue("The network re-issued this number")});`
          );
        assert.equal(detail(fails(releaseSql(governor, held), "42501")), "phone_release_conflict");
        // Released by two other staff members: nobody is told.
        const told = () =>
          q(`select (select count(*) from private.outbox_events where owner_id='${person.id}')
          +(select count(*) from private.notifications where account_id='${person.id}');`);
        const before = told();
        assert.equal(json(releaseSql(admin, held)).status, "proposed");
        const asked = q(
          `select max(release_proposed_at)::text from private.banned_phone_numbers where phone='${held}';`
        );
        assert.equal(
          json(staff(admin2, `select api.review_phone_number_release('${held}','${asked}',true);`))
            .status,
          "released"
        );
        assert.ok(!isBanned(held) && isBanned(spare));
        assert.equal(told(), before);
        // The ban lifted through the staff command: every number and mark goes.
        const restriction = json(`select jsonb_build_object('id',id,'version',version)
        from private.frontend_account_restrictions where account_id='${person.id}' and kind='ban' and lifted_at is null;`);
        assert.equal(
          json(
            staff(
              admin,
              `select api.lift_frontend_account_restriction('${restriction.id}',${restriction.version},'Ban lifted after the appeal was upheld');`
            )
          ).status,
          "lifted"
        );
        assert.ok(!isBanned(held) && !isBanned(spare));
        assert.equal(
          q(
            `select count(*) from private.banned_phone_numbers where phone in('${held}','${spare}');`
          ),
          "0"
        );
        // A new ban blocks both numbers again: the earlier release is not kept
        // (finding 201).
        banPerson();
        assert.ok(isBanned(held) && isBanned(spare));
      }
    );

    // ------------------------------------------------------------ 218
    const warning = (who, label) => {
      const report = randomUUID();
      const receipt = randomUUID();
      replica(`insert into private.reports(id,subject_account_id,category,description,reporter_ip_hmac,status,resolved_by,resolution_note,resolved_at,created_at)
        values('${report}','${who.id}','scam','A synthetic report ${label}.','${"w".repeat(43)}','resolved',
          '${admin.id}','Warned the member.',now()-interval '2 years 1 day',now()-interval '2 years 2 days');
      insert into private.frontend_report_action_receipts(id,report_id,expected_revision,claim_generation,claim_nonce_digest,actor_id,action,reason,emergency,status,acknowledged_until,created_at)
        values('${receipt}','${report}',1,1,'${"a".repeat(64)}','${admin.id}','warn','Please describe the item honestly.',false,'applied',now()-interval '2 years 1 day',now()-interval '2 years 1 day');
      insert into private.frontend_account_warnings(receipt_id,account_id) values('${receipt}','${who.id}');`);
      return { report, receipt };
    };
    const appealSql = (who, action) =>
      member(
        who,
        `select api.submit_my_frontend_appeal('${action}','I did not break the rules in this post.');`
      );

    await check(
      "218: an appeal being sent holds its warning through the daily clean-up",
      async () => {
        const who = world.user("gov-appeal-held");
        const w = warning(who, "held");
        const holder = session(
          `begin;\n${appealSql(who, w.receipt)}\nselect pg_sleep(3);\ncommit;`
        );
        await pause(1200);
        q("select internal.retention_staff_records(50);");
        const held = await holder;
        assert.equal(held.status, 0, held.stderr);
        assert.ok(exists("reports", `id='${w.report}'`), "skipped while the appeal held it");
        assert.ok(exists("frontend_appeals", `action_id='${w.receipt}' and status='submitted'`));
      }
    );

    await check(
      "218: an appeal sent while the clean-up deletes its warning is refused",
      async () => {
        const who = world.user("gov-appeal-late");
        const w = warning(who, "late");
        const cleaner = session(`begin;
      delete from private.reports where id in(select id from private.reports where id='${w.report}' for update skip locked);
      select pg_sleep(3); commit;`);
        await pause(1200);
        const late = await session(appealSql(who, w.receipt));
        assert.equal((await cleaner).status, 0);
        assert.notEqual(late.status, 0);
        assert.match(late.stderr, /decision cannot be appealed/);
        assert.ok(!exists("frontend_appeals", `action_id='${w.receipt}'`), "no stuck appeal");
      }
    );

    // ------------------------------------------------------------ 219
    await check("219: no invoice email to an account that is suspended or closed", () => {
      const issue = (who) =>
        json(
          staff(
            admin,
            `select api.issue_staff_invoice(${sqlValue(who.email)},30,1,7,'Invoice asked for by email','${randomUUID()}');`
          )
        ).invoice_id;
      const prepare = (invoice, hash) =>
        json(service(`select api.prepare_invoice_email('${invoice}','${hash}');`));
      const linkOf = (invoice) =>
        q(`select pay_link_hash from private.customer_invoices where id='${invoice}';`);
      const open = world.verified("gov-invoice-open", admin);
      const suspended = world.verified("gov-invoice-suspended", admin);
      const closed = world.verified("gov-invoice-closed", admin);
      const [a, b, c] = [open, suspended, closed].map(issue);
      assert.equal(prepare(a, "a".repeat(64)).status, "issued");
      assert.equal(linkOf(a), "a".repeat(64));
      replica(
        `update auth.users set banned_until=now()+interval '3 days' where id='${suspended.id}';`
      );
      close(closed, "1 minute");
      for (const invoice of [b, c]) {
        const before = linkOf(invoice);
        assert.equal(prepare(invoice, "b".repeat(64)).status, "void");
        assert.equal(linkOf(invoice), before, "the payment link is not replaced");
        assert.equal(
          q(`select status from private.customer_invoices where id='${invoice}';`),
          "issued"
        );
      }
    });

    // ------------------------------------------------------------ 182
    await check("182: setting or changing the place moves the profile revision on", () => {
      const who = world.user("gov-place");
      const [p1, p2] = json(`select jsonb_agg(jsonb_build_array(province_id,id) order by id) from
      (select province_id,id from private.cities where province_id='gp' order by id limit 2) c;`);
      const revision = () =>
        Number(q(`select revision from private.profiles where account_id='${who.id}';`));
      const r0 = revision();
      json(member(who, `select api.confirm_verification_locality('${p1[0]}','${p1[1]}');`));
      assert.equal(revision(), r0 + 1, "first place");
      json(member(who, `select api.confirm_verification_locality('${p1[0]}','${p1[1]}');`));
      assert.equal(revision(), r0 + 1, "the same place changes nothing");
      json(member(who, `select api.confirm_verification_locality('${p2[0]}','${p2[1]}');`));
      assert.equal(revision(), r0 + 2, "a change");
      // My profile's save still moves it on once for a place-only change.
      const other = world.user("gov-place-profile");
      const profile = json(
        `select to_jsonb(p) from private.profiles p where account_id='${other.id}';`
      );
      const saved = json(
        member(
          other,
          `select api.save_my_frontend_profile(${profile.revision},${sqlValue(profile.display_name)},${sqlValue(profile.bio)},'${p1[0]}','${p1[1]}');`
        )
      );
      assert.equal(saved.revision, profile.revision + 1, JSON.stringify(saved));
    });

    // ------------------------------------------------------------ 209
    await check(
      "209: two requests at once are emailed once; an account closure is one of the day's requests",
      async () => {
        const requestSql = (who, text) =>
          service(`select api.record_frontend_privacy_request('${who.id}','${who.session}','access',
          'Thandi Member',null,${sqlValue(text)});`);
        const emailed = (id) =>
          Number(
            q(
              `select count(*) from private.outbox_events where kind='staff_privacy_request' and subject_id='${id}';`
            )
          );
        const emailedRequests = (who) =>
          Number(
            q(`select count(distinct o.subject_id) from private.outbox_events o
            join private.privacy_requests p on p.id=o.subject_id
            where o.kind='staff_privacy_request' and p.subject_user_id='${who.id}';`)
          );
        // Two requests of one member at the same moment: staff are emailed about one.
        const racer = world.user("gov-dsar-race");
        const results = await Promise.all([
          session(requestSql(racer, "Race request number one")),
          session(requestSql(racer, "Race request number two")),
        ]);
        assert.deepEqual(
          results.map((r) => r.status),
          [0, 0],
          JSON.stringify(results)
        );
        assert.equal(emailedRequests(racer), 1);
        // Closing the account after a request that day: the closure is not emailed.
        const closeSql = (who) =>
          kit.as(
            {
              ...kit.claims(who),
              amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 60 }],
            },
            "select api.close_my_account();"
          );
        const closer = world.user("gov-dsar-close");
        const first = json(requestSql(closer, "A request before closing")).id;
        assert.ok(emailed(first) > 0);
        const closed = json(closeSql(closer));
        assert.equal(emailed(closed.request_id), 0);
        // A closure with no earlier request that day is emailed.
        const only = world.user("gov-dsar-close-only");
        assert.ok(emailed(json(closeSql(only)).request_id) > 0);
      }
    );

    // -------------------------------------------------------- 178, 222
    const retention = () => json("select internal.retention_verification(50);");
    await check("178: a closed account's place waits while a fraud hold is open", async () => {
      const who = world.verified("gov-held", admin);
      // 183: a place change on record goes with the place.
      const kzn = q("select id from private.cities where province_id='kzn' order by id limit 1;");
      json(member(who, `select api.confirm_verification_locality('kzn','${kzn}');`));
      assert.ok(exists("verification_locality_changes", `owner_id='${who.id}'`));
      close(who);
      const caseId = randomUUID();
      replica(`insert into private.evidence_cases(id,subject_id,kind,status,version) values('${caseId}','${who.id}','restriction','open',1);
      insert into private.evidence_fraud_holds(case_id,reason,placed_by) values('${caseId}','Synthetic fraud hold','${admin.id}');`);
      retention();
      assert.ok(exists("verification_localities", `owner_id='${who.id}'`), "kept under the hold");
      replica(`update private.evidence_fraud_holds set closed_at=now(),closed_by='${admin.id}',close_reason='Checked'
      where case_id='${caseId}';`);
      // Another transaction holds the account: skipped, then deleted.
      const holder =
        session(`begin; select pg_advisory_xact_lock(hashtextextended('${who.id}',2408));
      select pg_sleep(3); commit;`);
      await pause(1200);
      retention();
      assert.ok(exists("verification_localities", `owner_id='${who.id}'`), "skipped while held");
      assert.equal((await holder).status, 0);
      retention();
      assert.ok(!exists("verification_localities", `owner_id='${who.id}'`));
      assert.ok(!exists("verification_locality_changes", `owner_id='${who.id}'`));
    });

    await check("183: two place changes at once: one is recorded, the other refused", async () => {
      const who = world.verified("gov-place-race", admin);
      const [a, b] =
        json(`select jsonb_agg(jsonb_build_array(province_id,id) order by province_id) from
      (select distinct on (province_id) province_id,id from private.cities
        where province_id in('kzn','wc') order by province_id,id) c;`);
      const results = await Promise.all(
        [a, b].map(([province, city]) =>
          session(member(who, `select api.confirm_verification_locality('${province}','${city}');`))
        )
      );
      assert.equal(results.filter((r) => r.status === 0).length, 1, JSON.stringify(results));
      assert.match(results.find((r) => r.status !== 0).stderr, /PT409/);
      assert.equal(
        q(`select count(*) from private.verification_locality_changes where owner_id='${who.id}';`),
        "1"
      );
    });

    await check(
      "222: a closed account's undecided business checks are withdrawn and cleared",
      () => {
        const who = world.user("gov-business");
        const area = q(
          `select area from private.post_category_contracts where kind='business' order by area limit 1;`
        );
        const business = world.post(who, "business", area);
        const cipc = randomUUID();
        const seen = randomUUID();
        replica(`insert into private.evidence_cases(id,subject_id,kind,status,version) values
        ('${cipc}','${who.id}','business','open',1),('${seen}','${who.id}','business','open',1);
      insert into private.frontend_business_checks(id,business_id,owner_id,kind,status) values
        ('${cipc}','${business}','${who.id}','cipc','info_requested');
      insert into private.frontend_business_checks(id,business_id,owner_id,kind,status,seen_method,visit_address,available_slots,screenshots_consent_at)
        values('${seen}','${business}','${who.id}','seen','pending','visit','12 Fixture Street, Empangeni',array['weekday_morning'],now());
      insert into private.frontend_business_check_messages(check_id,author_role,body) values('${cipc}','staff','Please send the CIPC document.');`);
        // Not yet 30 days after closure: untouched.
        close(who, "10 days");
        retention();
        assert.equal(
          q(`select status from private.frontend_business_checks where id='${seen}';`),
          "pending"
        );
        replica(`update private.account_closures set closed_at=now()-interval '31 days',
      evidence_delete_after=now()-interval '31 days'+interval '90 days' where user_id='${who.id}';`);
        retention();
        assert.deepEqual(
          json(`select jsonb_agg(jsonb_build_array(x.kind,x.status,x.decided_at is not null,x.visit_address,c.status) order by x.kind)
        from private.frontend_business_checks x join private.evidence_cases c on c.id=x.id where x.owner_id='${who.id}';`),
          [
            ["cipc", "withdrawn", true, null, "closed"],
            ["seen", "withdrawn", true, null, "closed"],
          ]
        );
        assert.ok(!exists("frontend_business_check_messages", `check_id='${cipc}'`));
      }
    );
  }
);
