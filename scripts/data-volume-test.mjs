#!/usr/bin/env node
// Data-volume test (checklist item 58): replays the production schema
// (candidate.sql and every update) into an embedded Postgres, seeds the rows
// the database would hold 12 months after launch at 5 times the owner's
// planning figures (docs/testing/journey-budgets.json), then times the
// production API commands each journey waits on and fails when one is over
// its journey's budget. Method and results: docs/testing/capacity-model.md.
//
//   pnpm test:data-volume                 12 months, 7 timed runs a command
//   pnpm test:data-volume -- --month 6    another point of the plan
//   pnpm test:data-volume -- --postgres   real Postgres 17 (the SQL lint
//                                          gate's throwaway Docker container)
//   pnpm test:data-volume -- --before-after <update.sql>
//       replays up to the update before it, times, applies the update, times
//       the reads again and fails when any read's reply changed (random()
//       is seeded before each call, so the showroom's tie-breaks repeat)
//   pnpm test:data-volume -- --postgres --explain <folder>
//       also writes each read's nested plans (auto_explain: analyze, buffers)
//   pnpm test:data-volume -- --postgres --keep   leaves the seeded container
//       running (remove it with docker rm -f afterwards)
//
// Local only: no hosted database, nothing sent anywhere (--postgres needs the
// local Docker daemon and its container has no network). Too slow
// for CI's required lanes and check:push (a few minutes); run it by hand
// after a change to a read command, an index or the planning figures.
//
// Rows are written directly as the database owner with triggers and
// foreign-key checks off (the way scripts/lib/limits-sql-fixtures.mjs does),
// not through the posting and payment commands: going through them for tens
// of thousands of posts would take hours. Search documents are then built by
// the production projection (internal.write_post_projection) with triggers
// on, and ANALYZE gives the planner real statistics. The write journeys call
// their real commands. The embedded Postgres runs in WebAssembly on one
// thread, so times are slower than the hosted database; a pass here is a
// conservative pass.
import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { judge, loadBudgets, volumeAt } from "./lib/data-volume.mjs";
import { openPostgresDb } from "./lib/data-volume-postgres.mjs";
import { listUpdates } from "./lib/foundation-replay.mjs";
import { lit, openLimitsDb } from "./lib/limits-sql-harness.mjs";
import { acceptIdentity } from "./lib/limits-sql-fixtures.mjs";

const args = process.argv.slice(2).filter((arg) => arg !== "--");
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : Number(args[index + 1]);
};
const text = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const MONTH = option("--month", 12);
const RUNS = option("--runs", 7);
const POSTGRES = args.includes("--postgres");
const BEFORE_AFTER = text("--before-after");
const EXPLAIN_DIR = POSTGRES ? text("--explain") : undefined;
let through;
if (BEFORE_AFTER) {
  const updates = listUpdates();
  const index = updates.indexOf(BEFORE_AFTER);
  if (index < 1) throw new Error(`--before-after: unknown update ${BEFORE_AFTER}`);
  through = updates[index - 1];
}

const budgets = loadBudgets();
const v = volumeAt(budgets, MONTH);
const a = budgets.assumptions;
const log = (message) => console.log(`[${(performance.now() / 1000).toFixed(0)} s] ${message}`);
log(`Seeding month ${MONTH} at ${budgets.planningFigures.multiplier}x: ${JSON.stringify(v)}`);

const h = await openLimitsDb(
  POSTGRES
    ? {
        db: await openPostgresDb({
          through,
          keep: args.includes("--keep"),
          log: (line) => log(line),
        }),
      }
    : { through }
);
if (POSTGRES) log(`Postgres ${h.db.settings}`);
const databaseBytes = async () =>
  Number(await h.one(`select pg_database_size(current_database())`));
const emptyBytes = await databaseBytes();
log("Replayed the schema.");

