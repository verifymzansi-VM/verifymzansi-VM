#!/usr/bin/env node
// Behaviour checks for the staff rules of the production (foundation) schema:
// staff role review (20261105093342_restored_staff_role_review.sql), privacy
// requests (20261105085900_restored_privacy_requests.sql), report actions,
// content holds and appeals (20261104231625_restored_report_actions.sql,
// 20261105043010_native_report_content_holds.sql,
// 20261105053509_restored_member_appeals.sql), mail outbox lease fencing and
// the activation limit per period.
//
// The retired scripts/test-restored-post-commands.mjs checked most of these
// first, on the older prototype fixture. This script replays ALL of database/foundation (prelude, candidate.sql, every
// update: what production runs) into the throwaway, network-less Postgres 17
// container of the SQL lint gate, then calls the production API commands:
// members and staff as `authenticated` with synthetic JWT claims and live
// session rows (staff with a verified authenticator app and an AAL2 session),
// jobs and server routes as `service_role`.
//
//   node --import tsx scripts/test-foundation-staff-rules.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
// Fixtures are written directly as the database owner: members, staff roles,
// live event posts and plan entitlements. Time is simulated by moving clock
// columns back. The only stand-in is internal.current_verified_identity, which
// answers for the members listed in vmtest.verified and runs the production
// body for everyone else (identity review has its own suites); it lets a
// released content hold restore the post as it does for a verified owner.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { buyPackage } from "./lib/foundation-staff-payment-world.mjs";
import { buildListingPriceDraftCommand } from "../src/lib/domains/listings/price-draft.ts";
import { replaySteps } from "./lib/foundation-replay.mjs";
import { createChecks, sqlHelpers, openAreaWorld } from "./lib/foundation-sql-checks.mjs";
import { applySteps, startLintDatabase } from "./lib/foundation-sql-lint.mjs";
import { testStaffEventDuplicateFlags } from "./lib/foundation-staff-event-flags-checks.mjs";
import { testStaffSessionPolicy } from "./lib/foundation-staff-session-checks.mjs";
import {
  testStaffControls,
  testDecisionWithdrawal,
} from "./lib/foundation-restored-command-checks.mjs";
import {
  createTrustedPostingFixture,
  publishFixtureBusiness,
} from "./lib/foundation-trusted-posting-fixture.mjs";

/**
 * Whose rows each dataset of internal.frontend_privacy_export_data holds,
 * written out again from the tables (not read from the export): `rows` is a
 * FROM clause with `$1` for the account, `key` the exported columns that tell
 * one row from another. The access-export checks compare every dataset's keys
 * with the requester's rows exactly, and look for none of a second member's
 * rows in the same tables.
 */
const DATASET_ROWS = {
  profile: { rows: "private.profiles x where x.account_id=$1", key: ["account_id"] },
  account: { rows: "auth.users x where x.id=$1 and x.deleted_at is null", key: ["id"] },
  listing_drafts: {
    rows: "private.listing_price_drafts x where x.owner_id=$1",
    key: ["expires_at"],
  },
  post_templates: { rows: "private.post_templates x where x.owner_id=$1", key: ["id"] },
  posts: { rows: "private.posts x where x.owner_id=$1", key: ["id"] },
  post_reviews: {
    rows: "private.moderation_log x join private.posts p on p.id=x.post_id where p.owner_id=$1",
    key: ["post_id", "decided_at"],
  },
  media_metadata: { rows: "private.media_objects x where x.owner_id=$1", key: ["id"] },
  payments: { rows: "private.payments x where x.owner_id=$1", key: ["id"] },
  invoices: {
    rows: "private.invoices x join private.payments p on p.id=x.payment_id where p.owner_id=$1",
    key: ["id"],
  },
  customer_invoices: {
    rows: "private.customer_invoices x where x.account_id=$1",
    key: ["invoice_number"],
  },
  bank_transfers: { rows: "private.invoice_transfers x where x.account_id=$1", key: ["id"] },
  entitlements: { rows: "private.entitlements x where x.owner_id=$1", key: ["id"] },
  house_slot_events: {
    rows: "private.house_slot_events x join private.entitlements e on e.id=x.entitlement_id where e.owner_id=$1",
    key: ["entitlement_id", "recorded_at"],
  },
  lost_day_additions: {
    rows: "private.lost_day_additions x join private.entitlements e on e.id=x.entitlement_id where e.owner_id=$1",
    key: ["entitlement_id", "created_at"],
  },
  slot_packages: { rows: "private.slot_packages x where x.owner_id=$1", key: ["id"] },
  package_invoice_requests: {
    rows: "private.package_invoice_requests x where x.account_id=$1",
    key: ["id"],
  },
  post_activations: {
    rows: "private.post_activations x where x.owner_id=$1",
    key: ["post_id", "activated_at"],
  },
  event_submissions: {
    rows: "private.event_submissions x where x.owner_id=$1",
    key: ["post_id", "submitted_at"],
  },
  introductory_trials: {
    rows: "private.post_trial_claims x where x.owner_id=$1",
    key: ["post_id"],
  },
  intro_trial_requests: {
    rows: "private.intro_trial_requests x where x.owner_id=$1",
    key: ["post_id", "requested_at"],
  },
  posting_terms: {
    rows: "private.posting_terms_acceptances x where x.owner_id=$1",
    key: ["version", "accepted_at"],
  },
  signup_terms: {
    rows: "private.signup_terms_acceptances x where x.account_id=$1",
    key: ["version", "accepted_at"],
  },
  communication_choices: {
    rows: "private.communication_choice_events x where x.account_id=$1",
    key: ["purpose", "recorded_at"],
  },
  // Each post's latest answer.
  social_share_choices: {
    rows: "(select distinct on (post_id) * from private.post_social_share_events where account_id=$1 order by post_id,recorded_at desc,id desc) x",
    key: ["post_id", "recorded_at"],
  },
  // Every answer (the export keeps the latest 2,000; the fixture has fewer).
  social_share_history: {
    rows: "private.post_social_share_events x where x.account_id=$1",
    key: ["post_id", "recorded_at"],
  },
  social_share_history_summary: {
    rows: "(select count(*) total from private.post_social_share_events e where e.account_id=$1) x",
    key: ["total"],
    summary: true,
  },
  verification_cases: { rows: "private.evidence_cases x where x.subject_id=$1", key: ["id"] },
  verification_reviews: {
    rows: "private.verification_return_requests x join private.evidence_cases c on c.id=x.case_id where c.subject_id=$1",
    key: ["case_id", "created_at"],
  },
  evidence_metadata: { rows: "private.evidence_artifacts x where x.owner_id=$1", key: ["id"] },
  phone_verification: {
    rows: "private.verification_phone_proofs x where x.owner_id=$1",
    key: ["phone", "verified_at"],
  },
  locality_verification: {
    rows: "private.verification_localities x where x.owner_id=$1",
    key: ["city_id", "confirmed_at"],
  },
  locality_changes: {
    rows: "private.verification_locality_changes x where x.owner_id=$1",
    key: ["to_city_id", "changed_at"],
  },
  enquiries_sent: { rows: "private.enquiries x where x.sender_account_id=$1", key: ["id"] },
  // Enquiries other people sent about the requester's posts, with their
  // words: the dataset means to include them (rows whose owner_id is the
  // requester). The fixture's enquiries come from a third member, not from
  // the second member, so the second member's words never appear.
  enquiries_received: { rows: "private.enquiries x where x.owner_id=$1", key: ["id"] },
  // Likes and reports name the third member's post they are about, by id only.
  post_likes: {
    rows: "private.post_likes x where x.account_id=$1",
    key: ["post_id", "created_at"],
  },
  // One summary row: its total is the requester's like count.
  post_likes_summary: {
    rows: "(select count(*) total from private.post_likes l where l.account_id=$1) x",
    key: ["total"],
    summary: true,
  },
  notifications: { rows: "private.notifications x where x.account_id=$1", key: ["id"] },
  reports_submitted: { rows: "private.reports x where x.reporter_id=$1", key: ["id"] },
  moderation_decisions: {
    rows: "private.frontend_appealable_actions x where x.account_id=$1",
    key: ["id"],
  },
  appeals: { rows: "private.frontend_appeals x where x.appellant_id=$1", key: ["id"] },
  // The organisation datasets name the organisation (both export members
  // joined the same one): its id is not another member's data.
  organisation_applications: {
    rows: "private.organisation_applications x where x.applicant_id=$1",
    key: ["id"],
  },
  organisation_affiliations: {
    rows: "private.organisation_affiliations x where x.account_id=$1",
    key: ["id"],
  },
  organisation_roles: {
    rows: "private.organisation_admins x where x.account_id=$1",
    key: ["organisation_id", "created_at"],
  },
  institution_registrations: {
    rows: "private.organisation_registrations x where x.applicant_id=$1",
    key: ["id"],
  },
  sponsorships: { rows: "private.organisation_sponsorships x where x.owner_id=$1", key: ["id"] },
  partner_account: { rows: "private.partners x where x.account_id=$1", key: ["id"] },
  partner_commissions: {
    rows: "private.partner_commissions x join private.partners p on p.id=x.partner_id where p.account_id=$1",
    key: ["id"],
  },
  partner_payouts: {
    rows: "private.partner_payouts x join private.partners p on p.id=x.partner_id where p.account_id=$1",
    key: ["id"],
  },
  acquisition: {
    rows: "private.account_acquisitions x where x.account_id=$1",
    key: ["first_touch_at", "recorded_at"],
  },
  account_closure: { rows: "private.account_closures x where x.user_id=$1", key: ["closed_at"] },
  data_requests: { rows: "private.privacy_requests x where x.subject_user_id=$1", key: ["id"] },
};

