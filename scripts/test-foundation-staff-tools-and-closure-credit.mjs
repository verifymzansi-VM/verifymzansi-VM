#!/usr/bin/env node
// Behaviour checks for 20261130230100_staff_tools_and_closure_credit.sql
// (plan B3, launch checklist items 85 and 14, with the owner's cuts of
// 1 December 2026).
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. Before the update
// the identity checker cannot also order the erasure. It checks the read-only
// preflight, a drifted body and a premature rollback, applies the update and
// proves apply -> rollback -> apply, then checks: the four new commands are
// for signed-in staff only; one staff member with a fresh authenticator code
// verifies, approves and orders an erasure (a stale code, a moderator and the
// account itself are refused) and one erasure_ordered notice is queued, also
// after a repeat; closing an account voids its issued invoices with the system
// reason, keeps one with a bank transfer waiting and leaves a paid one; the
// credit hold (LIM-F-za_notice_end: 20 business days of notice) holds a paid
// slot running past the notice end until a decision, not one ending before
// it; record_account_closure_credit refuses another account's refund, a refund
// from before the closure, a short reason, a governor and an erased account,
// and a credited decision with a paid section 14 refund releases the hold; the
// credit read gives the unused days, the R50 fee and the suggested credit; the
// notice counts from when the request was received; a credit below the
// suggested one needs a reason; a slot wholly after the notice is credited in
// full; Reject stops a staff-ordered erasure and the runbook reopens the
// account (an erased account's request is still refused); a
// proof row with a credit decision outlives the 5-year purge and goes at 7;
// find_staff_account (LIM-F-find_staff_account: 3 to 254 characters) finds by
// exact email or account number only, refuses a moderator and records every
// search for the audit log; get_staff_house_slots is for admins only; the
// audit page, staff home and area activity give their new fields.
//
//   node --import tsx scripts/test-foundation-staff-tools-and-closure-credit.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Nothing
// contacts Ozow, a bank or an email provider.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { completeSlotOrder, executeGrants } from "./lib/foundation-sql-checks.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  P180,
  P30,
  runTwoAdminUpdateCheck,
  sqlValue,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261130230100_staff_tools_and_closure_credit.sql";
const REVIEWED = {
  "internal.order_account_erasure(uuid,integer,uuid)": "7737a3b08c8be2a3115385db2dfe416b",
  "internal.close_account_now(uuid,text,uuid)": "5d508e7a4d22edd7c09e8698c42a42be",
  "internal.account_erasure_hold(uuid)": "d84c73cafadff7e431d14f90a8ee4c1b",
  "internal.run_account_erasures(integer)": "a0178c6f0cf9ad67d9772cdba19c26ac",
  "internal.customer_invoice_system_void_guard()": "a1d39d5a6c7b1d3eb7ca85bdf8b9533b",
  "internal.claim_frontend_privacy_notice()": "ab583eeac94d2d46cee6344b5e0d6ef6",
  "internal.get_frontend_area_activity(text,integer)": "9be06bda12fd85ccd23bf0730b8ec66e",
  "internal.get_frontend_staff_audit_page(jsonb)": "29da98feb492aae96c505dce256d40ab",
  "internal.staff_dashboard_overview()": "575b368298007e14e2935224362ac0b8",
  "internal.get_frontend_staff_moderation_queue(text,integer)": "6a2534b1db198b8296c9cf6c1512cdb1",
  "internal.process_frontend_privacy_request(uuid,integer,text,text,uuid,text)":
    "5768350a58e5996003bed441166eb0af",
};
const COMMANDS = [
  "api.get_account_closure_credit(uuid)",
  "api.record_account_closure_credit(uuid,text,uuid,text)",
  "api.find_staff_account(text)",
  "api.get_staff_house_slots()",
];
const STAFF = { anon: false, authenticated: true, service_role: false };
const LABEL = "staff tools";
const NOT_APPLIED =
  /^staff tools: update not applied; closed accounts waiting for erasure: \d+; their unpaid invoices: \d+$/;
