#!/usr/bin/env node
// Behaviour checks for 20261202091521_video_copies_simplify.sql (video copies,
// simplified): the claim is the job's only lock, 'busy' (try later) gives the
// attempt back at most 12 times, staff who can view the review queues see held
// videos, and the held rule is written once.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks. It checks the
// read-only preflight, a drifted body and a premature rollback, applies the
// update and proves apply -> rollback -> apply, then checks: no video is
// claimed while another's claim is live (and one is once it ends or is
// recorded); 'busy' frees the video without using a try twelve times, then
// counts as a failed try; staff whose second-factor code is an hour old (no
// longer enough for post:moderate) see a member's held video, another member
// does not; internal.video_is_held says held only for a video with the held
// fact and no recorded copies; taken-down videos: a video of a post under an
// active content hold (or of an edit of it) is named to withhold, unless a
// publicly eligible post uses it, never while its copy claim is live, and to
// restore once the hold is released; a withheld video is not claimed for
// copies, not counted by the health check, and listed by api.withheld_videos
// to its owner and to staff only.
//
//   node --import tsx scripts/test-foundation-video-copies-simplify.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261202091521_video_copies_simplify.sql";
const BODIES = {
  "internal.claim_video_copy_jobs(integer)": [
    "4eda05dbc12c86383cc15be32388011c",
    "dc1085a8bd4c5899c419a839c132b831",
  ],
  "internal.record_video_copies(uuid,uuid,boolean,boolean,text)": [
    "fa2c436b4a1d5dcc10da8d9e1901fa56",
    "a4c2edfb32fb5a44157add899a271503",
  ],
  "internal.held_videos(uuid[])": [
    "107ef4f525b4b4016ee3a38e3dec7108",
    "30d84f91ff59083c14f518d4253a32a1",
  ],
  "internal.moderate_post(uuid,integer,text,text,text,uuid)": [
    "2a3cee5f6c04d1e6f4e27bfdb0274d74",
    "72506176f365cb9f4e120332941d14de",
  ],
  "internal.video_copy_claim(uuid,uuid)": [
    "4eecb40bc5d07bd3ee70a7d66186cd6e",
    "779edbea7577b7e8dc2e3be424886cc0",
  ],
  "internal.video_copies_health()": [
    "4f79e3f1f7a623041123ffdbcab37643",
    "ba875bdfcffae8bf4863ab2af48a1bd0",
  ],
};
const LABEL = "video copies simplify";
const COUNTS = "live copy claims: \\d+; converted to a separate file: \\d+$";
const NOT_APPLIED = new RegExp(`^video copies simplify: update not applied; ${COUNTS}`);
const APPLIED = new RegExp(
  `^video copies simplify: already applied; ${COUNTS.slice(0, -1)}; withheld videos: \\d+$`
);

