import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  FoundationOrganisationError,
  acceptFoundationOrganisationInvite,
  applyToFoundationOrganisation,
  decideFoundationApplication,
  joinFoundationOrganisationByInvite,
  leaveFoundationOrganisation,
  readFoundationOrganisationApplications,
  readFoundationOrganisationLinks,
  readFoundationOrganisationDirectory,
  readFoundationOrganisationReport,
  readFoundationPostAffiliations,
  readFoundationPublicOrganisation,
} from "../../src/lib/foundation/organisations.ts";
import { attachFixtureCover, publishFixturePost } from "./foundation-trusted-posting-fixture.mjs";

/**
 * Synthetic paid places for `ownerId` in `area` (a complete payment and its
 * retail_paid grant, written as the database owner with triggers off): the
 * tag rule shows a "Member of" tag only on a paid post. Real checkout has its
 * own suites.
 */
export function grantPaidPlaces(sql, ownerId, area, places) {
  return sql(`set session_replication_role=replica;
    with plan as (select id,price_cents from private.plan_versions where plan_code='individual_30d'
        order by version desc limit 1),
      pay as (insert into private.payments(owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,
          status,fulfillment_status,provider,completed_at)
        select '${ownerId}','plan',plan.id,plan.price_cents,'ZAR','{}'::jsonb,'complete','fulfilled','invoice',
          statement_timestamp() from plan returning id)
    insert into private.entitlements(owner_id,source,area,payment_id,slot_capacity,activations_per_period,
        max_photos,max_videos,starts_at,ends_at)
      select '${ownerId}','retail_paid','${area}',pay.id,${places},10,10,1,statement_timestamp()-interval '1 hour',
        statement_timestamp()+interval '30 days' from pay returning id;
    set session_replication_role=origin;`)
    .split("\n")
    .find((line) => /^[a-f0-9-]{36}$/.test(line));
}

