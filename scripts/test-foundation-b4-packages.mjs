#!/usr/bin/env node
// Behaviour checks for 20261201093857_b4_packages.sql (plan B4: package
// teams, renewal, bulk actions, spreadsheet upload, staff Packages page).
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Members act through the production commands (as `authenticated` with
// synthetic claims and a live session row); the website's server stages rows
// and settles payments as `service_role` with synthetic Ozow ids; staff act
// with a verified authenticator app and an AAL2 session. Time is moved by
// shifting a member's own dates back (vmtest.travel).
//
// It checks the read-only preflight, drifted bodies and a premature rollback,
// applies the update and proves apply -> rollback -> apply, then:
// - grants: members call the five member commands, staff the staff read;
//   nobody calls the helpers;
// - teams: the owner invites an account by email (queued email); it posts
//   nothing into the package until it accepts; then its post takes a place of
//   the package; a grant added later carries the team; at most 10 members
//   and invitations (LIM-F-package_team_size); decline and withdraw; removing
//   a member moves their post to the owner in the same place, with its files,
//   even when the owner holds the same file; a member can leave;
// - renewal: closed until 14 days before the end; 5 to 250 slots
//   (LIM-F-package_renewal_slots), 100 online (LIM-F-package_renewal_online),
//   at most 250 posts to keep (LIM-F-package_renewal_keep) and only posts in
//   the package; the 14-day reminder is queued once; the renewal is delivered
//   as a grant from the current end; a second one is refused; when the new
//   term starts the kept post and the newest fill its places and the others
//   end; a renewal waiting to start can be cancelled and is a refund of a
//   renewal not started, also after it started when the owner asked before;
//   a renewal with a place for every post keeps them funded without the
//   sweep;
// - bulk actions: up to 50 posts (LIM-F-run_my_post_bulk_action), per-post
//   results, another member's post refused alone, a repeat returns the same;
// - spreadsheet upload: rows staged by the website become drafts (1 to 100,
//   LIM-F-import_my_listing_drafts), only with a running package; a repeat
//   returns the same draft;
// - staff: api.get_staff_packages lists the packages, the latest 200
//   (LIM-F-get_staff_packages), with the renewal cancellation as a problem;
// - the rollback refuses once the update was used.
//
//   node --import tsx scripts/test-foundation-b4-packages.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Nothing
// contacts Ozow, a bank or an email provider.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  assertDriftRefused,
  ozowSettle,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";
import { buildRestoredPostInput } from "../src/lib/foundation/restored-post-input.ts";
import { SHEET_CHECK_PHOTO } from "../src/lib/posting/spreadsheet-import.ts";

const UPDATE = "20261201093857_b4_packages.sql";
const FIX = "20261201130509_b4_package_options_alias.sql";
/** The 30-day Multi-listing package term (20261114154823_slot_packages.sql). */
const K30 = { id: "5b0f4c1e-2a7d-4c43-9b51-7e0d3f6a9c11", cents: 10000 };
const COMMANDS = [
  "api.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean)",
  "api.cancel_my_package_renewal(uuid)",
  "api.get_my_package_options()",
  "api.run_my_post_bulk_action(uuid,text,jsonb)",
  "api.import_my_listing_drafts(uuid[])",
  "api.get_staff_packages()",
];
const MEMBER_INTERNALS = [
  "internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean)",
  "internal.cancel_my_package_renewal(uuid)",
  "internal.get_my_package_options()",
  "internal.run_my_post_bulk_action(uuid,text,jsonb)",
  "internal.import_my_listing_drafts(uuid[])",
  "internal.get_staff_packages()",
];
const HELPERS = [
  "internal.slot_package_renewal_end(uuid,uuid)",
  "internal.slot_package_renewal_ok(uuid,uuid,integer)",
  "internal.apply_frontend_post_command(uuid,boolean)",
];
const REPLACED = [
  "internal.manage_plan_member(uuid,text,text)",
  "internal.core_identity_guard()",
  "internal.media_object_transition_guard()",
  "internal.refund_renewal_not_started(uuid,uuid)",
  "internal.issue_slot_line_entitlements(uuid)",
  "internal.claim_checkout_request(uuid,uuid)",
  "internal.apply_provider_event(jsonb)",
  "internal.activate_staff_paid_payment(uuid,text)",
  "internal.run_slot_renewals(integer)",
  "internal.claim_supported_notification_outbox(text[],integer)",
  "internal.consume_frontend_post_command(uuid)",
  "internal.slot_chain_end(uuid)",
];

const SETUP = { update: UPDATE, label: "b4", title: "B4 packages" };
await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world, admin }) => {
  const { q, json, fails, member, staff, service, preflight } = kit;
  const verified = (label) => world.verified(label, admin);
  const scalar = (sql) => q(sql);

  q(`create function vmtest.travel(p_owner uuid,p_by interval) returns void language plpgsql as $$
    begin
      perform set_config('session_replication_role','replica',true);
      update private.entitlements set starts_at=starts_at-p_by,ends_at=ends_at-p_by where owner_id=p_owner;
      update private.post_activations a set activated_at=a.activated_at-p_by,released_at=a.released_at-p_by
        from private.entitlements e where e.id=a.entitlement_id and e.owner_id=p_owner;
      update private.posts set visible_until=visible_until-p_by,published_at=published_at-p_by where id in
        (select a.post_id from private.post_activations a join private.entitlements e on e.id=a.entitlement_id
          where e.owner_id=p_owner);
      update private.post_search_documents d set visible_until=d.visible_until-p_by,published_at=d.published_at-p_by
        where d.post_id in (select a.post_id from private.post_activations a join private.entitlements e
          on e.id=a.entitlement_id where e.owner_id=p_owner);
      update private.payments set created_at=created_at-p_by,completed_at=completed_at-p_by,
        status_changed_at=status_changed_at-p_by where owner_id=p_owner and status<>'pending';
      update private.slot_packages set created_at=created_at-p_by where owner_id=p_owner;
      perform set_config('session_replication_role','origin',true);
    end$$;`);
  const travel = (owner, by) => q(`select vmtest.travel('${owner.id}','${by}'::interval);`);
  const settle = (owner, paymentId) => ozowSettle(kit, owner, paymentId);
  const buyPackage = (owner, slots) => {
    const sql = `select api.start_package_checkout('${K30.id}',${slots},${K30.cents * slots},true);`;
    assert.equal(
      settle(owner, json(member(owner, sql)).payment_id).fulfillment_status,
      "fulfilled"
    );
  };
  const options = (owner) => json(member(owner, "select api.get_my_package_options();"));
  const live = (owner, id) => {
    json(member(owner, `select api.activate_post('${id}');`));
    q(`update private.posts set status='live',published_at=clock_timestamp(),
         visible_until=(select f.funded_until from internal.post_funding('${id}') f) where id='${id}';
       select internal.write_post_projection('${id}');`);
  };
  const grantHolding = (id) =>
    scalar(`select coalesce((select a.entitlement_id::text from private.post_activations a
      where a.post_id='${id}' and a.released_at is null),'none');`);
  const packageOf = (grant) =>
    scalar(`select package_id from private.entitlements where id='${grant}';`);
  const team = (owner, entitlement, action, email = "") =>
    member(owner, `select api.manage_plan_member('${entitlement}','${action}','${email}');`);
  const renewSql = (owner, pkg, slots, keep = [], total = K30.cents * slots) =>
    member(
      owner,
      `select api.start_package_renewal_checkout('${pkg}',${slots},array[${keep
        .map((id) => `'${id}'`)
        .join(",")}]::uuid[],${total},true);`
    );
  const sweep = () => json(service("select api.run_slot_renewals(100);"));
  const lifecycle = () => json(service("select api.run_post_lifecycle(100);"));
  const bulkSql = (owner, request, action, posts) =>
    member(
      owner,
      `select api.run_my_post_bulk_action('${request}','${action}',$j$${JSON.stringify(posts)}$j$::jsonb);`
    );
  const revision = (id) => Number(scalar(`select revision from private.posts where id='${id}';`));

  // ------------------------------------------------------------ before
  await check(
    "before the update: the preflight reads 'not applied'; the commands are absent",
    () => {
      const rows = preflight();
      assert.deepEqual(
        rows.map((r) => r[0]),
        ["summary"],
        JSON.stringify(rows)
      );
      assert.match(
        rows[0][1],
        /^B4 packages: update not applied; packages: \d+; running: \d+; team members on package grants: 0; renewals bought: 0$/
      );
      fails(member(world.user("b4-before"), "select api.get_my_package_options();"), "42883");
    }
  );

  await check("the update and a premature rollback refuse drifted bodies, changing nothing", () =>
    assertDriftRefused(kit, { label: "B4 packages", signatures: REPLACED, rows: 2 })
  );

  await applyAndProveRollback(kit, database, check, {
    label: UPDATE,
    applied:
      /^B4 packages: already applied; packages: \d+; running: \d+; team members on package grants: 0; renewals bought: 0$/,
    notApplied: /^B4 packages: update not applied/,
  });

  // The follow-up fix 20261201130509_b4_package_options_alias.sql (production
  // has both): the rest of these checks read api.get_my_package_options.
  applySteps(database, [
    {
      label: FIX,
      sql: readFileSync(new URL(`../database/foundation/updates/${FIX}`, import.meta.url), "utf8"),
    },
  ]);

  await check("grants: members and staff call the commands; nobody calls the helpers", () => {
    const grants = executeGrants(json, [...COMMANDS, ...MEMBER_INTERNALS, ...HELPERS]);
    for (const [name, g] of Object.entries(grants))
      assert.deepEqual(
        [g.anon, g.authenticated, g.service_role],
        [false, !HELPERS.includes(name), false],
        name
      );
  });

  q(
    "update private.slot_package_sales set on_sale=true,changed_at=now(),reason='Fixture: switched for the checks';"
  );

  // ------------------------------------------------------------- teams
  const owner = verified("b4-owner");
  buyPackage(owner, 6);
  const mine = options(owner).package;
  const helper = verified("b4-helper");

  await check(
    "teams: an invited account joins only when it accepts; then its post takes a package place",
    () => {
      assert.equal(mine.team_max, 10);
      assert.deepEqual(mine.team, []);
      assert.deepEqual(json(team(owner, mine.team_entitlement_id, "add", helper.email)), {
        success: true,
        posts_moved: 0,
      });
      assert.deepEqual(
        options(owner).package.invited.map((m) => m.member_id),
        [helper.id]
      );
      assert.deepEqual(options(owner).package.team, []);
      assert.deepEqual(
        options(helper).invites.map((m) => m.package_id),
        [mine.id]
      );
      assert.deepEqual(options(helper).member_of, []);
      // The invitation email is queued once.
      assert.equal(
        scalar(`select count(*) from private.outbox_events where kind='package_team_invite'
          and subject_id='${mine.id}' and owner_id='${helper.id}';`),
        "1"
      );
      // Until it accepts, nothing it posts can go into the package.
      const early = world.post(helper, "listing", "market");
      const eligible = () =>
        scalar(
          `select internal.entitlement_for_post_eligible('${mine.team_entitlement_id}','${early}','${helper.id}');`
        );
      assert.equal(eligible(), "f");
      // Only the invited account answers; it answers once.
      fails(team(owner, mine.id, "accept"), "PT409");
      assert.deepEqual(json(team(helper, mine.id, "accept")), { success: true, posts_moved: 0 });
      fails(team(helper, mine.id, "accept"), "PT409");
      assert.equal(eligible(), "t");
      assert.deepEqual(
        options(owner).package.team.map((m) => m.member_id),
        [helper.id]
      );
      assert.deepEqual(options(owner).package.invited, []);
      assert.deepEqual(
        options(helper).member_of.map((m) => m.package_id),
        [mine.id]
      );
      const post = world.post(helper, "listing", "market");
      live(helper, post);
      assert.equal(packageOf(grantHolding(post)), mine.id);
      // An account that does not exist or is the owner cannot join.
      fails(team(owner, mine.team_entitlement_id, "add", "nobody@example.invalid"), "22023");
      fails(team(owner, mine.team_entitlement_id, "add", owner.email), "22023");
      // Someone else cannot change this team.
      fails(team(helper, mine.team_entitlement_id, "add", owner.email), "42501");
    }
  );

  await check("teams: a grant added later carries the team (added slots)", () => {
    const offer = json(member(owner, "select api.get_my_package_add_offer();")).package;
    const added = json(
      member(
        owner,
        `select api.start_package_add_checkout('${mine.id}',1,${Number(offer.unit_price_cents)},true);`
      )
    );
    assert.equal(settle(owner, added.payment_id).fulfillment_status, "fulfilled");
    assert.equal(
      scalar(`select count(*) from private.entitlements e join private.entitlement_members m on m.entitlement_id=e.id
        where e.package_id='${mine.id}' and m.member_id='${helper.id}';`),
      "2"
    );
  });

  const joiner = verified("b4-team-2");
  const invitees = Array.from({ length: 8 }, (_, i) => world.user(`b4-team-${i + 3}`));
  await check("teams: at most 10 members and invitations (LIM-F-package_team_size)", () => {
    for (const person of [joiner, ...invitees])
      json(team(owner, mine.team_entitlement_id, "add", person.email));
    json(team(joiner, mine.id, "accept"));
    const now = options(owner).package;
    assert.deepEqual([now.team.length, now.invited.length], [2, 8]);
    assert.match(
      fails(team(owner, mine.team_entitlement_id, "add", world.user("b4-team-11").email), "PT409"),
      /package_team_full/
    );
    // Adding someone already in the team or invited again changes nothing.
    json(team(owner, mine.team_entitlement_id, "add", helper.email));
    json(team(owner, mine.team_entitlement_id, "add", invitees[0].email));
    // A declined or withdrawn invitation frees its place.
    json(team(invitees[0], mine.id, "decline"));
    json(team(owner, mine.team_entitlement_id, "remove", invitees[1].email));
    assert.equal(options(owner).package.invited.length, 6);
  });

  await check("teams: removing a member moves their post to the owner, in the same place", () => {
    const post = scalar(
      `select id from private.posts where owner_id='${helper.id}' and status='live' limit 1;`
    );
    const grant = grantHolding(post);
    // The owner already holds the same file as the member's photo.
    const digest = "d".repeat(64);
    const photo = (who, sha) =>
      `insert into private.media_objects(owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,
         width,height,state,upload_digest) values('${who.id}','image','media/'||gen_random_uuid(),1000,1000,
         '${sha.repeat(64)}','image/jpeg',1080,1920,'ready','${digest}') returning id`;
    q(`set session_replication_role=replica;
       ${photo(owner, "a")};
       with m as (${photo(helper, "b")}) insert into private.post_media(post_id,object_id,purpose,position)
         select '${post}',m.id,'gallery',5 from m;
       set session_replication_role=origin;`);
    assert.deepEqual(json(team(owner, mine.team_entitlement_id, "remove", helper.email)), {
      success: true,
      posts_moved: 1,
    });
    assert.equal(scalar(`select owner_id from private.posts where id='${post}';`), owner.id);
    assert.equal(scalar(`select status from private.posts where id='${post}';`), "live");
    assert.equal(grantHolding(post), grant);
    assert.equal(
      scalar(`select m.owner_id||' '||coalesce(m.upload_digest,'none') from private.media_objects m
        join private.post_media x on x.object_id=m.id where x.post_id='${post}';`),
      `${owner.id} none`
    );
    assert.equal(
      scalar(`select count(*) from private.entitlement_members m join private.entitlements e on e.id=m.entitlement_id
        where e.package_id='${mine.id}' and m.member_id='${helper.id}';`),
      "0"
    );
    // Only that move may change a post's owner.
    fails(`update private.posts set owner_id='${helper.id}' where id='${post}';`, "23514");
    fails(team(owner, mine.team_entitlement_id, "remove", helper.email), "22023");
  });

  await check("teams: a member can leave; their posts in the package move to the owner", () => {
    const post = world.post(joiner, "listing", "market");
    live(joiner, post);
    assert.equal(packageOf(grantHolding(post)), mine.id);
    assert.deepEqual(json(team(joiner, mine.id, "leave")), { success: true, posts_moved: 1 });
    assert.equal(scalar(`select owner_id from private.posts where id='${post}';`), owner.id);
    assert.deepEqual(options(joiner).member_of, []);
    fails(team(joiner, mine.id, "leave"), "22023");
    // Back in the team for the checks below.
    json(team(owner, mine.team_entitlement_id, "add", joiner.email));
    json(team(joiner, mine.id, "accept"));
  });

  // ----------------------------------------------------------- renewal
  const renewer = verified("b4-renewer");
  buyPackage(renewer, 6);
  const pkg = options(renewer).package;
  const posts = Array.from({ length: 6 }, () => world.post(renewer, "listing", "market"));
  for (const id of posts) live(renewer, id);

  await check("renewal: closed until 14 days before the end", () => {
    assert.equal(pkg.renew_open, false);
    assert.match(fails(renewSql(renewer, pkg.id, 5), "PT409"), /package_renewal_closed/);
  });

  travel(renewer, "17 days");

  await check("renewal: the 14-day reminder is queued once", () => {
    sweep();
    sweep();
    assert.equal(
      scalar(`select count(*) from private.outbox_events where kind='slot_renewal_reminder'
        and dedupe_key like 'package_renewal_reminder:${pkg.id}:%:14d';`),
      "1"
    );
    assert.equal(options(renewer).package.renew_open, true);
  });

  await check(
    "renewal limits: 5 to 250 slots (LIM-F-package_renewal_slots), 100 online (LIM-F-package_renewal_online), 250 to keep (LIM-F-package_renewal_keep)",
    () => {
      assert.match(fails(renewSql(renewer, pkg.id, 4), "22023"), /package_slots_invalid/);
      assert.match(fails(renewSql(renewer, pkg.id, 251), "22023"), /package_slots_invalid/);
      assert.match(fails(renewSql(renewer, pkg.id, 101), "PT413"), /package_invoice_required/);
      const many = Array.from({ length: 251 }, () => randomUUID());
      fails(renewSql(renewer, pkg.id, 5, many), "22023");
      // Only posts in the package, at most one per slot.
      assert.match(
        fails(renewSql(renewer, pkg.id, 5, [randomUUID()]), "22023"),
        /package_keep_invalid/
      );
      fails(renewSql(renewer, pkg.id, 5, [], 1), "PT428");
    }
  );

  const oldest = posts[0];
  let renewalPayment;
  await check("renewal: delivered as a grant from the current end; a second one is refused", () => {
    const end = options(renewer).package.ends_at;
    renewalPayment = json(renewSql(renewer, pkg.id, 5, [oldest])).payment_id;
    assert.equal(settle(renewer, renewalPayment).fulfillment_status, "fulfilled");
    const grant =
      json(`select jsonb_build_object('starts',e.starts_at,'ends',e.ends_at,'capacity',e.slot_capacity,
        'package',e.package_id) from private.entitlements e where e.payment_id='${renewalPayment}';`);
    assert.equal(grant.package, pkg.id);
    assert.equal(grant.capacity, 5);
    assert.equal(Date.parse(grant.starts), Date.parse(end));
    assert.equal(Date.parse(grant.ends) - Date.parse(grant.starts), 30 * 86_400_000);
    const now = options(renewer).package;
    assert.equal(now.renew_open, false);
    assert.equal(now.renewal.slots, 5);
    assert.match(fails(renewSql(renewer, pkg.id, 5), "PT409"), /package_renewal_closed/);
    assert.equal(
      scalar(`select internal.refund_renewal_not_started('${renewalPayment}',null);`),
      "t"
    );
  });

  await check(
    "renewal: a renewal waiting to start can be cancelled; staff see it as a problem",
    () => {
      assert.deepEqual(
        json(member(renewer, `select api.cancel_my_package_renewal('${pkg.id}');`)),
        {
          success: true,
        }
      );
      assert.ok(options(renewer).package.renewal.cancel_requested_at);
      const row = json(staff(admin, "select api.get_staff_packages();")).items.find(
        (p) => p.id === pkg.id
      );
      assert.deepEqual(row.problems, ["renewal_refund_waiting"]);
      assert.ok(row.lines.some((l) => l.category === "slot_package_renewal"));
      // The owner changed their mind before staff refunded: put it back for the
      // next check.
      q(
        `update private.entitlements set renewal_cancel_requested_at=null where payment_id='${renewalPayment}';`
      );
      fails(member(owner, `select api.cancel_my_package_renewal('${mine.id}');`), "PT409");
    }
  );

  await check(
    "renewal: when the new term starts, the kept post and the newest fill its places",
    () => {
      travel(renewer, "14 days");
      const moved = sweep();
      assert.equal(moved.package_renewed, 5);
      const renewal = scalar(
        `select id from private.entitlements where payment_id='${renewalPayment}';`
      );
      assert.equal(grantHolding(oldest), renewal, "the post the owner chose");
      const left = posts.filter((id) => grantHolding(id) !== renewal);
      assert.equal(left.length, 1);
      lifecycle();
      assert.equal(scalar(`select status from private.posts where id='${left[0]}';`), "expired");
      assert.equal(scalar(`select status from private.posts where id='${oldest}';`), "live");
      // Started now, so no refund of a renewal not started; unless the owner
      // asked to cancel it before it started.
      const refundable = () =>
        scalar(`select internal.refund_renewal_not_started('${renewalPayment}',null);`);
      assert.equal(refundable(), "f");
      q(`update private.entitlements set renewal_cancel_requested_at=starts_at-interval '1 day'
        where payment_id='${renewalPayment}';`);
      assert.equal(refundable(), "t");
      q(
        `update private.entitlements set renewal_cancel_requested_at=null where payment_id='${renewalPayment}';`
      );
    }
  );

  await check(
    "renewal: with a place for every post, the posts stay funded without the sweep",
    () => {
      const keeper = verified("b4-keeper");
      buyPackage(keeper, 5);
      const kept = options(keeper).package;
      const own = [
        world.post(keeper, "listing", "market"),
        world.post(keeper, "listing", "market"),
      ];
      for (const id of own) live(keeper, id);
      travel(keeper, "17 days");
      assert.equal(
        settle(keeper, json(renewSql(keeper, kept.id, 5)).payment_id).fulfillment_status,
        "fulfilled"
      );
      travel(keeper, "14 days");
      // The first term ended and the sweep has not moved the posts yet.
      lifecycle();
      for (const id of own) {
        assert.equal(scalar(`select status from private.posts where id='${id}';`), "live");
        assert.ok(
          Number(
            scalar(
              `select extract(epoch from f.funded_until - now()) from internal.post_funding('${id}') f;`
            )
          ) >
            15 * 86_400
        );
      }
      assert.ok(sweep().package_renewed >= 2);
    }
  );

  // ------------------------------------------------------- bulk actions
  await check(
    "bulk actions: per-post results; a repeat returns the same (LIM-F-run_my_post_bulk_action)",
    () => {
      const own = posts.filter(
        (id) => scalar(`select status from private.posts where id='${id}';`) === "live"
      );
      const foreign = world.post(verified("b4-stranger"), "listing", "market");
      const request = randomUUID();
      const items = [...own.slice(0, 2), foreign].map((id) => ({ id, revision: revision(id) }));
      const first = json(bulkSql(renewer, request, "pause", items));
      assert.deepEqual(
        first.results.map((r) => [r.id, r.ok]),
        [
          [own[0], true],
          [own[1], true],
          [foreign, false],
        ]
      );
      assert.equal(first.results[2].code, "42501");
      assert.equal(scalar(`select status from private.posts where id='${own[0]}';`), "paused");
      const again = json(bulkSql(renewer, request, "pause", items));
      assert.deepEqual(
        again.results.filter((r) => r.ok),
        first.results.filter((r) => r.ok)
      );
      const sold = json(
        bulkSql(
          renewer,
          randomUUID(),
          "mark_sold",
          own.slice(2, 4).map((id) => ({ id, revision: revision(id) }))
        )
      );
      assert.ok(
        sold.results.every((r) => r.ok),
        JSON.stringify(sold)
      );
      assert.equal(scalar(`select status from private.posts where id='${own[2]}';`), "sold");
      const tooMany = Array.from({ length: 51 }, () => ({ id: randomUUID(), revision: 1 }));
      fails(bulkSql(renewer, randomUUID(), "pause", tooMany), "22023");
      fails(bulkSql(renewer, randomUUID(), "delete", items.slice(0, 1)), "22023");
    }
  );

  // --------------------------------------------------- spreadsheet upload
  const terms = json(`select jsonb_build_object('version',c.version,'document_hash',v.document_hash)
    from private.posting_terms_current c join private.posting_terms_versions v on v.version=c.version;`);
  const stage = (who, fields = {}) => {
    const request = randomUUID();
    const payload = {
      ...buildRestoredPostInput("listings", {
        postRequestId: request,
        postingTerms: terms,
        title: "Spreadsheet fixture listing",
        description: "A synthetic description long enough for every rule of the form.",
        price_zar: 150,
        category: "other_items",
        attributes: {},
        condition: "good",
        contactMethods: ["form"],
        province: "Gauteng",
        city: "Johannesburg",
        // the upload page checks a row with a stand-in photo and sends none
        images: [SHEET_CHECK_PHOTO],
        termsAccepted: true,
        ...fields,
      }),
      media: [],
      presentation_media: [],
    };
    const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
    q(
      service(
        `select api.stage_frontend_post_command('${who.id}','${request}','${digest}',$payload$${JSON.stringify(payload)}$payload$::jsonb);`
      )
    );
    return request;
  };
  const importSql = (who, requests) =>
    member(
      who,
      `select api.import_my_listing_drafts(array[${requests.map((r) => `'${r}'`).join(",")}]::uuid[]);`
    );

  await check(
    "spreadsheet upload: staged rows become drafts; a repeat returns the same (LIM-F-import_my_listing_drafts)",
    () => {
      const rows = [stage(owner), stage(owner, { title: "Second spreadsheet fixture" })];
      const unstaged = randomUUID();
      const answer = json(importSql(owner, [...rows, unstaged])).results;
      assert.deepEqual(
        answer.map((r) => r.ok),
        [true, true, false]
      );
      assert.equal(answer[2].code, "22023");
      for (const r of answer.slice(0, 2)) {
        assert.equal(r.status, "draft");
        assert.equal(
          scalar(`select status||' '||owner_id from private.posts where id='${r.id}';`),
          `draft ${owner.id}`
        );
      }
      const again = json(importSql(owner, rows)).results;
      assert.deepEqual(
        again.map((r) => r.id),
        answer.slice(0, 2).map((r) => r.id)
      );
      fails(
        importSql(
          owner,
          Array.from({ length: 101 }, () => randomUUID())
        ),
        "22023"
      );
      fails(importSql(owner, []), "22023");
    }
  );

  await check("spreadsheet upload: only for an account posting into a running package", () => {
    const loner = verified("b4-loner");
    assert.match(fails(importSql(loner, [stage(loner)]), "PT402"), /package_required/);
  });

  // ------------------------------------------------------------- staff
  await check(
    "staff: the Packages page lists every package, the latest 200 (LIM-F-get_staff_packages)",
    () => {
      const items = json(staff(admin, "select api.get_staff_packages();")).items;
      assert.ok(items.length >= 2 && items.length <= 200);
      const row = items.find((p) => p.id === mine.id);
      assert.equal(row.owner_id, owner.id);
      assert.equal(row.team.length, 1);
      assert.ok(row.lines.length >= 2);
      fails(member(owner, "select api.get_staff_packages();"), "42501");
    }
  );

  await check("the preflight counts the team and renewals; the rollback refuses once used", () => {
    assert.match(
      preflight()[0][1],
      /^B4 packages: already applied; packages: \d+; running: \d+; team members on package grants: [1-9]\d*; renewals bought: [1-9]\d*$/
    );
    assert.match(fails(kit.rollbackSql, "55000"), /rollback precondition/);
  });

  const later = kit.steps.slice(kit.index + 1);
  if (later.length) {
    applySteps(database, later);
    await check("later updates keep the package team", () => {
      const now = options(owner).package;
      assert.deepEqual([now.team.length, now.invited.length], [1, 6]);
    });
  }
});
