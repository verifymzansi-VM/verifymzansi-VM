#!/usr/bin/env node
// Behaviour checks for 20261207071500_showroom_presentations_and_search_perf.sql:
// opt-in `presentation` / `frontend_presentation` on api.showroom_feed(jsonb)
// with backwards-compatible default output, plus lateral-join media/detail
// lookups and materialized search CTE parity on api.search_post_cards(jsonb)
// and api.search_posts(jsonb).
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Checks read-only preflight, premature rollback and drifted body
// refusals, proves apply -> rollback -> apply returns identical fingerprints,
// verifies visitor grants are unchanged, verifies default vs presented
// showroom_feed contracts and option validation, and verifies byte-for-byte
// parity between pre-update and post-update search_post_cards / search_posts.
//
//   node --import tsx scripts/test-foundation-showroom-presentations-and-search-perf.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { executeGrants, sqlJsonb } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261207071500_showroom_presentations_and_search_perf.sql";
const READS = {
  "internal.showroom_feed(jsonb)": [
    "ff23c44c009d6bd8bc4c1907ea3f180a",
    "090e1efb3c3551c0e7a3a0552e7dfc0e",
  ],
  "internal.search_post_cards(jsonb)": [
    "59eb0d977dcc5eae5e4adaf20f5f420a",
    "de29424736491b1d362613faa5fff4b1",
  ],
  "internal.search_posts(jsonb)": [
    "c58780b42b01f82bc5d86c7bd4a2fe68",
    "779c539f9db447f6828fa270fe286442",
  ],
};
const LABEL = "showroom presentations and search perf";
const NOT_APPLIED = /^showroom presentations and search perf: update not applied; live posts: \d+$/;
const APPLIED = /^showroom presentations and search perf: already applied; live posts: \d+$/;

const SETUP = {
  update: UPDATE,
  label: "spsp",
  title: "Showroom presentations and search perf",
};