const hex64 = (expr) => `md5(${expr}::text)||md5(${expr}::text||'x')`;
const WORDS = [
  "toyota corolla",
  "vw polo",
  "ford ranger",
  "iphone 13",
  "samsung galaxy",
  "lg fridge",
  "defy stove",
  "couch set",
  "dining table",
  "double bed",
  "mountain bike",
  "dell laptop",
  "hp printer",
  "playstation 5",
  "xbox series",
  "garden tools",
  "lawn mower",
  "baby pram",
  "school uniform",
  "wedding dress",
  "plumber service",
  "catering service",
  "hair salon",
  "car wash",
  "tyre fitment",
  "solar panel",
  "inverter battery",
  "jojo tank",
  "braai stand",
  "office chair",
  "bookshelf",
  "kettle",
  "microwave",
  "washing machine",
  "tv stand",
  "sound system",
  "guitar",
  "keyboard piano",
  "camping gear",
  "golf clubs",
];
const ADJECTIVES = [
  "used",
  "new",
  "good condition",
  "cheap",
  "quality",
  "like new",
  "urgent sale",
  "bargain",
];

await h.seed(`
  create schema vmdv;
  create table vmdv.words(n int primary key, w text);
  insert into vmdv.words select i-1, w from unnest(${lit(`{${WORDS.map((w) => `"${w}"`).join(",")}}`)}::text[]) with ordinality t(w,i);
  create table vmdv.adjectives(n int primary key, w text);
  insert into vmdv.adjectives select i-1, w from unnest(${lit(`{${ADJECTIVES.map((w) => `"${w}"`).join(",")}}`)}::text[]) with ordinality t(w,i);
  create table vmdv.cats as
    select row_number() over (partition by c.kind order by c.category_key)-1 n, c.category_key key, c.kind, c.area,
      case when k.activity_required then (select x.key from private.category_activities x
        where x.category_key=c.category_key order by x.key limit 1) end activity
    from private.post_category_contracts c join private.categories k on k.key=c.category_key
    where c.kind in ('listing','business') and c.area in ('market','business');
  alter table vmdv.cats add primary key (kind,n);
  create table vmdv.cat_counts as select kind,count(*)::int c from vmdv.cats group by kind;
  create table vmdv.cities as
    select (row_number() over (order by c.id)-1)::int n, c.id, c.province_id, c.label from private.cities c;
  alter table vmdv.cities add primary key (n);

  -- Members: every sign-up of the year, with a profile.
  create table vmdv.members as select i n, gen_random_uuid() id from generate_series(1,${v.members}) i;
  alter table vmdv.members add primary key (n);
  insert into auth.users(id,email,email_confirmed_at,created_at)
    select id,'dv-'||n||'@example.invalid',now(),now()-make_interval(days=>n%365) from vmdv.members;
  insert into private.profiles(account_id,display_name)
    select id,(array['Thando Dlamini','Lerato Mokoena','Sipho Nkosi','Ayesha Patel','Johan van Wyk'])[1+n%5] from vmdv.members;
  insert into auth.sessions(id,user_id,aal) select gen_random_uuid(),id,'aal1' from vmdv.members where n=1;`);
log(`Seeded ${v.members} members.`);

