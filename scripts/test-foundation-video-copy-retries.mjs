#!/usr/bin/env node
// Behaviour checks for 20261201160000_video_copy_retries.sql (video copies
// review fixes): failed copies wait before their next try, the copies health
// count, the re-queue command and video/quicktime uploads.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. It checks the
// read-only preflight, a drifted body and a premature rollback, applies the
// update and proves apply -> rollback -> apply, then checks: only the service
// role runs the two new commands; a failed video waits 30 minutes, then 2
// hours, then gives up; a run that died is tried again once its claim ends;
// the health count sees a video waiting over an hour and one that gave up; the
// re-queue command gives gave-up videos fresh tries and sends videos
// converted to a separate file through the job again (keeping their copies);
// held videos are listed to the post's owner only; a video can be finalized
// as video/quicktime, a photo cannot.
//
//   node --import tsx scripts/test-foundation-video-copy-retries.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261201160000_video_copy_retries.sql";
const BODIES = {
  "internal.record_video_copies(uuid,uuid,boolean,boolean,text)": [
    "c5fd63cc84ece2387f825562b0c870a0",
    "fa2c436b4a1d5dcc10da8d9e1901fa56",
  ],
  "internal.finalize_media(uuid,integer,text,text,integer,integer)": [
    "533419a72ea0057c668ac6aff819f2cd",
    "437986d8daff609f68bb2cfcadd76789",
  ],
  "internal.moderate_post(uuid,integer,text,text,text,uuid)": [
    "10379c34d9570cdd28e07eed9d099ff9",
    "2a3cee5f6c04d1e6f4e27bfdb0274d74",
  ],
  "internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb)": [
    "d8c83c6aeda8ea7a27d1efba2ddb6d81",
    "65ecf56e24623d3fe118ce3468101d75",
  ],
};
const COMMANDS = ["api.video_copies_health()", "api.requeue_video_copies()"];
const LABEL = "video copy retries";
const COUNTS = "waiting for copies: \\d+; gave up: \\d+; converted to a separate file: \\d+$";
const NOT_APPLIED = new RegExp(`^video copy retries: update not applied; ${COUNTS}`);
const APPLIED = new RegExp(`^video copy retries: already applied; ${COUNTS}`);