/** Every dataset of internal.frontend_privacy_export_data, in its order. */
const EXPORT_DATASETS = [
  "profile",
  "account",
  "listing_drafts",
  "post_templates",
  "posts",
  "post_reviews",
  "media_metadata",
  "payments",
  "invoices",
  "customer_invoices",
  "bank_transfers",
  "entitlements",
  "house_slot_events",
  "lost_day_additions",
  "slot_packages",
  "package_invoice_requests",
  "post_activations",
  "event_submissions",
  "introductory_trials",
  "intro_trial_requests",
  "posting_terms",
  "signup_terms",
  "communication_choices",
  "social_share_choices",
  "social_share_history",
  "social_share_history_summary",
  "verification_cases",
  "verification_reviews",
  "evidence_metadata",
  "phone_verification",
  "locality_verification",
  "locality_changes",
  "enquiries_sent",
  "enquiries_received",
  "post_likes",
  "post_likes_summary",
  "notifications",
  "reports_submitted",
  "moderation_decisions",
  "appeals",
  "organisation_applications",
  "organisation_affiliations",
  "organisation_roles",
  "institution_registrations",
  "sponsorships",
  "partner_account",
  "partner_commissions",
  "partner_payouts",
  "acquisition",
  "account_closure",
  "data_requests",
];

// md5 of the full production definition of internal.current_verified_identity
// (body, volatility, security, search_path) after every update.
const VERIFIED_IDENTITY_BODY_MD5 = "531b85ac1fa89349a8a0460a69e4255d";
const { check, current, passed: checks } = createChecks();

