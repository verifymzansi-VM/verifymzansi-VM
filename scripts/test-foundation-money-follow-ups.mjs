#!/usr/bin/env node
// Behaviour checks for 20261206090100_money_lost_days_packages_follow_ups.sql
// (launch checklist item 56, package DB-1): lost days, one remedy per failure,
// whole-amount refunds after a part refund, the Ozow refund call's HTTP
// status, term-ending notices, package renewal, the staff Packages list and
// removing a package team member.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks (members and
// staff written directly as the database owner; staff with a verified
// authenticator app and an AAL2 session). Members pay through the production
// slot and package checkouts and a synthetic Ozow notice. A drifted body is
// refused, the update applies and applies again unchanged; then each
// follow-up, including the races: a busy grant answers at once instead of
// waiting (no deadlock), one request id sent for two members at once adds days
// once, and the staff rules are checked again after a lock wait.
//
//   node scripts/test-foundation-money-follow-ups.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Nothing
// contacts Ozow, a bank or an email provider.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { completeSlotOrder } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  buyPackage,
  ozowSettle,
  P180,
  P30,
  psqlSessions,
  runTwoAdminUpdateCheck,
  sqlValue,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261206090100_money_lost_days_packages_follow_ups.sql";
const FAILURE = "our_failure_after_fix_offered";
const REASON = "Platform down for three days";
/** The 30-day Multi-listing package term (20261114154823_slot_packages.sql). */
const K30 = { cents: 10000 };

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "money56", title: "Money follow-ups", companions: false },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { step, q, json, fails, member, staff, service, run } = kit;
    const { session, sessionAfter } = psqlSessions(database);
    q(`create function vmtest.terms(p_owner uuid) returns void language sql as $$
      insert into private.posting_terms_acceptances(owner_id,version,document_hash)
        select p_owner,v.version,v.document_hash from private.posting_terms_current c
          join private.posting_terms_versions v using(version) where c.singleton
      on conflict do nothing $$;
    create function vmtest.travel(p_owner uuid,p_by interval) returns void language plpgsql as $$
    begin
      perform set_config('session_replication_role','replica',true);
      update private.entitlements set starts_at=starts_at-p_by,ends_at=ends_at-p_by where owner_id=p_owner;
      update private.payments set created_at=created_at-p_by,completed_at=completed_at-p_by,
        status_changed_at=status_changed_at-p_by where owner_id=p_owner and status<>'pending';
      perform set_config('session_replication_role','origin',true);
    end$$;`);
    const replica = (sql) =>
      q(`set session_replication_role=replica;\n${sql}\nset session_replication_role=origin;`);
    const buyer = (label) => {
      const person = world.verified(label, admin2);
      q(`select vmtest.terms('${person.id}');`);
      return person;
    };
    const order = (owner, plan = P180, slots = 1) =>
      completeSlotOrder({ q, json, member, service }, owner, plan, slots, randomUUID()).id;
    const lineOf = (paymentId, n = 1) =>
      q(
        `select id from private.payment_lines where payment_id='${paymentId}' and line_number=${n};`
      );
    const grantOf = (paymentId) =>
      q(
        `select id from private.entitlements where payment_id='${paymentId}' order by created_at,id limit 1;`
      );
    const addSql = (who, email, days, { id = randomUUID(), expected = null } = {}) =>
      staff(
        who,
        `select api.add_lost_days(${sqlValue(email)},${days},${sqlValue(REASON)},'${id}'${
          expected ? `,array[${expected.map((x) => `'${x}'`).join(",")}]::uuid[]` : ""
        });`
      );
    const preview = (email) =>
      json(staff(admin, `select api.get_lost_days_preview(${sqlValue(email)});`)).items;
    let refNo = 0;
    const partRefundSql = (paymentId, { line = null, amount = 1000, who = admin } = {}) =>
      staff(
        who,
        `select api.record_staff_refund('${paymentId}'::uuid,${sqlValue(line)}::uuid,'reference',${
          amount ?? "null"
        }::bigint,'${FAILURE}','Days we failed to provide','OZ-money-${String(++refNo).padStart(4, "0")}',null::jsonb,null,'${randomUUID()}'::uuid);`
      );
    const detail = (stderr) => /DETAIL:\s+(\S+)/.exec(stderr)?.[1];

    // ------------------------------------------------------------ apply
    await check("a drifted body is refused; the update applies, and again unchanged", () => {
      const drift = (from, to) =>
        q(`do $d$ declare d text:=pg_get_functiondef('internal.enquiry_guard()'::regprocedure);
        begin execute replace(d,'${from}','${to}'); end $d$;`);
      drift("AS $function$", "AS $function$ ");
      const refused = run(step.sql);
      assert.notEqual(refused.status, 0);
      assert.match(refused.stderr, /55000/);
      assert.match(refused.stderr, /internal\.enquiry_guard\(\) is not the reviewed body/);
      assert.equal(
        q(
          `select to_regprocedure('internal.add_lost_days(text,integer,text,uuid,uuid[])') is null;`
        ),
        "t"
      );
      drift("AS $function$ ", "AS $function$");
      applySteps(database, [step]);
      applySteps(database, [step]);
      assert.equal(
        q(`select to_regprocedure('api.add_lost_days(text,integer,text,uuid)') is null;`),
        "t"
      );
      assert.equal(
        q(`select has_function_privilege('authenticated','api.add_lost_days(text,integer,text,uuid,uuid[])','execute')
          and not has_function_privilege('anon','api.add_lost_days(text,integer,text,uuid,uuid[])','execute');`),
        "t"
      );
    });

    // ------------------------------------------------------- lost days
    const nandi = buyer("money-nandi");
    const nandiPayment = order(nandi, P180, 1);

    await check("88: the previewed ids must match; four arguments still work", () => {
      const items = preview(nandi.email);
      assert.equal(items.length, 1);
      const stale = fails(addSql(admin, nandi.email, 2, { expected: [randomUUID()] }), "PT409");
      assert.equal(detail(stale), "lost_days_changed");
      const added = json(addSql(admin, nandi.email, 2, { expected: [items[0].id] }));
      assert.equal(added.items.length, 1);
      assert.equal(json(addSql(admin, nandi.email, 1)).days, 1);
    });

    await check("94: never for a member the staff member referred as a partner", () => {
      const zola = buyer("money-zola");
      order(zola, P30, 1);
      // (A partner record names the staff member; the rule does not need it active.)
      replica(`insert into private.partners(id,account_id,code,created_by)
        values('${randomUUID()}','${admin.id}','MONEYREF1','${admin2.id}');
      insert into private.account_acquisitions(account_id,source,partner_id)
        select '${zola.id}','partner',id from private.partners where code='MONEYREF1';`);
      assert.equal(detail(fails(addSql(admin, zola.email, 2), "42501")), "staff_referred_customer");
      assert.equal(json(addSql(admin2, zola.email, 2)).days, 2);
    });

    await check(
      "87: a grant locked elsewhere answers 'busy' at once (no wait, no deadlock)",
      async () => {
        const grant = grantOf(nandiPayment);
        const holder = session(
          `begin; select 1 from private.entitlements where id='${grant}' for update; select pg_sleep(4); commit;`
        );
        const t0 = Date.now();
        const attempt = await sessionAfter(800, addSql(admin, nandi.email, 1));
        const waited = Date.now() - t0 - 800;
        assert.notEqual(attempt.status, 0);
        assert.equal(detail(attempt.stderr), "lost_days_busy");
        assert.ok(waited < 2500, `answered after ${waited} ms`);
        assert.equal((await holder).status, 0);
      }
    );

    await check("93: one request id sent for two members at once adds days once", async () => {
      const a = buyer("money-race-a");
      const b = buyer("money-race-b");
      order(a, P30, 1);
      order(b, P30, 1);
      const id = randomUUID();
      const [ra, rb] = await Promise.all([
        session(addSql(admin, a.email, 3, { id })),
        session(addSql(admin, b.email, 3, { id })),
      ]);
      const results = [ra, rb];
      assert.equal(results.filter((r) => r.status === 0).length, 1, JSON.stringify(results));
      assert.equal(detail(results.find((r) => r.status !== 0).stderr), "lost_days_request_reused");
      assert.equal(
        q(`select count(distinct e.owner_id) from private.lost_day_additions r
          join private.entitlements e on e.id=r.entitlement_id where r.request_id='${id}';`),
        "1"
      );
    });

    await check("90: the staff rules are checked again after a lock wait", async () => {
      const admin3 = world.staffUser("money56-admin3", "admin");
      world.review(admin3, admin, "money56-admin3");
      const lungi = buyer("money-lungi");
      order(lungi, P30, 1);
      // Another change holds the member's lock while admin3's ID review ends.
      const holder = session(`begin;
      select pg_advisory_xact_lock(hashtextextended('slot-package:${lungi.id}',707));
      set session_replication_role=replica;
      update private.accepted_identity_facts set revoked_at=now() where owner_id='${admin3.id}';
      select pg_sleep(3); commit;`);
      const attempt = await sessionAfter(800, addSql(admin3, lungi.email, 2));
      assert.equal((await holder).status, 0);
      assert.notEqual(attempt.status, 0);
      assert.equal(detail(attempt.stderr), "staff_review_required");
      assert.equal(
        q(`select count(*) from private.lost_day_additions r join private.entitlements e
        on e.id=r.entitlement_id where e.owner_id='${lungi.id}';`),
        "0"
      );
    });

    await check("119: the 30 days are per paid term: a renewal bought later has its own 30", () => {
      const ayanda = buyer("money-per-term");
      const slot = grantOf(order(ayanda, P30, 1));
      // Term A: 25 days added.
      json(addSql(admin, ayanda.email, 25));
      // 50 days later A has 5 days left: the renewal (term B) is bought.
      q(`select vmtest.travel('${ayanda.id}','50 days'::interval);`);
      const renewal = json(
        member(
          ayanda,
          `select api.start_slot_renewal_checkout(array['${slot}']::uuid[],'${P30.id}',${P30.cents},true);`
        )
      );
      assert.equal(ozowSettle(kit, ayanda, renewal.payment_id).outcome, "completed");
      // A has ended; B runs. B takes 10 and then 5 more (35 and 40 days for the
      // member in all, so a total per member would refuse them).
      q(`select vmtest.travel('${ayanda.id}','6 days'::interval);`);
      const items = preview(ayanda.email);
      assert.equal(items.length, 1);
      json(addSql(admin, ayanda.email, 10));
      json(addSql(admin, ayanda.email, 5));
      // B's own 30 is the limit.
      assert.equal(detail(fails(addSql(admin, ayanda.email, 16), "PT409")), "lost_days_limit");
      assert.equal(
        q(`select coalesce(sum(r.days),0) from private.lost_day_additions r
        join private.entitlements e on e.id=r.entitlement_id where e.owner_id='${ayanda.id}' and e.id<>'${slot}';`),
        "15"
      );
    });

    await check("92: a refunded payment's slot and an unpaid checkout never move", () => {
      const lindi = buyer("money-refunded-pending");
      const kept = grantOf(order(lindi, P30, 1));
      const refundedPayment = order(lindi, P30, 1);
      const refunded = grantOf(refundedPayment);
      assert.equal(
        json(
          service(
            `select api.reverse_payment('${refundedPayment}','refunded','Synthetic refund at Ozow');`
          )
        ).status,
        "refunded"
      );
      const unpaid = json(
        member(lindi, `select api.start_slot_checkout('${P30.id}',1,${P30.cents},true);`)
      ).payment_id;
      assert.equal(q(`select status from private.payments where id='${unpaid}';`), "pending");
      assert.deepEqual(
        preview(lindi.email).map((i) => i.id),
        [kept]
      );
      const ends = () =>
        json(
          `select jsonb_object_agg(id,ends_at) from private.entitlements where owner_id='${lindi.id}';`
        );
      const before = ends();
      json(addSql(admin, lindi.email, 3));
      const after = ends();
      for (const id of Object.keys(before))
        assert.equal(
          Number(
            q(
              `select extract(epoch from '${after[id]}'::timestamptz-'${before[id]}'::timestamptz);`
            )
          ),
          id === kept ? 3 * 86400 : 0,
          id === refunded ? "the refunded slot" : id
        );
      assert.equal(
        q(`select count(*) from private.entitlements where payment_id='${unpaid}';`),
        "0"
      );
    });

    // ------------------------------------------- one remedy per failure
    await check("143: money for a running term, then lost days, is refused", () => {
      const sipho = buyer("money-sipho");
      const pay = order(sipho, P180, 1);
      assert.equal(json(partRefundSql(pay)).status, "applied");
      assert.equal(detail(fails(addSql(admin, sipho.email, 2), "PT409")), "remedy_already_given");
    });

    await check(
      "143: lost days, then a keep-running part refund, is refused; ending the slot is not",
      () => {
        const thembi = buyer("money-thembi");
        const pay = order(thembi, P180, 1);
        json(addSql(admin, thembi.email, 3));
        assert.equal(detail(fails(partRefundSql(pay), "PT409")), "remedy_already_given");
        // Everything left ends the paid days: still possible.
        assert.equal(json(partRefundSql(pay, { amount: null })).status, "applied");
      }
    );

    await check(
      "143: on a two-slot payment a payment-level part refund blocks lost days as a line-level one does",
      () => {
        // A part refund of the whole payment (no line) covers both slots.
        const whole = buyer("money-two-slot-payment");
        const wholePay = order(whole, P180, 2);
        assert.equal(json(partRefundSql(wholePay)).status, "applied");
        assert.equal(
          q(
            `select count(*) from private.payment_refund_requests where payment_id='${wholePay}' and payment_line_id is null;`
          ),
          "1"
        );
        assert.equal(detail(fails(addSql(admin, whole.email, 2), "PT409")), "remedy_already_given");
        // The same answer for a part refund of one slot of such a payment.
        const one = buyer("money-two-slot-line");
        const onePay = order(one, P180, 2);
        assert.equal(json(partRefundSql(onePay, { line: lineOf(onePay, 2) })).status, "applied");
        assert.equal(detail(fails(addSql(admin, one.email, 2), "PT409")), "remedy_already_given");
        // Neither member's slots moved.
        assert.equal(
          q(`select count(*) from private.lost_day_additions r join private.entitlements e
          on e.id=r.entitlement_id where e.owner_id in ('${whole.id}','${one.id}');`),
          "0"
        );
      }
    );

    // ------------------------------------------ 195: whole-amount paths
    await check("195: a slot refund after a part refund of that slot is refused", () => {
      const vusi = buyer("money-vusi");
      const pay = order(vusi, P30, 2);
      json(partRefundSql(pay, { line: lineOf(pay, 1) }));
      const slot = (line) =>
        staff(
          admin,
          `select api.record_staff_slot_refund('${line}','refunded','${FAILURE}','Whole slot back','OZ-money-${String(++refNo).padStart(4, "0")}');`
        );
      assert.equal(detail(fails(slot(lineOf(pay, 1)), "PT409")), "refund_more_than_left");
      // The other slot of the payment still refunds in full.
      json(slot(lineOf(pay, 2)));
    });

    await check("195: whole-payment and Ozow refunds after a part refund are refused", () => {
      const ayanda = buyer("money-ayanda");
      const pay = order(ayanda, P30, 1);
      json(partRefundSql(pay));
      assert.equal(
        detail(
          fails(
            staff(
              admin,
              `select api.record_staff_payment_refund('${pay}','refunded','${FAILURE}','Whole payment back','OZ-money-${String(++refNo).padStart(4, "0")}');`
            ),
            "PT409"
          )
        ),
        "refund_more_than_left"
      );
      assert.equal(
        detail(
          fails(
            staff(
              admin,
              `select api.record_staff_dashboard_refund('${pay}',null,'${FAILURE}','Refunded in Ozow','${randomUUID()}',null);`
            ),
            "PT409"
          )
        ),
        "refund_more_than_left"
      );
      assert.equal(
        detail(
          fails(
            staff(
              admin,
              `select api.request_staff_ozow_refund('${pay}',null,'${FAILURE}','Through Ozow');`
            ),
            "PT409"
          )
        ),
        "refund_more_than_left"
      );
    });

    // ------------------------------------------------ 321: HTTP status
    await check("321: a refused Ozow refund call keeps its HTTP status", () => {
      const lerato = buyer("money-lerato");
      const pay = order(lerato, P30, 1);
      const request = json(
        staff(
          admin,
          `select api.request_staff_ozow_refund('${pay}',null,'${FAILURE}','Through Ozow');`
        )
      );
      assert.equal(request.status, "approved");
      json(service(`select api.claim_ozow_refund_send('${request.request_id}');`));
      const sent = json(
        service(
          `select api.record_ozow_refund_send('${request.request_id}','{"outcome":"refused","failure_reason":"ozow_auth","http_status":401}'::jsonb);`
        )
      );
      assert.equal(sent.outcome, "failed");
      assert.equal(
        q(
          `select status||':'||send_http_status from private.payment_refund_requests where id='${request.request_id}';`
        ),
        "failed:401"
      );
      fails(
        `update private.payment_refund_requests set send_http_status=99 where id='${request.request_id}';`,
        "23514"
      );
    });

    // -------------------------------------------- 91: term-ending notice
    await check("91: lost days after the notice give one more notice; added slots get none", () => {
      const notices = (grant) =>
        json(`select coalesce(jsonb_agg(dedupe_key order by created_at),'[]') from private.outbox_events
          where kind='term_ending_notice' and subject_id='${grant}';`);
      const queue = () => q(service(`select internal.queue_term_ending_notices(50);`));
      const kagiso = buyer("money-kagiso");
      const grant = grantOf(order(kagiso, P180, 1));
      q(`select vmtest.travel('${kagiso.id}','110 days'::interval);`);
      queue();
      queue();
      assert.deepEqual(notices(grant), [`term_ending_notice:${grant}`]);
      json(addSql(admin, kagiso.email, 5));
      queue();
      queue();
      const keys = notices(grant);
      assert.equal(keys.length, 2);
      const ends = q(
        `select floor(extract(epoch from ends_at))::bigint from private.entitlements where id='${grant}';`
      );
      assert.equal(keys[1], `term_ending_notice:${grant}:${ends}`);
      // Slots added to a package end with it: no notice of their own.
      const added = buyer("money-added");
      const addedPay = order(added, P180, 1);
      const addedGrant = grantOf(addedPay);
      replica(`update private.payments set snapshot=jsonb_set(snapshot,'{category}','"slot_package_add"')
      where id='${addedPay}';`);
      q(`select vmtest.travel('${added.id}','110 days'::interval);`);
      queue();
      assert.deepEqual(notices(addedGrant), []);
    });

    // ---------------------------------------------- packages: 290 to 292
    q(
      `update private.slot_package_sales set on_sale=true,changed_at=now(),reason='Fixture: switched for the checks';`
    );
    const owner = buyer("money-pkg-owner");
    buyPackage(kit, owner, 5);
    const pkg = q(`select id from private.slot_packages where owner_id='${owner.id}';`);
    const pkgGrant = q(
      `select id from private.entitlements where package_id='${pkg}' order by id limit 1;`
    );

    await check("290: a renewal never answers with another package order open at Ozow", () => {
      q(`select vmtest.travel('${owner.id}','20 days'::interval);`);
      const open =
        q(`insert into private.payments(owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,checkout_url)
        select owner_id,product_kind,plan_version_id,amount_cents,currency,
          jsonb_set(jsonb_set(snapshot,'{category}','"slot_package_add"'),'{package_id}',to_jsonb('${pkg}'::text)),
          'https://one.ozow.com/checkout/money-add'
        from private.payments where owner_id='${owner.id}' and status='complete' limit 1 returning id;`);
      const renew = () =>
        member(
          owner,
          `select api.start_package_renewal_checkout('${pkg}',5,'{}'::uuid[],${K30.cents * 5},true);`
        );
      assert.equal(detail(fails(renew(), "PT409")), "package_order_open");
      q(
        `update private.payments set status='cancelled',status_changed_at=clock_timestamp() where id='${open}';`
      );
      const renewal = json(renew());
      assert.equal(renewal.reused, false);
      // The renewal itself, open at Ozow, is answered again.
      q(
        `update private.payments set checkout_url='https://one.ozow.com/checkout/money-renewal' where id='${renewal.payment_id}';`
      );
      assert.equal(json(renew()).payment_id, renewal.payment_id);
    });

    await check("292: removing a team member moves their enquiries with the moved post", () => {
      const tumi = buyer("money-pkg-member");
      const post = world.post(tumi, "listing", "market");
      const at = "2026-12-01 10:00:00+00";
      replica(`insert into private.entitlement_members(entitlement_id,member_id,added_by)
        select id,'${tumi.id}','${owner.id}' from private.entitlements where package_id='${pkg}';
      insert into private.post_activations(post_id,entitlement_id,owner_id) values('${post}','${pkgGrant}','${tumi.id}');
      insert into private.enquiries(request_id,post_id,owner_id,buyer_email,email_confirmed,message,created_at,retain_until)
        values(gen_random_uuid(),'${post}','${tumi.id}','buyer@example.invalid',true,'Is this still available please?','${at}','${at}'::timestamptz+interval '1 year');
      insert into private.enquiries(request_id,post_id,owner_id,sender_account_id,buyer_email,email_confirmed,message,created_at,retain_until)
        values(gen_random_uuid(),'${post}','${tumi.id}','${owner.id}','owner@example.invalid',true,'A note from the package owner.','${at}','${at}'::timestamptz+interval '1 year');`);
      // Nobody else may move an enquiry.
      fails(
        `update private.enquiries set owner_id='${owner.id}' where post_id='${post}' and sender_account_id is null;`,
        "23514"
      );
      const removed = json(
        member(
          owner,
          `select api.manage_plan_member('${pkgGrant}','remove',${sqlValue(tumi.email)});`
        )
      );
      assert.equal(removed.posts_moved, 1);
      assert.equal(
        q(`select string_agg((sender_account_id is null)::text||':'||(owner_id='${owner.id}')::text,',' order by sender_account_id nulls first)
          from private.enquiries where post_id='${post}';`),
        "true:true,false:false"
      );
    });

    // LIM-F-get_staff_packages: 200 packages, those with a problem first.
    await check("291: a package with a problem is listed even when 200 newer ones exist", () => {
      const filler = world.user("money-pkg-filler");
      const old = randomUUID();
      replica(`insert into private.slot_packages(id,owner_id,term_days,slot_count,created_at)
        values('${old}','${filler.id}',30,5,now()-interval '1 year');
      insert into private.slot_package_move_failures(package_id,direction,first_failed_at,last_failed_at,reason)
        values('${old}','into_package',now(),now(),'busy');
      insert into private.slot_packages(owner_id,term_days,slot_count)
        select '${filler.id}',30,5 from generate_series(1,200);`);
      const items = json(staff(admin, "select api.get_staff_packages();")).items;
      assert.equal(items.length, 200);
      assert.equal(items[0].id, old);
      assert.deepEqual(items[0].problems, ["post_move_failing"]);
    });
    q(
      `update private.slot_package_sales set on_sale=false,changed_at=now(),reason='Fixture: switched back after the checks';`
    );
  }
);