const SETUP = { update: UPDATE, label: "vcr", title: "Video copy retries" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin } = run;
  const { q, json, fails, service } = kit;
  const bodyMd5 = (signature) => functionBodyMd5(kit, signature);

  await check("before the update: the reviewed bodies", () => {
    for (const [signature, [reviewed]] of Object.entries(BODIES))
      assert.equal(bodyMd5(signature), reviewed);
  });
  await checkPreflightBeforeApply(kit, database, check, {
    label: LABEL,
    signatures: Object.keys(BODIES),
    notApplied: NOT_APPLIED,
    rows: 2,
  });
  await applyAndProveRollback(kit, database, check, {
    label: LABEL,
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  // Posted videos written directly as the database owner.
  q(`create function vmtest.video(p_owner uuid) returns uuid language plpgsql as $$
    declare id uuid:=gen_random_uuid(); begin
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,state)
        values(id,p_owner,'video','media/'||id,4096,4096,encode(sha256(convert_to(id::text,'UTF8')),'hex'),
          'video/mp4','ready');
      return id;
    end$$;
    create function vmtest.posted(p_owner uuid,p_object uuid) returns uuid language plpgsql as $$
    declare pid uuid:=gen_random_uuid(); begin
      insert into private.posts(id,owner_id,kind,area,category_key,title,description,province_id,city_id)
        values(pid,p_owner,'listing','market','other_items','Video post '||left(pid::text,8),
          'A synthetic description long enough for every rule.','gp','gp_johannesburg');
      insert into private.listing_details(post_id,price_mode,price_cents) values(pid,'amount',12000);
      insert into private.post_contacts(post_id,post_kind,channels) values(pid,'listing',array['form']);
      insert into private.post_media(post_id,object_id,purpose,position) values(pid,p_object,'video',0);
      return pid;
    end$$;`);
  const seller = world.verified("vcr-seller", admin);
  const video = () => {
    const id = q(`select vmtest.video('${seller.id}');`);
    q(`select vmtest.posted('${seller.id}','${id}');`);
    return id;
  };
  const claim = (limit = 4) => json(service(`select api.claim_video_copy_jobs(${limit});`));
  const claimOf = (id) => claim().find((job) => job.object_id === id);
  const record = (id, token, light, hd, outcome) =>
    json(
      service(`select api.record_video_copies('${id}','${token}',${light},${hd},'${outcome}');`)
    );
  const health = () => json(service("select api.video_copies_health();"));
  const requeue = () => json(service("select api.requeue_video_copies();"));
  const row = (id) =>
    json(
      `select jsonb_build_object('converted_key',converted_key,'light_key',light_key,'copy_attempt',copy_attempt,'copied',copied_at is not null,
        'wait_minutes',floor(extract(epoch from copy_lease_until-statement_timestamp())/60)) from private.media_objects where id='${id}';`
    );
  /** The claim's time has passed (a later run). */
  const later = (id) =>
    q(
      `update private.media_objects set copy_lease_until=statement_timestamp()-interval '1 second' where id='${id}';`
    );
  const drain = () => {
    for (let n = 0; n < 50 && claim().length; n++);
  };

  await check("only the service role runs the new commands; the new bodies are in place", () => {
    for (const [signature, [, applied]] of Object.entries(BODIES))
      assert.equal(bodyMd5(signature), applied);
    for (const command of COMMANDS) {
      for (const role of ["anon", "authenticated"])
        assert.equal(
          q(`select has_function_privilege('${role}','${command}','execute');`),
          "f",
          `${role} ${command}`
        );
      assert.equal(q(`select has_function_privilege('service_role','${command}','execute');`), "t");
    }
  });

  await check("a failed video waits 30 minutes, then 2 hours, then gives up", () => {
    drain();
    const id = video();
    let job = claimOf(id);
    assert.equal(record(id, job.claim_token, false, false, "failed").status, "failed");
    assert.equal(row(id).wait_minutes, 29);
    assert.equal(claimOf(id), undefined, "not tried again at once");
    later(id);
    job = claimOf(id);
    assert.ok(job, "tried again once the wait is over");
    assert.equal(record(id, job.claim_token, false, false, "failed").status, "failed");
    assert.equal(row(id).wait_minutes, 119);
    assert.equal(claimOf(id), undefined);
    later(id);
    job = claimOf(id);
    const before = health().gave_up;
    assert.equal(record(id, job.claim_token, false, false, "failed").status, "gave_up");
    later(id);
    assert.equal(claimOf(id), undefined, "no tries left");
    assert.equal(health().gave_up, before + 1);
    // 'busy' still gives the attempt back at once.
    const other = video();
    job = claimOf(other);
    assert.equal(record(other, job.claim_token, false, false, "busy").status, "released");
    assert.equal(row(other).copy_attempt, 0);
    assert.ok(claimOf(other));
  });

  await check("a run that died counts its attempt and is tried again when its claim ends", () => {
    drain();
    const id = video();
    assert.ok(claimOf(id));
    assert.equal(claimOf(id), undefined, "its claim still holds");
    later(id);
    const job = claimOf(id);
    assert.ok(job);
    assert.equal(row(id).copy_attempt, 2);
  });

  await check("the health count sees a video still waiting an hour after upload", () => {
    drain();
    const before = health().waiting;
    const id = video();
    assert.equal(health().waiting, before, "a new video is not late");
    q(
      `update private.media_objects set created_at=statement_timestamp()-interval '2 hours' where id='${id}';`
    );
    assert.equal(health().waiting, before + 1);
  });

  await check("re-queue: fresh tries for gave-up videos, converted videos made again", () => {
    drain();
    const gaveUp = video();
    for (let attempt = 0; attempt < 3; attempt++) {
      later(gaveUp);
      const job = claimOf(gaveUp);
      record(gaveUp, job.claim_token, false, false, "failed");
    }
    later(gaveUp);
    const converted = video();
    const job = claimOf(converted);
    assert.equal(record(converted, job.claim_token, true, true, "done").status, "recorded");
    assert.equal(row(converted).converted_key, `media/${converted}.hd.mp4`);
    const live = video();
    const liveJob = claimOf(live);
    record(live, liveJob.claim_token, true, true, "done");
    q(
      `update private.media_objects set copy_token=gen_random_uuid(),copy_lease_until=statement_timestamp()+interval '10 minutes' where id='${live}';`
    );
    const counts = requeue();
    assert.ok(counts.gave_up >= 1, JSON.stringify(counts));
    assert.ok(counts.converted_before >= 1, JSON.stringify(counts));
    assert.deepEqual(row(gaveUp).copy_attempt, 0);
    assert.deepEqual(
      { ...row(converted), wait_minutes: undefined },
      {
        // Its recorded copies stay until the new run records its own.
        converted_key: `media/${converted}.hd.mp4`,
        light_key: `media/${converted}.light.mp4`,
        copy_attempt: 0,
        copied: false,
        wait_minutes: undefined,
      }
    );
    assert.equal(row(live).converted_key, `media/${live}.hd.mp4`, "a live claim is left alone");
    const ids = claim().map((item) => item.object_id);
    assert.ok(ids.includes(gaveUp) && ids.includes(converted), JSON.stringify(ids));
  });

  await check("held videos: the post's owner sees them, another member does not", () => {
    const id = q(`select vmtest.video('${seller.id}');`);
    q(
      `update private.media_objects set video_facts='{"problem":"bitrate","held":true}' where id='${id}';`
    );
    // A rule-breaking video stored publicly (no 'held' fact) is not held.
    const open = q(`select vmtest.video('${seller.id}');`);
    q(`update private.media_objects set video_facts='{"problem":"bitrate"}' where id='${open}';`);
    const openPost = q(`select vmtest.posted('${seller.id}','${open}');`);
    const post = q(`select vmtest.posted('${seller.id}','${id}');`);
    const held = (who) =>
      json(kit.member(who, `select api.held_videos(array['${post}','${openPost}']::uuid[]);`));
    assert.deepEqual(held(seller), [
      { post_id: post, object_key: `media/${id}`, state: "processing" },
    ]);
    assert.deepEqual(held(world.user("vcr-other")), []);
    q(`update private.media_objects set copy_attempt=3 where id='${id}';`);
    assert.equal(held(seller)[0].state, "failed");
    // LIM-SQL-held-videos-posts: at most 50 posts per read.
    fails(
      kit.member(seller, "select api.held_videos(array_fill(gen_random_uuid(), array[51]));"),
      "22023"
    );
    for (const role of ["anon", "service_role"])
      assert.equal(
        q(`select has_function_privilege('${role}','api.held_videos(uuid[])','execute');`),
        "f"
      );
  });

  await check("a video can be finalized as video/quicktime; a photo cannot", () => {
    const upload = (kind) =>
      q(`with made as (insert into private.media_objects(owner_id,kind,object_key,declared_bytes)
        values('${seller.id}','${kind}','media/'||gen_random_uuid(),4096) returning id) select id from made;`);
    const digest = "a".repeat(64);
    const finalize = (id, mime, size = "null") =>
      q(
        `select internal.finalize_media('${id}',4096,'${digest}','${mime}',${size},${size})->>'state';`
      );
    assert.equal(finalize(upload("video"), "video/quicktime"), "ready");
    assert.equal(finalize(upload("video"), "video/mp4"), "ready");
    assert.equal(finalize(upload("video"), "video/x-msvideo"), "rejected");
    assert.equal(finalize(upload("image"), "video/quicktime", "100"), "rejected");
  });

  await check("preflight after the update: applied", () => {
    const [summary, ...problems] = kit.preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], APPLIED);
  });
});