const started = Date.now();
const database = await startLintDatabase({ log: (line) => console.log(line) });
try {
  const { steps, updates } = replaySteps();
  applySteps(database, steps);
  console.log(`Replayed candidate.sql and ${updates.length} updates.`);

  // ---------------------------------------------------------------- helpers
  const { run, q, json, fails, claims, as, member, staff, service } = sqlHelpers(database, current);
  const scalar = (sql) => q(sql);
  const count = (sql) => Number(scalar(`select count(*) from ${sql};`));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ------------------------------------------------------- synthetic world
  const original = scalar(
    "select pg_get_functiondef('internal.current_verified_identity(uuid)'::regprocedure);"
  );
  assert.match(original, /accepted_identity_facts/);
  // The stand-in below copies the production body by hand for members not in
  // vmtest.verified. Pin the production body so a later update that changes it
  // fails here until the stand-in is reviewed and copied again.
  assert.equal(
    scalar(
      "select md5(replace(pg_get_functiondef('internal.current_verified_identity(uuid)'::regprocedure),chr(13)||chr(10),chr(10)));"
    ),
    VERIFIED_IDENTITY_BODY_MD5,
    "internal.current_verified_identity changed: review and update this script's stand-in, then the pinned hash"
  );
  q(`create schema vmtest;
    create table vmtest.verified(owner_id uuid primary key);
    create function vmtest.member(p_label text) returns jsonb language plpgsql as $$
    declare uid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); begin
      insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
        values(uid,p_label||'-'||uid||'@example.invalid',now(),jsonb_build_object('display_name','Fixture '||p_label));
      insert into auth.sessions(id,user_id,aal) values(sid,uid,'aal1');
      return jsonb_build_object('id',uid,'session',sid,'email',p_label||'-'||uid||'@example.invalid');
    end$$;
    -- A verified authenticator app and an AAL2 session, with no staff role.
    create function vmtest.second_factor(p_user uuid,p_session uuid) returns void language sql as $$
      update auth.sessions set aal='aal2' where id=p_session;
      insert into auth.mfa_factors(user_id,factor_type,status) values(p_user,'totp','verified');
    $$;
    create function vmtest.staff(p_label text,p_role text) returns jsonb language plpgsql as $$
    declare m jsonb:=vmtest.member(p_label); begin
      perform vmtest.second_factor((m->>'id')::uuid,(m->>'session')::uuid);
      insert into private.staff_roles(user_id,role) values((m->>'id')::uuid,p_role);
      return m;
    end$$;
    create function vmtest.media(p_owner uuid) returns uuid language plpgsql as $$
    declare oid uuid:=gen_random_uuid(); begin
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
        values(oid,p_owner,'image','media/'||oid,1024,1024,encode(sha256(convert_to(oid::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
      return oid;
    end$$;
    -- A post with one ready cover image and the form contact channel; a live
    -- event is public until it ends (events need no plan).
    create function vmtest.post(p_owner uuid,p_kind text,p_live boolean) returns uuid language plpgsql as $$
    declare pid uuid:=gen_random_uuid(); area text; cat text; begin
      area:=case p_kind when 'listing' then 'market' else 'tourism_events' end;
      cat:=case p_kind when 'listing' then 'other_items' else 'events' end;
      insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
        values(pid,p_owner,p_kind,area,cat,(select a.key from private.category_activities a join private.categories c on c.key=a.category_key
          where a.category_key=cat and c.activity_required order by a.key limit 1),
          'Fixture '||p_kind||' '||left(pid::text,8),'A synthetic description long enough for every rule.','gp','gp_johannesburg');
      if p_kind='listing' then insert into private.listing_details(post_id,price_mode,price_cents) values(pid,'amount',12000);
      else insert into private.event_details(post_id,starts_at,ends_at,timezone)
        values(pid,date_trunc('milliseconds',now()+interval '20 days'),date_trunc('milliseconds',now()+interval '21 days'),'Africa/Johannesburg'); end if;
      insert into private.post_contacts(post_id,post_kind,channels) values(pid,p_kind,array['form']);
      insert into private.post_media(post_id,object_id,purpose,position) values(pid,vmtest.media(p_owner),'cover',0);
      if p_live then
        update private.posts set status='live',published_at=now()-interval '2 days',
          visible_until=(select e.ends_at from private.event_details e where e.post_id=pid) where id=pid;
      end if;
      return pid;
    end$$;
    create or replace function internal.current_verified_identity(p_owner uuid) returns text
      language sql set search_path to 'pg_catalog' as $fn$
      select case when exists(select 1 from vmtest.verified v where v.owner_id=p_owner)
          and exists(select 1 from private.current_account_access a where a.id=p_owner) then 'fixture-identity'
        else (select f.identity_hmac from private.accepted_identity_facts f
          join private.verification_identity_submissions s on s.id=f.submission_id
          join private.evidence_cases c on c.id=s.case_id and c.subject_id=p_owner
          where f.owner_id=p_owner and f.revoked_at is null and c.status='decided' and c.version=s.case_version+1
            and internal.verification_evidence_reviewed(s.id)
            and exists(select 1 from private.current_account_access a where a.id=p_owner)
            and exists(select 1 from private.verification_phone_proofs p where p.owner_id=p_owner and p.revoked_at is null)
            and exists(select 1 from private.verification_localities l where l.owner_id=p_owner)) end $fn$;`);
  const user = (label) => json(`select vmtest.member('${label}');`);
  const staffUser = (label, role) => json(`select vmtest.staff('${label}','${role}');`);
  const livePost = (owner) => scalar(`select vmtest.post('${owner.id}','event',true);`);
  const role = (who) =>
    scalar(
      `select coalesce((select role from private.staff_roles where user_id='${who.id}' and revoked_at is null),'member');`
    );
  const change = (id) =>
    json(`select to_jsonb(c) from private.frontend_staff_role_changes c where c.id='${id}';`);

  const admin = staffUser("admin", "admin"),
    admin2 = staffUser("admin2", "admin"),
    governor = staffUser("governor", "governor"),
    moderator = staffUser("moderator", "moderator");

  // --------------------------------------------------------- staff sessions
  // LIM-SQL-staff-totp-age (docs/testing/limits-register.json)
  // internal.staff_actor guards every staff command: an AAL2 claim backed by a
  // live AAL2 session row, a verified authenticator app, an authenticator code
  // from the last 12 hours for every capability, and from the last 15 minutes
  // for capabilities marked requires_recent_mfa (role:review among them).
  // Times come from the database clock (the one staff_actor reads), so the
  // windows can be tested to within a few seconds whatever the host clock says.
  const nowSeconds = () => Number(scalar("select extract(epoch from clock_timestamp())::bigint;"));
  // queue:view does not need recent verification; role:review does.
  const queueView = "select api.get_frontend_staff_claims();";
  const roleReview = "select api.get_frontend_staff_role_review(1);";
  const totp = (at) => ({ method: "totp", timestamp: at });

  await check("staff sessions: an authenticator code older than 12 hours is refused", () => {
    fails(
      staff(moderator, queueView, nowSeconds() - 12 * 3600 - 5),
      "42501",
      /staff second-factor verification expired/
    );
    // Just inside the window, a capability without the recent rule still works.
    assert.equal(json(staff(moderator, queueView, nowSeconds() - 12 * 3600 + 30)).own_count, 0);
    // An admin's role review is refused for the 12-hour rule first.
    fails(
      staff(admin, roleReview, nowSeconds() - 12 * 3600 - 5),
      "42501",
      /staff second-factor verification expired/
    );
  });

  await check("staff sessions: role review needs a code from the last 15 minutes", () => {
    for (const who of [admin, governor]) {
      fails(
        staff(who, roleReview, nowSeconds() - 15 * 60 - 5),
        "42501",
        /recent second-factor verification required/
      );
      const review = json(staff(who, roleReview, nowSeconds() - 15 * 60 + 30));
      assert.equal(review.actor_id, who.id);
      // Each person carries only the short name: no full name, no email address.
      assert.ok(review.people.length > 0);
      for (const person of review.people)
        assert.deepEqual(Object.keys(person).sort(), ["display_name", "user_id"]);
      assert.equal(JSON.stringify(review).includes("@"), false);
    }
    // The same 16-minute-old code still opens a capability without the rule.
    assert.equal(json(staff(admin, queueView, nowSeconds() - 16 * 60)).own_count, 0);
    // The newest code in the session counts, wherever it is listed.
    assert.equal(
      json(
        as(
          {
            ...claims(admin),
            aal: "aal2",
            amr: [totp(nowSeconds()), totp(nowSeconds() - 13 * 3600)],
          },
          roleReview
        )
      ).actor_id,
      admin.id
    );
  });

  await check("staff sessions: no second factor, no live AAL2 session, no app", () => {
    // An AAL1 claim, even with a recent code listed.
    fails(
      as({ ...claims(moderator), amr: [totp(nowSeconds())] }, queueView),
      "42501",
      /staff session with second factor required/
    );
    // An anonymous session, or a claim for another role.
    for (const extra of [{ is_anonymous: true }, { role: "anon" }])
      fails(
        as({ ...claims(moderator), aal: "aal2", amr: [totp(nowSeconds())], ...extra }, queueView),
        "42501",
        /staff session with second factor required/
      );
    // An AAL2 claim whose session row is still AAL1.
    const lindiwe = staffUser("lindiwe", "moderator");
    q(`update auth.sessions set aal='aal1' where id='${lindiwe.session}';`);
    fails(staff(lindiwe, queueView), "42501", /live staff session required/);
    // An AAL2 claim naming another account's session.
    fails(
      as(
        { ...claims(moderator), session_id: admin.session, aal: "aal2", amr: [totp(nowSeconds())] },
        queueView
      ),
      "42501",
      /live staff session required/
    );
    // A session past its end.
    const thabo = staffUser("thabo", "moderator");
    assert.equal(json(staff(thabo, queueView)).own_count, 0);
    q(`update auth.sessions set not_after=now()-interval '1 minute' where id='${thabo.session}';`);
    fails(staff(thabo, queueView), "42501", /live staff session required/);
    // A suspended account.
    const ayanda = staffUser("ayanda", "moderator");
    q(`update auth.users set banned_until=now()+interval '1 day' where id='${ayanda.id}';`);
    fails(staff(ayanda, queueView), "42501", /account suspended/);
    // An AAL2 session whose authenticator app is no longer verified.
    const sipho = staffUser("sipho", "moderator");
    assert.equal(json(staff(sipho, queueView)).own_count, 0);
    q(`update auth.mfa_factors set status='unverified' where user_id='${sipho.id}';`);
    fails(staff(sipho, queueView), "42501", /verified authenticator app required/);
    // A verified phone factor is not an authenticator app.
    const naledi = staffUser("naledi", "moderator");
    q(`update auth.mfa_factors set factor_type='phone' where user_id='${naledi.id}';`);
    fails(staff(naledi, queueView), "42501", /verified authenticator app required/);
    // A code from another method, or a malformed list, is no code at all.
    for (const amr of [
      [{ method: "password", timestamp: nowSeconds() }],
      [{ method: "totp", timestamp: String(nowSeconds()) + ".5" }],
      totp(nowSeconds()),
    ]) {
      fails(
        as({ ...claims(moderator), aal: "aal2", amr }, queueView),
        "42501",
        /staff second-factor verification expired/
      );
    }
    // A member with an AAL2 session and an app but no staff role, and staff
    // whose role was revoked.
    const zola = user("zola");
    q(`select vmtest.second_factor('${zola.id}','${zola.session}');`);
    fails(staff(zola, queueView), "42501", /capability not granted/);
    const kagiso = staffUser("kagiso", "moderator");
    assert.equal(json(staff(kagiso, queueView)).own_count, 0);
    q(
      `update private.staff_roles set revoked_at=now(),revoked_by='${admin.id}' where user_id='${kagiso.id}';`
    );
    fails(staff(kagiso, queueView), "42501", /capability not granted/);
  });

  // ----------------------------------------------- service-only API commands
  // The full grant set is compared with both manifests by
  // `pnpm db:foundation:api-check`; this pins the commands browsers must never
  // call and proves the database refuses them.
  await check("service-only commands: refused to anon and authenticated", () => {
    const stranger = user("stranger");
    for (const name of [
      "record_frontend_privacy_request",
      "submit_frontend_report",
      "complete_notification_outbox",
      "claim_supported_notification_outbox",
      "submit_enquiry",
      "run_retention",
    ]) {
      const fn =
        json(`select jsonb_build_object('grants',(select string_agg(has_function_privilege(r,p.oid,'execute')::text,',' order by r)
          from unnest(array['anon','authenticated','service_role']) r),
        'call',format('select api.%I(%s);',p.proname,(select coalesce(string_agg('null::'||format_type(t,null),',' order by o),'')
          from unnest(p.proargtypes) with ordinality a(t,o))))
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='api' and p.proname='${name}';`);
      assert.equal(fn.grants, "false,false,true", `api.${name} is service-only`);
      for (const [principal, sql] of [
        ["anon", `set role anon;\n${fn.call}`],
        ["authenticated", member(stranger, fn.call)],
      ]) {
        const refused = run(sql);
        assert.notEqual(refused.status, 0, `${principal} could call api.${name}`);
        assert.match(
          refused.stderr,
          /ERROR:\s+42501: permission denied for function/,
          `${principal} on api.${name}: ${refused.stderr}`
        );
      }
    }
  });

  // ----------------------------------------------------------- staff roles
  await check("staff roles: nobody can propose a change to their own role", () => {
    for (const [who, to] of [
      [admin, "member"],
      [governor, "member"],
    ]) {
      fails(
        staff(
          who,
          `select api.propose_frontend_staff_role('${who.email}','${to}','Synthetic self change');`
        ),
        "42501",
        /staff cannot change their own role/
      );
      assert.equal(role(who), who === admin ? "admin" : "governor");
    }
    assert.equal(count("private.frontend_staff_role_changes"), 0);
  });

  await check("staff roles: a non-admin cannot propose an appointment", () => {
    const thandi = user("thandi");
    // A governor may only propose removing a moderator.
    fails(
      staff(
        governor,
        `select api.propose_frontend_staff_role('${thandi.email}','moderator','Synthetic appointment by a governor');`
      ),
      "42501",
      /staff role change not authorized/
    );
    // A moderator has no role review capability at all.
    fails(
      staff(
        moderator,
        `select api.propose_frontend_staff_role('${thandi.email}','moderator','Synthetic appointment by a moderator');`
      ),
      "42501",
      /capability not granted/
    );
    // A member has no staff session.
    fails(
      member(
        thandi,
        `select api.propose_frontend_staff_role('${thandi.email}','moderator','Synthetic self appointment');`
      ),
      "42501"
    );
    assert.equal(role(thandi), "member");
    assert.equal(count("private.frontend_staff_role_changes"), 0);
  });

  await check(
    "staff roles: an appointment waits for an independent second staff member",
    async () => {
      const xola = user("xola");
      q(`select vmtest.second_factor('${xola.id}','${xola.session}');`);
      const proposed = json(
        staff(
          admin,
          `select api.propose_frontend_staff_role('${xola.email}','moderator','Synthetic moderator appointment');`
        )
      );
      assert.equal(proposed.status, "proposed");
      assert.equal(role(xola), "member", "a proposal alone grants nothing");
      // The proposer cannot approve it.
      fails(
        staff(admin, `select api.review_frontend_staff_role('${proposed.id}','approve',1);`),
        "42501",
        /independent staff role reviewer required/
      );
      assert.equal(change(proposed.id).status, "proposed");
      assert.equal(role(xola), "member");
      // Only one change may be pending for an account.
      fails(
        staff(
          admin2,
          `select api.propose_frontend_staff_role('${xola.email}','governor','Synthetic competing proposal');`
        ),
        "PT409",
        /already pending/
      );
      const proofBefore = Math.floor(Date.now() / 1000) - 5;
      const approved = json(
        staff(
          governor,
          `select api.review_frontend_staff_role('${proposed.id}','approve',1,'Synthetic independent review');`
        )
      );
      assert.equal(approved.status, "applied");
      const decided = change(proposed.id);
      assert.equal(decided.status, "applied");
      assert.equal(decided.proposer_id, admin.id);
      assert.equal(decided.reviewer_id, governor.id);
      assert.equal(role(xola), "moderator");
      assert.equal(
        scalar(
          `select granted_by from private.staff_roles where user_id='${xola.id}' and revoked_at is null;`
        ),
        governor.id
      );
      // An approved decision cannot be decided again.
      fails(
        staff(admin2, `select api.review_frontend_staff_role('${proposed.id}','approve',1);`),
        "PT409"
      );
      // A second-factor proof from before the assignment does not open staff
      // commands; a new one does.
      fails(
        staff(xola, "select api.get_frontend_staff_claims();", proofBefore),
        "42501",
        /second-factor verification required after role assignment/
      );
      await sleep(1100);
      assert.equal(json(staff(xola, "select api.get_frontend_staff_claims();")).own_count, 0);
    }
  );

  await check("staff roles: a governor cannot approve beyond a moderator appointment", () => {
    const lwazi = user("lwazi");
    const proposed = json(
      staff(
        admin,
        `select api.propose_frontend_staff_role('${lwazi.email}','governor','Synthetic governor appointment');`
      )
    );
    fails(
      staff(governor, `select api.review_frontend_staff_role('${proposed.id}','approve',1);`),
      "42501",
      /staff role review not authorized/
    );
    assert.equal(change(proposed.id).status, "proposed");
    assert.equal(role(lwazi), "member");
    // A second admin can; the change applies.
    assert.equal(
      json(staff(admin2, `select api.review_frontend_staff_role('${proposed.id}','approve',1);`))
        .status,
      "applied"
    );
    assert.equal(role(lwazi), "governor");
  });

  await check("staff roles: nobody can approve a change to their own role", () => {
    // An owner-approved administrator invitation lets an admin propose
    // promoting the governor; the governor holds role review but is the target.
    q(
      `insert into private.owner_admin_invitations(email,claimed_by,claimed_at) values(lower('${governor.email}'),'${governor.id}',now());`
    );
    const proposed = json(
      staff(
        admin,
        `select api.propose_frontend_staff_role('${governor.email}','admin','Synthetic administrator promotion');`
      )
    );
    assert.equal(proposed.status, "proposed");
    for (const action of ["approve", "reject"]) {
      fails(
        staff(governor, `select api.review_frontend_staff_role('${proposed.id}','${action}',1);`),
        "42501",
        /independent staff role reviewer required/
      );
    }
    assert.equal(change(proposed.id).status, "proposed");
    assert.equal(role(governor), "governor");
    // The proposer may withdraw it (reject), which applies nothing.
    assert.equal(
      json(staff(admin, `select api.review_frontend_staff_role('${proposed.id}','reject');`))
        .status,
      "withdrawn"
    );
    assert.equal(change(proposed.id).reviewer_id, admin.id);
    assert.equal(role(governor), "governor");
  });

  // ------------------------------------------------------ privacy requests
  const privacy = (id) =>
    json(`select to_jsonb(r) from private.privacy_requests r where r.id='${id}';`);
  const record = (who, type, session = who.session) =>
    json(
      service(
        `select api.record_frontend_privacy_request('${who.id}','${session}','${type}','Fixture Member','0123','Synthetic ${type} request');`
      )
    );
  const processAs = (who, id, revision, action, note = null) =>
    staff(
      who,
      `select api.process_frontend_privacy_request('${id}',${revision},'${action}',${note ? `'${note}'` : "null"});`
    );

  await check("privacy: intake binds the live session and sets the deadline from the rule", () => {
    const nomsa = user("nomsa"),
      other = user("other");
    fails(
      service(
        `select api.record_frontend_privacy_request('${nomsa.id}','${other.session}','access','Fixture Member','0123',null);`
      ),
      "42501",
      /live confirmed account session required/
    );
    const recorded = record(nomsa, "access");
    const r = privacy(recorded.id);
    assert.equal(r.subject_user_id, nomsa.id);
    assert.equal(r.requester_email, nomsa.email);
    assert.equal(r.status, "submitted");
    assert.equal(r.identity_verified, false);
    assert.equal(r.revision, 1);
    assert.equal(
      scalar(
        `select due_by=received_at+make_interval(days=>(select days from private.privacy_request_rules where request_type='access')) from private.privacy_requests where id='${recorded.id}';`
      ),
      "t"
    );
    assert.equal(
      scalar(`select days from private.privacy_request_rules where request_type='access';`),
      "30"
    );
    assert.equal(record(nomsa, "access").reused, true, "an exact retry is acknowledged");
    assert.equal(count(`private.privacy_requests where subject_user_id='${nomsa.id}'`), 1);
    assert.equal(count(`private.privacy_notice_jobs where request_id='${recorded.id}'`), 1);
    // A member cannot read the staff queue.
    fails(member(nomsa, "select api.get_frontend_privacy_queue();"), "42501");
  });

  await check("privacy: one extension only; identity verified before complete or export", () => {
    const sizwe = user("sizwe");
    const id = record(sizwe, "access").id;
    const due = privacy(id).due_by;
    fails(processAs(admin, id, 2, "approve"), "PT409", /privacy request changed/);
    const extended = json(
      processAs(admin, id, 1, "extend", "Review needs the permitted additional time.")
    );
    assert.equal(extended.status, "extended");
    assert.equal(
      scalar(
        `select extended_due_at=due_by+interval '30 days' and due_by='${due}'::timestamptz from private.privacy_requests where id='${id}';`
      ),
      "t"
    );
    fails(
      processAs(admin, id, 2, "extend", "A second extension must not be permitted."),
      "PT409",
      /deadline cannot be extended/
    );
    assert.equal(privacy(id).revision, 2);
    assert.equal(json(processAs(admin, id, 2, "approve")).status, "in_progress");
    fails(processAs(admin, id, 3, "complete"), "PT409", /verified in-progress/);
    fails(
      staff(admin, `select api.export_frontend_privacy_request('${id}',3);`),
      "PT409",
      /represented verified access request required/
    );
    assert.equal(privacy(id).status, "in_progress");
    assert.equal(json(processAs(admin, id, 3, "verify_identity")).status, "identity_verified");
    const verified = privacy(id);
    assert.equal(verified.identity_verified, true);
    assert.equal(verified.verified_by, admin.id);
    const exported = json(staff(admin, `select api.export_frontend_privacy_request('${id}',4);`));
    assert.equal(exported.request_id, id);
    assert.equal(exported.account_found, true);
    assert.equal(exported.datasets.account[0].id, sizwe.id);
    assert.equal(JSON.stringify(exported).includes("encrypted_password"), false);
    assert.equal(json(processAs(admin, id, 4, "complete", "Fulfilled")).status, "completed");
    const done = privacy(id);
    assert.equal(done.status, "completed");
    assert.ok(done.completed_at);
    assert.deepEqual(
      scalar(
        `select string_agg(kind,',' order by created_at,kind) from private.privacy_notice_jobs where request_id='${id}';`
      ).split(","),
      // The approval and the first export email the requester too
      // (20261118072601_staff_data_minimisation.sql).
      ["submitted", "extended", "approved", "exported", "completed"]
    );
    assert.equal(
      scalar(
        `select string_agg(action,',' order by occurred_at,action) from private.privacy_request_events where request_id='${id}';`
      ),
      "submitted,extended,started,identity_verified,exported,completed"
    );
    // A request type with no extension in its rule cannot be extended.
    const correction = record(sizwe, "correction").id;
    fails(
      processAs(admin, correction, 1, "extend", "Correction needs more time than the rule."),
      "PT409",
      /deadline cannot be extended/
    );
    assert.equal(privacy(correction).extended_due_at, null);
  });

  await check("privacy: staff cannot process or export their own request", () => {
    const own = record(governor, "access").id;
    fails(
      processAs(governor, own, 1, "approve"),
      "42501",
      /another staff member must process your request/
    );
    assert.equal(privacy(own).status, "submitted");
    q(processAs(admin, own, 1, "approve"));
    q(processAs(admin, own, 2, "verify_identity"));
    fails(
      staff(governor, `select api.export_frontend_privacy_request('${own}',3);`),
      "42501",
      /another staff member must export your request/
    );
    assert.equal(
      count(`private.privacy_request_events where request_id='${own}' and action='exported'`),
      0
    );
    assert.equal(
      json(staff(admin, `select api.export_frontend_privacy_request('${own}',3);`)).datasets
        .account[0].id,
      governor.id
    );
    // A request recorded by staff for the governor's email address is theirs
    // too, before any account is matched to it.
    const intake = json(
      staff(
        admin,
        `select api.record_frontend_privacy_intake('access','${governor.email}',null,'Emailed access request for a staff account','Recorded from the privacy mailbox');`
      )
    ).id;
    assert.equal(privacy(intake).subject_user_id, null);
    fails(
      processAs(governor, intake, 1, "verify_identity"),
      "42501",
      /another staff member must process your request/
    );
    assert.equal(privacy(intake).identity_verified, false);
  });

  await check("privacy: moderators, late extensions and ineligible assignees are refused", () => {
    const lerato = user("lerato");
    const id = record(lerato, "access").id;
    // Data requests need dsar:manage (governor and admin); a moderator has no
    // queue and cannot act on a request.
    fails(
      staff(moderator, "select api.get_frontend_privacy_queue();"),
      "42501",
      /capability not granted/
    );
    fails(processAs(moderator, id, 1, "approve"), "42501", /capability not granted/);
    fails(
      processAs(moderator, id, 1, "extend", "A moderator must not extend a deadline."),
      "42501",
      /capability not granted/
    );
    // Only staff who can handle data requests, and never the requester, can
    // be given a request.
    for (const who of [moderator, lerato])
      fails(
        staff(
          admin,
          `select api.process_frontend_privacy_request('${id}',1,'assign',null,'${who.id}');`
        ),
        "22023",
        /eligible staff assignee required/
      );
    assert.equal(
      json(
        staff(
          admin,
          `select api.process_frontend_privacy_request('${id}',1,'assign',null,'${governor.id}');`
        )
      ).status,
      "assigned"
    );
    assert.equal(privacy(id).assigned_to, governor.id);
    // An extension must be given before the deadline passes.
    q(
      `update private.privacy_requests set received_at=received_at-interval '31 days',due_by=due_by-interval '31 days' where id='${id}';`
    );
    fails(
      processAs(admin, id, 2, "extend", "Too late to extend this deadline."),
      "PT409",
      /deadline cannot be extended/
    );
    assert.equal(privacy(id).extended_due_at, null);
    assert.equal(
      count(`private.privacy_notice_jobs where request_id='${id}' and kind='extended'`),
      0
    );
    // A request with no extension in its rule (deletion) cannot be extended.
    const deletion = record(lerato, "deletion").id;
    fails(
      processAs(admin, deletion, 1, "extend", "Deletion has no statutory extension."),
      "PT409",
      /deadline cannot be extended/
    );
  });

  // ----------------------------------------- report actions and appeals
  const report = (id) => json(`select to_jsonb(r) from private.reports r where r.id='${id}';`);
  const postRow = (id) =>
    json(`select to_jsonb(p)-'title'-'description' from private.posts p where p.id='${id}';`);
  const isPublic = (id) =>
    scalar(`select exists(select 1 from private.public_eligible_posts where id='${id}');`) === "t";
  let hmac = 0;
  const submitReport = (post, reason, reporter = null) =>
    json(
      service(
        `select api.submit_frontend_report('${post}','promotion','${reason}','A synthetic report description','${String(++hmac).padStart(43, "x")}',${reporter ? `'${reporter.id}'` : "null"});`
      )
    ).id;
  const claimReport = (who, id) =>
    json(staff(who, `select api.claim_queue_item('report','${id}');`));
  const act = (who, id, lease, action, reason, postRevision = null, revision = null) =>
    staff(
      who,
      `select api.execute_frontend_report_action_v2('${id}',${revision ?? report(id).revision},'${lease.claim_generation}','${lease.claim_nonce}','${action}','${reason}',null,false,${postRevision ?? "null"});`
    );
  const owner = user("owner"),
    reporter = user("reporter");
  q(`insert into vmtest.verified values('${owner.id}');`);
  const event = livePost(owner);
  assert.equal(isPublic(event), true);
  let warningReceipt;

  await check("reports: staff cannot review a report they made or are the subject of", () => {
    const own = livePost(governor);
    const aboutGovernor = submitReport(own, "spam", reporter);
    fails(
      staff(governor, `select api.claim_queue_item('report','${aboutGovernor}');`),
      "42501",
      /self-review is not allowed/
    );
    const byGovernor = submitReport(event, "misleading", governor);
    fails(
      staff(governor, `select api.claim_queue_item('report','${byGovernor}');`),
      "42501",
      /self-review is not allowed/
    );
    assert.equal(
      count(`private.queue_claims where report_id in('${aboutGovernor}','${byGovernor}')`),
      0
    );
  });

  await check("reports: a warning notifies the owner once and leaves the account open", () => {
    const id = submitReport(event, "spam", reporter);
    const lease = claimReport(moderator, id);
    fails(act(moderator, id, lease, "warn", "short"), "22023");
    const revision = report(id).revision;
    fails(
      act(moderator, id, lease, "warn", "Synthetic account warning", null, revision - 1),
      "PT409"
    );
    assert.equal(report(id).status, "open");
    const warned = json(
      act(moderator, id, lease, "warn", "Synthetic account warning", null, revision)
    );
    assert.equal(warned.status, "applied");
    const r = report(id);
    assert.equal(r.status, "resolved");
    assert.equal(r.resolved_by, moderator.id);
    warningReceipt = scalar(
      `select id from private.frontend_report_action_receipts where report_id='${id}' and action='warn';`
    );
    assert.equal(count(`private.frontend_account_warnings where account_id='${owner.id}'`), 1);
    assert.equal(
      count(`private.notifications where account_id='${owner.id}' and kind='account_warning'`),
      1
    );
    assert.equal(
      count(
        `private.outbox_events where owner_id='${owner.id}' and kind='account_warning' and subject_id='${warningReceipt}'`
      ),
      1
    );
    // The exact retry is acknowledged without a second notice.
    const retry = json(
      act(moderator, id, lease, "warn", "Synthetic account warning", null, revision)
    );
    assert.equal(retry.reused, true);
    assert.equal(
      count(`private.notifications where account_id='${owner.id}' and kind='account_warning'`),
      1
    );
    assert.equal(count(`private.outbox_events where kind='account_warning'`), 1);
    assert.equal(count(`private.current_account_access where id='${owner.id}'`), 1);
    assert.equal(isPublic(event), true, "a warning does not hide the post");
  });

  let hold;
  await check(
    "reports: hiding needs a hide-capable reviewer, the reviewed revision and a reason",
    () => {
      const id = submitReport(event, "scam");
      const revision = report(id).revision;
      const before = postRow(event).revision;
      const moderatorLease = claimReport(moderator, id);
      fails(
        act(moderator, id, moderatorLease, "hide", "Synthetic content removal", before, revision),
        "42501",
        /capability not granted/
      );
      q(staff(moderator, "select api.control_my_frontend_staff_claims('release');"));
      const lease = claimReport(governor, id);
      fails(
        act(governor, id, lease, "hide", "Synthetic content removal", before + 1, revision),
        "PT409",
        /reviewed report or target changed/
      );
      fails(act(governor, id, lease, "hide", "too short", before, revision), "22023");
      assert.equal(postRow(event).status, "live");
      assert.equal(count(`private.frontend_content_holds where post_id='${event}'`), 0);
      assert.equal(
        json(act(governor, id, lease, "hide", "Synthetic content removal", before, revision))
          .status,
        "applied"
      );
      const hidden = postRow(event);
      assert.equal(hidden.status, "paused");
      assert.equal(hidden.status_reason, "staff_hidden");
      assert.equal(hidden.revision, before + 1);
      assert.equal(isPublic(event), false);
      const holds = json(
        `select jsonb_agg(to_jsonb(h)) from private.frontend_content_holds h where h.post_id='${event}';`
      );
      assert.equal(holds.length, 1);
      hold = holds[0].id;
      assert.equal(holds[0].actor_id, governor.id);
      assert.equal(holds[0].account_id, owner.id);
      assert.equal(holds[0].released_at, null);
      assert.equal(report(id).status, "resolved");
      // The exact retry is acknowledged; nothing is written twice.
      assert.equal(
        json(act(governor, id, lease, "hide", "Synthetic content removal", before, revision))
          .reused,
        true
      );
      assert.equal(count(`private.frontend_content_holds where post_id='${event}'`), 1);
      // The reviewer who hid it cannot restore it. Staff release a hold through
      // an appeal; the release itself is checked here directly, as the database
      // owner with the reviewer's claims.
      fails(
        staff(
          governor,
          `reset role; select internal.release_frontend_content_hold('${hold}',1,'Self restoration');`
        ),
        "42501",
        /independent restoration reviewer required/
      );
      assert.equal(isPublic(event), false);
    }
  );

  await check("appeals: the owner appeals once; an independent reviewer overturns the hold", () => {
    assert.ok(hold, "the hide check must run first");
    const reason = "A synthetic explanation for why this content should be reviewed again";
    fails(member(owner, `select api.submit_my_frontend_appeal('${hold}','Too short');`), "22023");
    fails(
      member(reporter, `select api.submit_my_frontend_appeal('${hold}','${reason}');`),
      "PT409",
      /decision cannot be appealed/
    );
    const submitted = json(
      member(owner, `select api.submit_my_frontend_appeal('${hold}','${reason}');`)
    );
    assert.equal(submitted.status, "submitted");
    const appeal = submitted.appeal_id;
    assert.equal(
      json(member(owner, `select api.submit_my_frontend_appeal('${hold}','${reason}');`)).reused,
      true
    );
    assert.equal(count(`private.frontend_appeals where action_id='${hold}'`), 1);
    const resolve = (who, outcome, version = 1) =>
      staff(
        who,
        `select api.resolve_frontend_appeal('${appeal}','${outcome}','Synthetic independent appeal review',${version});`
      );
    // The reviewer who hid the post cannot decide its appeal; a moderator has
    // no appeal capability.
    fails(resolve(governor, "upheld"), "42501", /independent appeal reviewer required/);
    fails(resolve(moderator, "upheld"), "42501", /capability not granted/);
    fails(resolve(admin, "overturned", 2), "PT409", /appeal effect changed/);
    assert.equal(
      scalar(`select status from private.frontend_appeals where id='${appeal}';`),
      "submitted"
    );
    assert.equal(isPublic(event), false);
    const overturned = json(resolve(admin, "overturned"));
    assert.equal(overturned.status, "overturned");
    const decided = json(
      `select to_jsonb(a) from private.frontend_appeals a where a.id='${appeal}';`
    );
    assert.equal(decided.status, "overturned");
    assert.equal(decided.reviewer_id, admin.id);
    assert.ok(decided.resolved_at);
    const released = json(
      `select to_jsonb(h) from private.frontend_content_holds h where h.id='${hold}';`
    );
    assert.equal(released.released_by, admin.id);
    assert.equal(released.version, 2);
    assert.equal(released.restored, true);
    const restored = postRow(event);
    assert.equal(restored.status, "live");
    assert.equal(isPublic(event), true);
    assert.equal(json(resolve(admin, "overturned")).reused, true);
    fails(resolve(admin2, "upheld"), "PT409", /appeal already resolved/);
    // A warning is appealable too; upholding it changes nothing else.
    const warningAppeal = json(
      member(owner, `select api.submit_my_frontend_appeal('${warningReceipt}','${reason}');`)
    ).appeal_id;
    assert.equal(
      json(
        staff(
          admin2,
          `select api.resolve_frontend_appeal('${warningAppeal}','upheld','Synthetic review upheld the warning',null);`
        )
      ).status,
      "upheld"
    );
    assert.equal(count(`private.frontend_account_warnings where account_id='${owner.id}'`), 1);
  });

  // ------------------------------------------------ outbox lease fencing
  await check("mail outbox: a stale or foreign lease cannot acknowledge a delivery", () => {
    const claim = () =>
      json(service("select api.claim_supported_notification_outbox(array['account_warning'],5);"));
    const complete = (id, token, ok = true) =>
      scalar(service(`select api.complete_notification_outbox('${id}','${token}',${ok},null);`));
    const first = claim();
    assert.equal(first.length, 1);
    const [{ id, claim_token: firstToken }] = first;
    assert.equal(first[0].attempts, 1);
    assert.equal(first[0].recipient, owner.email);
    assert.equal(first[0].notice_reason, "Synthetic account warning");
    assert.deepEqual(claim(), [], "a leased delivery is not handed out twice");
    assert.equal(complete(id, "00000000-0000-4000-8000-000000000000"), "f");
    // The lease runs out (90 seconds), simulated by moving its end back.
    q(
      `update private.outbox_events set delivery_until=clock_timestamp()-interval '1 second' where id='${id}';`
    );
    assert.equal(complete(id, firstToken), "f", "an expired lease cannot acknowledge");
    const second = claim();
    assert.equal(second.length, 1);
    assert.equal(second[0].id, id);
    assert.equal(second[0].attempts, 2);
    assert.notEqual(second[0].claim_token, firstToken);
    assert.equal(complete(id, firstToken), "f", "the first worker's lease is fenced off");
    assert.equal(
      scalar(`select processed_at is null from private.outbox_events where id='${id}';`),
      "t"
    );
    assert.equal(complete(id, second[0].claim_token), "t");
    assert.equal(complete(id, second[0].claim_token), "f", "an acknowledgement applies once");
    assert.equal(
      scalar(
        `select processed_at is not null and delivery_claim is null from private.outbox_events where id='${id}';`
      ),
      "t"
    );
    assert.deepEqual(claim(), []);
    fails(
      member(owner, "select api.claim_supported_notification_outbox(array['account_warning'],5);"),
      "42501"
    );
  });

  // ---------------------------------------------- activation limit per period
  await check("activations: the per-period limit holds even with free slots", () => {
    const mandla = user("mandla");
    const entitlement =
      scalar(`insert into private.entitlements(owner_id,source,granted_by,slot_capacity,max_photos,max_videos,
        starts_at,ends_at,activations_per_period,activation_period_days)
      values('${mandla.id}','staff_grant','${admin.id}',3,10,1,now()-interval '1 day',now()+interval '60 days',1,30)
      returning id;`);
    const first = scalar(`select vmtest.post('${mandla.id}','listing',false);`);
    const second = scalar(`select vmtest.post('${mandla.id}','listing',false);`);
    const activate = (post) => member(mandla, `select api.activate_post('${post}');`);
    const activated = json(activate(first));
    assert.equal(activated.entitlement_id, entitlement);
    assert.equal(activated.reused, false);
    fails(activate(second), "PT409", /all posting capacity is in use/);
    // Releasing the first slot frees capacity but not the period's budget
    // (released directly, as ending the post would).
    q(
      `update private.post_activations set released_at=clock_timestamp(),release_reason='owner' where post_id='${first}';`
    );
    fails(activate(second), "PT409", /all posting capacity is in use/);
    assert.equal(count(`private.post_activations where post_id='${second}'`), 0);
    // Once that activation is older than the period, a new one is allowed.
    q(
      `update private.post_activations set activated_at=activated_at-interval '31 days' where post_id='${first}';`
    );
    assert.equal(json(activate(second)).entitlement_id, entitlement);
    assert.equal(
      count(`private.post_activations where post_id='${second}' and released_at is null`),
      1
    );
  });
  // Area checks on the fully replayed schema, through the production API as
  // PostgREST calls it (scripts/lib/foundation-sql-checks.mjs openAreaWorld).
  const area = await openAreaWorld(
    database,
    { passed: [], current },
    { createTrustedPostingFixture }
  );
  try {
    await check("moved: duplicate event flags and reports", () =>
      testStaffEventDuplicateFlags(area)
    );
    await check("moved: staff session policy", () => testStaffSessionPolicy(area));
    await check("moved: governance, restrictions, settings, hand-offs, support mail", () =>
      testStaffControls(area)
    );
    await check("moved: decision withdrawal", () => testDecisionWithdrawal(area));
    let access;
    await check(
      "privacy: two members with the same kinds of records; one access export",
      async () => {
        access = await accessExport(area, { q, json, member, service });
      }
    );
    await check("privacy: the access export holds every dataset and the requester's records", () =>
      exportHoldsEveryDataset(access)
    );
    await check("privacy: the access export holds nothing of another member's", () =>
      exportHoldsOnlyTheRequester(access)
    );
  } finally {
    area.close();
  }
} catch (error) {
  console.error(`FAIL ${current()}`);
  throw error;
} finally {
  database.stop();
}
console.log(
  `Foundation staff rule checks passed: ${checks.length} in ${Math.round((Date.now() - started) / 1000)} s.`
);