// Posts: live (published over the last slot days), ended in their grace days,
// and waiting for review. Member 1 is the busiest owner; the rest belong to a
// third of the members.
const live = v.livePosts;
const ended = v.endedPosts;
const pending = v.pendingPosts;
const posters = Math.max(1, Math.floor(v.members / 3));
const cityCount = Number(await h.one(`select count(*)::int from vmdv.cities`));
await h.seed(`
  create table vmdv.posts as
    select i n, gen_random_uuid() id,
      case when i<=${a.busiestOwnerPosts} then (select id from vmdv.members where n=1)
        else (select id from vmdv.members where n=2+(i*7919)%${posters}) end owner,
      case when i%100<${Math.round(a.businessShare * 100)} then 'business' else 'listing' end kind,
      case when i<=${live} then 'live' when i<=${live + ended} then 'expired' else 'pending_moderation' end status,
      case when i<=${live} then now()-make_interval(secs=>(${a.slotDays}*86400.0*i/${live})::int)
        when i<=${live + ended} then now()-make_interval(days=>${a.slotDays},secs=>(${a.endedPostGraceDays}*86400.0*(i-${live})/${Math.max(ended, 1)})::int)
      end published_at,
      now()-make_interval(secs=>(${a.reviewBacklogDays}*86400.0*i/${live + ended + pending})::int) submitted_at
    from generate_series(1,${live + ended + pending}) i;
  alter table vmdv.posts add primary key (n);
  insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id,locality_label,
      status,submitted_at,published_at,visible_until,ended_at,deletes_at,created_at,status_changed_at)
    select p.id,p.owner,p.kind,c.area,c.key,c.activity,
      initcap(w.w)||' '||adj.w,'A synthetic description long enough for every rule: '||w.w||', '||adj.w||', collect in '||ci.label||'.',
      ci.province_id,ci.id,ci.label,p.status,
      coalesce(p.published_at,p.submitted_at)-interval '1 hour',p.published_at,
      p.published_at+make_interval(days=>${a.slotDays}),
      case when p.status='expired' then p.published_at+make_interval(days=>${a.slotDays}) end,
      case when p.status='expired' then p.published_at+make_interval(days=>${a.slotDays + a.endedPostGraceDays}) end,
      coalesce(p.published_at,p.submitted_at)-interval '2 hours',coalesce(p.published_at,p.submitted_at)
    from vmdv.posts p
    join vmdv.cat_counts k on k.kind=p.kind
    join vmdv.cats c on c.kind=p.kind and c.n=(p.n*31)%k.c
    join vmdv.words w on w.n=p.n%${WORDS.length}
    join vmdv.adjectives adj on adj.n=(p.n/${WORDS.length})%${ADJECTIVES.length}
    join vmdv.cities ci on ci.n=(p.n*13)%${cityCount};
  insert into private.listing_details(post_id,price_mode,price_cents)
    select id,'amount',((n*7919)%99999+1)*100 from vmdv.posts where kind='listing';
  insert into private.business_details(post_id) select id from vmdv.posts where kind='business';

  -- Photos: a cover and gallery pictures, ready.
  create table vmdv.media as
    select gen_random_uuid() id,p.id post,p.owner,g pos from vmdv.posts p,generate_series(0,${a.photosPerPost - 1}) g;
  insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
    select id,owner,'image','media/'||id,400000,350000,${hex64("id")},'image/jpeg',1200,900,'ready' from vmdv.media;
  insert into private.post_media(post_id,object_id,purpose,position)
    select post,id,case when pos=0 then 'cover' else 'gallery' end,pos from vmdv.media;`);
log(
  `Seeded ${live} live, ${ended} ended and ${pending} pending posts with ${a.photosPerPost} photos each.`
);

// Payments: one paid 30-day slot for every post of the year (payments are
// kept); the live posts are funded by theirs.
await h.seed(`
  create table vmdv.pay as
    select i n,gen_random_uuid() id,gen_random_uuid() ent,
      case when i<=${live} then (select owner from vmdv.posts p where p.n=i) else (select id from vmdv.members where n=2+(i::bigint*104729)%${posters}) end owner,
      case when i<=${live} then (select published_at from vmdv.posts p where p.n=i) else now()-make_interval(days=>${a.slotDays},secs=>(i*7)%(${v.day}*86400)) end paid_at
    from generate_series(1,${Math.max(v.postsEver, live)}) i;
  alter table vmdv.pay add primary key (n);
  insert into private.payments(id,owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,status,fulfillment_status,
      completed_at,provider,provider_transaction_id,created_at,status_changed_at)
    select id,owner,'plan',(select id from private.plan_versions where plan_code='individual_30d' order by version desc limit 1),
      6900,'ZAR','{}'::jsonb,'complete','fulfilled',paid_at,'ozow','dv-'||n,paid_at,paid_at from vmdv.pay;
  insert into private.entitlements(id,owner_id,source,payment_id,slot_capacity,max_photos,max_videos,starts_at,ends_at,status,created_at)
    select ent,owner,'retail_paid',id,1,10,1,paid_at-interval '1 hour',paid_at+make_interval(days=>${a.slotDays}),'active',paid_at from vmdv.pay;
  insert into private.post_activations(post_id,entitlement_id,owner_id,activated_at)
    select p.id,pay.ent,p.owner,p.published_at from vmdv.posts p join vmdv.pay pay on pay.n=p.n where p.status='live';`);
log(`Seeded ${Math.max(v.postsEver, live)} payments and slots.`);