const APPLIED =
  /^staff tools: already applied; closed accounts waiting for erasure: \d+; their unpaid invoices: \d+$/;
const CLOSED_VOID = "The account was closed before the invoice was paid";

const SETUP = { update: UPDATE, label: "b3", title: "Staff tools and closure credit" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin, admin2 } = run;
  const { q, json, fails, member, staff, service, count } = kit;
  const bodyMd5 = (signature) => functionBodyMd5(kit, signature);
  const moderator = world.staffUser("b3-moderator", "moderator");
  const governor = world.staffUser("b3-governor", "governor");
  const today = q("select to_char((now() at time zone 'Africa/Johannesburg')::date,'YYYY-MM-DD');");
  const staleMfa = Math.floor(Date.now() / 1000) - 3600;

  const emailOf = (person) => q(`select email from auth.users where id='${person.id}';`);
  const revisionOf = (id) => q(`select revision from private.privacy_requests where id='${id}';`);
  const privacy = (who, id, action) =>
    staff(
      who,
      `select api.process_frontend_privacy_request('${id}',${revisionOf(id)},'${action}');`
    );
  const fulfilSql = (who, id, totpAt) =>
    staff(who, `select api.fulfil_account_deletion('${id}',${revisionOf(id)});`, totpAt);
  /** An emailed deletion request for `person`, recorded by staff. */
  const emailedRequest = (person) =>
    q(`insert into private.privacy_requests(type,requester_email,description,identity_check,
        received_at,due_by,legal_basis) values('deletion','${emailOf(person)}','Please delete my account.','manual',
        now(),now()+interval '30 days','Internal response target for a deletion request.') returning id;`);
  /** Verified, approved and ordered by one staff member. */
  const closeByRequest = (person, who = admin) => {
    const request = emailedRequest(person);
    q(privacy(who, request, "verify_identity"));
    q(privacy(who, request, "approve"));
    json(fulfilSql(who, request));
    return request;
  };
  const hold = (person) =>
    q(`select coalesce(internal.account_erasure_hold('${person.id}'),'none');`);
  const erasureOf = (person) =>
    json(
      `select coalesce((select to_jsonb(e) from private.account_erasures e where e.user_id='${person.id}'),'null');`
    );
  /** Thirty-one days pass for one closed account: its closure, its request
   * and its paid time all move back together. */
  const due = (person) =>
    q(`update private.account_erasures set closed_at=closed_at-interval '31 days',erase_after=erase_after-interval '31 days',
         paid_until=paid_until-interval '31 days' where user_id='${person.id}';
       update private.account_closures set closed_at=closed_at-interval '31 days',
         evidence_delete_after=evidence_delete_after-interval '31 days' where user_id='${person.id}';
       update private.privacy_requests r set received_at=r.received_at-interval '31 days',due_by=r.due_by-interval '31 days'
         from private.account_erasure_requests l where l.request_id=r.id and l.user_id='${person.id}';`);
  const sweep = () => json("select internal.run_account_erasures(50);");
  const buy = (owner, plan = P180) =>
    completeSlotOrder({ q, json, member, service }, owner, plan, 1).id;
  let refNo = 0;
  const s14Sql = (who, paymentId) =>
    staff(
      who,
      `select api.record_staff_refund(${sqlValue(paymentId)}::uuid,null::uuid,'reference',null::bigint,'s14_cancellation','Cancelled under the policy',${sqlValue(`B3-REF-${String(++refNo).padStart(4, "0")}`)},null::jsonb,null,${sqlValue(randomUUID())}::uuid);`
    );
  const refundIdOf = (paymentId) =>
    q(
      `select id from private.payment_refund_requests where payment_id='${paymentId}' order by requested_at desc limit 1;`
    );
  const creditSql = (who, request, decision, refund = null, reason = null) =>
    staff(
      who,
      `select api.record_account_closure_credit('${request}','${decision}',${sqlValue(refund)}::uuid,${sqlValue(reason)});`
    );
  const creditRead = (request) =>
    json(staff(admin, `select api.get_account_closure_credit('${request}');`));

  // ------------------------------------------------------------ before
  await check("before the update: the identity checker cannot order the erasure", () => {
    for (const [signature, md5] of Object.entries(REVIEWED)) assert.equal(bodyMd5(signature), md5);
    const person = world.verified("b3-before", admin2);
    const request = emailedRequest(person);
    q(privacy(admin, request, "verify_identity"));
    q(privacy(admin, request, "approve"));
    assert.match(fails(fulfilSql(admin, request), "42501"), /second_person_required/);
  });
  await checkPreflightBeforeApply(kit, database, check, {
    label: LABEL,
    signatures: Object.keys(REVIEWED),
    notApplied: NOT_APPLIED,
    rows: 2,
  });

  // ------------------------------------------------------------- apply
  await applyAndProveRollback(kit, database, check, {
    label: LABEL,
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  // ------------------------------------------------------------- after
  await check("the four new commands are for signed-in staff only", () => {
    const grants = executeGrants(json, COMMANDS);
    for (const signature of COMMANDS) assert.deepEqual(grants[signature], STAFF, signature);
    const plain = world.user("b3-plain");
    fails(member(plain, "select api.get_staff_house_slots();"), "42501");
    fails(member(plain, `select api.find_staff_account('${emailOf(plain)}');`), "42501");
  });

  await check("one staff member verifies, approves and orders an erasure", () => {
    const person = world.verified("b3-one", admin2);
    const request = emailedRequest(person);
    q(privacy(admin, request, "verify_identity"));
    q(privacy(admin, request, "approve"));
    fails(fulfilSql(admin, request, staleMfa), "42501");
    fails(fulfilSql(moderator, request), "42501");
    fails(
      member(person, `select api.fulfil_account_deletion('${request}',${revisionOf(request)});`),
      "42501"
    );
    assert.equal(count(`private.account_erasures where user_id='${person.id}'`), 0);
    const ordered = json(fulfilSql(admin, request));
    assert.equal(ordered.status, "scheduled");
    const jobs = () =>
      count(`private.privacy_notice_jobs where request_id='${request}' and kind='erasure_ordered'`);
    assert.equal(jobs(), 1);
    assert.equal(json(fulfilSql(admin, request)).status, "scheduled", "a repeat changes nothing");
    assert.equal(jobs(), 1);
    // The notice gives the erasure day.
    const notice = json(service("select api.claim_frontend_privacy_notice();"));
    if (notice?.kind === "erasure_ordered")
      assert.equal(Date.parse(notice.due), Date.parse(erasureOf(person).erase_after));
  });

  await check("closing voids issued invoices, keeps a waiting transfer and a paid one", () => {
    const person = world.verified("b3-invoices", admin2);
    const email = emailOf(person);
    const issue = () =>
      json(
        staff(
          admin,
          `select api.issue_staff_invoice('${email}',30,1,7,'Invoice requested by email','${randomUUID()}');`
        )
      );
    const unpaid = issue();
    const waiting = issue();
    json(
      staff(
        admin,
        `select api.record_staff_invoice_transfer('${waiting.invoice_number}','B3-EFT-1','${today}',true,'EFT cleared; written waiver on file');`
      )
    );
    const paid = issue();
    const transfer = json(
      staff(
        admin,
        `select api.record_staff_invoice_transfer('${paid.invoice_number}','B3-EFT-2','${today}',true,'EFT cleared; written waiver on file');`
      )
    );
    json(staff(admin2, `select api.confirm_staff_invoice_payment('${transfer.transfer_id}');`));
    const request = closeByRequest(person);
    const invoice = (id) =>
      json(
        `select jsonb_build_object('status',status,'reason',void_reason,'by',voided_by) from private.customer_invoices where id='${id}';`
      );
    assert.deepEqual(invoice(unpaid.invoice_id), { status: "void", reason: CLOSED_VOID, by: null });
    assert.equal(invoice(waiting.invoice_id).status, "issued");
    assert.equal(invoice(paid.invoice_id).status, "paid");
    // The erasure then waits for the transfer (the paid invoice's slot may run
    // past the notice, so its credit decision is recorded first).
    json(creditSql(admin, request, "none_due", null, "A company account; no credit is due"));
    due(person);
    sweep();
    assert.equal(erasureOf(person).blocked_reason, "transfer_waiting");
    // The system void of anything else is still refused.
    const other = world.verified("b3-invoices-open", admin2);
    const open = json(
      staff(
        admin,
        `select api.issue_staff_invoice('${emailOf(other)}',30,1,7,'Invoice requested by email','${randomUUID()}');`
      )
    );
    fails(
      `update private.customer_invoices set status='void',voided_at=now(),void_reason='${CLOSED_VOID}' where id='${open.invoice_id}';`,
      "23514"
    );
  });

  await check("LIM-F-za_notice_end: 20 business days of notice, public holidays skipped", () => {
    // From Tuesday 1 December 2026: 16 and 25 December are public holidays.
    assert.equal(q("select internal.za_notice_end('2026-12-01 10:00+02');"), "2026-12-31");
    // From Monday 1 March 2027: 22 March (Human Rights Day observed), Good
    // Friday 26 March and Family Day 29 March.
    assert.equal(q("select internal.za_notice_end('2027-03-01 10:00+02');"), "2027-04-01");
  });

  await check("the credit hold: paid time past the notice end waits for a decision", () => {
    // A 180-day slot bought now runs past the notice end.
    const long = world.verified("b3-credit-long", admin2);
    const longPay = buy(long, P180);
    const longRequest = closeByRequest(long);
    assert.equal(hold(long), "credit_pending");
    // A 30-day slot that ends before the notice end does not hold.
    const short = world.verified("b3-credit-short", admin2);
    const shortPay = buy(short, P30);
    q(`update private.entitlements set starts_at=starts_at-interval '10 days',ends_at=ends_at-interval '10 days'
         where payment_id='${shortPay}';`);
    closeByRequest(short);
    assert.equal(hold(short), "none");

    // The read: unused days after the notice, the daily price, one R50 fee.
    const read = creditRead(longRequest);
    assert.equal(read.closed, true);
    assert.equal(read.credit_required, true);
    assert.equal(read.lines.length, 1);
    const [line] = read.lines;
    assert.equal(line.payment_id, longPay);
    assert.equal(line.fee_cents, 5000);
    assert.ok(line.unused_days > 100 && line.unused_days < 180, JSON.stringify(line));
    assert.equal(line.credit_cents, Math.floor((P180.cents * line.unused_days) / 180));
    assert.equal(read.suggested_cents, Math.max(0, line.credit_cents - 5000));
    assert.equal(read.decision, null);
    fails(staff(governor, `select api.get_account_closure_credit('${longRequest}');`), "42501");
    fails(staff(moderator, `select api.get_account_closure_credit('${longRequest}');`), "42501");

    // Refusals: a short reason, another account's refund, a refund before the
    // closure, a governor (no payments:refund).
    fails(
      creditSql(admin, longRequest, "none_due", null, "abc"),
      "22023",
      /credit_reason_required/
    );
    fails(creditSql(admin, longRequest, "credited"), "22023", /credit_refund_invalid/);
    const stranger = world.verified("b3-credit-stranger", admin2);
    const strangerPay = buy(stranger, P180);
    json(s14Sql(admin, strangerPay));
    fails(
      creditSql(admin, longRequest, "credited", refundIdOf(strangerPay)),
      "22023",
      /credit_refund_invalid/
    );
    const early = world.verified("b3-credit-early", admin2);
    const earlyPay = buy(early, P180);
    json(s14Sql(admin, earlyPay));
    const earlyRequest = closeByRequest(early);
    fails(
      creditSql(admin, earlyRequest, "credited", refundIdOf(earlyPay)),
      "22023",
      /credit_refund_invalid/
    );
    fails(creditSql(governor, longRequest, "none_due", null, "A company account"), "42501");
    assert.equal(hold(long), "credit_pending");

    // A paid section 14 refund recorded after the closure releases the hold.
    const refund = json(s14Sql(admin, longPay));
    assert.equal(refund.status, "applied", JSON.stringify(refund));
    const credited = json(creditSql(admin, longRequest, "credited", refundIdOf(longPay)));
    assert.equal(credited.decision, "credited");
    assert.equal(hold(long), "none");
    assert.equal(
      count(
        `private.privacy_request_events where request_id='${longRequest}' and action='credit_recorded'`
      ),
      1
    );
    // A repeat records nothing more.
    json(creditSql(admin, longRequest, "credited", refundIdOf(longPay)));
    assert.equal(
      count(
        `private.privacy_request_events where request_id='${longRequest}' and action='credit_recorded'`
      ),
      1
    );
    assert.equal(creditRead(longRequest).decision.decision, "credited");
  });

  await check("the notice counts from when the request was received", () => {
    const person = world.verified("b3-notice-received", admin2);
    buy(person, P180);
    const request = emailedRequest(person);
    // Received 20 days before staff order the erasure.
    q(
      `update private.privacy_requests set received_at=received_at-interval '20 days' where id='${request}';`
    );
    q(privacy(admin, request, "verify_identity"));
    q(privacy(admin, request, "approve"));
    json(fulfilSql(admin, request));
    const fromReceipt = q(
      `select internal.za_notice_end(received_at) from private.privacy_requests where id='${request}';`
    );
    const fromClosure = q(
      `select internal.za_notice_end(closed_at) from private.account_erasures where user_id='${person.id}';`
    );
    assert.notEqual(fromReceipt, fromClosure);
    assert.equal(creditRead(request).notice_ends_on, fromReceipt);
    // A closure with no request before it counts from the closure.
    assert.equal(
      q(
        `select (internal.closure_notice_ends_at('${randomUUID()}','2026-12-01 10:00+02') at time zone 'Africa/Johannesburg')::date - 1;`
      ),
      "2026-12-31"
    );
  });

  await check("a credit below the suggested one needs a reason", () => {
    const person = world.verified("b3-credit-below", admin2);
    const pay = buy(person, P180);
    const request = closeByRequest(person);
    const suggested = creditRead(request).suggested_cents;
    assert.ok(suggested > 1000);
    // A section 14 refund by reference applies at once and ends the slot.
    json(
      staff(
        admin,
        `select api.record_staff_refund(${sqlValue(pay)}::uuid,null::uuid,'reference',1000::bigint,'s14_cancellation','Cancelled under the policy','B3-REF-LOW',null::jsonb,null,${sqlValue(randomUUID())}::uuid);`
      )
    );
    const low = refundIdOf(pay);
    assert.equal(
      q(`select status from private.payment_refund_requests where id='${low}';`),
      "applied"
    );
    // The suggestion stays as it stood at the closure, so R10 is still short.
    assert.equal(creditRead(request).suggested_cents, suggested);
    fails(creditSql(admin, request, "credited", low), "22023", /credit_reason_required/);
    assert.equal(hold(person), "credit_pending");
    fails(creditSql(admin, request, "credited", low, "abc"), "22023", /credit_reason_required/);
    const credited = json(
      creditSql(admin, request, "credited", low, "The member agreed to a lower credit by email")
    );
    assert.equal(credited.decision, "credited");
    assert.equal(
      creditRead(request).decision.reason,
      "The member agreed to a lower credit by email"
    );
  });

  await check("the lines of one payment never suggest more than was left on it", () => {
    const person = world.verified("b3-credit-shared", admin2);
    const pay = completeSlotOrder({ q, json, member, service }, person, P180, 3);
    // A part refund of the whole payment before the closure (the slots run on).
    const left = Math.floor(pay.cents / 5);
    json(
      staff(
        admin,
        `select api.record_staff_refund(${sqlValue(pay.id)}::uuid,null::uuid,'reference',${pay.cents - left}::bigint,'billing_error','Charged too much',${sqlValue("B3-REF-SHARE")},null::jsonb,null,${sqlValue(randomUUID())}::uuid);`
      )
    );
    const request = closeByRequest(person);
    const read = creditRead(request);
    const lines = read.lines.filter((line) => line.payment_id === pay.id);
    assert.ok(lines.length >= 1, JSON.stringify(read));
    const total = lines.reduce((sum, line) => sum + line.credit_cents, 0);
    assert.ok(total <= left, `${total} > ${left}: ${JSON.stringify(lines)}`);
    assert.ok(read.suggested_cents <= left);
  });

  await check("a slot wholly after the notice is credited in full", () => {
    const person = world.verified("b3-credit-later", admin2);
    const pay = buy(person, P30);
    // It starts 60 days on and runs a minute short of its 30 days.
    q(`update private.entitlements set starts_at=starts_at+interval '60 days',
         ends_at=ends_at+interval '60 days'-interval '1 minute' where payment_id='${pay}';`);
    const request = closeByRequest(person);
    const [line] = creditRead(request).lines;
    assert.equal(line.unused_days, 30, JSON.stringify(line));
    assert.equal(line.credit_cents, Math.min(line.left_cents, P30.cents));
  });

  await check("the credit read takes every payment, not the first 50", () => {
    const body = q(
      "select prosrc from pg_proc where oid=to_regprocedure('internal.account_closure_credit_lines(uuid,timestamptz,timestamptz)');"
    );
    // It reads the paid lines straight from the tables, with no cap.
    assert.doesNotMatch(body, /\[1:50\]|get_staff_refunds_left\(|limit \d/);
  });

  await check("rejecting a duplicate request never holds an erasure another still orders", () => {
    const person = world.verified("b3-duplicate", admin2);
    // The member closes the account themselves (their own request is live).
    const own = json(
      kit.as(
        {
          ...kit.claims(person),
          amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - 60 }],
        },
        "select api.close_my_account();"
      )
    ).request_id;
    assert.ok(own);
    // The same person also emails us; staff order it too, then reject it as a duplicate.
    const duplicate = closeByRequest(person);
    assert.equal(json(privacy(admin, duplicate, "reject")).status, "rejected");
    assert.equal(erasureOf(person).rejected_at, null);
    assert.equal(
      count(`private.legal_holds where subject_id='${person.id}' and released_at is null`),
      0
    );
    assert.equal(hold(person), "none");
  });

  await check("a staff-ordered erasure is stopped by Reject and the account reopened", () => {
    const person = world.verified("b3-reopen", admin2);
    const request = closeByRequest(person);
    assert.equal(
      q(`select status from private.privacy_requests where id='${request}';`),
      "in_progress"
    );
    // Data requests -> Reject (runbook "Reopening an account closed by mistake", step 1).
    const ordered = () =>
      count(
        `private.privacy_notice_jobs where request_id='${request}' and kind='erasure_ordered' and delivered_at is null`
      );
    assert.equal(ordered(), 1);
    assert.equal(json(privacy(admin, request, "reject")).status, "rejected");
    assert.ok(erasureOf(person).rejected_at);
    assert.equal(hold(person), "legal_hold");
    // Its unsent "erased on" email is cancelled with it.
    assert.equal(ordered(), 0);
    // Step 2: the account check.
    const state =
      json(`select jsonb_build_object('n',count(*),'erased',bool_or(e.erased_at is not null),
        'rejected',bool_and(e.rejected_at is not null)) from auth.users u
        join private.account_erasures e on e.user_id=u.id where lower(u.email)=lower('${emailOf(person)}');`);
    assert.deepEqual(state, { n: 1, erased: false, rejected: true });
    // Step 3: reopen in one transaction, as the runbook gives it.
    q(`begin;
       update private.evidence_artifacts a set retain_until = null
       from private.account_closures c
       where c.user_id = '${person.id}' and a.owner_id = c.user_id
         and a.retain_until = c.evidence_delete_after;
       delete from private.account_closures where user_id = '${person.id}';
       delete from private.account_erasures where user_id = '${person.id}';
       update auth.users set banned_until = null where id = '${person.id}';
       commit;`);
    // Step 4: release the hold.
    q(
      `update private.legal_holds set released_at=now(),released_by='${admin.id}' where subject_id='${person.id}' and released_at is null;`
    );
    assert.equal(count(`private.account_closures where user_id='${person.id}'`), 0);
    assert.equal(count(`private.account_erasures where user_id='${person.id}'`), 0);
    assert.equal(
      q(`select coalesce(banned_until::text,'none') from auth.users where id='${person.id}';`),
      "none"
    );
    // An "erased on" email of a reopened account is never claimed (it would
    // have no date): a job left behind stays unsent, and claiming never fails.
    q(
      `insert into private.privacy_notice_jobs(request_id,kind) values('${request}','erasure_ordered');`
    );
    for (let i = 0; i < 5; i++) {
      const notice = json(
        service("select coalesce(api.claim_frontend_privacy_notice(),'null'::jsonb);")
      );
      if (!notice) break;
      assert.notEqual(notice.request_id, request, JSON.stringify(notice));
    }
    assert.equal(
      q(
        `select attempts from private.privacy_notice_jobs where request_id='${request}' and kind='erasure_ordered';`
      ),
      "0"
    );
    // Rejecting an erased account's request is still refused.
    const gone = world.verified("b3-reopen-late", admin2);
    const goneRequest = closeByRequest(gone);
    due(gone);
    sweep();
    assert.ok(erasureOf(gone).erased_at, "erased");
    assert.match(fails(privacy(admin, goneRequest, "reject"), "PT409"), /account_erased/);
  });

  await check("no credit due releases the hold; nothing is recorded after the erasure", () => {
    const company = world.verified("b3-credit-company", admin2);
    buy(company, P180);
    const request = closeByRequest(company);
    assert.equal(hold(company), "credit_pending");
    due(company);
    sweep();
    assert.equal(erasureOf(company).blocked_reason, "credit_pending");
    json(creditSql(admin, request, "none_due", null, "A company account; no credit is due"));
    assert.equal(hold(company), "none");
    q(
      `update private.account_erasures set blocked_at=blocked_at-interval '2 hours' where user_id='${company.id}';`
    );
    sweep();
    assert.ok(erasureOf(company).erased_at, "erased once the decision is recorded");
    fails(
      creditSql(admin, request, "none_due", null, "A company account; no credit is due"),
      "PT409",
      /account_erased/
    );
  });

  await check("the proof of an erasure with a credit decision is kept 7 years", () => {
    const proof = (years, decided) => {
      const id = randomUUID();
      q(`insert into private.account_erasures(user_id,closed_at,erase_after,closed_by,erased_at,erased_by,erased_counts,
           auth_removed_at,credit_decision,credit_reason,credit_decided_by,credit_decided_at)
         values('${id}',now()-interval '${years} years'-interval '31 days',now()-interval '${years} years'-interval '1 day','member',
           now()-interval '${years} years',
           'sweep','{}'::jsonb,now()-interval '${years} years',
           ${decided ? "'none_due','A company account','" + admin.id + "',now()-interval '" + years + " years'" : "null,null,null,null"});`);
      return id;
    };
    const plainSix = proof(6, false);
    const decidedSix = proof(6, true);
    const decidedEight = proof(8, true);
    sweep();
    const left = (id) => count(`private.account_erasures where user_id='${id}'`);
    assert.deepEqual([left(plainSix), left(decidedSix), left(decidedEight)], [0, 1, 0]);
  });

  await check(
    "LIM-F-find_staff_account: exact email or account number only, every search recorded",
    () => {
      const person = world.verified("b3-find", admin2);
      const email = emailOf(person);
      const lookups = () => count(`private.staff_account_lookups where staff_id='${admin.id}'`);
      const before = lookups();
      const find = (who, query) =>
        json(staff(who, `select api.find_staff_account(${sqlValue(query)});`)).account;
      const found = find(admin, email.toUpperCase());
      assert.equal(found.id, person.id);
      assert.equal(found.id_check, "accepted");
      assert.equal(found.restrictions, 0);
      assert.ok(!JSON.stringify(found).includes(email), "never the email");
      assert.equal(find(admin, person.id).id, person.id);
      assert.equal(find(governor, ` ${email} `).id, person.id);
      // Partial addresses find nothing; text that is neither is refused.
      assert.equal(find(admin, email.slice(0, -3)), null);
      assert.equal(find(admin, `x${email}`), null);
      fails(staff(admin, `select api.find_staff_account('${email.split("@")[0]}');`), "22023");
      fails(staff(admin, "select api.find_staff_account('ab');"), "22023");
      fails(staff(admin, `select api.find_staff_account('${"a".repeat(250)}@x.io');`), "22023");
      fails(staff(moderator, `select api.find_staff_account(${sqlValue(email)});`), "42501");
      assert.equal(lookups(), before + 4, "hits and misses are recorded, refusals are not");
      assert.equal(
        count(
          `private.staff_account_lookups where staff_id='${admin.id}' and account_id is null`
        ) >= 2,
        true
      );
      // The audit log reads them, naming the account by its short name.
      const page = json(
        staff(
          admin,
          `select api.get_frontend_staff_audit_page('{"action":"account_looked_up"}'::jsonb);`
        )
      );
      assert.ok(page.total >= 4);
      const hit = page.items.find((item) => item.target_id === person.id);
      assert.equal(hit.target_type, "account");
      assert.ok("target_label" in hit);
      // The record is append-only.
      fails(`delete from private.staff_account_lookups where staff_id='${admin.id}';`, "23514");
    }
  );

  await check("house slots are for admins only", () => {
    const answer = json(staff(admin, "select api.get_staff_house_slots();"));
    assert.ok(Array.isArray(answer.items));
    fails(staff(governor, "select api.get_staff_house_slots();"), "42501");
    fails(staff(moderator, "select api.get_staff_house_slots();"), "42501");
  });

  await check("the staff home, area activity and moderation queue give their new fields", () => {
    const home = json(staff(admin, "select api.get_staff_dashboard();"));
    assert.equal(typeof home.counts.escalations_open, "number");
    assert.equal(typeof home.counts.decisions_expiring_24h, "number");
    assert.ok(home.platform.staff_by_role.admin >= 2);
    assert.ok(home.platform.staff_by_role.moderator >= 1);
    assert.ok(home.platform.staff_by_role.governor >= 1);
    const modHome = json(staff(moderator, "select api.get_staff_dashboard();"));
    assert.equal(modHome.platform, null);
    const activity = json(staff(admin, "select api.get_frontend_area_activity('market',20);"));
    for (const item of activity.items) {
      assert.ok("title" in item && "actor_name" in item, JSON.stringify(item));
    }
    const queue = json(staff(admin, "select api.get_frontend_staff_moderation_queue(null,5);"));
    for (const item of queue.items) assert.ok("owner_name" in item);
  });

  await check("preflight after the update: applied", () => {
    const [summary, ...problems] = kit.preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], APPLIED);
  });
});