/**
 * An access export (api.export_frontend_privacy_request, launch checklist
 * item 97): two members with the same kinds of records (each verified, with a
 * live business, a listing price draft, a paid Multi-listing package and a
 * template, communication choices, a like and a report on a third member's
 * post, an access request, and rows in every other dataset from
 * seedEveryDataset); the export of one holds every dataset, exactly the
 * member's own rows in each (DATASET_ROWS), and nothing that names or belongs
 * to the other.
 */
async function accessExport(area, kit) {
  const { rpc, call, sql, createUser, createStaff, fixture, admin } = area;
  const reviewer = await createStaff("export-reviewer", "governor");
  await fixture.ready(reviewer);
  const third = await createUser("export-third");
  third.ready = await fixture.ready(third);
  third.name = `Thandi Third ${randomUUID().slice(0, 8)}`;
  const theirs = await publishFixtureBusiness({
    call,
    sql,
    owner: third,
    reviewer,
    title: "Synthetic export third business",
  });
  // A fourth member's business: the requester likes it too, so the two
  // export members have different like totals.
  const fourth = await createUser("export-fourth");
  await fixture.ready(fourth);
  const fourths = await publishFixtureBusiness({
    call,
    sql,
    owner: fourth,
    reviewer,
    title: "Synthetic export fourth business",
  });
  const member = async (label) => {
    const who = await createUser(label);
    who.ready = await fixture.ready(who);
    who.marker = `export-marker-${label}-${randomUUID().slice(0, 8)}`;
    who.post = await publishFixtureBusiness({
      call,
      sql,
      owner: who,
      reviewer,
      title: `Synthetic ${who.marker}`,
    });
    await call(
      "save_listing_price_draft",
      buildListingPriceDraftCommand({
        category: "electronics",
        expected_revision: 0,
        form: { mode: "amount", amount: "120", negotiable: true },
      }),
      who
    );
    // A running Multi-listing package (templates need one): the package
    // checkout and Ozow's settlement notice, as the website's server applies it.
    buyPackage(kit, who, 5);
    who.payment = sql(
      `select id from private.payments where owner_id='${who.id}' order by created_at desc limit 1;`
    );
    await call(
      "save_my_post_template",
      { p_name: who.marker, p_data: { category: "electronics" } },
      who
    );
    await call(
      "save_my_communication_choices",
      { p_wording: "communication-2026-11", p_marketing_email: true },
      who
    );
    await call(
      "set_post_like",
      { p_post_id: theirs.id, p_device: randomUUID(), p_account: who.id, p_liked: true },
      null,
      true
    );
    await call(
      "submit_report",
      {
        p_post_id: theirs.id,
        p_category: "scam",
        p_description: `Synthetic report ${who.marker}`,
        p_reporter_id: who.id,
        p_reporter_ip_hmac: createHash("sha256").update(who.marker).digest("base64url"),
      },
      null,
      true
    );
    who.request = await call(
      "record_frontend_privacy_request",
      {
        p_account: who.id,
        p_session: who.session,
        p_type: "access",
        p_name: "Fixture Member",
        p_last_four: "0123",
        p_details: `Synthetic access request ${who.marker}`,
      },
      null,
      true
    );
    return who;
  };
  sql(
    `update private.slot_package_sales set on_sale=true,changed_at=now(),reason='Fixture: switched for the checks';`
  );
  const requester = await member("export-requester");
  const other = await member("export-other");
  await call(
    "set_post_like",
    { p_post_id: fourths.id, p_device: randomUUID(), p_account: requester.id, p_liked: true },
    null,
    true
  );
  // Every other dataset: the same kinds of rows for both members.
  const moderator = await createStaff("export-moderator", "moderator");
  await fixture.ready(moderator);
  const world = { call, sql, admin, moderator, third, theirs, org: exportOrganisation(sql) };
  for (const who of [requester, other]) await seedEveryDataset(world, who);
  // Each member earns a partner commission on the OTHER member's payment, so
  // the partner and the payer differ: an export that picked commissions by
  // payer would show the second member's commission.
  for (const [partner, payer] of [
    [requester, other],
    [other, requester],
  ])
    sql(`insert into private.partner_commissions(partner_id,payment_id,referred_account_id,base_cents,rate_bps,amount_cents,eligible_at)
      select p.id,'${payer.payment}','${payer.id}',6900,1000,690,now() from private.partners p where p.account_id='${partner.id}';`);
  // And one recorded payout each.
  for (const partner of [requester, other])
    sql(`insert into private.partner_payouts(partner_id,amount_cents,commission_cents,clawback_cents,reference,reason,paid_by,request_id)
      select p.id,10000,10000,0,'EFT export payout','Synthetic export payout','${admin.id}',gen_random_uuid()
      from private.partners p where p.account_id='${partner.id}';`);

  const id = requester.request.id;
  const revision = () =>
    Number(sql(`select revision from private.privacy_requests where id='${id}';`));
  const handle = (action) =>
    call(
      "process_frontend_privacy_request",
      { p_case: id, p_revision: revision(), p_action: action },
      admin
    );
  await handle("approve");
  await handle("verify_identity");
  // Read before the export, which adds the requester's bell notice.
  const expected = { requester: datasetKeys(sql, requester.id), other: datasetKeys(sql, other.id) };
  const exported = await call(
    "export_frontend_privacy_request",
    { p_case: id, p_revision: revision() },
    admin
  );
  assert.equal(exported.request_id, id);
  // The requester cannot export their own request through the staff command.
  const refusedForOwn = await rpc(
    "export_frontend_privacy_request",
    { p_case: id, p_revision: revision() },
    requester
  );
  assert.equal(refusedForOwn.status, 403);
  return { exported, requester, other, third, fourth, theirs, sql, expected, admin, moderator };
}

