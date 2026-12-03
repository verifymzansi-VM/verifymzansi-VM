import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { testSponsorshipBusy } from "./foundation-sponsorship-races-checks.mjs";
import {
  acceptFoundationOrganisationInvite,
  applyToFoundationOrganisation,
  decideFoundationApplication,
} from "../../src/lib/foundation/organisations.ts";
import {
  changeFoundationSponsorship,
  readFoundationOrganisationSponsorships,
  readFoundationPostSponsorships,
  readFoundationProgrammeShowcases,
  readMyFoundationSponsorships,
  saveFoundationProgrammeShowcase,
} from "../../src/lib/foundation/organisation-sponsorships.ts";
import { attachFixtureCover, publishFixturePost } from "./foundation-trusted-posting-fixture.mjs";
import { grantPaidPlaces } from "./foundation-organisations-checks.mjs";

// Synthetic local proof of sponsored places, the waiting list, the
// entitlement each place owns, and programme showcases.
export async function testSponsorships(world) {
  const { createUser, rpc, sql, sqlFails, record, stage, controlledSql } = world;
  stage("sponsorships staff, reviewer and verified people");
  const reviewer = world.reviewer;
  const fixture = world.fixture;
  const commercial = world.admin;
  const orgAdmin = await createUser("spon-admin");
  const ownerA = await createUser("spon-owner-a");
  const ownerB = await createUser("spon-owner-b");
  const ownerC = await createUser("spon-owner-c");
  const other = await createUser("spon-other");
  const ownerD = await createUser("spon-owner-d");
  for (const user of [orgAdmin, ownerA, ownerB, ownerC, ownerD]) await fixture.ready(user);
  const typed = (user) => world.api(user);
  const publicApi = world.api(null);
  const call = async (name, body, user, service = false) => {
    const response = await rpc(name, body, user?.token ?? null, service);
    assert.equal(response.status, 200, "sponsorship fixture " + name);
    return response.data;
  };
  const staff = async (name, body) => {
    await commercial.refresh();
    return rpc(name, body, commercial.token);
  };
  const refusedWith = (reason) => (error) =>
    // Compared by the class's stable name: tsx may load the shared module twice,
    // defeating instanceof.
    error?.name === "FoundationOrganisationError" &&
    String(error.message).startsWith("Foundation organisation request failed") &&
    error.reason === reason;
  const one = (query) => sql(query);
  const notifications = (user, kind) =>
    one(
      "select count(*) from private.notifications where account_id='" +
        user.id +
        "' and kind='" +
        kind +
        "';"
    );

  stage("sponsorships programme and administrator");
  const reason = "Synthetic local sponsorship setup";
  const slug = "synthetic-sponsor-" + randomBytes(3).toString("hex");
  const created = await staff("create_organisation", {
    p_slug: slug,
    p_name: "Synthetic Supplier Network",
    p_type: "enterprise_development",
    p_reason: reason,
  });
  assert.equal(created.status, 200);
  const org = created.data.id;
  const patchOrg = async (patch) => {
    const revision = Number(
      one("select revision from private.organisations where id='" + org + "';")
    );
    const result = await staff("update_organisation", {
      p_id: org,
      p_expected_revision: revision,
      p_patch: patch,
      p_reason: reason,
    });
    assert.equal(result.status, 200, "organisation update");
  };
  await patchOrg({
    is_public: true,
    programme_status: "active_paid",
    sponsored_capacity: 1,
    province_id: "gp",
  });
  const programme = (
    await staff("save_organisation_programme", {
      p_org: org,
      p_slug: "supplier-pilot",
      p_name: "Supplier pilot",
      p_reason: reason,
    })
  ).data;
  const plain = randomBytes(32).toString("base64url");
  assert.equal(
    (
      await staff("invite_organisation_admin", {
        p_org: org,
        p_email: one("select email from auth.users where id='" + orgAdmin.id + "';"),
        p_token_hash: createHash("sha256").update(plain).digest("hex"),
        p_reason: reason,
      })
    ).status,
    200
  );
  await acceptFoundationOrganisationInvite(typed(orgAdmin), { token: plain });
  // Listed (and open to requests) once its administrator accepts the agreement.
  await call(
    "execute_frontend_organisation_action",
    { p_org: org, p_item: null, p_action: "accept_agreement", p_value: "sponsor-agreement-v1" },
    orgAdmin
  );

  const business = async (
    owner,
    title,
    area = "business",
    category = "automotive_services",
    activity = undefined
  ) => {
    let post = await call(
      "create_core_draft",
      {
        p_kind: "business",
        p_area: area,
        p_category_key: category,
        ...(activity ? { p_activity_key: activity } : {}),
        p_detail: {},
      },
      owner
    );
    post = await call(
      "save_post_content",
      {
        p_post_id: post.id,
        p_expected_revision: post.revision,
        p_content: {
          title,
          description: "Synthetic local business for sponsorship verification.",
          province_id: "gp",
          city_id: "gp_johannesburg",
        },
      },
      owner
    );
    return attachFixtureCover((n, b, u, s) => call(n, b, u, s), post, owner);
  };
  const affiliate = async (owner, post) => {
    const application = await applyToFoundationOrganisation(typed(owner), {
      organisation_id: org,
      post_id: post.id,
      programme_id: programme.id,
      share_representative_name: false,
      consent: true,
      reason: "We supply the programme partners.",
    });
    return (
      await decideFoundationApplication(typed(orgAdmin), {
        application_id: application.id,
        decision: "approve",
      })
    ).affiliation_id;
  };
  const publish = (owner, post) =>
    publishFixturePost({ call: (n, b, u) => call(n, b, u ?? owner), sql, post, reviewer });
  const sponsorReason = "Supported place for the pilot (synthetic).";
  const sponsor = (affiliation, user = orgAdmin) =>
    changeFoundationSponsorship(typed(user), {
      action: "sponsor",
      affiliation_id: affiliation,
      reason: sponsorReason,
    });
  const status = (id) =>
    one("select status from private.organisation_sponsorships where id='" + id + "';");
  const entitlementOf = (id) =>
    one(
      "select e.source||':'||e.area||':'||e.slot_capacity||':'||e.status from private.entitlements e join private.organisation_sponsorships s on s.entitlement_id=e.id where s.id='" +
        id +
        "';"
    );

  stage("sponsorships authority and capacity");
  let postA = await business(ownerA, "Synthetic Panel Beaters");
  const postB = await business(ownerB, "Synthetic Tyre Centre");
  const affiliationA = await affiliate(ownerA, postA);
  const affiliationB = await affiliate(ownerB, postB);
  for (const user of [other, ownerA, ownerB])
    await assert.rejects(sponsor(affiliationA, user), refusedWith("forbidden"));
  await reviewer.refresh();
  await assert.rejects(sponsor(affiliationA, reviewer), refusedWith("forbidden"));
  const shortReason = await rpc(
    "sponsor_business",
    { p_affiliation: affiliationA, p_reason: "no" },
    orgAdmin.token
  );
  assert.equal(shortReason.status, 400);
  assert.equal(shortReason.data.details, "reason_required");
  const placeA = await sponsor(affiliationA);
  assert.equal(placeA.status, "active");
  assert.equal(placeA.sponsor_type, "organisation");
  assert.equal(entitlementOf(placeA.id), "sponsorship:business:1:active");
  await assert.rejects(sponsor(affiliationA), refusedWith("conflict"));
  const placeB = await sponsor(affiliationB);
  assert.equal(placeB.status, "waitlisted");
  assert.equal(placeB.ends_at, null);
  assert.equal(entitlementOf(placeB.id), "");
  assert.equal(notifications(ownerA, "organisation_sponsorship_activated"), "1");
  record("sponsorship-admin-only-capacity-under-lock-waitlist-and-one-entitlement");

  stage("sponsorships trial register and funding");
  // A sponsored member is bound to the trial register and gets no later trial.
  assert.equal(
    one(
      "select count(*) from private.trial_identities t join private.organisation_sponsorships s on s.entitlement_id=t.entitlement_id where s.id='" +
        placeA.id +
        "' and t.owner_id='" +
        ownerA.id +
        "';"
    ),
    "1"
  );
  const laterTrial = await call(
    "grant_verified_intro_trial",
    { p_owner: ownerA.id, p_days: 7 },
    null,
    true
  );
  assert.deepEqual(laterTrial, { granted: false, reason: "identity_already_used" });
  postA = await publish(ownerA, postA);
  assert.equal(
    one(
      "select e.source from private.post_activations a join private.entitlements e on e.id=a.entitlement_id where a.post_id='" +
        postA.id +
        "' and a.released_at is null;"
    ),
    "sponsorship"
  );
  const badges = await readFoundationPostSponsorships(publicApi, { post_ids: [postA.id] });
  assert.deepEqual(badges, [
    {
      post_id: postA.id,
      organisation_slug: slug,
      organisation_name: "Synthetic Supplier Network",
      label: "Supported by",
    },
  ]);
  record("sponsorship-funds-a-live-post-badge-and-blocks-a-later-intro-trial");
  stage("sponsorship busy retirement and active period invariants");
  await testSponsorshipBusy({
    ...world,
    sql,
    sqlFails,
    controlledSql,
    rpc,
    postId: postA.id,
    sponsorshipId: placeA.id,
    token: orgAdmin.token,
    record,
  });

  stage("sponsorships administrator and owner views");
  const view = await readFoundationOrganisationSponsorships(typed(orgAdmin), {
    organisation_id: org,
  });
  assert.deepEqual([view.capacity, view.active, view.waitlisted], [1, 1, 1]);
  for (const hidden of [ownerA.id, ownerB.id, "identity_hmac", "phone"])
    assert.equal(JSON.stringify(view).includes(hidden), false);
  await assert.rejects(
    readFoundationOrganisationSponsorships(typed(ownerA), { organisation_id: org }),
    refusedWith("forbidden")
  );
  assert.deepEqual(
    (await readMyFoundationSponsorships(typed(ownerA))).map((x) => x.status),
    ["active"]
  );
  assert.deepEqual(
    (await readMyFoundationSponsorships(typed(ownerB))).map((x) => x.status),
    ["waitlisted"]
  );
  assert.deepEqual(await readMyFoundationSponsorships(typed(other)), []);
  record("sponsorship-minimal-admin-list-and-owner-only-own-places");

  stage("sponsorships capacity change, end and affiliation revoke");
  await patchOrg({ sponsored_capacity: 2 });
  assert.equal(status(placeB.id), "active");
  assert.equal(notifications(ownerB, "organisation_sponsorship_activated"), "1");
  const ended = await changeFoundationSponsorship(typed(orgAdmin), {
    action: "end",
    sponsorship_id: placeA.id,
    reason: "Pilot place reassigned (synthetic).",
  });
  assert.equal(ended.status, "ended");
  // Notice period: the tag goes at once, the post stays live to the end of
  // its current 30 days, and the business is emailed.
  const postState = () =>
    one(
      "select p.status||':'||d.is_visible from private.posts p join private.post_search_documents d on d.post_id=p.id where p.id='" +
        postA.id +
        "';"
    );
  assert.equal(entitlementOf(placeA.id), "sponsorship:business:1:active");
  assert.equal(postState(), "live:true");
  assert.notEqual(await call("get_public_post", { p_id: postA.id }, null), null);
  assert.deepEqual(await readFoundationPostSponsorships(publicApi, { post_ids: [postA.id] }), []);
  assert.equal(
    one(
      "select (e.ends_at<=statement_timestamp()+interval '30 days')::text from private.entitlements e join private.organisation_sponsorships s on s.entitlement_id=e.id where s.id='" +
        placeA.id +
        "';"
    ),
    "true"
  );
  assert.equal(notifications(ownerA, "organisation_sponsorship_ended"), "1");
  assert.equal(
    one(
      "select count(*) from private.outbox_events where owner_id='" +
        ownerA.id +
        "' and kind='organisation_membership_ended' and dedupe_key='organisation_place_ended:" +
        placeA.id +
        "';"
    ),
    "1"
  );
  // After those days the sweep releases the place.
  sql(
    "update private.entitlements set starts_at=statement_timestamp()-interval '2 hours',ends_at=statement_timestamp()-interval '1 second' where id=(select entitlement_id from private.organisation_sponsorships where id='" +
      placeA.id +
      "');"
  );
  assert.ok((await call("sweep_sponsorships", { p_limit: 50 }, null, true)).released >= 1);
  assert.equal(entitlementOf(placeA.id), "sponsorship:business:1:revoked");
  assert.equal(postState(), "expired:false");
  assert.equal(await call("get_public_post", { p_id: postA.id }, null), null);
  await assert.rejects(
    changeFoundationSponsorship(typed(orgAdmin), {
      action: "end",
      sponsorship_id: placeA.id,
      reason: "Pilot place reassigned (synthetic).",
    }),
    refusedWith("conflict")
  );
  await call(
    "org_update_affiliation",
    { p_affiliation: affiliationB, p_action: "revoke", p_value: "Supplier left the programme." },
    orgAdmin
  );
  assert.equal(
    one(
      "select status||':'||end_reason from private.organisation_sponsorships where id='" +
        placeB.id +
        "';"
    ),
    "ended:Affiliation ended"
  );
  // No post used the place, so nothing runs out.
  assert.equal(entitlementOf(placeB.id), "sponsorship:business:1:revoked");
  record("sponsorship-end-runs-out-then-releases-and-affiliation-revoke-ends-the-place");

  stage("sponsorships programme status, sweep and deletion");
  const earlier = await sponsor(affiliationA);
  assert.equal(earlier.sponsor_type, "organisation");
  // A programme that stops paying for places ends them.
  await patchOrg({ programme_status: "affiliation_only" });
  assert.equal(
    one(
      "select status||':'||end_reason from private.organisation_sponsorships where id='" +
        earlier.id +
        "';"
    ),
    "ended:Programme status changed"
  );
  await patchOrg({ programme_status: "active_paid" });
  const paid = await sponsor(affiliationA);
  assert.deepEqual([paid.status, paid.sponsor_type], ["active", "organisation"]);
  sql(
    "update private.organisation_sponsorships set starts_at=statement_timestamp()-interval '2 hours',ends_at=statement_timestamp()-interval '1 hour' where id='" +
      paid.id +
      "';"
  );
  const sweep = await call("sweep_sponsorships", { p_limit: 50 }, null, true);
  assert.ok(sweep.ended >= 1);
  assert.equal(
    one(
      "select status||':'||end_reason from private.organisation_sponsorships where id='" +
        paid.id +
        "';"
    ),
    "ended:Sponsorship period ended"
  );
  assert.equal(entitlementOf(paid.id), "sponsorship:business:1:revoked");
  const cascaded = await sponsor(affiliationA);
  const cascadedEntitlement = one(
    "select entitlement_id from private.organisation_sponsorships where id='" + cascaded.id + "';"
  );
  sql("delete from private.organisation_sponsorships where id='" + cascaded.id + "';");
  assert.equal(
    one("select status from private.entitlements where id='" + cascadedEntitlement + "';"),
    "revoked"
  );
  sqlFails(
    "update private.organisation_sponsorships set sponsor_type='organisation' where id='" +
      placeA.id +
      "';",
    "23514"
  );
  sqlFails(
    "update private.organisation_sponsorships set status='active' where id='" + placeA.id + "';",
    "23514"
  );
  await patchOrg({ programme_status: "suspended" });
  const inactive = await rpc(
    "sponsor_business",
    { p_affiliation: affiliationA, p_reason: sponsorReason },
    orgAdmin.token
  );
  assert.equal(inactive.status, 409);
  assert.equal(inactive.data.details, "programme_inactive");
  await patchOrg({ programme_status: "active_paid", sponsored_capacity: 5 });
  record("sponsorship-type-follows-programme-sweep-ends-due-places-and-history-immutable");

  stage("sponsorships a place follows its post's section");
  // A Tourism & Events business needs its activity.
  const tourismActivity = one(
    "select key from private.category_activities where category_key='tourism_hospitality' order by key limit 1;"
  );
  const guesthouse = await business(
    ownerD,
    "Synthetic Guesthouse",
    "tourism_events",
    "tourism_hospitality",
    tourismActivity
  );
  const tourismPlace = await sponsor(await affiliate(ownerD, guesthouse));
  assert.equal(entitlementOf(tourismPlace.id), "sponsorship:tourism_events:1:active");
  record("sponsorship-place-in-the-section-of-the-post-it-funds");

  stage("showcases staff configuration");
  // Synthetic paid places so one owner can publish three businesses (a tag,
  // and so a showcase card, shows only on a paid or sponsored post).
  grantPaidPlaces(sql, ownerC.id, "business", 3);
  const cards = [];
  for (const title of ["Synthetic Bakery", "Synthetic Florist", "Synthetic Printer"]) {
    const post = await business(ownerC, title);
    // One link per business: the first post's request links all three.
    if (cards.length === 0) await affiliate(ownerC, post);
    cards.push(await publish(ownerC, post));
  }
  const window = {
    starts_at: new Date(Date.now() - 60000).toISOString(),
    ends_at: new Date(Date.now() + 30 * 86400000).toISOString(),
  };
  const showcaseInput = {
    organisation_id: org,
    showcase_id: null,
    expected_revision: null,
    title: "Supplier pilot spotlight",
    placement: "business",
    enabled: true,
    ...window,
    max_cards: 3,
    display_order: 1,
    sponsored_only: false,
    programme_id: programme.id,
    reason,
  };
  await reviewer.refresh();
  await assert.rejects(
    saveFoundationProgrammeShowcase(typed(reviewer), showcaseInput),
    refusedWith("forbidden")
  );
  await assert.rejects(
    saveFoundationProgrammeShowcase(typed(orgAdmin), showcaseInput),
    refusedWith("forbidden")
  );
  const badPlacement = await staff("save_programme_showcase", {
    p_org: org,
    p_title: "Supplier pilot spotlight",
    p_placement: "everywhere",
    p_enabled: true,
    p_starts_at: window.starts_at,
    p_ends_at: window.ends_at,
    p_max_cards: 3,
    p_display_order: 1,
    p_sponsored_only: false,
    p_reason: reason,
  });
  assert.equal(badPlacement.status, 400);
  assert.equal(badPlacement.data.details, "showcase_invalid");
  const saved = await saveFoundationProgrammeShowcase(
    typed(await commercial.refresh()),
    showcaseInput
  );
  assert.equal(saved.revision, 1);
  record("showcase-staff-only-validated-configuration");

  stage("showcases public read");
  let shown = (await readFoundationProgrammeShowcases(publicApi, { placement: "business" })).find(
    (x) => x.id === saved.id
  );
  assert.equal(shown.cards.length, 3);
  assert.deepEqual(new Set(shown.cards.map((c) => c.post_id)), new Set(cards.map((c) => c.id)));
  assert.equal(JSON.stringify(shown).includes(ownerC.id), false);
  assert.deepEqual(await readFoundationProgrammeShowcases(publicApi, { placement: "home" }), []);
  await assert.rejects(
    saveFoundationProgrammeShowcase(typed(await commercial.refresh()), {
      ...showcaseInput,
      showcase_id: saved.id,
      expected_revision: 5,
    }),
    refusedWith("conflict")
  );
  const sponsoredOnly = await saveFoundationProgrammeShowcase(typed(await commercial.refresh()), {
    ...showcaseInput,
    showcase_id: saved.id,
    expected_revision: 1,
    sponsored_only: true,
  });
  assert.equal(sponsoredOnly.revision, 2);
  // No card is sponsored, so the spotlight falls below three cards and hides.
  shown = (await readFoundationProgrammeShowcases(publicApi, { placement: "business" })).find(
    (x) => x.id === saved.id
  );
  assert.equal(shown, undefined);
  record("showcase-public-only-live-covered-programme-cards-and-minimum-three");
}