// Synthetic local proof of organisations, invitations and affiliation.
export async function testOrganisations(world) {
  const { createUser, rpc, sql, sqlFails, record, stage } = world;
  stage("organisations staff, reviewer and verified people");
  const reviewer = world.reviewer;
  const fixture = world.fixture;
  const commercial = world.admin;
  const orgAdmin = await createUser("org-admin");
  const unverified = await createUser("org-unverified");
  const owner = await createUser("org-owner");
  const paidOwner = await createUser("org-paid-owner");
  const joiner = await createUser("org-joiner");
  // Every member here has an accepted ID review except `unverified`.
  await fixture.ready(orgAdmin);
  await fixture.ready(owner);
  await fixture.ready(paidOwner);
  await fixture.ready(joiner);
  const typed = (user) => world.api(user);
  const publicApi = world.api(null);
  const call = async (name, body, user, service = false) => {
    const response = await rpc(name, body, user?.token ?? null, service);
    assert.equal(
      response.status,
      200,
      "organisation fixture " + name + JSON.stringify(response.data)
    );
    return response.data;
  };
  const staff = async (name, body) => {
    await commercial.refresh();
    return rpc(name, body, commercial.token);
  };
  const refused = (response, status, detail) => {
    assert.equal(response.status, status, JSON.stringify(response.data));
    if (detail) assert.equal(response.data.details, detail);
  };
  const rejectsWith = (reason) => (error) =>
    error instanceof FoundationOrganisationError && error.reason === reason;
  const draft = async (
    user,
    title,
    kind = "business",
    area = "business",
    category = "automotive_services"
  ) => {
    let post = await call(
      "create_core_draft",
      { p_kind: kind, p_area: area, p_category_key: category, p_detail: {} },
      user
    );
    post = await call(
      "save_post_content",
      {
        p_post_id: post.id,
        p_expected_revision: post.revision,
        p_content: {
          title,
          description: "Synthetic local business for organisation verification.",
          province_id: "gp",
          city_id: "gp_johannesburg",
        },
      },
      user
    );
    return attachFixtureCover((n, b, u, s) => call(n, b, u, s), post, user);
  };

  stage("organisations staff creation and update");
  const slug = "synthetic-chamber-" + randomBytes(3).toString("hex");
  const reason = "Synthetic local organisation setup";
  for (const who of [owner, reviewer]) {
    if (who === reviewer) await reviewer.refresh();
    assert.equal(
      (
        await rpc(
          "create_organisation",
          { p_slug: slug, p_name: "X", p_type: "other", p_reason: reason },
          who.token
        )
      ).status,
      403
    );
  }
  refused(
    await staff("create_organisation", {
      p_slug: "Bad Slug",
      p_name: "Synthetic",
      p_type: "other",
      p_reason: reason,
    }),
    400,
    "organisation_invalid"
  );
  refused(
    await staff("create_organisation", {
      p_slug: slug,
      p_name: "Synthetic",
      p_type: "other",
      p_reason: "no",
    }),
    400,
    "reason_required"
  );
  const created = (
    await staff("create_organisation", {
      p_slug: slug,
      p_name: "Synthetic Chamber",
      p_type: "chamber_of_commerce",
      p_reason: reason,
    })
  ).data;
  assert.equal(created.revision, 1);
  refused(
    await staff("create_organisation", {
      p_slug: slug,
      p_name: "Other",
      p_type: "other",
      p_reason: reason,
    }),
    409,
    "organisation_slug_taken"
  );
  const org = created.id;
  const revision = () =>
    Number(sql("select revision from private.organisations where id='" + org + "';"));
  const update = (patch, expected = revision()) =>
    staff("update_organisation", {
      p_id: org,
      p_expected_revision: expected,
      p_patch: patch,
      p_reason: reason,
    });
  for (const patch of [
    { owner_id: owner.id },
    { website: "http://insecure.example" },
    { admin_limit: 0 },
    { programme_status: "everything" },
    { is_public: "yes" },
    // No new free founding pilot.
    { programme_status: "founding_trial" },
    { authority_check_note: "no" },
  ])
    refused(await update(patch), 400, "organisation_invalid");
  refused(await update({ name: "Changed" }, 5), 409, "organisation_changed");
  const published = (
    await update({
      is_public: true,
      programme_status: "affiliation_only",
      province_id: "gp",
      website: "https://chamber.example.org/about",
      public_email: "info@chamber.example.org",
      admin_limit: 2,
      description: "Synthetic local organisation for verification.",
      // Accepted and ignored: the tag wording is fixed.
      affiliation_wording: "Proud partner",
    })
  ).data;
  assert.equal(published.revision, 2);
  assert.equal(
    sql("select affiliation_wording from private.organisations where id='" + org + "';"),
    "Programme Participant"
  );
  await update({
    authority_check_note: "Letter on letterhead seen; switchboard call 2 Dec (synthetic).",
  });
  assert.equal(
    sql(
      "select (authority_checked_at is not null)::text||':'||(authority_checked_by='" +
        commercial.id +
        "')::text from private.organisations where id='" +
        org +
        "';"
    ),
    "true:true"
  );
  const programme = (
    await staff("save_organisation_programme", {
      p_org: org,
      p_slug: "founding-pilot",
      p_name: "Founding pilot",
      p_reason: reason,
    })
  ).data;
  record("organisations-staff-only-creation-allowlisted-revision-fenced-update-authority-check");

  stage("organisations logo permission; not listed before the agreement");
  const image = await call("begin_media_upload", { p_kind: "image", p_bytes: 128 }, commercial);
  await call(
    "finalize_media",
    {
      p_object_id: image.object_id,
      p_size: 128,
      p_sha256: createHash("sha256").update(image.object_id).digest("hex"),
      p_mime: "image/png",
      p_width: 400,
      p_height: 400,
    },
    null,
    true
  );
  refused(
    await staff("set_organisation_logo", {
      p_id: org,
      p_expected_revision: revision(),
      p_reason: reason,
      p_object_id: image.object_id,
    }),
    400,
    "organisation_invalid"
  );
  await staff("set_organisation_logo", {
    p_id: org,
    p_expected_revision: revision(),
    p_reason: reason,
    p_object_id: image.object_id,
    p_permission_reference: "Signed logo consent 2026-10 (synthetic)",
  });
  assert.equal(sql("select internal.media_object_in_use('" + image.object_id + "');"), "t");
  assert.equal(
    (await readFoundationOrganisationDirectory(publicApi)).find((x) => x.slug === slug),
    undefined
  );
  assert.equal(await readFoundationPublicOrganisation(publicApi, { slug }), null);
  record("organisations-logo-only-with-permission-and-unlisted-before-the-agreement");

  stage("organisations administrator invitations");
  const token = () => randomBytes(32).toString("base64url");
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const email = (user) => sql("select email from auth.users where id='" + user.id + "';");
  const invite = async (user) => {
    const plain = token();
    const result = await staff("invite_organisation_admin", {
      p_org: org,
      p_email: email(user),
      p_token_hash: hash(plain),
      p_reason: reason,
    });
    assert.equal(result.status, 200);
    return plain;
  };
  const forUnverified = await invite(unverified);
  const forAdmin = await invite(orgAdmin);
  refused(
    await staff("invite_organisation_admin", {
      p_org: org,
      p_email: "third@example.org",
      p_token_hash: hash(token()),
      p_reason: reason,
    }),
    409,
    "admin_limit"
  );
  const preview = await call("preview_organisation_invite", { p_token_hash: hash(forAdmin) }, null);
  assert.equal(preview.status, "open");
  assert.equal(preview.purpose, "admin");
  assert.equal(preview.email.includes("***@"), true);
  assert.equal(preview.email === email(orgAdmin), false);
  // The server compares the invited email; the page sees only for_you.
  assert.equal(preview.for_you, false);
  assert.equal(
    (await call("preview_organisation_invite", { p_token_hash: hash(forAdmin) }, owner)).for_you,
    false
  );
  assert.equal(
    (await call("preview_organisation_invite", { p_token_hash: hash(forAdmin) }, orgAdmin)).for_you,
    true
  );
  assert.equal(
    await call("preview_organisation_invite", { p_token_hash: hash(token()) }, null),
    null
  );
  await assert.rejects(
    acceptFoundationOrganisationInvite(typed(owner), { token: forAdmin }),
    rejectsWith("forbidden")
  );
  await assert.rejects(
    acceptFoundationOrganisationInvite(typed(unverified), { token: forUnverified }),
    rejectsWith("verification_required")
  );
  const accepted = await acceptFoundationOrganisationInvite(typed(orgAdmin), { token: forAdmin });
  assert.deepEqual(accepted, { organisation_slug: slug, role: "owner" });
  await assert.rejects(
    acceptFoundationOrganisationInvite(typed(orgAdmin), { token: forAdmin }),
    rejectsWith("invite_invalid")
  );
  assert.equal(
    sql(
      "select count(*) from private.organisation_invites where token_hash='" + hash(forAdmin) + "';"
    ),
    "1"
  );
  assert.equal(
    sql("select count(*) from private.organisation_invites where token_hash ~ '[^a-f0-9]';"),
    "0"
  );
  record("organisations-invite-hash-only-masked-preview-for-you-and-identity-bound-acceptance");

  stage("organisations agreement lists the organisation");
  const act = (user, action, item, value, note) =>
    rpc(
      "execute_frontend_organisation_action",
      { p_org: org, p_item: item, p_action: action, p_value: value, p_note: note },
      user.token
    );
  // Staff never accept for an organisation, and only the fixed versions exist.
  refused(await act(commercial, "accept_agreement", null, "institution-agreement-v1"), 403);
  refused(await act(orgAdmin, "accept_agreement", null, "whatever-v1"), 400, "agreement_invalid");
  assert.equal(
    (await act(orgAdmin, "accept_agreement", null, "institution-agreement-v1", "Synthetic Admin"))
      .status,
    200
  );
  const listed = (await readFoundationOrganisationDirectory(publicApi)).find(
    (x) => x.slug === slug
  );
  assert.equal(listed.logo_object_key, image.object_key);
  assert.equal(listed.on_strip, false);
  const detail = await readFoundationPublicOrganisation(publicApi, { slug });
  assert.equal(detail.name, "Synthetic Chamber");
  assert.deepEqual(
    detail.programmes.map((p) => p.slug),
    ["founding-pilot"]
  );
  assert.deepEqual(detail.live_by_section, { market: 0, business: 0, tourism_events: 0 });
  assert.equal(JSON.stringify(detail).includes(commercial.id), false);
  record("organisations-listed-only-after-the-administrator-accepts-the-agreement");

  stage("organisations business application");
  await call("grant_verified_intro_trial", { p_owner: owner.id, p_days: 7 }, null, true);
  let business = await draft(owner, "Synthetic Auto Workshop");
  const apply = (input, user = owner) => applyToFoundationOrganisation(typed(user), input);
  const base = {
    organisation_id: org,
    post_id: business.id,
    programme_id: programme.id,
    share_representative_name: false,
    consent: true,
    reason: "We are members of the local chamber.",
  };
  await assert.rejects(apply({ ...base, consent: false }), FoundationOrganisationError);
  await assert.rejects(apply(base, orgAdmin), rejectsWith("not_found"));
  // Nobody we have not ID-reviewed reaches an organisation.
  const unreviewedPost = await call(
    "create_core_draft",
    { p_kind: "business", p_area: "business", p_category_key: "automotive_services", p_detail: {} },
    unverified
  );
  await assert.rejects(
    apply({ ...base, post_id: unreviewedPost.id }, unverified),
    rejectsWith("verification_required")
  );
  const application = await apply(base);
  assert.equal(application.status, "submitted");
  await assert.rejects(apply(base), rejectsWith("conflict"));
  // One open request per business, whichever of its posts it comes from.
  const secondPost = await draft(
    owner,
    "Synthetic Market Item",
    "listing",
    "market",
    sql(
      "select category_key from private.post_category_contracts where kind='listing' and area='market' order by category_key limit 1;"
    )
  );
  await assert.rejects(apply({ ...base, post_id: secondPost.id }), rejectsWith("conflict"));
  const adminNotices = (kind) =>
    sql(
      "select count(*) from private.notifications where account_id='" +
        orgAdmin.id +
        "' and kind='" +
        kind +
        "' and organisation_id='" +
        org +
        "';"
    );
  assert.equal(adminNotices("organisation_application_received"), "1");
  assert.equal(
    sql(
      "select count(*) from private.outbox_events where owner_id='" +
        orgAdmin.id +
        "' and kind='organisation_application_received' and subject_id='" +
        application.id +
        "';"
    ),
    "1"
  );
  record("organisations-consented-reviewed-application-any-section-admin-notice-and-email");

  stage("organisations administrator review");
  await assert.rejects(
    readFoundationOrganisationApplications(typed(owner), { organisation_id: org }),
    (error) => ["forbidden", "unavailable"].includes(error.reason)
  );
  // Staff no longer see or decide an organisation's requests.
  await assert.rejects(
    readFoundationOrganisationApplications(typed(await commercial.refresh()), {
      organisation_id: org,
    }),
    rejectsWith("forbidden")
  );
  await assert.rejects(
    decideFoundationApplication(typed(await commercial.refresh()), {
      application_id: application.id,
      decision: "approve",
    }),
    rejectsWith("forbidden")
  );
  const list = await readFoundationOrganisationApplications(typed(orgAdmin), {
    organisation_id: org,
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].identity_verified, true);
  assert.equal(list[0].representative_name, null);
  for (const forbidden of ["identity_hmac", "phone", "applicant_id", owner.id])
    assert.equal(JSON.stringify(list).includes(forbidden), false);
  await decideFoundationApplication(typed(orgAdmin), {
    application_id: application.id,
    decision: "request_info",
    note: "Please add your membership number.",
  });
  // Someone other than the applicant cannot see or answer the request.
  const foreign = await rpc(
    "update_my_application",
    { p_application: application.id, p_action: "respond", p_response: "Member 12345" },
    orgAdmin.token
  );
  assert.equal(foreign.status, 200);
  assert.equal(foreign.data, null);
  await call(
    "update_my_application",
    { p_application: application.id, p_action: "respond", p_response: "Member number 12345" },
    owner
  );
  // A decline needs a reason the business sees.
  refused(
    await rpc(
      "org_decide_application",
      { p_application: application.id, p_decision: "decline" },
      orgAdmin.token
    ),
    400,
    "reason_required"
  );
  const approved = await decideFoundationApplication(typed(orgAdmin), {
    application_id: application.id,
    decision: "approve",
  });
  assert.ok(approved.affiliation_id);
  await assert.rejects(
    decideFoundationApplication(typed(orgAdmin), {
      application_id: application.id,
      decision: "decline",
      note: "Too late to decline (synthetic).",
    }),
    rejectsWith("conflict")
  );
  assert.equal(
    sql(
      "select account_id='" +
        owner.id +
        "' from private.organisation_affiliations where id='" +
        approved.affiliation_id +
        "';"
    ),
    "t"
  );
  const links = await readFoundationOrganisationLinks(typed(owner));
  // An institution's link: the fixed "Member of" wording.
  assert.equal(links.affiliations[0].label, "Member of Synthetic Chamber");
  assert.equal(
    (await readFoundationOrganisationLinks(typed(orgAdmin))).administers[0].role,
    "owner"
  );
  assert.equal(
    sql(
      "select count(*) from private.notifications where account_id='" +
        owner.id +
        "' and kind='organisation_application_decided';"
    ),
    "2"
  );
  assert.equal(
    sql(
      "select count(*) from private.outbox_events where owner_id='" +
        owner.id +
        "' and kind='organisation_application_decided';"
    ),
    "2"
  );
  record("organisations-admin-only-review-decline-reason-info-request-and-approval");

  stage("organisations no self-approval");
  const ownPost = await draft(orgAdmin, "Synthetic Admin's Own Shop");
  const ownApplication = await apply({ ...base, post_id: ownPost.id }, orgAdmin);
  await assert.rejects(
    decideFoundationApplication(typed(orgAdmin), {
      application_id: ownApplication.id,
      decision: "approve",
    }),
    rejectsWith("self_approval")
  );
  // A second account of the same person cannot hold an accepted ID review
  // at the same time (one active fingerprint), so the account check covers it.
  record("organisations-no-self-approval-on-your-own-business");

  stage("organisations the tag shows on paid posts only");
  assert.deepEqual(
    await readFoundationPostAffiliations(publicApi, { post_ids: [business.id] }),
    []
  );
  business = await publishFixturePost({
    call: (n, b, u) => call(n, b, u ?? owner),
    sql,
    post: business,
    reviewer,
  });
  // Live on the free 7-day post: no tag.
  assert.deepEqual(
    await readFoundationPostAffiliations(publicApi, { post_ids: [business.id] }),
    []
  );
  // A paid post shows it.
  grantPaidPlaces(sql, paidOwner.id, "business", 2);
  let paidPost = await draft(paidOwner, "Synthetic Paid Workshop");
  const paidApplication = await apply(
    { ...base, post_id: paidPost.id, programme_id: undefined },
    paidOwner
  );
  const paidLink = (
    await decideFoundationApplication(typed(orgAdmin), {
      application_id: paidApplication.id,
      decision: "approve",
    })
  ).affiliation_id;
  paidPost = await publishFixturePost({
    call: (n, b, u) => call(n, b, u ?? paidOwner),
    sql,
    post: paidPost,
    reviewer,
  });
  assert.equal(
    sql(
      "select e.source from private.post_activations a join private.entitlements e on e.id=a.entitlement_id where a.post_id='" +
        paidPost.id +
        "' and a.released_at is null;"
    ),
    "retail_paid"
  );
  let badges = await readFoundationPostAffiliations(publicApi, { post_ids: [paidPost.id] });
  assert.equal(badges.length, 1);
  assert.equal(badges[0].organisation_slug, slug);
  assert.equal(badges[0].label, "Member of Synthetic Chamber");
  assert.equal(badges[0].logo_object_key, image.object_key);
  assert.equal(
    (await readFoundationOrganisationDirectory(publicApi)).find((x) => x.slug === slug)
      .live_businesses,
    1
  );
  assert.deepEqual((await readFoundationPublicOrganisation(publicApi, { slug })).live_by_section, {
    market: 0,
    business: 1,
    tourism_events: 0,
  });
  // The organisation filter finds only tagged posts.
  const found = await call(
    "search_posts",
    { p_request: { organisation: slug, ids_only: true } },
    null
  );
  const foundIds = JSON.stringify(found);
  assert.equal(foundIds.includes(paidPost.id), true);
  assert.equal(foundIds.includes(business.id), false);
  // A payment that is reversed takes the tag away.
  sql(
    "set session_replication_role=replica; update private.payments set status='refunded' where id=(select e.payment_id from private.post_activations a join private.entitlements e on e.id=a.entitlement_id where a.post_id='" +
      paidPost.id +
      "' and a.released_at is null); set session_replication_role=origin;"
  );
  assert.deepEqual(
    await readFoundationPostAffiliations(publicApi, { post_ids: [paidPost.id] }),
    []
  );
  sql(
    "set session_replication_role=replica; update private.payments set status='complete' where id=(select e.payment_id from private.post_activations a join private.entitlements e on e.id=a.entitlement_id where a.post_id='" +
      paidPost.id +
      "' and a.released_at is null); set session_replication_role=origin;"
  );
  assert.equal(
    (await readFoundationPostAffiliations(publicApi, { post_ids: [paidPost.id] })).length,
    1
  );
  record("organisations-tag-only-on-paid-posts-filter-and-counts-agree");

  stage("organisations member until, removal and leaving");
  const setUntil = (value) => act(orgAdmin, "set_member_until", paidLink, value);
  refused(await setUntil("2000-01-01"), 400, "affiliation_invalid");
  const today = sql("select internal.customer_invoice_day(statement_timestamp());");
  assert.equal((await setUntil(today)).status, 200);
  // The membership ends on its "member until" day.
  assert.deepEqual(
    await readFoundationPostAffiliations(publicApi, { post_ids: [paidPost.id] }),
    []
  );
  assert.equal((await setUntil(null)).status, 200);
  assert.equal(
    (await readFoundationPostAffiliations(publicApi, { post_ids: [paidPost.id] })).length,
    1
  );
  // The ending email is queued once, 14 days before.
  const soon = sql("select internal.customer_invoice_day(statement_timestamp())+10;");
  assert.equal((await setUntil(soon)).status, 200);
  for (let i = 0; i < 2; i++) await call("sweep_sponsorships", { p_limit: 50 }, null, true);
  assert.equal(
    sql(
      "select count(*) from private.outbox_events where kind='organisation_membership_ending' and subject_id='" +
        paidLink +
        "';"
    ),
    "1"
  );
  refused(await act(orgAdmin, "revoke", paidLink, null, "no"), 400, "reason_required");
  assert.equal(
    (await act(orgAdmin, "revoke", paidLink, null, "Membership lapsed (synthetic).")).status,
    200
  );
  assert.deepEqual(
    await readFoundationPostAffiliations(publicApi, { post_ids: [paidPost.id] }),
    []
  );
  const workspace = await call("get_frontend_affiliation_workspace", {}, paidOwner);
  const ended = workspace.affiliations.find((x) => x.id === paidLink);
  assert.deepEqual(
    [ended.status, ended.revoke_reason, ended.can_leave],
    ["revoked", "Membership lapsed (synthetic).", false]
  );
  assert.equal(
    sql(
      "select count(*) from private.outbox_events where kind='organisation_membership_ended' and subject_id='" +
        paidLink +
        "';"
    ),
    "1"
  );
  // The business leaves on its own.
  await assert.rejects(
    leaveFoundationOrganisation(typed(paidOwner), { affiliation_id: approved.affiliation_id }),
    rejectsWith("not_found")
  );
  assert.deepEqual(
    await leaveFoundationOrganisation(typed(owner), { affiliation_id: approved.affiliation_id }),
    { id: approved.affiliation_id, status: "ended" }
  );
  assert.equal(
    sql(
      "select count(*) from private.notifications where account_id='" +
        owner.id +
        "' and kind='organisation_affiliation_ended';"
    ),
    "0"
  );
  record("organisations-member-until-ending-email-once-removal-reason-shown-and-leave");

  stage("organisations business invitation link");
  const businessInvite = token();
  const made = await act(orgAdmin, "invite_business", null, hash(businessInvite));
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const businessPreview = await call(
    "preview_organisation_invite",
    { p_token_hash: hash(businessInvite) },
    joiner
  );
  assert.deepEqual(
    [businessPreview.purpose, businessPreview.email, businessPreview.for_you],
    ["business", null, false]
  );
  // An administrator link is not a business link, and the other way round.
  await assert.rejects(
    acceptFoundationOrganisationInvite(typed(joiner), { token: businessInvite }),
    rejectsWith("invite_invalid")
  );
  await assert.rejects(
    joinFoundationOrganisationByInvite(typed(orgAdmin), { token: businessInvite, consent: true }),
    rejectsWith("self_approval")
  );
  await assert.rejects(
    joinFoundationOrganisationByInvite(typed(unverified), { token: businessInvite, consent: true }),
    rejectsWith("verification_required")
  );
  const joined = await joinFoundationOrganisationByInvite(typed(joiner), {
    token: businessInvite,
    consent: true,
    member_reference: "CH-0042",
  });
  assert.equal(joined.organisation_slug, slug);
  await assert.rejects(
    joinFoundationOrganisationByInvite(typed(paidOwner), { token: businessInvite, consent: true }),
    rejectsWith("invite_invalid")
  );
  assert.equal(
    sql(
      "select affiliation_type||':'||(post_id is null)::text from private.organisation_affiliations where id='" +
        joined.affiliation_id +
        "';"
    ),
    "member:true"
  );
  record("organisations-business-invite-single-use-consent-and-approval");

  stage("organisations report, staff view, audit and sole owner");
  const report = await readFoundationOrganisationReport(typed(orgAdmin), { organisation_id: org });
  assert.equal(report.businesses, 1);
  assert.equal(report.id_reviewed, 1);
  for (const hidden of [joiner.id, owner.id, paidOwner.id, "identity_hmac"])
    assert.equal(JSON.stringify(report).includes(hidden), false);
  await assert.rejects(
    readFoundationOrganisationReport(typed(await commercial.refresh()), { organisation_id: org }),
    rejectsWith("forbidden")
  );
  const view = (await staff("staff_get_organisation", { p_id: org })).data;
  assert.equal(view.admins.length, 1);
  assert.equal(JSON.stringify(view).includes(email(unverified)), false);
  assert.equal(view.open_invites.length, 1);
  assert.equal(
    (await staff("add_organisation_note", { p_org: org, p_note: "Synthetic follow-up call." }))
      .status,
    200
  );
  assert.ok(
    Number(
      sql("select count(*) from private.organisation_events where organisation_id='" + org + "';")
    ) >= 8
  );
  sqlFails(
    "update private.organisation_events set reason='x' where organisation_id='" + org + "';",
    "23514"
  );
  for (const who of [orgAdmin, owner])
    assert.equal((await rpc("staff_get_organisation", { p_id: org }, who.token)).status, 403);
  // The only administrator of a live organisation stays until another joins.
  refused(
    await staff("remove_organisation_admin", {
      p_org: org,
      p_account: orgAdmin.id,
      p_reason: reason,
    }),
    409,
    "sole_organisation_owner"
  );
  await update({ programme_status: "ended" });
  assert.equal(
    (
      await staff("remove_organisation_admin", {
        p_org: org,
        p_account: orgAdmin.id,
        p_reason: reason,
      })
    ).status,
    200
  );
  await assert.rejects(
    readFoundationOrganisationApplications(typed(orgAdmin), { organisation_id: org })
  );
  record("organisations-report-counts-only-staff-view-append-only-audit-and-sole-owner");
}

