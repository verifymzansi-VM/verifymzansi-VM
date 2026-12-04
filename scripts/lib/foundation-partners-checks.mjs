import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  acceptFoundationPartnerAgreement,
  decideFoundationCommission,
  enterFoundationPartnerCode,
  readFoundationPartnerCodeBox,
  readFoundationPartnerDashboard,
  readRestoredPartnerAdmin,
  recordFoundationAcquisition,
  recordRestoredPartnerPayout,
  saveFoundationPartner,
  saveRestoredPartner,
} from "../../src/lib/foundation/partners.ts";
import { PARTNER_AGREEMENT_VERSION } from "../../src/lib/partners/partner-agreement.ts";

// Synthetic local proof of the partner programme
// (20261204101513_partner_programme.sql): the agreement before activation,
// attribution by link and by the dashboard code box, 20% excluding VAT for
// 12 months after the first payment, the monthly payout with clawback, and
// the privacy export. Real local checkout, settlement and refund commands.
export async function testPartners(world) {
  const { createUser, createStaff, rpc, sql, sqlFails, record, stage } = world;
  stage("partners staff and people");
  const reviewer = world.reviewer;
  const fixture = world.fixture;
  const commercial = world.admin;
  const partnerUser = await createUser("partner-main");
  const unverified = await createUser("partner-unver");
  const buyer = await createUser("partner-buyer");
  const late = await createUser("partner-late");
  const boxUser = await createUser("partner-box");
  const twin = await createUser("partner-twin");
  await fixture.ready(partnerUser);
  const typed = (user) => world.api(user);
  const call = async (name, body, user, service = false) => {
    const response = await rpc(name, body, user?.token ?? null, service);
    assert.equal(response.status, 200, "partner fixture " + name);
    return response.data;
  };
  // A refused command and the database's stable reason for it.
  const refused = async (name, body, user, status, detail) => {
    const response = await rpc(name, body, user.token);
    assert.deepEqual([response.status, response.data?.details], [status, detail], name);
  };
  const asStaff = async () => typed(await commercial.refresh());
  const refusedWith = (reason) => (error) =>
    // Compared by the class's stable name: tsx may load the shared module twice,
    // defeating instanceof.
    error?.name === "FoundationOrganisationError" &&
    String(error.message).startsWith("Foundation organisation request failed") &&
    error.reason === reason;
  const codeRefused = (reason) => (error) =>
    error?.name === "PartnerCodeError" && error.reason === reason;
  const staffRefused = (pattern) => (error) =>
    error?.name === "FoundationStaffCommandError" &&
    error.status === 409 &&
    pattern.test(error.message);
  const reason = "Synthetic partner programme setup";
  const code = "SYN" + randomBytes(3).toString("hex").toUpperCase();

  stage("partners staff management and agreement");
  await reviewer.refresh();
  await assert.rejects(
    saveFoundationPartner(typed(reviewer), {
      account_id: partnerUser.id,
      action: "create",
      code,
      reason,
    }),
    refusedWith("forbidden")
  );
  await assert.rejects(
    saveFoundationPartner(await asStaff(), {
      account_id: commercial.id,
      action: "create",
      code,
      reason,
    }),
    refusedWith("forbidden")
  );
  const partner = await saveFoundationPartner(await asStaff(), {
    account_id: partnerUser.id,
    action: "create",
    code,
    reason,
  });
  assert.deepEqual([partner.status, partner.commission_bps], ["pending", null]);
  await assert.rejects(
    saveFoundationPartner(await asStaff(), {
      account_id: partnerUser.id,
      action: "create",
      code,
      reason,
    }),
    refusedWith("conflict")
  );
  await assert.rejects(
    saveFoundationPartner(await asStaff(), {
      account_id: unverified.id,
      action: "create",
      code,
      reason,
    }),
    refusedWith("conflict")
  );
  await saveFoundationPartner(await asStaff(), {
    account_id: unverified.id,
    action: "create",
    code: code + "U",
    reason,
  });
  await assert.rejects(
    saveFoundationPartner(await asStaff(), {
      account_id: unverified.id,
      action: "activate",
      reason,
    }),
    refusedWith("verification_required")
  );
  // No partner is switched on before accepting the agreement.
  await refused(
    "staff_save_partner",
    { p_account: partnerUser.id, p_action: "activate", p_reason: reason },
    await commercial.refresh(),
    409,
    "partner_agreement_required"
  );
  sqlFails(
    "update private.partners set status='active' where account_id='" + unverified.id + "';",
    "23514"
  );
  await refused(
    "accept_partner_agreement",
    { p_version: "partner-agreement-v0", p_signed_name: "Synthetic Partner" },
    partnerUser,
    400,
    "agreement_invalid"
  );
  await refused(
    "accept_partner_agreement",
    { p_version: PARTNER_AGREEMENT_VERSION, p_signed_name: "Synthetic Buyer" },
    buyer,
    404,
    "partner_unavailable"
  );
  const accepted = await acceptFoundationPartnerAgreement(typed(partnerUser), {
    version: PARTNER_AGREEMENT_VERSION,
    signed_name: "Synthetic Partner",
  });
  assert.equal(accepted.agreement_version, PARTNER_AGREEMENT_VERSION);
  assert.deepEqual(
    await acceptFoundationPartnerAgreement(typed(partnerUser), {
      version: PARTNER_AGREEMENT_VERSION,
      signed_name: "Another Name",
    }),
    accepted
  );
  assert.equal(
    sql("select agreement_signed_name from private.partners where id='" + partner.id + "';"),
    "Synthetic Partner"
  );
  assert.equal(
    (
      await saveFoundationPartner(await asStaff(), {
        account_id: partnerUser.id,
        action: "activate",
        reason,
      })
    ).status,
    "active"
  );
  // The staff partner form's command (save_frontend_partner).
  await assert.rejects(
    saveRestoredPartner(world.api(reviewer), {
      account_id: late.id,
      action: "create",
      code: code + "L",
      reason,
    }),
    (error) => error.status === 403
  );
  const formPartner = await saveRestoredPartner(await asStaff(), {
    account_id: late.id,
    action: "create",
    code: code + "L",
    reason,
  });
  assert.equal(formPartner.status, "pending");
  await assert.rejects(
    saveRestoredPartner(await asStaff(), { account_id: late.id, action: "activate", reason }),
    // The staff form's refusal is in words (this account has no ID review).
    staffRefused(/needs an accepted ID review/)
  );
  record("partner-staff-only-agreement-before-activation-unique-code-and-verified-activation");

  stage("partners first-touch attribution");
  const attribute = (user, extra = {}) =>
    recordFoundationAcquisition(typed(user), { partner_code: code.toLowerCase(), ...extra });
  assert.deepEqual(await attribute(partnerUser), { source: "direct", recorded: true });
  const invalid = await rpc(
    "record_my_acquisition",
    { p_utm: { utm_source: "ok", tracking_id: "x" } },
    buyer.token
  );
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.details, "acquisition_invalid");
  assert.deepEqual(
    await attribute(buyer, { utm: { utm_source: "flyer" }, landing_path: "/pricing" }),
    { source: "partner", recorded: true }
  );
  assert.deepEqual(await attribute(buyer, { source: "social" }), {
    source: "partner",
    recorded: false,
  });
  sql(
    "update auth.users set created_at=statement_timestamp()-interval '8 days' where id='" +
      late.id +
      "';"
  );
  assert.deepEqual(await attribute(late), { source: null, recorded: false });
  assert.equal(
    sql("select count(*) from private.account_acquisitions where account_id='" + late.id + "';"),
    "0"
  );
  record("partner-attribution-first-touch-no-self-referral-seven-day-window");

  // LIM-F-my_partner_code_box: open for 7 days after sign-up, before the
  // first payment, while no partner is linked; one partner, for good.
  stage("partners code box");
  assert.deepEqual(await readFoundationPartnerCodeBox(typed(boxUser)), { open: true });
  await assert.rejects(
    enterFoundationPartnerCode(typed(boxUser), { code: "no!" }),
    codeRefused("invalid")
  );
  await assert.rejects(
    enterFoundationPartnerCode(typed(boxUser), { code: "ZZZZ9999" }),
    codeRefused("unknown")
  );
  await assert.rejects(
    enterFoundationPartnerCode(typed(boxUser), { code: code + "L" }),
    codeRefused("unknown")
  );
  await assert.rejects(
    enterFoundationPartnerCode(typed(partnerUser), { code }),
    codeRefused("own")
  );
  assert.deepEqual(await enterFoundationPartnerCode(typed(boxUser), { code: code.toLowerCase() }), {
    partner_code: code,
    linked: true,
  });
  assert.deepEqual(await readFoundationPartnerCodeBox(typed(boxUser)), { open: false });
  await assert.rejects(enterFoundationPartnerCode(typed(boxUser), { code }), codeRefused("closed"));
  assert.deepEqual(await readFoundationPartnerCodeBox(typed(buyer)), { open: false });
  assert.deepEqual(await readFoundationPartnerCodeBox(typed(late)), { open: false });
  await assert.rejects(enterFoundationPartnerCode(typed(late), { code }), codeRefused("closed"));
  assert.equal(
    sql(
      "select source||':'||(partner_id='" +
        partner.id +
        "') from private.account_acquisitions where account_id='" +
        boxUser.id +
        "';"
    ),
    "partner:true"
  );
  record("partner-code-box-seven-days-before-first-payment-once");

  stage("partners commission follows settlement");
  const catalogue = (await call("billing_catalogue", {}, null)).plans;
  const planOf = (planCode) => {
    const found = catalogue.find((p) => p.code === planCode);
    return { id: found.id, amount: Number(found.price_cents) };
  };
  const pay = async (user, planCode, slots, beforeSettlement = () => {}) => {
    const plan = planOf(planCode);
    const payment = await call(
      "start_slot_checkout",
      {
        p_plan_id: plan.id,
        p_slots: slots,
        p_expected_total_cents: plan.amount * slots,
        p_cooling_off_consent: true,
      },
      user
    );
    beforeSettlement(payment.payment_id);
    const prefix = "partner-" + randomBytes(4).toString("hex");
    await call(
      "attach_provider_request",
      { p_payment_id: payment.payment_id, p_request_id: prefix + "-request" },
      null,
      true
    );
    await call(
      "apply_provider_event",
      {
        p_event: {
          payload_sha256: createHash("sha256").update(prefix).digest("hex"),
          merchant_reference: payment.merchant_reference,
          provider_request_id: prefix + "-request",
          provider_transaction_id: prefix + "-txn",
          status: "complete",
          amount_cents: plan.amount * slots,
          currency: "ZAR",
        },
      },
      null,
      true
    );
    return { ...payment, lineCents: plan.amount, slots };
  };
  const commissionsOf = (paymentId) =>
    JSON.parse(
      sql(
        "select coalesce(jsonb_agg(jsonb_build_object('id',id,'amount',amount_cents,'base',base_cents,'rate',rate_bps,'status',status,'due',eligible_at>statement_timestamp()+interval '29 days') order by id),'[]') from private.partner_commissions where payment_id='" +
          paymentId +
          "';"
      )
    );
  // 20% of each slot's price excluding VAT, at the payment's own VAT rate.
  const expectedCommission = (payment) => {
    const vat = Number(
      sql(
        "select coalesce(snapshot->'merchant_invoice',internal.payment_invoice_config())->>'vat_rate_bps' from private.payments where id='" +
          payment.payment_id +
          "';"
      )
    );
    const base = payment.lineCents - Math.round((payment.lineCents * vat) / (10000 + vat));
    return { base, amount: Math.floor((base * 2000) / 10000) };
  };
  await fixture.ready(buyer);
  const first = await pay(buyer, "individual_90d", 3);
  const firstRows = commissionsOf(first.payment_id);
  const perSlot = expectedCommission(first);
  assert.equal(firstRows.length, 3);
  for (const row of firstRows)
    assert.deepEqual(
      [row.rate, row.base, row.amount, row.status, row.due],
      [2000, perSlot.base, perSlot.amount, "pending", true]
    );
  const firstCents = perSlot.amount * 3;
  let dashboard = await readFoundationPartnerDashboard(typed(partnerUser));
  assert.deepEqual([dashboard.referrals, dashboard.paying_referrals], [2, 1]);
  assert.deepEqual([dashboard.rate_bps, dashboard.due_cents], [2000, "0"]);
  assert.equal(dashboard.totals.pending, String(firstCents));
  assert.equal(dashboard.agreement_version, PARTNER_AGREEMENT_VERSION);
  for (const hidden of [buyer.id, first.payment_id, first.merchant_reference])
    assert.equal(JSON.stringify(dashboard).includes(hidden), false);
  assert.equal(await readFoundationPartnerDashboard(typed(buyer)), null);
  record("partner-commission-twenty-percent-excluding-vat-and-referral-blind-dashboard");

  stage("partners approval and payout");
  const decide = async (body) => decideFoundationCommission(await asStaff(), body);
  await assert.rejects(
    decide({ commission_id: firstRows[0].id, action: "approve", reason }),
    refusedWith("conflict")
  );
  assert.equal(await call("approve_due_commissions", { p_limit: 100 }, null, true), 0);
  sqlFails(
    "update private.partner_commissions set amount_cents=amount_cents+1 where id='" +
      firstRows[0].id +
      "';",
    "23514"
  );
  // Synthetic clock only: the 30-day hold is moved, nothing else.
  const makeDue = (paymentId) =>
    sql(
      "alter table private.partner_commissions disable trigger partner_commissions_guard; update private.partner_commissions set eligible_at=statement_timestamp()-interval '1 second' where payment_id='" +
        paymentId +
        "'; alter table private.partner_commissions enable trigger partner_commissions_guard;"
    );
  makeDue(first.payment_id);
  assert.equal(await call("approve_due_commissions", { p_limit: 100 }, null, true), 3);
  assert.notEqual(
    sql(
      "select count(*) from private.notifications where account_id='" +
        partnerUser.id +
        "' and kind='partner_commission_approved';"
    ),
    "0"
  );
  // Commission is paid only by a payout.
  const staffToken = async () => ({ token: (await commercial.refresh()).token });
  await refused(
    "staff_decide_commission",
    { p_commission: firstRows[0].id, p_action: "mark_paid", p_reason: reason },
    await staffToken(),
    409,
    "use_partner_payout"
  );
  await refused(
    "staff_decide_commission",
    {
      p_commission: firstRows[0].id,
      p_action: "approve",
      p_reference: "EFT synthetic 0001",
      p_reason: reason,
    },
    await staffToken(),
    409,
    "use_partner_payout"
  );
  dashboard = await readFoundationPartnerDashboard(typed(partnerUser));
  assert.deepEqual([dashboard.due_cents, dashboard.clawback_cents], [String(firstCents), "0"]);
  const adminRow = async () =>
    (await readRestoredPartnerAdmin(await asStaff(), commercial.id)).partners.find(
      (row) => row.id === partner.id
    );
  const row = await adminRow();
  assert.deepEqual(
    [row.due_cents, row.agreement_signed_name, row.agreement_accepted_at !== null],
    [String(firstCents), "Synthetic Partner", true]
  );

  // LIM-F-staff_record_partner_payout: one transfer for exactly the amount
  // staff saw, at least R100; a staff member the partner referred may not pay.
  const payout = (body) => recordRestoredPartnerPayout(world.api(commercial), body);
  const requestId = randomUUID();
  const payoutBody = {
    partner_id: partner.id,
    expected_cents: firstCents,
    reference: "EFT synthetic 0001",
    reason: "Synthetic monthly partner payout",
    request_id: requestId,
  };
  await commercial.refresh();
  await assert.rejects(
    payout({ ...payoutBody, expected_cents: firstCents - 1, request_id: randomUUID() }),
    staffRefused(/amount due changed/)
  );
  const referredStaff = await createStaff("partner-referred-staff", "admin");
  await fixture.ready(referredStaff);
  assert.deepEqual(await attribute(referredStaff), { source: "partner", recorded: true });
  await refused(
    "staff_record_partner_payout",
    {
      p_partner: partner.id,
      p_expected_cents: firstCents,
      p_reference: "EFT synthetic 0002",
      p_reason: "Synthetic monthly partner payout",
      p_request_id: randomUUID(),
    },
    { token: (await referredStaff.refresh()).token },
    403,
    "staff_referred_customer"
  );
  await commercial.refresh();
  const paid = await payout(payoutBody);
  assert.deepEqual(
    [paid.amount_cents, paid.commission_cents, paid.clawback_cents, paid.repeated],
    [String(firstCents), String(firstCents), "0", false]
  );
  const again = await payout(payoutBody);
  assert.deepEqual([again.id, again.repeated], [paid.id, true]);
  // The same request with another amount is a different payout: refused.
  await assert.rejects(
    payout({ ...payoutBody, expected_cents: firstCents + 100 }),
    staffRefused(/amount due changed/)
  );
  await refused(
    "staff_record_partner_payout",
    {
      p_partner: formPartner.id,
      p_expected_cents: firstCents,
      p_reference: "EFT synthetic 0001",
      p_reason: "Synthetic monthly partner payout",
      p_request_id: requestId,
    },
    await staffToken(),
    409,
    "payout_changed"
  );
  assert.equal(
    sql(
      "select string_agg(distinct status||':'||(payout_id='" +
        paid.id +
        "'),',') from private.partner_commissions where payment_id='" +
        first.payment_id +
        "';"
    ),
    "paid:true"
  );
  sqlFails(
    "update private.partner_payouts set reference='changed' where id='" + paid.id + "';",
    "23514"
  );
  dashboard = await readFoundationPartnerDashboard(typed(partnerUser));
  assert.equal(dashboard.due_cents, "0");
  assert.deepEqual(
    dashboard.payouts.map((x) => [x.id, x.reference, x.amount_cents]),
    [[paid.id, "EFT synthetic 0001", String(firstCents)]]
  );
  record("partner-payout-exact-amount-idempotent-refuses-referred-staff-and-mark-paid");

  stage("partners refund clawback and netting");
  await call(
    "reverse_payment",
    {
      p_payment_id: first.payment_id,
      p_kind: "refunded",
      p_reason: "Synthetic refund for partner proof",
    },
    null,
    true
  );
  assert.equal(
    sql(
      "select string_agg(distinct status||':'||reversal_reason||':'||(paid_at is not null),',') from private.partner_commissions where payment_id='" +
        first.payment_id +
        "';"
    ),
    "reversed:Payment refunded:true"
  );
  assert.notEqual(
    sql(
      "select count(*) from private.notifications where account_id='" +
        partnerUser.id +
        "' and kind='partner_commission_reversed';"
    ),
    "0"
  );
  await assert.rejects(
    decide({ commission_id: firstRows[0].id, action: "reverse", reason }),
    refusedWith("conflict")
  );
  dashboard = await readFoundationPartnerDashboard(typed(partnerUser));
  assert.deepEqual(
    [dashboard.paying_referrals, dashboard.clawback_cents, dashboard.due_cents],
    [0, String(firstCents), String(-firstCents)]
  );
  await refused(
    "staff_record_partner_payout",
    {
      p_partner: partner.id,
      p_expected_cents: -firstCents,
      p_reference: "EFT synthetic 0003",
      p_reason: "Synthetic monthly partner payout",
      p_request_id: randomUUID(),
    },
    await staffToken(),
    409,
    "payout_below_minimum"
  );
  // The member linked by the code box pays; the next payout nets the clawback.
  await fixture.ready(boxUser);
  const second = await pay(boxUser, "individual_180d", 3);
  assert.equal(commissionsOf(second.payment_id).length, 3);
  makeDue(second.payment_id);
  assert.equal(await call("approve_due_commissions", { p_limit: 100 }, null, true), 3);
  const secondCents = expectedCommission(second).amount * 3;
  const net = secondCents - firstCents;
  assert.ok(net >= 10000, "synthetic netting needs at least R100 due");
  assert.equal((await adminRow()).due_cents, String(net));
  // A payment with a refund waiting for approval stays out of the payout
  // until the refund is closed. Synthetic rows (written as the database
  // owner, checks on, triggers off): the refund flows are proved elsewhere.
  const refundSql = (statement) =>
    sql(
      "set session_replication_role=replica; " + statement + " set session_replication_role=origin;"
    );
  refundSql(
    "insert into private.payment_refund_requests(payment_id,account_id,kind,reason_code,reason,ozow_reference,amount_cents,recorded_before_cents,needs_approval,status,requested_by) values('" +
      second.payment_id +
      "','" +
      boxUser.id +
      "','refunded','billing_error','Synthetic refund awaiting approval','SYN-REFUND-" +
      randomBytes(4).toString("hex") +
      "',200000,0,true,'awaiting_approval','" +
      commercial.id +
      "');"
  );
  assert.equal((await adminRow()).due_cents, String(-firstCents));
  await refused(
    "staff_record_partner_payout",
    {
      p_partner: partner.id,
      p_expected_cents: net,
      p_reference: "EFT synthetic 0004",
      p_reason: "Synthetic monthly partner payout",
      p_request_id: randomUUID(),
    },
    await staffToken(),
    409,
    "payout_changed"
  );
  refundSql(
    "update private.payment_refund_requests set status='declined',declined_at=now(),declined_by='" +
      commercial.id +
      "',decline_reason='Synthetic refund declined' where payment_id='" +
      second.payment_id +
      "' and status='awaiting_approval';"
  );
  assert.equal((await adminRow()).due_cents, String(net));
  // Only a payout marks a commission paid.
  sqlFails(
    "update private.partner_commissions set paid_at=now() where payment_id='" +
      second.payment_id +
      "' and status='approved';",
    "23514"
  );
  await commercial.refresh();
  const netted = await payout({
    ...payoutBody,
    expected_cents: net,
    reference: "EFT synthetic 0004",
    request_id: randomUUID(),
  });
  assert.deepEqual(
    [netted.amount_cents, netted.commission_cents, netted.clawback_cents],
    [String(net), String(secondCents), String(firstCents)]
  );
  assert.equal(
    sql(
      "select count(*) from private.partner_commissions where recovered_payout_id='" +
        netted.id +
        "';"
    ),
    "3"
  );
  dashboard = await readFoundationPartnerDashboard(typed(partnerUser));
  assert.deepEqual(
    [dashboard.due_cents, dashboard.clawback_cents, dashboard.payouts.length],
    ["0", "0", 2]
  );
  assert.equal(
    sql(
      "select count(*) from private.partner_events where partner_id='" +
        partner.id +
        "' and action='payout_recorded';"
    ),
    "2"
  );
  record("partner-refund-clawback-nets-and-a-refund-in-progress-waits-for-the-next-payout");

  // No commission on a payment by an account sharing the partner's ID, or on
  // a Business Sponsor payment (snapshot organisation_id).
  stage("partners same identity and sponsor exclusions");
  assert.deepEqual(await enterFoundationPartnerCode(typed(twin), { code }), {
    partner_code: code,
    linked: true,
  });
  await fixture.ready(twin);
  // Synthetic: an earlier, ended ID review of the twin account with the
  // partner's own ID (the same person's second account).
  sql(
    "set session_replication_role=replica; insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by,revoked_at) select '" +
      twin.id +
      "',gen_random_uuid(),identity_hmac,'" +
      commercial.id +
      "',now() from private.accepted_identity_facts where owner_id='" +
      partnerUser.id +
      "' and revoked_at is null; set session_replication_role=origin;"
  );
  assert.equal(
    sql("select internal.same_identity('" + partnerUser.id + "','" + twin.id + "');"),
    "t"
  );
  const twinPayment = await pay(twin, "individual_30d", 1);
  assert.equal(commissionsOf(twinPayment.payment_id).length, 0);
  const sponsored = await pay(boxUser, "individual_30d", 1, (paymentId) =>
    sql(
      "alter table private.payments disable trigger user; update private.payments set snapshot=snapshot||jsonb_build_object('organisation_id',gen_random_uuid()) where id='" +
        paymentId +
        "'; alter table private.payments enable trigger user;"
    )
  );
  assert.equal(commissionsOf(sponsored.payment_id).length, 0);
  record("partner-no-commission-on-same-identity-or-sponsor-payments");

  // LIM-F-payment_delivery_commission: only payments in the 12 months after
  // the member's first payment earn commission.
  stage("partners twelve-month window");
  sql(
    "alter table private.payments disable trigger user; update private.payments set completed_at=completed_at-interval '13 months' where id='" +
      first.payment_id +
      "'; alter table private.payments enable trigger user;"
  );
  // The buyer's first payment (since refunded) still starts the window.
  const lapsed = await pay(buyer, "individual_30d", 1);
  assert.equal(commissionsOf(lapsed.payment_id).length, 0);
  record("partner-commission-only-in-the-twelve-months-after-the-first-payment");

  stage("partners staff lists, audit and privacy export");
  sqlFails(
    "update private.partner_events set reason='changed' where partner_id='" + partner.id + "';",
    "23514"
  );
  const listed = await rpc(
    "staff_list_commissions",
    { p_status: "reversed" },
    (await commercial.refresh()).token
  );
  assert.equal(listed.status, 200);
  assert.ok(listed.data.some((x) => x.id === firstRows[0].id));
  for (const role of [reviewer])
    assert.equal((await rpc("staff_list_partners", {}, (await role.refresh()).token)).status, 403);
  const exported = JSON.parse(
    sql(
      "select jsonb_build_object('payouts',x->'partner_payouts','account',x->'partner_account') from internal.frontend_privacy_export_data('" +
        partnerUser.id +
        "') x;"
    )
  );
  assert.deepEqual(
    exported.payouts.map((x) => x.id),
    [paid.id, netted.id]
  );
  assert.equal(exported.account[0].agreement_signed_name, "Synthetic Partner");
  record("partner-append-only-audit-staff-lists-and-privacy-export-of-payouts");
}