const SETUP = { update: UPDATE, label: "vcs", title: "Video copies simplify" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin } = run;
  const { q, json, service } = kit;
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

  await check("the new bodies are in place; video_is_held is no API command", () => {
    for (const [signature, [, applied]] of Object.entries(BODIES))
      assert.equal(bodyMd5(signature), applied, signature);
    for (const role of ["anon", "authenticated", "service_role"])
      assert.equal(
        q(
          `select has_function_privilege('${role}','internal.video_is_held(private.media_objects)','execute');`
        ),
        "f",
        role
      );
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
  const seller = world.verified("vcs-seller", admin);
  const video = () => {
    const id = q(`select vmtest.video('${seller.id}');`);
    q(`select vmtest.posted('${seller.id}','${id}');`);
    return id;
  };
  const claim = () => json(service("select api.claim_video_copy_jobs(1);"));
  const record = (id, token, outcome) =>
    json(service(`select api.record_video_copies('${id}','${token}',false,false,'${outcome}');`));
  const row = (id) =>
    json(
      `select jsonb_build_object('copy_attempt',copy_attempt,'given_back',copy_given_back,'claimed',copy_token is not null)
        from private.media_objects where id='${id}';`
    );
  /** No claim is live and nothing waits: every earlier test video is done. */
  const settle = () =>
    q(
      `update private.media_objects set copy_token=null,copy_lease_until=null,copied_at=statement_timestamp() where kind='video';`
    );

  await check("one lock: no video is claimed while another's claim is live", () => {
    settle();
    const first = video();
    const second = video();
    const [job] = claim();
    assert.ok(job, "a video is claimed");
    assert.deepEqual(claim(), [], "nothing more while that claim is live");
    // A claim whose time has run out no longer holds the lock.
    q(
      `update private.media_objects set copy_lease_until=statement_timestamp()-interval '1 second' where id='${job.object_id}';`
    );
    const [next] = claim();
    assert.ok(next, "claimed once the live claim ended");
    assert.deepEqual(claim(), []);
    assert.equal(record(next.object_id, next.claim_token, "done").status, "recorded");
    const [after] = claim();
    assert.ok(after, "claimed once the live claim was recorded");
    assert.deepEqual(
      new Set([job.object_id, next.object_id, after.object_id]),
      new Set([first, second]),
      "only the two new videos"
    );
  });

  await check(
    "try later: 'busy' gives the attempt back 12 times, then counts as a failed try",
    () => {
      settle();
      const id = video();
      for (let time = 1; time <= 12; time++) {
        const [job] = claim();
        assert.equal(job?.object_id, id, `try later ${time}: claimed again at once`);
        assert.equal(record(id, job.claim_token, "busy").status, "released");
        assert.deepEqual(row(id), { copy_attempt: 0, given_back: time, claimed: false });
      }
      const [job] = claim();
      assert.equal(record(id, job.claim_token, "busy").status, "failed", "the 13th counts");
      assert.deepEqual(row(id), { copy_attempt: 1, given_back: 12, claimed: false });
      assert.deepEqual(claim(), [], "it waits like a failed try");
    }
  );

  await check("held videos: staff with an hour-old code see them; another member does not", () => {
    const id = q(`select vmtest.video('${seller.id}');`);
    q(
      `update private.media_objects set video_facts='{"problem":"bitrate","held":true}' where id='${id}';`
    );
    const post = q(`select vmtest.posted('${seller.id}','${id}');`);
    const read = `select api.held_videos(array['${post}']::uuid[]);`;
    const expected = [{ post_id: post, object_key: `media/${id}`, state: "processing" }];
    const hourAgo = Math.floor(Date.now() / 1000) - 3600;
    assert.deepEqual(json(kit.staff(admin, read, hourAgo)), expected);
    assert.deepEqual(json(kit.member(seller, read)), expected);
    assert.deepEqual(json(kit.member(world.user("vcs-other"), read)), []);
  });

  await check("internal.video_is_held: the held fact and no recorded copies", () => {
    const held = (facts, copied = false) => {
      const id = q(`select vmtest.video('${seller.id}');`);
      q(
        `update private.media_objects set video_facts=${facts},copied_at=${copied ? "now()" : "null"} where id='${id}';`
      );
      return q(`select internal.video_is_held(m) from private.media_objects m where m.id='${id}';`);
    };
    assert.equal(held(`'{"held":true}'`), "t");
    assert.equal(held(`'{"held":true}'`, true), "f", "copies recorded");
    assert.equal(held(`'{"held":false}'`), "f");
    assert.equal(held(`'{"problem":"bitrate"}'`), "f");
    assert.equal(held("null"), "f");
  });

  await check("taken-down videos: withhold, lease skip, claim skip, restore", () => {
    settle();
    const id = q(`select vmtest.video('${seller.id}');`);
    q(`update private.media_objects set light_key=object_key||'.light.mp4' where id='${id}';`);
    const post = q(`select vmtest.posted('${seller.id}','${id}');`);
    const moves = () => json(service("select api.claim_withheld_video_moves(4);"));
    const recordMove = (job, moved = true) =>
      json(
        service(
          `select api.record_withheld_video_move('${job.object_id}','${job.claim_token}',${moved});`
        )
      ).status;
    const withheld = () =>
      q(`select withheld_at is not null from private.media_objects where id='${id}';`);
    assert.deepEqual(moves(), [], "no hold: nothing to move");
    // A hold written directly (its notice and media snapshot triggers off).
    const hold = randomUUID();
    q(`set session_replication_role=replica;
      insert into private.frontend_content_holds(id,post_id,account_id,reason,applied_at)
        values('${hold}','${post}','${seller.id}','Fixture hold for a video',now());`);
    // A live copy claim on the video: it waits.
    q(
      `update private.media_objects set copy_token=gen_random_uuid(),copy_lease_until=now()+interval '5 minutes' where id='${id}';`
    );
    assert.deepEqual(moves(), [], "a live copy claim waits");
    settle();
    q(`update private.media_objects set copied_at=null where id='${id}';`);
    const [job, ...rest] = moves();
    assert.deepEqual(rest, []);
    assert.deepEqual(
      { ...job, claim_token: undefined },
      {
        object_id: id,
        object_key: `media/${id}`,
        claim_token: undefined,
        move: "withhold",
        light: true,
        held: false,
      }
    );
    assert.deepEqual(moves(), [], "the move claim is live");
    assert.deepEqual(claim(), [], "no copy claim while the move claim is live");
    assert.equal(recordMove(job), "withheld");
    assert.equal(withheld(), "t");
    assert.deepEqual(moves(), [], "withheld: nothing more to move");
    assert.deepEqual(claim(), [], "a withheld video is not claimed for copies");
    q(`update private.media_objects set created_at=now()-interval '2 hours' where id='${id}';`);
    assert.equal(json(service("select api.video_copies_health();")).waiting, 0, "nor counted");
    // Owner and staff see it; another member does not.
    const read = `select api.withheld_videos(array['${post}']::uuid[]);`;
    const expected = [{ post_id: post, object_key: `media/${id}` }];
    assert.deepEqual(json(kit.member(seller, read)), expected);
    assert.deepEqual(json(kit.staff(admin, read)), expected);
    assert.deepEqual(json(kit.member(world.user("vcs-withheld-other"), read)), []);
    assert.deepEqual(
      json(kit.member(seller, `select api.held_videos(array['${post}']::uuid[]);`)),
      [],
      "api.held_videos is unchanged: no withheld rows"
    );
    // A failed move only ends the claim.
    q(`set session_replication_role=replica;
      update private.frontend_content_holds set released_at=now(),release_reason='Checked and fine'
        where id='${hold}';`);
    const [back] = moves();
    assert.equal(back?.move, "restore", "released: restore");
    assert.equal(recordMove(back, false), "released");
    assert.equal(withheld(), "t", "still withheld after a failed move");
    const [again] = moves();
    assert.equal(again?.move, "restore");
    assert.equal(recordMove(again), "restored");
    assert.equal(withheld(), "f");
    assert.deepEqual(moves(), []);
    assert.equal(claim()[0]?.object_id, id, "claimed for copies once public again");
  });

  await check("LIM-SQL-withheld-video-moves-limit and LIM-SQL-withheld-videos-posts", () => {
    kit.fails(service("select api.claim_withheld_video_moves(5);"), "22023", /limit 1 to 4/);
    kit.fails(service("select api.claim_withheld_video_moves(0);"), "22023", /limit 1 to 4/);
    const posts = (n) =>
      `select api.withheld_videos(array(select gen_random_uuid() from generate_series(1,${n})));`;
    assert.deepEqual(json(kit.member(seller, posts(50))), []);
    kit.fails(kit.member(seller, posts(51)), "22023", /up to 50 posts/);
  });

  await check("taken-down videos: a held video and an edit's video", () => {
    settle();
    const id = q(`select vmtest.video('${seller.id}');`);
    q(
      `update private.media_objects set video_facts='{"problem":"bitrate","held":true}' where id='${id}';`
    );
    const post = q(`select vmtest.posted('${seller.id}','${id}');`);
    // The edit of a held post uses another video.
    const other = q(`select vmtest.video('${seller.id}');`);
    const edit = q(`select vmtest.posted('${seller.id}','${other}');`);
    // Linked directly (its guard trigger off): only the link matters here.
    q(`set session_replication_role=replica;
      update private.posts set edit_of='${post}' where id='${edit}';`);
    q(`set session_replication_role=replica;
      insert into private.frontend_content_holds(id,post_id,account_id,reason,applied_at)
        values(gen_random_uuid(),'${post}','${seller.id}','Fixture hold for a video',now());`);
    const jobs = json(service("select api.claim_withheld_video_moves(4);"));
    const byId = Object.fromEntries(jobs.map((job) => [job.object_id, job]));
    assert.deepEqual(Object.keys(byId).sort(), [id, other].sort());
    assert.equal(byId[id].held, true, "held: its own key is never moved");
    assert.equal(byId[id].light, false);
    assert.equal(byId[other].held, false);
    assert.equal(byId[other].move, "withhold");
  });

  await check("preflight after the update: applied", () => {
    const [summary, ...problems] = kit.preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], APPLIED);
  });
});