// Sponsor invoices and institution self-registration
// (20261203200027_sponsors_and_institutions.sql).
export async function testOrganisationInvoicesAndRegistrations(world) {
  const { createUser, createStaff, rpc, sql, record, stage } = world;
  const issuer = world.admin;
  const marker = await createStaff("org-invoice-marker", "admin");
  await world.fixture.ready(marker);
  const member = await createUser("org-registrant");
  await world.fixture.ready(member);
  const refused = (response, status, detail) => {
    assert.equal(response.status, status, JSON.stringify(response.data));
    if (detail) assert.equal(response.data.details, detail);
    return response;
  };
  const ok = (response) => {
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data;
  };

  stage("organisations sponsor invoice: issue, then another staff member marks it paid");
  sql(
    "update private.invoice_merchant_config set registration_status='not_registered',confirmed_at=coalesce(confirmed_at,now()) where singleton;"
  );
  const slug = "synthetic-funder-" + randomBytes(3).toString("hex");
  const org = ok(
    await rpc(
      "create_organisation",
      {
        p_slug: slug,
        p_name: "Synthetic Funder",
        p_type: "enterprise_development",
        p_reason: "Synthetic funder setup",
      },
      (await issuer.refresh()).token
    )
  ).id;
  const issue = (body) =>
    rpc(
      "issue_organisation_invoice",
      {
        p_org: org,
        p_places: 25,
        p_term_days: 90,
        p_purchase_order: "PO-2026-001",
        p_reason: "Synthetic sponsor invoice",
        p_request_id: randomUUID(),
        ...body,
      },
      issuer.token
    );
  refused(await issue({ p_places: 12 }), 400, "invoice_issue_invalid");
  refused(await issue({ p_term_days: 30 }), 400, "invoice_issue_invalid");
  refused(await issue({ p_purchase_order: "" }), 400, "invoice_issue_invalid");
  // A member is refused by the staff check.
  assert.equal(
    (
      await rpc(
        "issue_organisation_invoice",
        {
          p_org: org,
          p_places: 10,
          p_term_days: 90,
          p_purchase_order: "PO-1",
          p_reason: "Synthetic reason",
          p_request_id: randomUUID(),
        },
        member.token
      )
    ).status,
    403
  );
  const request = randomUUID();
  const invoice = ok(await issue({ p_places: 250, p_term_days: 180, p_request_id: request }));
  // R150 x 250 places x 6 periods of 30 days = R225,000.
  assert.equal(invoice.total_cents, 22500000);
  assert.equal(invoice.purchase_order, "PO-2026-001");
  assert.equal(invoice.organisation_id, org);
  assert.match(invoice.invoice_number, /^VM-\d{4}-\d{6}$/);
  assert.equal(
    ok(await issue({ p_places: 250, p_term_days: 180, p_request_id: request })).repeated,
    true
  );
  const mark = (who, body = {}) =>
    rpc(
      "mark_organisation_invoice_paid",
      {
        p_invoice: invoice.invoice_id,
        p_bank_reference: "FNB SPONSOR 0001",
        p_cleared_on: sql("select internal.customer_invoice_day(now())::text;"),
        p_reason: "Synthetic transfer cleared",
        ...body,
      },
      who.token
    );
  // Four eyes: the issuer cannot also mark it paid.
  refused(await mark(await issuer.refresh()), 403, "staff_same_identity");
  refused(
    await mark(await marker.refresh(), { p_cleared_on: "2000-01-01" }),
    400,
    "cleared_date_invalid"
  );
  const paid = ok(await mark(await marker.refresh()));
  assert.equal(paid.status, "paid");
  assert.equal(
    sql(
      "select programme_status||':'||sponsored_capacity||':'||(programme_ends_at>now()+interval '179 days')::text from private.organisations where id='" +
        org +
        "';"
    ),
    "active_paid:250:true"
  );
  assert.equal(
    sql(
      "select (owner_id is null)::text||':'||provider||':'||amount_cents||':'||(snapshot->>'marked_by') from private.payments where id='" +
        paid.payment_id +
        "';"
    ),
    "true:invoice:22500000:" + marker.id
  );
  refused(await mark(await marker.refresh()), 409, "invoice_not_issued");
  record("organisations-sponsor-invoice-issue-four-eyes-mark-paid-switches-places-on");

  stage("organisations sponsor invoice: a second invoice adds its places on its own dates");
  const second = ok(await issue({ p_places: 10, p_term_days: 90, p_request_id: randomUUID() }));
  const paidSecond = ok(
    await rpc(
      "mark_organisation_invoice_paid",
      {
        p_invoice: second.invoice_id,
        p_bank_reference: "FNB SPONSOR 0002",
        p_cleared_on: sql("select internal.customer_invoice_day(now())::text;"),
        p_reason: "Synthetic transfer cleared",
      },
      (await marker.refresh()).token
    )
  );
  assert.equal(paidSecond.status, "paid");
  const programme = () =>
    sql(
      "select programme_status||':'||sponsored_capacity||':'||(programme_ends_at>now()+interval '179 days')::text from private.organisations where id='" +
        org +
        "';"
    );
  // Added to the running places; the programme keeps the later end.
  assert.equal(programme(), "active_paid:260:true");
  // The first invoice's places reach their end: the sweep takes them off
  // once, and the second invoice's places run on.
  sql(
    // Time passes for the first invoice's places (a kept payment record
    // refuses changes, so the guard is set aside for this test step only).
    "set session_replication_role=replica; update private.payments set snapshot=jsonb_set(snapshot,'{places_until}',to_jsonb(now()-interval '1 minute')) where id='" +
      paid.payment_id +
      "'; set session_replication_role=origin; update private.organisations set programme_starts_at=now()-interval '181 days' where id='" +
      org +
      "';"
  );
  sql("select internal.sweep_sponsorships(100);");
  sql("select internal.sweep_sponsorships(100);");
  assert.equal(programme(), "active_paid:10:true");
  record("organisations-sponsor-invoice-second-invoice-adds-places-each-on-its-own-dates");

  stage(
    "organisations sponsor invoice: an invoice paid after the programme ended keeps its places"
  );
  const lapsed = ok(
    await rpc(
      "create_organisation",
      {
        p_slug: "synthetic-lapsed-" + randomBytes(3).toString("hex"),
        p_name: "Synthetic Lapsed Funder",
        p_type: "enterprise_development",
        p_reason: "Synthetic funder setup",
      },
      (await issuer.refresh()).token
    )
  ).id;
  const payOrg = async (places, reference) => {
    const made = ok(await issue({ p_org: lapsed, p_places: places, p_request_id: randomUUID() }));
    return ok(
      await rpc(
        "mark_organisation_invoice_paid",
        {
          p_invoice: made.invoice_id,
          p_bank_reference: reference,
          p_cleared_on: sql("select internal.customer_invoice_day(now())::text;"),
          p_reason: "Synthetic transfer cleared",
        },
        (await marker.refresh()).token
      )
    );
  };
  const first = await payOrg(25, "FNB LAPSED 0001");
  // Invoice A's places and the programme end together, and time passes.
  sql(
    "set session_replication_role=replica; update private.payments set snapshot=jsonb_set(snapshot,'{places_until}',to_jsonb(now()-interval '1 minute')) where id='" +
      first.payment_id +
      "'; set session_replication_role=origin; update private.organisations set programme_starts_at=now()-interval '91 days',programme_ends_at=now()-interval '1 minute' where id='" +
      lapsed +
      "';"
  );
  sql("select internal.sweep_sponsorships(100);");
  // Invoice B is paid after the programme ended: a new run with B's places.
  await payOrg(10, "FNB LAPSED 0002");
  sql("select internal.sweep_sponsorships(100);");
  sql("select internal.sweep_sponsorships(100);");
  assert.equal(
    sql(
      "select programme_status||':'||sponsored_capacity from private.organisations where id='" +
        lapsed +
        "';"
    ),
    "active_paid:10"
  );
  // Follow-up 318 (20261206090100): the new run marked invoice A's places
  // ended, so a hand edit moving the run's start before A's end never takes
  // A's places off B's run.
  assert.equal(
    sql(
      "select count(*) from private.organisation_events where subject_id='" +
        first.invoice_id +
        "' and action='invoice_places_ended';"
    ),
    "1"
  );
  sql(
    "update private.organisations set programme_starts_at=now()-interval '100 days' where id='" +
      lapsed +
      "';"
  );
  sql("select internal.sweep_sponsorships(100);");
  assert.equal(
    sql(
      "select programme_status||':'||sponsored_capacity from private.organisations where id='" +
        lapsed +
        "';"
    ),
    "active_paid:10"
  );
  record("organisations-sponsor-invoice-paid-after-the-programme-ended-keeps-its-places");

  stage("organisations institution self-registration");
  const register = (who, body = {}) =>
    rpc(
      "register_institution",
      {
        p_name: "Synthetic Tourism Association",
        p_type: "tourism_association",
        p_website: "https://tourism.example.org",
        p_official_email: "info@tourism.example.org",
        p_letter_digest: "c".repeat(64),
        p_letter_mime: "application/pdf",
        ...body,
      },
      who.token
    );
  const unreviewed = await createUser("org-registrant-unreviewed");
  refused(await register(unreviewed), 412, "verification_required");
  refused(await register(member, { p_type: "municipality" }), 400, "registration_invalid");
  const made = ok(await register(member));
  assert.equal(made.completed, false);
  // The same request again answers the same registration.
  assert.equal(ok(await register(member)).registration_id, made.registration_id);
  refused(await register(member, { p_letter_digest: "d".repeat(64) }), 409, "registration_open");
  const staffList = ok(
    await rpc("get_staff_organisation_registrations", {}, (await issuer.refresh()).token)
  );
  const row = staffList.find((x) => x.id === made.registration_id);
  assert.deepEqual([row.status, row.letter_ready], ["submitted", false]);
  assert.equal(JSON.stringify(row).includes(member.id), false);
  assert.equal((await rpc("get_staff_organisation_registrations", {}, member.token)).status, 403);
  // The letter is not open until it is stored.
  refused(
    await rpc(
      "authorize_registration_letter",
      { p_registration: made.registration_id },
      issuer.token
    ),
    404,
    "registration_unavailable"
  );
  // The letter is stored (as the website does before staff decide).
  const letterCase = sql(
    "select letter_case_id from private.organisation_registrations where id='" +
      made.registration_id +
      "';"
  );
  assert.equal(
    sql("select kind from private.evidence_cases where id='" + letterCase + "';"),
    "registration"
  );
  sql(
    "update private.evidence_artifacts set state='uploaded',sha256=repeat('c',64),content_sha256=repeat('c',64),size_bytes=1000,state_changed_at=now() where case_id='" +
      letterCase +
      "'; update private.evidence_artifacts set state='clean',state_changed_at=now() where case_id='" +
      letterCase +
      "';"
  );
  const decide = (decision, reason = "Switchboard call made 3 Dec (synthetic).") =>
    rpc(
      "decide_organisation_registration",
      { p_registration: made.registration_id, p_decision: decision, p_reason: reason },
      issuer.token
    );
  refused(await decide("refuse", "no"), 400, "reason_required");
  const approved = ok(await decide("approve"));
  assert.equal(approved.status, "approved");
  assert.equal(
    sql(
      "select o.programme_status||':'||a.role||':'||(o.agreement_accepted_at is null)::text from private.organisations o join private.organisation_admins a on a.organisation_id=o.id where o.id='" +
        approved.organisation_id +
        "' and a.account_id='" +
        member.id +
        "';"
    ),
    "affiliation_only:owner:true"
  );
  refused(await decide("refuse"), 409, "registration_state");
  assert.equal(
    sql(
      "select count(*) from private.outbox_events where kind='organisation_registration_decided' and owner_id='" +
        member.id +
        "';"
    ),
    "1"
  );
  // The letter sits in its own kind of case (not a business check waiting),
  // and staff opening it is logged.
  assert.equal(
    ok(
      await rpc(
        "authorize_registration_letter",
        { p_registration: made.registration_id },
        (await issuer.refresh()).token
      )
    ).case_id,
    letterCase
  );
  assert.equal(
    sql(
      "select count(*) from private.evidence_access_log where case_id='" +
        letterCase +
        "' and staff_id='" +
        issuer.id +
        "';"
    ),
    "1"
  );
  record("organisations-institution-registration-review-approval-creates-membership-only-owner");

  stage("organisations erasure and retention remove a member's links and registrations");
  const leaving = await createUser("org-erased-member");
  await world.fixture.ready(leaving);
  const leavingRegistration = ok(
    await register(leaving, { p_name: "Synthetic Chamber Leaving" })
  ).registration_id;
  sql(
    "insert into private.organisation_affiliations(organisation_id,account_id,status,confirmed_at,confirmed_by) values('" +
      org +
      "','" +
      leaving.id +
      "','active',now(),'" +
      issuer.id +
      "');"
  );
  const leavingCases = () =>
    sql(
      "select count(*) from private.evidence_cases where subject_id='" +
        leaving.id +
        "' and kind='registration';"
    );
  assert.equal(leavingCases(), "1");
  sql(`select internal.close_account_now('${leaving.id}','member','${leaving.id}');`);
  sql(
    `update private.account_erasures set closed_at=closed_at-interval '31 days',erase_after=erase_after-interval '31 days' where user_id='${leaving.id}';
     update private.account_closures set closed_at=closed_at-interval '31 days',evidence_delete_after=evidence_delete_after-interval '31 days' where user_id='${leaving.id}';`
  );
  sql(`select internal.erase_closed_account('${leaving.id}','sweep');`);
  assert.equal(
    sql(
      `select (erased_at is not null)::text||':'||coalesce(blocked_reason,'') from private.account_erasures where user_id='${leaving.id}';`
    ),
    "true:"
  );
  assert.equal(
    sql(
      `select (select count(*) from private.organisation_affiliations where account_id='${leaving.id}')
        +(select count(*) from private.organisation_registrations where id='${leavingRegistration}' or applicant_id='${leaving.id}');`
    ),
    "0"
  );
  assert.equal(
    sql(
      `select string_agg(distinct status,',') from private.evidence_cases where subject_id='${leaving.id}' and kind='registration';`
    ),
    "closed"
  );
  // Five years on, once the files are deleted, verification retention removes
  // the cases too, the letter case included, without an error.
  sql(
    `update private.account_closures set closed_at=closed_at-interval '6 years',evidence_delete_after=evidence_delete_after-interval '6 years' where user_id='${leaving.id}';
     update private.evidence_artifacts set state='cleanup_required' where owner_id='${leaving.id}' and state<>'deleted';
     update private.evidence_artifacts set state='deleted',deleted_at=now() where owner_id='${leaving.id}' and state='cleanup_required';`
  );
  sql("select internal.run_retention(100);");
  assert.equal(leavingCases(), "0");
  record("organisations-erasure-and-retention-remove-links-registrations-and-letter-cases");
}