// Enquiries: kept a year, but deleted with their post, so only those on the
// current posts remain; the busiest owner gets their share first.
await h.seed(`
  insert into private.enquiries(request_id,post_id,owner_id,buyer_name,buyer_email,email_confirmed,message,status,created_at,updated_at,retain_until)
    select gen_random_uuid(),p.id,p.owner,'Buyer '||chr(65+i%26),'buyer'||i||'@example.com',true,
      'Hello, is this still available? I would like to come and see it.',(array['new','read','contacted','closed'])[1+i%4],
      t,t,t+interval '1 year'
    from generate_series(1,${v.enquiries}) i
    join vmdv.posts p on p.n=case when i<=${a.busiestOwnerEnquiries} then 1+i%${a.busiestOwnerPosts}
      else 1+(i*7919)%${live + ended} end
    cross join lateral (select now()-make_interval(secs=>(i*37)%(${a.slotDays + a.endedPostGraceDays}*86400)) t) x;`);
log(`Seeded ${v.enquiries} enquiries.`);

// ID checks waiting for staff: open cases with their current submission.
await h.seed(`
  create table vmdv.idc as select m.n,m.id owner,gen_random_uuid() c,gen_random_uuid() a1,gen_random_uuid() a2,gen_random_uuid() s
    from vmdv.members m where m.n between 2 and ${1 + v.pendingIdChecks};
  insert into private.evidence_cases(id,subject_id,kind,created_at) select c,owner,'kyc',now()-make_interval(mins=>n) from vmdv.idc;
  insert into private.evidence_artifacts(id,case_id,owner_id,purpose,object_key,state,sha256,content_sha256)
    select a1,c,owner,'id_front','evidence/'||a1,'clean',${hex64("a1")},${hex64("a1")} from vmdv.idc
    union all select a2,c,owner,'selfie','evidence/'||a2,'clean',${hex64("a2")},${hex64("a2")} from vmdv.idc;
  insert into private.verification_identity_submissions(id,case_id,owner_id,case_version,id_artifact_id,selfie_artifact_id,identity_hmac,
      identity_key_id,encryption_key_id,receipt_id,recipe,risk_score,number_ciphertext,number_iv,number_tag)
    select s,c,owner,1,a1,a2,left(translate(encode(sha256(convert_to(owner::text||':fp','UTF8')),'base64'),'+/=','-_'),42)||'A',
      'identity-match-v1','identity-number-v1',gen_random_uuid(),'manual-id-selfie-v1',10,repeat('a',26),repeat('b',24),repeat('c',32)
    from vmdv.idc;
  insert into private.identity_submission_names(submission_id,owner_id,legal_first_name,legal_last_name)
    select s,owner,'Thando','Dlamini' from vmdv.idc;
  insert into private.verification_current_submissions(case_id,submission_id) select c,s from vmdv.idc;`);
log(`Seeded ${v.pendingIdChecks} ID checks waiting for review.`);

// Search documents through the production projection (triggers on), then
// planner statistics.
await h.db.exec(
  `select count(*) from (select internal.write_post_projection(id) from private.posts where status in ('live','expired')) x;`
);
await h.db.exec("analyze;");
log("Built the search documents and planner statistics.");
const seededBytes = await databaseBytes();
const largest = (
  await h.db
    .query(`select n.nspname||'.'||c.relname as name,pg_total_relation_size(c.oid)::bigint as bytes
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('private','auth') and c.relkind='r' order by 2 desc limit 8`)
).rows;

// ---------------------------------------------------------------- the commands
const busiest = { id: await h.one(`select id::text from vmdv.members where n=1`) };
busiest.session = await h.one(`select id::text from auth.sessions where user_id=$1`, [busiest.id]);
const staff = await h.staff("data-volume-staff");
const livePost = await h.one(`select id::text from vmdv.posts where n=${Math.floor(live / 2)}`);
const category = await h.one(
  `select category_key from private.posts where status='live' and kind='listing' group by 1 order by count(*) desc limit 1`
);
const listingCat = await h.db.query(
  `select key,activity from vmdv.cats where kind='listing' order by n limit 1`
);
const plan = (
  await h.db.query(
    `select id,price_cents from private.plan_versions where plan_code='individual_30d' order by version desc limit 1`
  )
).rows[0];
const enquiryPosts = (
  await h.db.query(
    `select id::text from vmdv.posts where status='live' and n>${a.busiestOwnerPosts} order by n limit ${RUNS + 1}`
  )
).rows.map((row) => row.id);
// Page 100 (the deepest a visitor may go) once there are enough posts.
const deepOffset = 24 * Math.min(99, Math.floor(live / 2 / 24));
const json = (value) => `${lit(JSON.stringify(value))}::jsonb`;
const count = (label, n) => `${n.toLocaleString("en-ZA")} ${label}`;
const visible = count("live posts", live);