/** An organisation both export members apply to, are linked to and help run. */
function exportOrganisation(sql) {
  const slug = `export-org-${randomUUID().slice(0, 8)}`;
  return sql(
    `insert into private.organisations(slug,name) values('${slug}','Synthetic export organisation') returning id;`
  );
}

/**
 * Rows of the datasets the shared fixture leaves empty, the same kinds for
 * each export member, written as the database owner (a warning and its appeal
 * go through the production commands). Enquiries in both directions are with
 * the third member, never between the two export members.
 */
async function seedEveryDataset({ call, sql, admin, moderator, third, theirs, org }, who) {
  const tag = randomUUID().slice(0, 8);
  const entitlement = sql(
    `select id from private.entitlements where owner_id='${who.id}' order by created_at,id limit 1;`
  );
  const plan = sql(`select id from private.plan_versions order by id limit 1;`);
  const year = "extract(year from internal.customer_invoice_day(statement_timestamp()))::integer";
  // A warning on the member's business (reported by the third member) and
  // the member's appeal against it: a moderation decision, an appeal and a
  // bell notice.
  const report = await call(
    "submit_frontend_report",
    {
      p_post_id: who.post.id,
      p_kind: "business",
      p_reason: "spam",
      p_description: "A synthetic report description",
      p_reporter_ip_hmac: createHash("sha256").update(`export-${tag}`).digest("base64url"),
      p_reporter_id: third.id,
    },
    null,
    true
  );
  const lease = await call("claim_queue_item", { p_subject: "report", p_id: report.id }, moderator);
  await call(
    "execute_frontend_report_action_v2",
    {
      p_report: report.id,
      p_expected_revision: Number(
        sql(`select revision from private.reports where id='${report.id}';`)
      ),
      p_claim_generation: lease.claim_generation,
      p_claim_nonce: lease.claim_nonce,
      p_action: "warn",
      p_reason: "Synthetic account warning",
      p_duration_days: null,
      p_emergency: false,
      p_expected_post_revision: null,
    },
    moderator
  );
  const receipt = sql(
    `select id from private.frontend_report_action_receipts where report_id='${report.id}' and action='warn';`
  );
  await call(
    "submit_my_frontend_appeal",
    { p_action: receipt, p_reason: "Synthetic appeal against the warning on my business" },
    who
  );
  // One transaction: the invoice counter is checked at commit.
  sql(`begin;
    insert into private.invoices(payment_id,invoice_number,amount_ex_vat_cents,vat_cents,total_cents,description)
      select '${who.payment}','EXPORT-${tag}',6000,900,6900,'Synthetic export invoice'
      where not exists(select 1 from private.invoices where payment_id='${who.payment}');
    insert into private.customer_invoice_numbers(invoice_year,last_number) values(${year},1)
      on conflict (invoice_year) do update set last_number=private.customer_invoice_numbers.last_number+1;
    insert into private.customer_invoices(invoice_number,invoice_year,sequence_number,account_id,plan_version_id,slots,
        unit_price_cents,total_cents,description,due_on,issued_by,issue_reason,request_id,seller)
      select 'VM-'||n.invoice_year||'-'||lpad(n.last_number::text,6,'0'),n.invoice_year,n.last_number,
        '${who.id}','${plan}',1,6900,6900,'Synthetic export invoice',current_date+7,'${admin.id}',
        'Synthetic export fixture','${randomUUID()}','{}'
      from private.customer_invoice_numbers n where n.invoice_year=${year};
    insert into private.invoice_transfers(account_id,plan_version_id,slots,amount_received_cents,bank_reference,cleared_on,
        cooling_off_waiver_confirmed,reason,recorded_by)
      values('${who.id}','${plan}',1,6900,'EXPORT ${tag}',current_date,true,'Synthetic export fixture','${admin.id}');
    insert into private.house_slot_events(entitlement_id,action,ends_at,approved_by,reason)
      values('${entitlement}','granted',now()+interval '30 days','${admin.id}','Synthetic export fixture');
    insert into private.lost_day_additions(request_id,entitlement_id,actor_id,days,starts_before,starts_after,ends_before,ends_after,reason)
      values('${randomUUID()}','${entitlement}','${admin.id}',1,now(),now(),now(),now()+interval '1 day','Synthetic export fixture');
    insert into private.package_invoice_requests(account_id,member_request_id,plan_version_id,term_days,slots,unit_price_cents,
        total_cents,consent_at,consent_version)
      values('${who.id}','${randomUUID()}','${plan}',30,5,6900,34500,now(),'invoice-cooling-off-v1');
    insert into private.event_submissions(owner_id,post_id) values('${who.id}',gen_random_uuid());
    insert into private.post_trial_claims(post_id,owner_id,trial_entitlement_id)
      values('${who.post.id}','${who.id}','${entitlement}') on conflict (post_id) do nothing;
    insert into private.intro_trial_requests(post_id,owner_id) values('${who.post.id}','${who.id}')
      on conflict (post_id) do nothing;
    insert into private.post_social_share_events(post_id,account_id,granted,wording_version,terms_version,source)
      values('${who.post.id}','${who.id}',true,'social-share-2026-12','posting-v8','dashboard');
    insert into private.signup_terms_acceptances(account_id,version,document_hash,method)
      select '${who.id}',version,document_hash,'email_form' from private.posting_terms_versions order by version desc limit 1;
    insert into private.verification_return_requests(case_id,case_version,reason,reviewer_id)
      select id,1,'Synthetic export fixture','${admin.id}' from private.evidence_cases
      where subject_id='${who.id}' order by created_at,id limit 1;
    insert into private.verification_locality_changes(owner_id,from_province_id,from_city_id,to_province_id,to_city_id)
      values('${who.id}','kzn','kzn_durban','gp','gp_johannesburg');
    insert into private.enquiries(request_id,post_id,owner_id,sender_account_id,buyer_name,buyer_email,buyer_phone,
        email_confirmed,message,created_at,retain_until)
      values('${randomUUID()}','${theirs.id}','${third.id}','${who.id}',null,'sender-${tag}@example.invalid',null,true,
        'Synthetic export enquiry sent',statement_timestamp(),statement_timestamp()+interval '12 months'),
        ('${randomUUID()}','${who.post.id}','${who.id}','${third.id}','${third.name}','${third.email}','${third.ready.phone}',true,
        'Synthetic export enquiry received',statement_timestamp(),statement_timestamp()+interval '12 months');
    with application as (
      insert into private.organisation_applications(organisation_id,post_id,applicant_id,share_representative_name,consented_at)
        values('${org}','${who.post.id}','${who.id}',false,now()) returning id)
    , affiliation as (
      insert into private.organisation_affiliations(organisation_id,post_id,post_kind,application_id,confirmed_by,account_id)
        select '${org}','${who.post.id}','business',id,'${admin.id}','${who.id}' from application returning id)
    insert into private.organisation_sponsorships(organisation_id,affiliation_id,post_id,owner_id,sponsor_type,requested_by)
      select '${org}',id,'${who.post.id}','${who.id}','organisation','${admin.id}' from affiliation;
    insert into private.organisation_admins(organisation_id,account_id,role,added_by)
      values('${org}','${who.id}','admin','${admin.id}');
    insert into private.organisation_registrations(applicant_id,name,organisation_type,official_email,letter_mime,letter_digest)
      values('${who.id}','Synthetic export chamber ${tag}','chamber_of_commerce','chamber-${tag}@example.invalid',
        'application/pdf','${createHash("sha256").update(tag).digest("hex")}');
    insert into private.partners(account_id,code,created_by)
      values('${who.id}','EXP${tag
        .replace(/[^0-9a-f]/g, "")
        .toUpperCase()
        .slice(0, 8)}','${admin.id}');
    insert into private.account_acquisitions(account_id,source,first_touch_at)
      values('${who.id}','direct',now()-interval '1 day')
      on conflict (account_id) do nothing;
    commit;`);
  // A closure record. Closing clears the member's templates (trigger
  // post_templates_account_closed); the fixture puts them back so the one
  // export holds both datasets.
  sql(`begin;
    create temp table kept_templates on commit drop as
      select * from private.post_templates where owner_id='${who.id}';
    insert into private.account_closures(user_id,closed_at,evidence_delete_after)
      values('${who.id}',statement_timestamp(),statement_timestamp()+interval '90 days');
    insert into private.post_templates select * from kept_templates;
    commit;`);
}

