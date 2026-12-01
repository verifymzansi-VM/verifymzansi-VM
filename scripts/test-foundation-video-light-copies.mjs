#!/usr/bin/env node
// Behaviour checks for 20261201090000_video_light_copies.sql (video plan,
// phase 3): the video copies job's claim, its live-claim check and its
// result, and the public reads' converted file and light copy flag.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. It checks the
// read-only preflight, a drifted body and a premature rollback, applies the
// update and proves apply -> rollback -> apply, then checks: only the service
// role runs the three commands; a posted video is claimed once (newest first,
// skip locked) and 'convert' follows its keep-rule facts; the live-claim check
// needs the token and a ready video; a wrong token is refused; 'done' records
// the keys made from the video's own key; a removed video answers 'removed'
// with its key; 'busy' gives the attempt back; a third failure answers
// 'gave_up' and the video is never claimed again.
//
//   node --import tsx scripts/test-foundation-video-light-copies.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  psqlSessions,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261201090000_video_light_copies.sql";
const READS = {
  "internal.get_public_post(uuid)": [
    "474d4b8c99272d9ef97d883fb6623e32",
    "e487895fc28a71c4cf2beff6c5923420",
  ],
  "internal.showroom_feed(jsonb)": [
    "405f59b149292741ecd6f5d4138ea489",
    "ff23c44c009d6bd8bc4c1907ea3f180a",
  ],
  "internal.search_post_cards(jsonb)": [
    "4d8eb454d3e5650e8bf9f553ae0c0b50",
    "59eb0d977dcc5eae5e4adaf20f5f420a",
  ],
};
const COMMANDS = [
  "api.claim_video_copy_jobs(integer)",
  "api.video_copy_claim(uuid,uuid)",
  "api.record_video_copies(uuid,uuid,boolean,boolean,text)",
];
const LABEL = "video light copies";
const NOT_APPLIED = /^video light copies: update not applied; posted videos to copy: \d+$/;
const APPLIED = /^video light copies: already applied; posted videos to copy: \d+$/;

