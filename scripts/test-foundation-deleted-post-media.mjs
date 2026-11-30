#!/usr/bin/env node
// Behaviour checks for 20261130190500_deleted_post_media_and_video_report.sql
// (video plan; launch checklist item 86, findings 241 and 273): the owner's
// Delete marks the post's unused photos and videos for the next media clean-up
// instead of a day after the unlink, an identical repost gets new ids, and the
// posting form's encoder and original size are stored with a video's facts.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. Before the update
// a deleted draft's files wait. It checks the read-only preflight, a drifted
// body and a premature rollback, applies the update and proves apply ->
// rollback -> apply, then checks: a deleted draft's cover and video (and its
// edit copy's photo) are claimed by the very next clean-up; a photo another
// post still uses stays; an identical repost after the delete gets a new id
// and the deleted one is never reused; the encoder and original size are
// stored and malformed ones refused; the earlier facts and the five-argument
// call still work.
//
//   node --import tsx scripts/test-foundation-deleted-post-media.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  postReviewHelpers,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261130190500_deleted_post_media_and_video_report.sql";
const DELETE = "internal.delete_post(uuid,integer)";
const COMPLETE = "internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb)";
const REVIEWED = {
  [DELETE]: "009322bbbd81a75ceaa3ec8fe3f4fef3",
  [COMPLETE]: "253bc5ca5f4c9f8d85484e9a8bdfb7b7",
};
const UPDATED = {
  [DELETE]: "d940c1f7abaae39a330bec55ed0072d9",
  [COMPLETE]: "d8c83c6aeda8ea7a27d1efba2ddb6d81",
};
const LABEL = "deleted post media";
const NOT_APPLIED =
  /^deleted post media: update not applied; unused files waiting for the day after their unlink: \d+$/;
const APPLIED =
  /^deleted post media: already applied; unused files waiting for the day after their unlink: \d+$/;
const FACTS = {
  codec: "avc1",
  profile: 100,
  level: 31,
  width: 720,
  height: 1280,
  fps: 30,
  faststart: true,
  audio: "aac",
  problem: null,
  source: "converted",
};