/** Each case: journey, command shown in the table, rows behind it, caller, SQL (run i). */
const CASES = [
  {
    journey: "visit-home",
    command: "showroom_feed (home)",
    rows: visible,
    as: "visitor",
    sql: () => `select api.showroom_feed(${json({ showroom: "home" })})`,
  },
  {
    journey: "visit-home",
    command: "showroom_feed (market, one city)",
    rows: visible,
    as: "visitor",
    sql: () =>
      `select api.showroom_feed(${json({ showroom: "market", province: "gp", city: "gp_johannesburg" })})`,
  },
  {
    journey: "browse",
    command: "search_post_cards (market, newest)",
    rows: visible,
    as: "visitor",
    sql: () => `select api.search_post_cards(${json({ area: "market", limit: 24 })})`,
  },
  {
    journey: "browse",
    command: "search_post_cards (category + province)",
    rows: visible,
    as: "visitor",
    sql: () =>
      `select api.search_post_cards(${json({ area: "market", category, province: "gp", limit: 24 })})`,
  },
  {
    journey: "browse",
    command: "search_post_cards (text 'toyota')",
    rows: visible,
    as: "visitor",
    sql: () => `select api.search_post_cards(${json({ q: "toyota", limit: 24 })})`,
  },
  {
    journey: "browse",
    command: "search_post_cards (text 'samsung galaxy', market)",
    rows: visible,
    as: "visitor",
    sql: () =>
      `select api.search_post_cards(${json({ q: "samsung galaxy", area: "market", limit: 24 })})`,
  },
  {
    journey: "browse",
    command: "search_post_cards (price low to high)",
    rows: visible,
    as: "visitor",
    sql: () =>
      `select api.search_post_cards(${json({ area: "market", sort: "price_asc", offset: 0, limit: 24 })})`,
  },
  {
    journey: "browse",
    command: `search_post_cards (page ${deepOffset / 24 + 1})`,
    rows: visible,
    as: "visitor",
    sql: () =>
      `select api.search_post_cards(${json({ area: "market", sort: "newest", offset: deepOffset, limit: 24 })})`,
  },
  {
    journey: "open-post",
    command: "get_public_post",
    rows: visible,
    as: "visitor",
    sql: () => `select api.get_public_post(${lit(livePost)})`,
  },
  {
    journey: "my-posts",
    command: "list_my_frontend_posts_v2 (busiest owner)",
    rows: count("own posts", a.busiestOwnerPosts),
    as: busiest,
    sql: () => `select api.list_my_frontend_posts_v2('listing',null,100,0)`,
  },
  {
    journey: "my-posts",
    command: "list_my_frontend_enquiries (busiest owner)",
    rows: count("enquiries in all", v.enquiries),
    as: busiest,
    sql: () => `select api.list_my_frontend_enquiries(25)`,
  },
  {
    journey: "my-posts",
    command: "get_my_dashboard (busiest owner)",
    rows: count("own posts", a.busiestOwnerPosts),
    as: busiest,
    sql: () => `select api.get_my_dashboard()`,
  },
  {
    journey: "staff-review",
    command: "get_frontend_staff_moderation_queue",
    rows: count("posts waiting", pending),
    as: staff,
    sql: () => `select api.get_frontend_staff_moderation_queue(null,50)`,
  },
  {
    journey: "staff-review",
    command: "get_frontend_staff_verification_queue",
    rows: count("ID checks waiting", v.pendingIdChecks),
    as: staff,
    sql: () => `select api.get_frontend_staff_verification_queue(100,'{}')`,
  },
  {
    journey: "sign-up",
    command: "new account (auth.users and its triggers)",
    rows: count("members", v.members),
    as: "owner",
    sql: (i) => `select vmtest.member(${lit(`dv-signup-${i}`)})`,
  },
  {
    journey: "post-item",
    command: "create_core_draft",
    rows: count("posts", live + ended + pending),
    as: "verified",
    sql: () =>
      `select api.create_core_draft('listing','market',${lit(listingCat.rows[0].key)},'{}'::jsonb,${listingCat.rows[0].activity ? lit(listingCat.rows[0].activity) : "null"})`,
  },
  {
    journey: "send-enquiry",
    command: "submit_enquiry",
    rows: count("enquiries", v.enquiries),
    as: "service",
    sql: (i) =>
      `select api.submit_enquiry(${lit(randomUUID())},${lit(enquiryPosts[i])},${lit(`dv-buyer-${i}@example.com`)},'Hello, is this still available? I would like to see it.')`,
  },
  {
    journey: "pay-slot",
    command: "start_slot_checkout",
    rows: count("payments", Math.max(v.postsEver, live)),
    as: "verified",
    sql: () => `select api.start_slot_checkout(${lit(plan.id)},1,${plan.price_cents},true)`,
  },
];