const SETUP = { update: UPDATE, label: "vlc", title: "Video light copies" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin } = run;
  const { q, json, fails, service } = kit;
  const bodyMd5 = (signature) => functionBodyMd5(kit, signature);

  await check("before the update: the reviewed read bodies", () => {
    for (const [signature, [reviewed]] of Object.entries(READS))
      assert.equal(bodyMd5(signature), reviewed);
  });
  await checkPreflightBeforeApply(kit, database, check, {
    label: LABEL,
    signatures: Object.keys(READS),
    notApplied: NOT_APPLIED,
    rows: 2,
  });
  await applyAndProveRollback(kit, database, check, {
    label: LABEL,
    applied: APPLIED,
    notApplied: NOT_APPLIED,
  });

  // Posted videos written directly as the database owner.
  q(`create function vmtest.video(p_owner uuid,p_problem text) returns uuid language plpgsql as $$
    declare id uuid:=gen_random_uuid(); begin
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,state,video_facts)
        values(id,p_owner,'video','media/'||id,4096,4096,encode(sha256(convert_to(id::text,'UTF8')),'hex'),
          'video/mp4','ready',jsonb_build_object('problem',p_problem));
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
  const seller = world.verified("vlc-seller", admin);
  const video = (problem = null, posted = true) => {
    const id = q(
      `select vmtest.video('${seller.id}',${problem === null ? "null" : `'${problem}'`});`
    );
    if (posted) q(`select vmtest.posted('${seller.id}','${id}');`);
    return id;
  };
  const claim = (limit = 4) => json(service(`select api.claim_video_copy_jobs(${limit});`));
  const claimOf = (id) => claim().find((job) => job.object_id === id);
  const live = (id, token) =>
    q(`select coalesce(api.video_copy_claim('${id}','${token}')->>'object_key','none');`);
  const recordSql = (id, token, light, hd, outcome) =>
    service(`select api.record_video_copies('${id}','${token}',${light},${hd},'${outcome}');`);
  const record = (...args) => json(recordSql(...args));
  const row = (id) =>
    json(
      `select jsonb_build_object('light_key',light_key,'converted_key',converted_key,'copy_attempt',copy_attempt,'copied',copied_at is not null) from private.media_objects where id='${id}';`
    );
  const drain = () => {
    for (let n = 0; n < 50 && claim().length; n++);
  };

  await check(
    "only the service role runs the copy commands; the reads have their new bodies",
    () => {
      for (const [signature, [, applied]] of Object.entries(READS))
        assert.equal(bodyMd5(signature), applied);
      for (const command of COMMANDS) {
        for (const role of ["anon", "authenticated"])
          assert.equal(
            q(`select has_function_privilege('${role}','${command}','execute');`),
            "f",
            `${role} ${command}`
          );
        assert.equal(
          q(`select has_function_privilege('service_role','${command}','execute');`),
          "t"
        );
      }
      fails(service("select api.claim_video_copy_jobs(0);"), "22023");
      fails(service("select api.claim_video_copy_jobs(5);"), "22023");
    }
  );

  await check("a posted video is claimed once, newest first, with its keep-rule facts", () => {
    drain();
    const unposted = video(null, false);
    const older = video();
    const newer = video("bitrate");
    const jobs = claim(2);
    assert.deepEqual(
      jobs.map((job) => job.object_id),
      [newer, older]
    );
    assert.equal(jobs[0].object_key, `media/${newer}`);
    assert.equal(jobs[0].convert, true);
    assert.equal(jobs[1].convert, false);
    assert.equal(jobs[0].size_bytes, 4096);
    // Claimed rows wait for their claim; the unposted video is never claimed.
    assert.equal(claimOf(newer), undefined);
    assert.equal(claimOf(unposted), undefined);
    // The live-claim check needs the token and a ready video.
    assert.equal(live(newer, jobs[0].claim_token), `media/${newer}`);
    assert.equal(live(newer, jobs[1].claim_token), "none");
    fails(recordSql(newer, jobs[1].claim_token, true, false, "done"), "PT409");
    fails(recordSql(newer, jobs[0].claim_token, true, false, "busy"), "22023");
    fails(recordSql(newer, jobs[0].claim_token, true, false, "later"), "22023");
    assert.deepEqual(record(newer, jobs[0].claim_token, true, true, "done"), {
      status: "recorded",
      object_key: `media/${newer}`,
    });
    assert.deepEqual(row(newer), {
      light_key: `media/${newer}.light.mp4`,
      converted_key: `media/${newer}.hd.mp4`,
      copy_attempt: 1,
      copied: true,
    });
    assert.deepEqual(record(older, jobs[1].claim_token, true, false, "done").status, "recorded");
    assert.equal(row(older).converted_key, null);
    assert.equal(claimOf(newer), undefined);
    assert.equal(claimOf(older), undefined);
    // The claim is over: its token no longer counts.
    assert.equal(live(newer, jobs[0].claim_token), "none");
  });

  await check("a video removed while it was copied answers 'removed' with its own key", () => {
    drain();
    const id = video();
    const job = claimOf(id);
    q(`update private.media_objects set state='cleanup_required' where id='${id}';`);
    assert.equal(live(id, job.claim_token), "none");
    assert.deepEqual(record(id, job.claim_token, true, false, "done"), {
      status: "removed",
      object_key: `media/${id}`,
    });
    assert.equal(row(id).light_key, null);
  });

  await check("'busy' gives the attempt back; a third failure gives up for good", () => {
    drain();
    const id = video();
    let job = claimOf(id);
    assert.equal(record(id, job.claim_token, false, false, "busy").status, "released");
    assert.equal(row(id).copy_attempt, 0);
    for (const expected of ["failed", "failed", "gave_up"]) {
      job = claimOf(id);
      assert.ok(job, expected);
      assert.equal(record(id, job.claim_token, false, false, "failed").status, expected);
    }
    assert.equal(row(id).copy_attempt, 3);
    assert.equal(claimOf(id), undefined);
  });

  await check("a video locked by another transaction is skipped, not waited for", async () => {
    drain();
    const id = video();
    const { session, sessionAfter } = psqlSessions(database);
    const [locker, claimer] = await Promise.all([
      session(
        `begin; select 1 from private.media_objects where id='${id}' for update; select pg_sleep(4); commit;`
      ),
      sessionAfter(1500, "select api.claim_video_copy_jobs(4);"),
    ]);
    assert.equal(locker.status, 0, locker.stderr);
    assert.equal(claimer.status, 0, claimer.stderr);
    const claimed = JSON.parse(claimer.stdout.trim() || "[]").map((job) => job.object_id);
    assert.ok(!claimed.includes(id), claimer.stdout);
    assert.ok(claimOf(id), "claimed once the lock is gone");
  });

  await check("preflight after the update: applied", () => {
    const [summary, ...problems] = kit.preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], APPLIED);
  });
});