const SETUP = { update: UPDATE, label: "dpm", title: "Deleted post media" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin } = run;
  const { q, json, fails, member, service } = kit;
  const bodyMd5 = (signature) => functionBodyMd5(kit, signature);
  const { row } = postReviewHelpers(kit);

  // Drafts written directly as the database owner, with ready files.
  q(`create function vmtest.file(p_owner uuid,p_kind text) returns uuid language plpgsql as $$
    declare id uuid:=gen_random_uuid(); begin
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
        values(id,p_owner,p_kind,'media/'||id,2048,2048,encode(sha256(convert_to(id::text,'UTF8')),'hex'),
          case when p_kind='image' then 'image/jpeg' else 'video/mp4' end,
          case when p_kind='image' then 800 end,case when p_kind='image' then 600 end,'ready');
      return id;
    end$$;
    create function vmtest.draft(p_owner uuid,p_edit_of uuid default null) returns uuid language plpgsql as $$
    declare pid uuid:=gen_random_uuid(); begin
      insert into private.posts(id,owner_id,kind,area,category_key,title,description,province_id,city_id,edit_of)
        values(pid,p_owner,'listing','market','other_items','Deleted post '||left(pid::text,8),
          'A synthetic description long enough for every rule.','gp','gp_johannesburg',p_edit_of);
      insert into private.listing_details(post_id,price_mode,price_cents) values(pid,'amount',12000);
      insert into private.post_contacts(post_id,post_kind,channels) values(pid,'listing',array['form']);
      return pid;
    end$$;`);
  const seller = world.verified("dpm-seller", admin);
  const file = (kind = "image") => q(`select vmtest.file('${seller.id}','${kind}');`);
  const draft = () => q(`select vmtest.draft('${seller.id}');`);
  const link = (post, object, purpose = "cover", position = 0) =>
    q(
      `insert into private.post_media(post_id,object_id,purpose,position) values('${post}','${object}','${purpose}',${position});`
    );
  const remove = (post) =>
    json(member(seller, `select api.delete_post('${post}',${row(post).revision});`));
  const state = (id) => q(`select state from private.media_objects where id='${id}';`);
  const claimed = () =>
    json(service("select api.claim_media_cleanup(500);")).map((item) => item.object_id);

  // A real content-bound upload: the member reserves, the server completes.
  let digestSeed = 0;
  const reserve = (kind = "video", digest) => {
    const value = digest ?? createHash("sha256").update(`dpm-${digestSeed++}`).digest("hex");
    const r = json(
      member(seller, `select api.reserve_frontend_media_upload('${kind}',4096,'${value}');`)
    );
    return { id: r.object_id, digest: value, bytes: 4096 };
  };
  const literal = (facts) => `'${JSON.stringify(facts).replaceAll("'", "''")}'::jsonb`;
  const completeVideo = (u, facts) =>
    service(
      `select api.complete_frontend_video_upload(p_object_id=>'${u.id}',p_size=>${u.bytes},p_sha256=>'${u.digest}',p_mime=>'video/mp4',p_duration_ms=>30000${facts === undefined ? "" : `,p_facts=>${literal(facts)}`});`
    );
  const completeImage = (u) =>
    service(
      `select api.complete_frontend_media_upload('${u.id}',${u.bytes},'${u.digest}','image/jpeg',800,600);`
    );
  const storedFacts = (id) =>
    json(`select to_jsonb(m)->'video_facts' from private.media_objects m where id='${id}';`);

  // ------------------------------------------------------------ before
  await check(
    "before the update: a deleted draft's files wait for the day after the unlink",
    () => {
      for (const [signature, md5] of Object.entries(REVIEWED))
        assert.equal(bodyMd5(signature), md5);
      const post = draft();
      const cover = file();
      link(post, cover);
      claimed(); // clears anything older first
      remove(post);
      assert.equal(state(cover), "ready");
      assert.deepEqual(claimed(), []);
      fails(
        completeVideo(reserve(), { ...FACTS, encoder: "webcodecs" }),
        "22023",
        /video_facts_invalid/
      );
    }
  );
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
  await check("the delete command keeps its grants", () => {
    for (const [signature, md5] of Object.entries(UPDATED)) assert.equal(bodyMd5(signature), md5);
    for (const role of ["anon", "service_role"])
      assert.equal(q(`select has_function_privilege('${role}','${DELETE}','execute');`), "f", role);
    assert.equal(q(`select has_function_privilege('authenticated','${DELETE}','execute');`), "t");
  });

  await check(
    "a deleted draft's cover, video and edit copy's photo go at the next clean-up",
    () => {
      claimed();
      const post = draft();
      const cover = file();
      const video = file("video");
      link(post, cover);
      link(post, video, "video");
      // An edit copy of the post, with a photo of its own.
      const copy = q(`select vmtest.draft('${seller.id}','${post}');`);
      const copyPhoto = file();
      link(copy, copyPhoto);
      assert.deepEqual(remove(post), { id: post, status: "deleted" });
      for (const id of [cover, video, copyPhoto]) assert.equal(state(id), "cleanup_required", id);
      assert.deepEqual(claimed().sort(), [cover, video, copyPhoto].sort());
    }
  );

  await check("a photo another post still uses stays until that post goes too", () => {
    claimed();
    const first = draft();
    const second = draft();
    const shared = file();
    link(first, shared);
    link(second, shared);
    remove(first);
    assert.equal(state(shared), "ready");
    assert.deepEqual(claimed(), []);
    remove(second);
    assert.equal(state(shared), "cleanup_required");
    assert.deepEqual(claimed(), [shared]);
  });

  await check("an identical repost after the delete gets new ids (finding 273)", () => {
    claimed();
    const digest = createHash("sha256").update("dpm-repost").digest("hex");
    const first = reserve("image", digest);
    json(completeImage(first));
    const post = draft();
    link(post, first.id);
    remove(post);
    assert.equal(state(first.id), "cleanup_required");
    const again = reserve("image", digest);
    assert.notEqual(again.id, first.id);
    assert.equal(json(completeImage(again)).state, "ready");
    const repost = draft();
    link(repost, again.id);
    assert.deepEqual(claimed(), [first.id]);
    assert.equal(state(again.id), "ready");
  });

  await check("the posting form's encoder and original size are stored with the facts", () => {
    const u = reserve();
    const facts = { ...FACTS, encoder: "webcodecs", original_bytes: 2_200_000 };
    assert.equal(json(completeVideo(u, facts)).state, "ready");
    assert.deepEqual(storedFacts(u.id), facts);
    const ffmpeg = reserve();
    json(completeVideo(ffmpeg, { ...FACTS, encoder: "ffmpeg", original_bytes: 314_572_800 }));
    assert.equal(storedFacts(ffmpeg.id).encoder, "ffmpeg");
    // The earlier facts and the five-argument call are unchanged.
    const plain = reserve();
    assert.equal(json(completeVideo(plain)).state, "ready");
    assert.equal(storedFacts(plain.id), null);
    const kept = reserve();
    json(completeVideo(kept, { ...FACTS, source: "kept" }));
    assert.equal(storedFacts(kept.id).source, "kept");
  });

  await check("a malformed encoder or original size is refused before anything is stored", () => {
    const u = reserve();
    for (const facts of [
      { ...FACTS, encoder: "gpu" },
      { ...FACTS, encoder: 1 },
      { ...FACTS, original_bytes: 0 },
      { ...FACTS, original_bytes: 314_572_801 },
      { ...FACTS, original_bytes: 1.5 },
      { ...FACTS, original_bytes: "2200000" },
    ])
      assert.match(
        fails(completeVideo(u, facts), "22023"),
        /video_facts_invalid/,
        JSON.stringify(facts)
      );
    assert.equal(state(u.id), "intent");
  });

  await check("preflight after the update: applied", () => {
    const [summary, ...problems] = kit.preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], APPLIED);
  });
});