let lastReplyBytes = 0;
let lastReply = "";
let lastNotices = "";
/** Runs `sql` as the case's caller, timing only the command. */
async function timed(caller, sql) {
  const user = caller?.id ? caller : null;
  const roles = { visitor: "anon", service: "service_role", owner: null };
  const role = user ? "authenticated" : roles[caller];
  const claims = user
    ? {
        sub: user.id,
        role: "authenticated",
        session_id: user.session,
        aal: user.staff ? "aal2" : "aal1",
        is_anonymous: false,
        ...(user.staff
          ? { amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) }] }
          : {}),
      }
    : { role: role ?? "postgres" };
  await h.db.exec(`select set_config('request.jwt.claim.sub',${lit(user?.id ?? "")},false),
      set_config('request.jwt.claims',${lit(JSON.stringify(claims))},false); ${role ? `set role ${role};` : ""}
      ${BEFORE_AFTER ? "select setseed(0.5);" : ""}`);
  try {
    const started = performance.now();
    const result = await h.db.query(sql);
    // Real Postgres reports psql's own timing; the embedded one is in-process.
    const ms = result.ms ?? performance.now() - started;
    if (h.db.notices) lastNotices = h.db.notices();
    const value = Object.values(result.rows[0] ?? {})[0];
    lastReply = JSON.stringify(value ?? null);
    lastReplyBytes = Buffer.byteLength(lastReply);
    if (
      value === null ||
      value === undefined ||
      (Array.isArray(value?.items) && value.items.length === 0)
    )
      throw new Error("returned nothing, so the seed does not reach it");
    if (process.env.DATA_VOLUME_DEBUG)
      console.log(sql.slice(0, 60), JSON.stringify(result.rows[0]).slice(0, 400));
    return ms;
  } finally {
    await h.db.exec(
      `reset role; select set_config('request.jwt.claims','',false), set_config('request.jwt.claim.sub','',false);`
    );
  }
}

const readJourneys = new Set(budgets.journeys.filter((j) => j.kind === "read").map((j) => j.id));
const AUTO_EXPLAIN = `load 'auto_explain'; set auto_explain.log_min_duration=5;
  set auto_explain.log_analyze=on; set auto_explain.log_buffers=on;
  set auto_explain.log_nested_statements=on; set auto_explain.log_level=notice;`;

/** Times every case (only the reads with `readsOnly`); returns results, replies and problems. */
async function measure({ readsOnly = false, explainDir } = {}) {
  const results = [];
  const problems = [];
  const replies = new Map();
  for (const item of CASES) {
    if (readsOnly && !readJourneys.has(item.journey)) continue;
    const ms = [];
    try {
      for (let i = 0; i <= RUNS; i += 1) {
        // A write that takes one person's turn gets a fresh verified member
        // each run (made before the clock starts).
        let caller = item.as;
        if (caller === "verified") {
          caller = await h.member(`dv-verified-${item.journey}-${i}`);
          await acceptIdentity(h, caller);
        }
        const time = await timed(caller, item.sql(i));
        if (i > 0) ms.push(time); // run 0 warms the caches
      }
      if (readJourneys.has(item.journey)) replies.set(item.command, lastReply);
      results.push({
        journey: item.journey,
        command: item.command,
        rows: item.rows,
        ms,
        replyBytes: lastReplyBytes,
      });
      if (explainDir && readJourneys.has(item.journey)) {
        await h.db.exec(AUTO_EXPLAIN);
        await timed(item.as, item.sql(0));
        await h.db.exec(`set auto_explain.log_min_duration=-1;`);
        const file = `${item.command.replace(/[^a-z0-9]+/gi, "-").replace(/-$/, "")}.txt`;
        writeFileSync(path.join(explainDir, file), lastNotices.replace(/\r/g, ""));
      }
    } catch (error) {
      problems.push(`${item.command}: ${error.message}`);
    }
  }
  return { results, problems, replies };
}