function exportHoldsEveryDataset({ exported, requester, theirs }) {
  const { datasets } = exported;
  assert.deepEqual(Object.keys(datasets).sort(), [...EXPORT_DATASETS].sort());
  const has = (dataset, predicate) =>
    assert.ok(
      datasets[dataset].some(predicate),
      `${dataset}: ${JSON.stringify(datasets[dataset])}`
    );
  has("account", (row) => row.id === requester.id && row.email === requester.email);
  has("profile", (row) => row.account_id === requester.id);
  has("posts", (row) => row.id === requester.post.id && row.title.includes(requester.marker));
  has("post_reviews", (row) => row.post_id === requester.post.id);
  has("media_metadata", () => true);
  has("listing_drafts", (row) => row.category_key === "electronics");
  has("post_templates", (row) => row.name === requester.marker);
  has("payments", (row) => row.id === requester.payment);
  has("slot_packages", () => true);
  has("entitlements", (row) => row.package_id);
  has("communication_choices", (row) => row.purpose && row.recorded_at);
  has(
    "social_share_choices",
    (row) => row.post_id === requester.post.id && row.granted === true && row.source === "dashboard"
  );
  has("social_share_history", (row) => row.post_id === requester.post.id && row.granted === true);
  assert.ok(datasets.social_share_history_summary[0].total >= 1);
  has("intro_trial_requests", (row) => row.post_id === requester.post.id);
  has("posting_terms", (row) => row.version);
  has("verification_cases", () => true);
  has("evidence_metadata", () => true);
  has("phone_verification", (row) => row.verified_at);
  has("locality_verification", (row) => row.city_id === "gp_johannesburg");
  has("post_likes", (row) => row.post_id === theirs.id);
  assert.equal(datasets.post_likes_summary[0].total, 2);
  has(
    "reports_submitted",
    (row) => row.post_id === theirs.id && row.description.includes(requester.marker)
  );
  has("data_requests", (row) => row.id === exported.request_id);
}