/**
 * The three staff organisation commands the restored staff workspace calls
 * (launch checklist item 97), as PostgREST calls them: saving an organisation
 * profile (save_frontend_organisation_profile), revoking an administrator
 * invitation (revoke_organisation_invite) and listing an organisation's
 * programme showcases (staff_list_programme_showcases). Only staff with
 * organisation:manage (an admin) run them; a governor, a verified member,
 * the admin's own session before its authenticator code and anyone signed
 * out are refused, and a refusal changes nothing.
 */
export async function testStaffOrganisationCommands(world) {
  const { createUser, rpc, sql, record, stage } = world;
  const admin = world.admin;
  const member = await createUser("org-staff-member");
  const invitedA = await createUser("org-staff-invited-a");
  const invitedB = await createUser("org-staff-invited-b");
  for (const who of [member, invitedA, invitedB]) await world.fixture.ready(who);
  const reason = "Synthetic staff organisation check";
  const asAdmin = async (name, body) => {
    await admin.refresh();
    return rpc(name, body, admin.token);
  };
  const ok = (response) => {
    assert.equal(response.status, 200, JSON.stringify(response.data));
    return response.data;
  };
  const refused = (response, status, detail) => {
    assert.equal(response.status, status, JSON.stringify(response.data));
    if (detail) assert.equal(response.data.details, detail);
  };
  /** Each caller without organisation:manage, with the status it is refused with. */
  const outsiders = async () => {
    await world.reviewer.refresh();
    return [
      [world.reviewer.token, 403],
      [member.token, 403],
      [admin.aal1, 403],
      [null, 401],
    ];
  };
  const suffix = () => randomBytes(3).toString("hex");
  const orgRow = (id) =>
    sql(
      `select slug||'|'||name||'|'||coalesce(description,'')||'|'||is_public||'|'||admin_limit||'|'||revision from private.organisations where id='${id}';`
    );
  const events = (org, action) =>
    sql(
      `select count(*) from private.organisation_events where organisation_id='${org}' and action='${action}';`
    );

  stage("save_frontend_organisation_profile: staff only, allowlisted, private on creation");
  const slugA = "synthetic-staff-a-" + suffix();
  const create = (slug, patch, who = admin.token, why = reason) =>
    rpc("save_frontend_organisation_profile", { p_slug: slug, p_patch: patch, p_reason: why }, who);
  // A complete new profile: each refusal below differs from it in one rule.
  const base = { name: "Synthetic Chamber", organisation_type: "other" };
  for (const [who, status] of await outsiders()) refused(await create(slugA, base, who), status);
  // A bad address, a key outside the allowlist, or a visibility switch on a
  // new organisation (it stays private until reviewed).
  const privateUntilReviewed = "new organisations are private until reviewed";
  for (const [slug, patch, message] of [
    ["Bad Slug", base],
    [slugA, { ...base, admin_limit: 50 }],
    [slugA, { ...base, programme_status: "active_paid" }],
    [slugA, { ...base, is_public: true }, privateUntilReviewed],
    [slugA, { ...base, show_on_home: true }, privateUntilReviewed],
  ]) {
    await admin.refresh();
    const response = await create(slug, patch);
    refused(response, 400, "organisation_invalid");
    if (message) assert.equal(response.data.message, message);
  }
  // A creation that fails after its first step (the organisation row is
  // inserted, then the profile is refused) leaves nothing behind.
  const halfMade = "synthetic-staff-half-" + suffix();
  const allEvents = () => sql("select count(*) from private.organisation_events;");
  const eventsBefore = allEvents();
  await admin.refresh();
  const halfResponse = await create(halfMade, { ...base, website: "not-a-url" });
  assert.equal(sql(`select count(*) from private.organisations where slug='${halfMade}';`), "0");
  assert.equal(allEvents(), eventsBefore);
  refused(halfResponse, 400, "organisation_invalid");
  await admin.refresh();
  refused(await create(slugA, base, admin.token, "no"), 400, "reason_required");
  // An id needs its expected revision.
  refused(
    await asAdmin("save_frontend_organisation_profile", {
      p_slug: slugA,
      p_patch: base,
      p_reason: reason,
      p_id: randomUUID(),
    }),
    400,
    "organisation_invalid"
  );
  assert.equal(sql(`select count(*) from private.organisations where slug='${slugA}';`), "0");
  await admin.refresh();
  const made = ok(
    await create(slugA, {
      name: "Synthetic Staff Chamber",
      organisation_type: "chamber_of_commerce",
      description: "Synthetic chamber for staff checks.",
    })
  );
  assert.deepEqual(made, { id: made.id, slug: slugA, revision: 2 });
  assert.equal(
    orgRow(made.id),
    `${slugA}|Synthetic Staff Chamber|Synthetic chamber for staff checks.|false|3|2`
  );
  assert.equal(events(made.id, "organisation_created"), "1");
  assert.equal(events(made.id, "organisation_updated"), "1");
  await admin.refresh();
  const other = ok(
    await create("synthetic-staff-b-" + suffix(), {
      name: "Synthetic Other Chamber",
      organisation_type: "other",
    })
  );
  // A new organisation cannot take an address already used.
  await admin.refresh();
  refused(await create(other.slug, base), 409, "organisation_slug_taken");
  const save = (who, id, expected, slug, patch) =>
    rpc(
      "save_frontend_organisation_profile",
      { p_slug: slug, p_patch: patch, p_reason: reason, p_id: id, p_expected: expected },
      who
    );
  const before = orgRow(made.id);
  for (const [who, status] of await outsiders())
    refused(await save(who, made.id, 2, slugA, { description: "Outsider edit." }), status);
  await admin.refresh();
  refused(
    await save(admin.token, made.id, 1, slugA, { description: "Stale edit." }),
    409,
    "organisation_changed"
  );
  await admin.refresh();
  refused(
    await save(admin.token, made.id, 2, slugA, { description: "Limit edit.", admin_limit: 50 }),
    400,
    "organisation_invalid"
  );
  await admin.refresh();
  refused(
    await save(admin.token, made.id, 2, other.slug, { description: "Taken address." }),
    409,
    "organisation_slug_taken"
  );
  await admin.refresh();
  refused(
    await save(admin.token, randomUUID(), 1, slugA, { description: "Nobody." }),
    404,
    "organisation_unavailable"
  );
  assert.equal(orgRow(made.id), before);
  const renamed = slugA + "-new";
  await admin.refresh();
  assert.deepEqual(
    ok(
      await save(admin.token, made.id, 2, renamed, {
        description: "Synthetic edited description.",
      })
    ),
    { id: made.id, slug: renamed, revision: 3 }
  );
  assert.equal(
    orgRow(made.id),
    `${renamed}|Synthetic Staff Chamber|Synthetic edited description.|false|3|3`
  );
  assert.equal(events(made.id, "organisation_updated"), "2");
  // Once it exists, staff may publish it at the current revision.
  await admin.refresh();
  assert.deepEqual(ok(await save(admin.token, made.id, 3, renamed, { is_public: true })), {
    id: made.id,
    slug: renamed,
    revision: 4,
  });
  assert.equal(
    orgRow(made.id),
    `${renamed}|Synthetic Staff Chamber|Synthetic edited description.|true|3|4`
  );
  assert.equal(events(made.id, "organisation_updated"), "3");
  record(
    "organisation-profile-save-staff-only-allowlisted-private-new-revision-fenced-slug-unique"
  );

  stage("revoke_organisation_invite: staff only, an open invitation, once, with a reason");
  const tokenHash = () => createHash("sha256").update(randomBytes(32)).digest("hex");
  const invite = async (user) => {
    const hashed = tokenHash();
    const result = ok(
      await asAdmin("invite_organisation_admin", {
        p_org: made.id,
        p_email: user.email,
        p_token_hash: hashed,
        p_reason: reason,
      })
    );
    return { id: result.invite_id, hashed };
  };
  const inviteRow = (id) =>
    sql(
      `select (accepted_at is not null)::text||'|'||(revoked_at is not null)::text||'|'||coalesce(revoked_by::text,'') from private.organisation_invites where id='${id}';`
    );
  const revoke = (who, id, why = reason) =>
    rpc("revoke_organisation_invite", { p_invite: id, p_reason: why }, who);
  const open = await invite(invitedA);
  for (const [who, status] of await outsiders()) refused(await revoke(who, open.id), status);
  await admin.refresh();
  refused(await revoke(admin.token, open.id, "no"), 400, "reason_required");
  assert.equal(inviteRow(open.id), "false|false|");
  assert.equal(events(made.id, "admin_invite_revoked"), "0");
  await admin.refresh();
  assert.deepEqual(ok(await revoke(admin.token, open.id)), { invite_id: open.id, revoked: true });
  assert.equal(inviteRow(open.id), `false|true|${admin.id}`);
  assert.equal(events(made.id, "admin_invite_revoked"), "1");
  // A revoked link no longer admits its invited member.
  refused(
    await rpc("accept_organisation_invite", { p_token_hash: open.hashed }, invitedA.token),
    409,
    "invite_invalid"
  );
  await admin.refresh();
  refused(await revoke(admin.token, open.id), 404, "invite_unavailable");
  // An accepted invitation is not revoked: the administrator stays.
  const taken = await invite(invitedB);
  ok(await rpc("accept_organisation_invite", { p_token_hash: taken.hashed }, invitedB.token));
  await admin.refresh();
  refused(await revoke(admin.token, taken.id), 404, "invite_unavailable");
  assert.equal(inviteRow(taken.id), "true|false|");
  assert.equal(
    sql(
      `select count(*) from private.organisation_admins where organisation_id='${made.id}' and account_id='${invitedB.id}';`
    ),
    "1"
  );
  await admin.refresh();
  refused(await revoke(admin.token, randomUUID()), 404, "invite_unavailable");
  assert.equal(events(made.id, "admin_invite_revoked"), "1");
  // An expired, unanswered invitation may still be revoked.
  const expired = await invite(member);
  sql(
    `update private.organisation_invites set expires_at=statement_timestamp()-interval '1 minute' where id='${expired.id}';`
  );
  await admin.refresh();
  assert.deepEqual(ok(await revoke(admin.token, expired.id)), {
    invite_id: expired.id,
    revoked: true,
  });
  assert.equal(inviteRow(expired.id), `false|true|${admin.id}`);
  assert.equal(events(made.id, "admin_invite_revoked"), "2");
  record("organisation-invite-revoke-staff-only-open-invitations-once-with-a-reason");

  stage("staff_list_programme_showcases: staff only, that organisation's showcases only");
  const window = {
    p_starts_at: new Date(Date.now() - 60000).toISOString(),
    p_ends_at: new Date(Date.now() + 30 * 86400000).toISOString(),
  };
  const showcase = async (org, title, order) =>
    ok(
      await asAdmin("save_programme_showcase", {
        p_org: org,
        p_title: title,
        p_placement: "business",
        p_enabled: false,
        ...window,
        p_max_cards: 3,
        p_display_order: order,
        p_sponsored_only: false,
        p_reason: reason,
      })
    ).id;
  const second = await showcase(made.id, "Synthetic second showcase", 20);
  const first = await showcase(made.id, "Synthetic first showcase", 10);
  const elsewhere = await showcase(other.id, "Synthetic other showcase", 1);
  const list = async (org) => ok(await asAdmin("staff_list_programme_showcases", { p_org: org }));
  const listed = await list(made.id);
  // Exactly the keys the website's strict reader takes
  // (src/lib/foundation/staff-directory.ts readFoundationStaffShowcases).
  for (const row of listed)
    assert.deepEqual(Object.keys(row).sort(), [
      "city",
      "display_order",
      "enabled",
      "ends_at",
      "id",
      "max_cards",
      "placement",
      "programme_id",
      "province",
      "revision",
      "sponsored_only",
      "starts_at",
      "title",
      "updated_at",
    ]);
  assert.deepEqual(
    listed.map((s) => [s.id, s.title, s.placement, s.enabled, s.revision]),
    [
      [first, "Synthetic first showcase", "business", false, 1],
      [second, "Synthetic second showcase", "business", false, 1],
    ]
  );
  assert.deepEqual(
    (await list(other.id)).map((s) => s.id),
    [elsewhere]
  );
  assert.deepEqual(await list(randomUUID()), []);
  for (const [who, status] of await outsiders())
    refused(await rpc("staff_list_programme_showcases", { p_org: made.id }, who), status);
  // The organisation's own administrator is not staff.
  refused(await rpc("staff_list_programme_showcases", { p_org: made.id }, invitedB.token), 403);
  record("programme-showcases-staff-list-staff-only-one-organisation-in-display-order");
}