if (EXPLAIN_DIR) mkdirSync(EXPLAIN_DIR, { recursive: true });
// With --before-after both passes time the reads only (the writes would change
// what the reads see). The proof of "same results" compares the ids each read
// returns, in order, called once just before and once just after the update:
// the seeded posts age with the clock (one ends about every 2 minutes, and
// totals, relevance scores and the showroom's New lift move with it), so the
// two calls are made back to back rather than minutes apart.
const before = await measure({
  readsOnly: Boolean(BEFORE_AFTER),
  explainDir: BEFORE_AFTER ? undefined : EXPLAIN_DIR,
});
let after;
const changed = [];
if (BEFORE_AFTER) {
  const ids = (value, out = []) => {
    if (Array.isArray(value)) for (const item of value) ids(item, out);
    else if (value && typeof value === "object")
      for (const [key, item] of Object.entries(value))
        if (key === "id" && typeof item === "string") out.push(item);
        else ids(item, out);
    return out;
  };
  const capture = async () => {
    const replies = new Map();
    for (const item of CASES.filter((c) => readJourneys.has(c.journey))) {
      await timed(item.as, item.sql(0));
      replies.set(item.command, ids(JSON.parse(lastReply)).join(","));
    }
    return replies;
  };
  const was = await capture();
  log(`Applying ${BEFORE_AFTER} ...`);
  await h.db.exec(readFileSync(`database/foundation/updates/${BEFORE_AFTER}`, "utf8"));
  const now = await capture();
  for (const [command, list] of was)
    if (now.get(command) !== list)
      changed.push(
        `${command}: ${list.split(",").length} ids before, ${now.get(command).split(",").length} after, or in another order`
      );
  after = await measure({ readsOnly: true, explainDir: EXPLAIN_DIR });
}
await h.db.close();

const f = (n) => `${n.toFixed(n < 10 ? 1 : 0)} ms`;
const where = POSTGRES ? `Postgres (${h.db.settings})` : "embedded Postgres";
const { results, problems } = after ?? before;
const { rows, failures } = judge(results, budgets);
console.log(
  `\nMonth ${MONTH} at ${budgets.planningFigures.multiplier}x on ${where}, median of ${RUNS} runs after one warm-up${after ? `, with ${BEFORE_AFTER}` : ""}:\n`
);
console.log("| Journey | Command | Rows behind it | Median | Slowest | Budget | Pass | Reply |");
console.log("| ------- | ------- | -------------- | ------ | ------- | ------ | ---- | ----- |");
for (const row of rows)
  console.log(
    `| ${row.journey} | ${row.command} | ${row.rows} | ${f(row.medianMs)} | ${f(row.maxMs)} | ${row.budgetMs} ms | ${row.pass ? "yes" : "**no**"} | ${(row.replyBytes / 1024).toFixed(1)} KB |`
  );
if (after) {
  const beforeRows = new Map(judge(before.results, budgets).rows.map((r) => [r.command, r]));
  console.log(`\nBefore and after ${BEFORE_AFTER} (same seeded rows):\n`);
  console.log("| Command | Before | After | Same ids, same order |");
  console.log("| ------- | ------ | ----- | -------------------- |");
  for (const row of rows)
    console.log(
      `| ${row.command} | ${f(beforeRows.get(row.command).medianMs)} | ${f(row.medianMs)} | ${changed.some((c) => c.startsWith(`${row.command}:`)) ? "**no**" : "yes"} |`
    );
}
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
console.log(`
Database size: ${mb(emptyBytes)} empty, ${mb(seededBytes)} seeded (${mb(seededBytes - emptyBytes)} of data).`);
for (const table of largest) console.log(`  ${table.name.padEnd(45)} ${mb(Number(table.bytes))}`);
for (const problem of [...before.problems, ...(after ? problems : [])])
  console.error(`::error::Could not measure ${problem}`);
for (const change of changed)
  console.error(`::error::Replied differently after ${BEFORE_AFTER}: ${change}`);
for (const row of failures)
  console.error(
    `::error::${row.command} took ${f(row.medianMs)}, over the ${row.journey} budget of ${row.budgetMs} ms`
  );
process.exit(
  failures.length || before.problems.length || problems.length || changed.length ? 1 : 0
);