/** The keys (DATASET_ROWS) of one account's rows of every dataset, as
 * to_jsonb writes each value, read from the tables. */
function datasetKeys(sql, account) {
  const parts = Object.entries(DATASET_ROWS).map(([dataset, { rows, key }]) => {
    const value = key.map((column) => `coalesce(to_jsonb(x.${column})#>>'{}','')`).join(",");
    return `'${dataset}',(select coalesce(jsonb_agg(concat_ws('|',${value})),'[]') from ${rows.replaceAll("$1", `'${account}'`)})`;
  });
  // jsonb_build_object takes at most 100 arguments (50 datasets): join objects.
  const objects = [];
  for (let at = 0; at < parts.length; at += 40)
    objects.push(`jsonb_build_object(${parts.slice(at, at + 40).join(",")})`);
  const keys = JSON.parse(sql(`select ${objects.join("||")};`));
  for (const dataset of Object.keys(keys)) keys[dataset].sort();
  return keys;
}

/** The keys of the exported rows of one dataset. */
function exportedKeys(rows, key) {
  return rows
    .map((row) => key.map((column) => (row[column] == null ? "" : String(row[column]))).join("|"))
    .sort();
}

function exportHoldsOnlyTheRequester({
  exported,
  other,
  third,
  fourth,
  expected,
  admin,
  moderator,
}) {
  assert.deepEqual(Object.keys(DATASET_ROWS).sort(), [...EXPORT_DATASETS].sort());
  for (const [dataset, { key, summary }] of Object.entries(DATASET_ROWS)) {
    const own = expected.requester[dataset];
    const theirs = expected.other[dataset];
    const found = exportedKeys(exported.datasets[dataset], key);
    // Both members have rows in the dataset's tables, so a missing owner
    // filter would show the second member's rows.
    if (summary) {
      assert.ok(Number(own[0]) > 0 && Number(theirs[0]) > 0, `${dataset}: both members have rows`);
    } else {
      assert.ok(own.length > 0, `${dataset}: the requester has rows`);
      assert.ok(theirs.length > 0, `${dataset}: the second member has rows`);
      for (const row of found)
        assert.equal(theirs.includes(row), false, `${dataset}: the second member's row ${row}`);
    }
    // Exactly the requester's rows: every one of them and nothing else.
    assert.deepEqual(found, own, `${dataset}: exactly the requester's rows`);
  }
  // Not the other member's account, email, phone, posts, records or words.
  const text = JSON.stringify(exported);
  for (const value of [
    other.id,
    other.email,
    other.ready.phone,
    other.post.id,
    other.marker,
    other.request.id,
    other.payment,
  ])
    assert.equal(text.includes(value), false, `the export names the other member's ${value}`);
  // Nor the third and fourth members' accounts (whose posts the requester
  // liked and reported), nor the third member's contact details from the
  // enquiry they sent, nor the staff who handled the member's records.
  for (const value of [
    third.id,
    third.email,
    third.name,
    third.ready.phone,
    fourth.id,
    fourth.email,
    admin.id,
    moderator.id,
  ])
    assert.equal(text.includes(value), false, `the export names ${value}`);
  // A received enquiry keeps only its message: never the sender's details.
  for (const row of exported.datasets.enquiries_received)
    assert.deepEqual(Object.keys(row).sort(), ["created_at", "id", "message", "post_id", "status"]);
}
