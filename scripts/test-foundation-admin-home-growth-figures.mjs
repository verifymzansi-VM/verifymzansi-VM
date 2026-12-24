#!/usr/bin/env node
// Behaviour checks for 20261224050000_admin_home_growth_figures.sql: the admin
// Home's totals, 90 days of history and most popular posts, for admins only,
// without personal data; and the queue counts that match the queues' own pages.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks.
//
//   node --import tsx scripts/test-foundation-admin-home-growth-figures.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { executeGrants, sqlLiteral } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const LABEL = "admin home growth figures";
const UPDATE = "20261224050000_admin_home_growth_figures.sql";
const READ = "api.get_staff_growth_overview()";
const INNER = "internal.get_staff_growth_overview()";
const QUEUES = "internal.restored_staff_queues()";
const OVERVIEW = "internal.staff_dashboard_overview()";
/** The bodies the update's own precondition names: signature -> md5s. */
const reviewed = new Map(
  [
    ...readFileSync(
      `database/foundation/preflight/${UPDATE.replace(/\.sql$/, ".check.sql")}`,
      "utf8"
    ).matchAll(/\('((?:api|internal)\.[a-z_]+\(\))',(?:'([0-9a-f]{32})'|null),'([0-9a-f]{32})'\)/g),
  ].map(([, signature, before, after]) => [signature, [before ?? "missing", after]])
);

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "growth", title: "Admin home growth figures" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, staff, member, fails } = kit;
    const governor = world.staffUser("growth-governor", "governor");
    const moderator = world.staffUser("growth-moderator", "moderator");
    world.review(moderator, admin, "growth-moderator");
    const add = (table, record) => {
      const columns = Object.keys(record).join(",");
      q(`set session_replication_role=replica;
        insert into ${table}(${columns}) select ${columns}
          from jsonb_populate_record(null::${table},${sqlLiteral(JSON.stringify(record))}::jsonb);`);
      return record;
    };
    const read = (who = admin) => json(staff(who, "select api.get_staff_growth_overview();"));
    const home = (who) => json(staff(who, "select api.get_staff_dashboard();"));

    await check("before the update: the reviewed bodies, and no growth command", () => {
      assert.deepEqual([...reviewed.keys()].sort(), [INNER, READ, OVERVIEW, QUEUES].sort());
      for (const [signature, [before]] of reviewed)
        assert.equal(functionBodyMd5(kit, signature), before, signature);
    });
    const shapeOf = (value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shapeOf(inner)]))
        : null;
    const shapes = [admin, governor, moderator].map((who) => shapeOf(home(who)));
    const grants = executeGrants(json, [QUEUES, OVERVIEW]);
    const notApplied = new RegExp(
      `^${LABEL}: update not applied; roles that see the figures: admin;`
    );
    await checkPreflightBeforeApply(kit, database, check, {
      label: LABEL,
      signatures: [QUEUES, OVERVIEW],
      notApplied,
      rows: 2,
    });
    await applyAndProveRollback(kit, database, check, {
      label: LABEL,
      applied: new RegExp(`^${LABEL}: already applied; roles that see the figures: admin;`),
      notApplied,
    });

    await check("only a signed-in admin may read the figures", () => {
      read(admin);
      for (const who of [governor, moderator])
        fails(staff(who, `select ${READ};`), "42501", /capability not granted/);
      const outsider = world.user("growth-outsider");
      fails(member(outsider, `select ${READ};`), "42501");
      fails(member(admin, `select ${READ};`), "42501", /second factor/);
      fails(staff(admin, `select ${READ};`, Math.floor(Date.now() / 1000) - 13 * 3600), "42501");
      for (const role of ["anon", "service_role"])
        fails(kit.asRole(role, `select ${READ};`), "42501");
      // The capability alone is not enough: the role itself is asked for.
      q(
        `insert into private.staff_capabilities(role,capability,requires_recent_mfa) values('governor','payments:view',false);`
      );
      fails(staff(governor, `select ${READ};`), "42501", /admin role required/);
      q(
        `delete from private.staff_capabilities where role='governor' and capability='payments:view';`
      );
    });
    await check("grants: signed-in accounts only; the two replaced helpers as before", () => {
      const closed = { anon: false, authenticated: true, service_role: false };
      assert.deepEqual(executeGrants(json, [READ, INNER]), { [READ]: closed, [INNER]: closed });
      assert.deepEqual(executeGrants(json, [QUEUES, OVERVIEW]), grants);
    });
    await check("the staff dashboard keeps exactly its fields", () =>
      assert.deepEqual(
        [admin, governor, moderator].map((who) => shapeOf(home(who))),
        shapes
      )
    );

    // ------------------------------------------------ accounts and ID stages
    const today = q("select (now() at time zone 'Africa/Johannesburg')::date;");
    /** The start of the South African day `ago` days back, moved by `seconds`. */
    const dayStart = (ago, seconds = 0) =>
      `((date '${today}'-${ago})::timestamp at time zone 'Africa/Johannesburg'+interval '${seconds} seconds')`;
    const before = read();
    await check("the window is the 90 South African days up to today", () => {
      assert.equal(before.today, today);
      assert.equal(before.first_day, q(`select date '${today}'-89;`));
      for (const series of [
        before.accounts.daily,
        before.views.daily,
        before.likes.daily,
        before.sales.daily_cents,
      ])
        assert.equal(series.length, 90);
    });
    await check("an empty record reads as no history, not as an old one", () => {
      assert.equal(before.views.since, null);
      assert.equal(before.likes.since, null);
      assert.equal(before.sales.since, null);
      assert.deepEqual(
        [before.views.total, before.likes.total, before.sales.total_cents],
        [0, 0, 0]
      );
    });

    // One clock reading: an ID check must expire exactly 24 hours after it began.
    const clock = Date.now();
    const hoursAgo = (hours) => new Date(clock - hours * 3600e3).toISOString();
    const person = (label) => world.user(`growth-${label}`);
    const kycCase = (owner, { hours = 1, status = "open", version = 1 } = {}) =>
      add("private.evidence_cases", {
        id: randomUUID(),
        subject_id: owner.id,
        kind: "kyc",
        status,
        version,
        claim_generation: 0,
        created_at: hoursAgo(hours),
      });
    const idCheck = (owner, caseId, status, hours) =>
      add("private.identity_checks", {
        id: randomUUID(),
        owner_id: owner.id,
        case_id: caseId,
        status,
        reasons: [],
        provider_only: true,
        created_at: hoursAgo(hours),
        expires_at: hoursAgo(hours - 24),
        finished_at: status === "started" ? null : hoursAgo(hours - 0.1),
        declined_at: status === "declined" ? hoursAgo(hours - 0.1) : null,
        start_first_name: status === "started" ? "Thandi" : null,
        start_last_name: status === "started" ? "Dlamini" : null,
      });
    await check("every open account is in exactly one ID stage", () => {
      const staged = [];
      const expect = (stage) => staged.push(stage);
      person("untouched");
      expect("not_started");
      world.verified("growth-verified", admin);
      expect("verified");
      let p = person("running");
      idCheck(p, kycCase(p).id, "started", 1);
      expect("in_progress");
      p = person("fresh-case");
      kycCase(p);
      expect("in_progress");
      p = person("old-case");
      kycCase(p, { hours: 30 });
      expect("stopped");
      p = person("lapsed");
      idCheck(p, kycCase(p, { hours: 30 }).id, "started", 30);
      expect("stopped");
      p = person("not-finished");
      idCheck(p, kycCase(p).id, "not_finished", 1);
      expect("stopped");
      p = person("declined");
      idCheck(p, kycCase(p).id, "declined", 1);
      expect("declined");
      // Trying again after a decline is in progress again.
      p = person("retry");
      {
        const c = kycCase(p, { hours: 5 });
        idCheck(p, c.id, "declined", 4);
        idCheck(p, c.id, "started", 1);
      }
      expect("in_progress");
      p = person("returned");
      {
        const c = kycCase(p, { hours: 30, version: 2 });
        add("private.verification_return_requests", {
          id: randomUUID(),
          case_id: c.id,
          case_version: 2,
          reason: "The photo is blurred",
          reviewer_id: admin.id,
          created_at: hoursAgo(2),
          decision: "needs_resubmission",
        });
      }
      expect("declined");
      p = person("waiting");
      {
        const c = kycCase(p);
        const s = randomUUID();
        q(`set session_replication_role=replica;
          insert into private.verification_identity_submissions(id,case_id,owner_id,case_version,id_artifact_id,selfie_artifact_id,
            identity_hmac,identity_key_id,number_ciphertext,number_iv,number_tag,encryption_key_id,receipt_id,recipe,risk_score)
          values('${s}','${c.id}','${p.id}',1,gen_random_uuid(),gen_random_uuid(),'${"w".repeat(42)}A','identity-match-v1',
            repeat('a',26),repeat('b',24),repeat('c',32),'identity-number-v1',gen_random_uuid(),'manual-id-selfie-v1',10);
          insert into private.verification_current_submissions(case_id,submission_id) values('${c.id}','${s}');`);
      }
      expect("with_staff");
      // Closed, anonymous and deleted accounts are not counted at all.
      p = person("closed");
      q(`set session_replication_role=replica;
        insert into private.account_closures(user_id,closed_at,evidence_delete_after) values('${p.id}',now(),now()+interval '90 days');`);
      p = person("anonymous");
      q(`update auth.users set is_anonymous=true where id='${p.id}';`);
      p = person("deleted");
      q(`update auth.users set deleted_at=now() where id='${p.id}';`);

      const after = read();
      assert.equal(after.accounts.total - before.accounts.total, staged.length);
      for (const stage of Object.keys(before.identity))
        assert.equal(
          after.identity[stage] - before.identity[stage],
          staged.filter((s) => s === stage).length,
          stage
        );
      assert.equal(
        Object.values(after.identity).reduce((a, b) => a + b, 0),
        after.accounts.total
      );
    });
    await check("accounts fall on the South African day they were opened", () => {
      const start = read();
      for (const [ago, seconds] of [
        [3, 0],
        [2, -1],
        [89, 0],
        [89, -1],
      ]) {
        const p = person(`day-${ago}-${seconds}`);
        q(`update auth.users set created_at=${dayStart(ago, seconds)} where id='${p.id}';`);
      }
      const unconfirmed = person("unconfirmed");
      q(
        `update auth.users set email_confirmed_at=null,created_at=${dayStart(200)} where id='${unconfirmed.id}';`
      );
      const now = read();
      const change = now.accounts.daily.map((n, i) => n - start.accounts.daily[i]);
      const expected = Array(90).fill(0);
      expected[86] = 2; // three days ago: its first and its last second
      expected[0] = 1; // the second before the window opened is not in it
      assert.deepEqual(change, expected);
      assert.equal(now.accounts.total - start.accounts.total, 5);
      assert.equal(now.accounts.unconfirmed - start.accounts.unconfirmed, 1);
      assert.equal(now.accounts.since, q(`select date '${today}'-200;`));
    });

    // --------------------------------------------- posts, views, likes, sales
    const owner = world.verified("growth-owner", admin);
    q(`create function vmtest.live_event(p_owner uuid,p_title text) returns uuid language plpgsql as $$
      declare pid uuid:=gen_random_uuid(); oid uuid:=gen_random_uuid(); begin
        insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
          values(pid,p_owner,'event','tourism_events','events',(select a.key from private.category_activities a
            join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required
            order by a.key limit 1),p_title,'A synthetic description long enough for every rule.','gp','gp_johannesburg');
        insert into private.event_details(post_id,starts_at,ends_at,timezone)
          values(pid,date_trunc('milliseconds',now()+interval '20 days'),date_trunc('milliseconds',now()+interval '21 days'),
            'Africa/Johannesburg');
        insert into private.post_contacts(post_id,post_kind,channels) values(pid,'event',array['form']);
        insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values(oid,p_owner,'image','media/'||oid,1024,1024,encode(sha256(convert_to(oid::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
        insert into private.post_media(post_id,object_id,purpose,position) values(pid,oid,'cover',0);
        update private.posts set status='live',published_at=now()-interval '2 days',
          visible_until=(select e.ends_at from private.event_details e where e.post_id=pid) where id=pid;
        perform internal.write_post_projection(pid);
        return pid;
      end$$;`);
    const events = Array.from({ length: 7 }, (_, n) =>
      q(`select vmtest.live_event('${owner.id}','Growth event ${n}');`)
    );
    const seeViews = (post, ago, views) =>
      q(`insert into private.post_view_days(post_id,day,views) values('${post}',date '${today}'-${ago},${views});
        insert into private.post_engagement_totals(post_id,views) values('${post}',${views})
          on conflict(post_id) do update set views=private.post_engagement_totals.views+excluded.views;`);
    const giveLike = (post, at, waiting = false) =>
      q(`set session_replication_role=replica;
        insert into private.post_likes(post_id,device_mark,counts_from,waiting)
          values('${post}',sha256(convert_to(gen_random_uuid()::text,'UTF8')),${at},${waiting});
        insert into private.post_engagement_totals(post_id,likes) values('${post}',${waiting ? 0 : 1})
          on conflict(post_id) do update set likes=private.post_engagement_totals.likes+excluded.likes;`);
    await check("live posts are the ones the public can open, by area", () => {
      const live = read().posts;
      assert.deepEqual([live.market, live.business, live.tourism_events], [0, 0, 7]);
      // A held post is not public, so it leaves the count.
      q(`update private.posts set status='paused' where id='${events[6]}';`);
      assert.equal(read().posts.tourism_events, 6);
    });
    await check("views and likes: totals, days, first day and the five most popular", () => {
      seeViews(events[0], 0, 5);
      seeViews(events[0], 27, 10);
      seeViews(events[1], 28, 500); // before the 28 days: in the graph, not in the list
      seeViews(events[1], 1, 7);
      seeViews(events[2], 89, 3);
      seeViews(events[2], 90, 40); // before the 90 days: in the total only
      for (const n of [2, 3, 4, 5]) seeViews(events[n], 2, n);
      seeViews(events[6], 2, 900); // not public any more: never named
      for (const at of [dayStart(0), dayStart(27), dayStart(27, -1), dayStart(120)])
        giveLike(events[3], at);
      giveLike(events[4], dayStart(1));
      giveLike(events[5], dayStart(1), true); // not counted yet
      const now = read();
      const views = Array(90).fill(0);
      Object.assign(views, { 89: 5, 62: 10, 61: 500, 88: 7, 0: 3, 87: 2 + 3 + 4 + 5 + 900 });
      assert.deepEqual(now.views.daily, views);
      assert.equal(now.views.total, 5 + 10 + 500 + 7 + 3 + 40 + 14 + 900);
      assert.equal(now.views.since, q(`select date '${today}'-90;`));
      const likes = Array(90).fill(0);
      Object.assign(likes, { 89: 1, 62: 1, 61: 1, 88: 1 });
      assert.deepEqual(now.likes.daily, likes);
      assert.equal(now.likes.total, 5);
      assert.equal(now.likes.since, q(`select date '${today}'-120;`));
      assert.deepEqual(
        now.posts.most_viewed.map((p) => [p.id, p.count]),
        [
          [events[0], 15],
          [events[1], 7],
          [events[5], 5],
          [events[4], 4],
          [events[3], 3],
        ]
      );
      assert.deepEqual(
        now.posts.most_liked.map((p) => [p.id, p.count]),
        [
          [events[3], 2],
          [events[4], 1],
        ]
      );
      assert.deepEqual(Object.keys(now.posts.most_viewed[0]).sort(), [
        "area",
        "count",
        "id",
        "title",
      ]);
      assert.equal(now.posts.most_viewed[0].title, "Growth event 0");
      assert.equal(now.posts.most_viewed[0].area, "tourism_events");
    });
    await check("sales are net of refunds, on the day paid, and equal the payments page", () => {
      const pay = (cents, at, status = "complete") =>
        q(`set session_replication_role=replica;
          insert into private.payments(owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,status,
              fulfillment_status,provider,provider_transaction_id,completed_at)
            values('${owner.id}','plan',gen_random_uuid(),${cents},'ZAR','{}','${status}',
              '${status === "complete" ? "fulfilled" : status === "pending" ? "unfulfilled" : "reversed"}','ozow',
              ${status === "pending" ? "null" : "'tx-'||gen_random_uuid()"},${status === "pending" ? "null" : at});`);
      pay(6900, dayStart(0));
      pay(10000, dayStart(5));
      pay(20000, dayStart(5, 60), "refunded");
      pay(41400, dayStart(300));
      pay(99900, null, "pending");
      const { sales } = read();
      const days = Array(90).fill(0);
      Object.assign(days, { 89: 6900, 84: 10000 });
      assert.deepEqual(sales.daily_cents, days);
      assert.equal(sales.total_cents, 6900 + 10000 + 41400);
      assert.equal(sales.payments, 4);
      assert.equal(sales.since, q(`select date '${today}'-300;`));
      assert.ok(
        JSON.stringify(json(staff(admin, "select api.get_staff_sales_summary();"))).includes(
          "58300"
        ),
        "the payments page's 12-month sales are the same money"
      );
    });
    await check("the answer names no person: no owner, account, email or phone", () => {
      const answer = JSON.stringify(read());
      for (const secret of [
        ...json("select jsonb_agg(id) from auth.users;"),
        ...json("select jsonb_agg(email) from auth.users;"),
        ...json("select jsonb_agg(phone) from private.verification_phone_proofs;"),
      ])
        assert.ok(!answer.includes(secret), secret);
      assert.doesNotMatch(answer, /Thandi|Dlamini|Fixture growth|@/);
    });

    // -------------------------------------------- counts that match the pages
    await check("posts to review count what each staff member's own list holds", () => {
      const pending = [owner, admin].map((who) => {
        const id = world.post(who, "listing", "market");
        q(`set session_replication_role=replica;
          update private.posts set status='pending_moderation',submitted_at=now()-interval '1 hour' where id='${id}';`);
        return id;
      });
      assert.equal(pending.length, 2);
      const expected = new Map([
        [admin, 1],
        [admin2, 2],
        [moderator, 2],
        [governor, 0],
      ]);
      for (const [who, count] of expected) {
        const page = json(staff(who, "select api.get_frontend_staff_moderation_queue();")).total;
        const { counts, restored_queues: queues } = home(who);
        assert.deepEqual([page, counts.content, queues.content.pending], [count, count, count]);
      }
    });
    await check("business checks count only what waits for staff", () => {
      const start = home(moderator).counts.business_kyc;
      const business = (kind, status, submitted = true, who = owner) => {
        const id = randomUUID();
        add("private.evidence_cases", {
          id,
          subject_id: who.id,
          kind: "business",
          status: "open",
          version: 1,
          claim_generation: 0,
          created_at: hoursAgo(30),
        });
        add("private.frontend_business_checks", {
          id,
          business_id: world.post(who, "business", "business"),
          owner_id: who.id,
          kind,
          status,
          created_at: hoursAgo(30),
          updated_at: hoursAgo(30),
          ...(kind === "seen"
            ? {
                seen_method: "video",
                available_slots: ["2027-01-05T09:00:00.000Z"],
                screenshots_consent_at: hoursAgo(30),
              }
            : {}),
        });
        if (kind !== "seen")
          add("private.frontend_cipc_reviews", {
            check_id: id,
            registration_number: "2020/123456/07",
            route: "director",
            submitted_at: submitted ? hoursAgo(29) : null,
            renewal: false,
            use_registered_office: false,
            display_full_office: false,
            domain_confirmed: false,
            callback_confirmed: false,
          });
      };
      business("cipc", "pending");
      business("seen", "pending");
      business("cipc", "pending", false); // not sent in yet
      business("cipc", "info_requested"); // waiting for the owner
      business("seen", "info_requested");
      business("cipc", "pending", true, moderator); // the viewer's own
      for (const [who, count] of [
        [moderator, 2],
        [governor, 3],
        [admin, 3],
      ]) {
        const page = json(
          staff(who, "select api.get_frontend_business_review_queue('review');")
        ).counts;
        const working = Object.entries(page).reduce(
          (sum, [tab, n]) => sum + (tab === "waiting" || n === null ? 0 : Number(n)),
          0
        );
        const { counts, restored_queues: queues } = home(who);
        assert.deepEqual(
          [
            working,
            counts.business_kyc - start,
            queues.business_kyc.pending,
            queues.business_kyc.breached,
          ],
          [count, count, count, count]
        );
      }
    });
    await check("escalations leave out report proposals that lapsed", () => {
      const start = home(admin2).counts;
      const propose = (scope, hours) => {
        const c = add("private.evidence_cases", {
          id: randomUUID(),
          subject_id: owner.id,
          kind: "restriction",
          status: "open",
          version: 1,
          claim_generation: 0,
          created_at: hoursAgo(1),
        });
        const d = add("private.decisions", {
          id: randomUUID(),
          case_id: c.id,
          action: "restrict_account",
          payload: {},
          case_version: 1,
          reviewed_snapshot: [],
          proposed_by: admin2.id,
          proposed_at: hoursAgo(1),
          status: "proposed",
          scope_kind: scope,
        });
        if (scope !== "native")
          add("private.frontend_report_proposals", {
            decision_id: d.id,
            receipt_id: randomUUID(),
            report_revision: 1,
            expires_at: hoursAgo(-hours),
          });
      };
      propose("native");
      propose("report_ban", 12);
      propose("report_ban", -2);
      const now = home(admin2).counts;
      assert.equal(now.decisions - start.decisions, 2);
      assert.equal(now.escalations_open - start.escalations_open, 2);
      assert.equal(now.decisions_expiring_24h - start.decisions_expiring_24h, 1);
      const page = json(
        staff(admin2, `select api.get_frontend_governance_page('{"limit":100}'::jsonb);`)
      );
      assert.equal(page.native.items.length, now.decisions);
    });

    // ------------------------------------------------------------------ cost
    await check("the read stays quick with a year of views on many posts", () => {
      q(`set session_replication_role=replica;
        insert into private.post_view_days(post_id,day,views)
          select p,date '${today}'-d,1 from (select gen_random_uuid() p from generate_series(1,800)) x,generate_series(0,364) d
          on conflict do nothing;
        analyze private.post_view_days;`);
      const started = Date.now();
      read();
      const took = Date.now() - started;
      assert.ok(took < 5000, `the read took ${took} ms with 292,000 view days`);
      console.log(`  read with 292,000 view days: ${took} ms`);
      const plan = q(
        `explain select v.day,sum(v.views) from private.post_view_days v where v.day>=date '${today}'-6 group by v.day;`
      );
      assert.match(plan, /post_view_days_day_idx/);
    });

    const later = kit.steps.slice(kit.index + 1);
    if (later.length) {
      applySteps(database, later);
      await check("later updates keep the figures for admins only", () => {
        read(admin);
        fails(staff(governor, `select ${READ};`), "42501");
      });
    }
  }
);