await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world }) => {
  const { q, json, fails, asRole, steps, index } = kit;
  const anon = (sql) => asRole("anon", sql);
  const bodyMd5 = (signature) => functionBodyMd5(kit, signature);

  await check("before the update: the reviewed function bodies", () => {
    for (const [signature, [reviewed]] of Object.entries(READS))
      assert.equal(bodyMd5(signature), reviewed, signature);
  });

  await checkPreflightBeforeApply(kit, database, check, {
    label: LABEL,
    signatures: Object.keys(READS),
    notApplied: NOT_APPLIED,
    rows: 2,
  });

  // Synthetic live posts created BEFORE the update so we can assert parity
  // against the pre-update search_post_cards and search_posts responses.
  const owner = world.user("spsp-owner");
  q(`create or replace function vmtest.slot(p_owner uuid) returns uuid language sql as $$
      insert into private.entitlements(owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
        values(p_owner,'staff_grant',p_owner,100,10,1,now()-interval '1 day',now()+interval '60 days') returning id $$;
    create or replace function vmtest.media(p_owner uuid,p_kind text,p_copies boolean default false) returns uuid language plpgsql as $$
    declare oid uuid:=gen_random_uuid(); begin
      insert into private.media_objects(id,owner_id,kind,object_key,converted_key,light_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
        values(oid,p_owner,p_kind,'media/'||oid,
          case when p_kind='video' and p_copies then 'media/'||oid||'.hd.mp4' end,
          case when p_kind='video' and p_copies then 'media/'||oid||'.light.mp4' end,
          4096,4096,encode(sha256(convert_to(oid::text,'UTF8')),'hex'),
          case p_kind when 'video' then 'video/mp4' else 'image/jpeg' end,720,1280,'ready');
      return oid;
    end$$;`);
  const slot = q(`select vmtest.slot('${owner.id}');`);

  q(`create or replace function vmtest.make_fixture(p_owner uuid, p_slot uuid) returns jsonb language plpgsql as $$
    declare
      ev uuid := gen_random_uuid();
      biz uuid := gen_random_uuid();
      lst uuid := gen_random_uuid();
      ev_cover uuid := vmtest.media(p_owner,'image');
      ev_video uuid := vmtest.media(p_owner,'video',true);
      ev_poster uuid := vmtest.media(p_owner,'image');
      ev_logo uuid := vmtest.media(p_owner,'image');
      biz_cover uuid := vmtest.media(p_owner,'image');
      biz_logo uuid := vmtest.media(p_owner,'image');
      lst_cover uuid := vmtest.media(p_owner,'image');
      ev_act text;
      biz_cat text;
      biz_act text;
    begin
      select a.key into ev_act from private.category_activities a
        join private.categories c on c.key = a.category_key
        where a.category_key = 'events' and c.activity_required order by a.key limit 1;
      insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
        values(ev,p_owner,'event','tourism_events','events',ev_act,'Showroom Event',
          'A synthetic event description long enough for every rule.','gp','gp_johannesburg');
      insert into private.event_details(post_id,starts_at,ends_at,timezone)
        values(ev,date_trunc('milliseconds',now()+interval '10 days'),
          date_trunc('milliseconds',now()+interval '11 days'),'Africa/Johannesburg');
      insert into private.post_contacts(post_id,post_kind,channels) values(ev,'event',array['form']);
      insert into private.post_media(post_id,object_id,purpose,position)
        values(ev,ev_cover,'cover',0),(ev,ev_video,'video',0);
      insert into private.post_presentation_media(post_id,object_id,purpose,position)
        values(ev,ev_poster,'poster',0),(ev,ev_logo,'logo',0);
      update private.posts set status='live',published_at=now()-interval '2 hours',
        visible_until=now()+interval '11 days' where id=ev;
      perform internal.write_post_projection(ev);

      select c.category_key into biz_cat from private.post_category_contracts c
        where c.kind='business' and c.area='business' order by c.category_key limit 1;
      select a.key into biz_act from private.category_activities a
        join private.categories c on c.key = a.category_key
        where a.category_key = biz_cat and c.activity_required order by a.key limit 1;
      insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
        values(biz,p_owner,'business','business',biz_cat,biz_act,'Showroom Business',
          'A synthetic business description long enough for every rule.','gp','gp_johannesburg');
      insert into private.business_details(post_id,business_type) values(biz,'standalone_shop');
      insert into private.post_presentations(post_id,data,contacts)
        values(biz,'{"slug":"showroom-biz"}'::jsonb,'{"phone":"0820000001","whatsapp":null}'::jsonb);
      insert into private.post_media(post_id,object_id,purpose,position) values(biz,biz_cover,'cover',0);
      insert into private.post_presentation_media(post_id,object_id,purpose,position) values(biz,biz_logo,'logo',0);
      insert into private.post_activations(post_id,entitlement_id,owner_id) values(biz,p_slot,p_owner);
      update private.posts set status='live',published_at=now()-interval '3 hours',
        visible_until=now()+interval '30 days' where id=biz;
      perform internal.write_post_projection(biz);

      insert into private.posts(id,owner_id,kind,area,category_key,title,description,province_id,city_id)
        values(lst,p_owner,'listing','market','other_items','Showroom Listing',
          'A synthetic listing description long enough for every rule.','kzn','kzn_durban');
      insert into private.listing_details(post_id,price_mode,price_cents) values(lst,'amount',15000);
      insert into private.post_contacts(post_id,post_kind,channels) values(lst,'listing',array['form']);
      insert into private.post_media(post_id,object_id,purpose,position) values(lst,lst_cover,'cover',0);
      insert into private.post_activations(post_id,entitlement_id,owner_id) values(lst,p_slot,p_owner);
      update private.posts set status='live',published_at=now()-interval '4 hours',
        visible_until=now()+interval '30 days' where id=lst;
      perform internal.write_post_projection(lst);

      return jsonb_build_object('ev',ev,'biz',biz,'lst',lst,'ev_video',ev_video,'ev_poster',ev_poster,'ev_logo',ev_logo,'biz_logo',biz_logo);
    end$$;`);
  const fixture = json(`select vmtest.make_fixture('${owner.id}','${slot}');`);

  const searchBefore = json(anon(`select api.search_posts('{"limit":10}'::jsonb);`));
  const cardsBefore = json(
    anon(
      `select api.search_post_cards('{"limit":10,"presentation":true,"frontend_presentation":true}'::jsonb);`
    )
  );
  const plainCardsBefore = json(anon(`select api.search_post_cards('{"limit":10}'::jsonb);`));

  await applyAndProveRollback(kit, database, check, {
    label: LABEL,
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  await check("function bodies match applied hashes and visitor grants stay unchanged", () => {
    for (const [signature, [, applied]] of Object.entries(READS))
      assert.equal(bodyMd5(signature), applied, signature);
    const grants = executeGrants(json, Object.keys(READS));
    const visitors = { anon: true, authenticated: true, service_role: false };
    for (const signature of Object.keys(READS)) assert.deepEqual(grants[signature], visitors);
  });

  await check(
    "default showroom_feed output stays backwards compatible without presentation fields",
    () => {
      const plain = json(anon(`select api.showroom_feed('{"showroom":"home"}'::jsonb);`));
      assert.deepEqual(Object.keys(plain), ["items"]);
      assert.equal(plain.items.length, 3);
      for (const item of plain.items) {
        assert.equal("presentation" in item, false, `no presentation on ${item.id}`);
      }
      const evCard = plain.items.find((c) => c.id === fixture.ev);
      assert.equal(evCard.preview.video_key, `media/${fixture.ev_video}.hd.mp4`);
      assert.equal(evCard.preview.video_light, true);
      const lstCard = plain.items.find((c) => c.id === fixture.lst);
      assert.equal(lstCard.preview.video_key, null);
      assert.equal("video_light" in lstCard.preview, false);
    }
  );

  await check("opt-in showroom_feed presentations match search_post_cards exactly", () => {
    const presOnly = json(
      anon(`select api.showroom_feed('{"showroom":"home","presentation":true}'::jsonb);`)
    );
    assert.equal(presOnly.presentation_contract, "restored-public-v1");
    assert.equal(presOnly.items.length, 3);
    for (const item of presOnly.items) {
      assert.equal("frontend" in item.presentation, false);
    }

    const presFull = json(
      anon(
        `select api.showroom_feed('{"showroom":"home","presentation":true,"frontend_presentation":true}'::jsonb);`
      )
    );
    assert.equal(presFull.presentation_contract, "restored-public-v1");
    const byId = new Map(cardsBefore.items.map((item) => [item.id, item]));
    for (const item of presFull.items) {
      const ref = byId.get(item.id);
      assert.ok(ref, `card ${item.id} found in search_post_cards`);
      assert.deepEqual(item.preview, ref.preview);
      assert.deepEqual(item.presentation, ref.presentation);
    }
    const evCard = presFull.items.find((c) => c.id === fixture.ev);
    assert.ok(evCard.presentation.event_window?.starts_at);
    assert.equal(evCard.presentation.business_type, null);
    assert.deepEqual(
      evCard.presentation.frontend.media.map((m) => [m.purpose, m.object_key]),
      [
        ["logo", `media/${fixture.ev_logo}`],
        ["poster", `media/${fixture.ev_poster}`],
      ]
    );
    const bizCard = presFull.items.find((c) => c.id === fixture.biz);
    assert.equal(bizCard.presentation.business_type, "standalone_shop");
    assert.equal(bizCard.presentation.event_window, null);
  });

  await check("showroom_feed refuses invalid presentation options", () => {
    fails(
      anon(
        `select api.showroom_feed(${sqlJsonb({ showroom: "home", frontend_presentation: true })});`
      ),
      "22023",
      /presentation option required/
    );
    fails(
      anon(`select api.showroom_feed(${sqlJsonb({ showroom: "home", presentation: "yes" })});`),
      "22023",
      /unknown showroom filter/
    );
    fails(
      anon(
        `select api.showroom_feed(${sqlJsonb({ showroom: "home", presentation: true, frontend_presentation: 1 })});`
      ),
      "22023",
      /unknown showroom filter/
    );
  });

  await check("search_posts and search_post_cards match pre-update output byte-for-byte", () => {
    const searchAfter = json(anon(`select api.search_posts('{"limit":10}'::jsonb);`));
    const cardsAfter = json(
      anon(
        `select api.search_post_cards('{"limit":10,"presentation":true,"frontend_presentation":true}'::jsonb);`
      )
    );
    const plainCardsAfter = json(anon(`select api.search_post_cards('{"limit":10}'::jsonb);`));
    assert.deepEqual(searchAfter, searchBefore);
    assert.deepEqual(cardsAfter, cardsBefore);
    assert.deepEqual(plainCardsAfter, plainCardsBefore);
  });

  await check("preflight after the update: applied", () => {
    const [summary, ...problems] = kit.preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], APPLIED);
  });

  applySteps(database, steps.slice(index + 1));
});
