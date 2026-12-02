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
// update and proves apply -> rollback -> apply (it is refused while a video
// still has a separate converted file), then checks: no video is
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
// to its owner and to staff only; a move that failed or was never recorded
// ends where the hold says now (both ways), a failed move waits and others get
// their turn, and an unrecorded move blocks no other video's copy claim;
// api.requeue_video_copies resets the try-later count; server-made covers: a
// post with only a held video can be submitted with no photo, is not approved
// before the job records its cover (api.record_video_cover, only while the
// copy claim is live), the cover is linked to every photo-less post using the
// video and never twice (api.video_cover_needed answers the same rule
// first), no post is approved without a photo where submitting needs one, and
// the rollback waits for a post waiting for review without its cover, not for
// a draft.
//
//   node --import tsx scripts/test-foundation-video-copies-simplify.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  checkBodiesPreflightAndApply,
  functionBodyMd5,
  postReviewHelpers,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261202091521_video_copies_simplify.sql";
const BODIES = {
  "internal.claim_video_copy_jobs(integer)": [
    "4eda05dbc12c86383cc15be32388011c",
    "1af9ab3c4d7b1b67405373d9a9ad5804",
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
    "951d84e72631c5ac7a6888f6aaaf5a27",
  ],
  "internal.video_copy_claim(uuid,uuid)": [
    "4eecb40bc5d07bd3ee70a7d66186cd6e",
    "04a5b1e87995f03b9f1adde33d4b8546",
  ],
  "internal.video_copies_health()": [
    "4f79e3f1f7a623041123ffdbcab37643",
    "ba875bdfcffae8bf4863ab2af48a1bd0",
  ],
  "internal.submit_post(uuid,integer)": [
    "56b073acfb683f53c9ae5639a3f0fa0e",
    "a9901fa47665d628d7f1d6ce1d23093c",
  ],
  "internal.requeue_video_copies()": [
    "8cccf34ecff0665d60611c7d5eaf89dd",
    "62c628244ce29562d37969fe18026185",
  ],
};
const LABEL = "video copies simplify";
const COUNTS = "live copy claims: \\d+; converted to a separate file: \\d+$";
const NOT_APPLIED = new RegExp(`^video copies simplify: update not applied; ${COUNTS}`);
const APPLIED = new RegExp(
  `^video copies simplify: already applied; ${COUNTS.slice(0, -1)}; withheld videos: \\d+; unrecorded moves: \\d+$`
);

const SETUP = { update: UPDATE, label: "vcs", title: "Video copies simplify" };
await runTwoAdminUpdateCheck(SETUP, async (run) => {
  const { database, check, kit, world, admin, admin2 } = run;
  const { q, json, service } = kit;
  const bodyMd5 = (signature) => functionBodyMd5(kit, signature);
  const seller = world.verified("vcs-seller", admin);

  await check("refused while a video still has a separate converted file", () => {
    const id = randomUUID();
    q(`insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,state,converted_key,copied_at)
      values('${id}','${seller.id}','video','media/${id}',4096,4096,encode(sha256('${id}'::bytea),'hex'),
        'video/mp4','ready','media/${id}.hd.mp4',now());`);
    const [, problem] = kit.preflight();
    assert.match(problem?.[1] ?? "", /separate converted file/);
    kit.fails(kit.step.sql, "55000", /requeue_video_copies/);
    // Its state set directly (the transition guard off).
    q(`set session_replication_role=replica;
      update private.media_objects set state='deleted',deleted_at=now() where id='${id}';`);
    assert.deepEqual(
      kit.preflight().map((r) => r[0]),
      ["summary"],
      "a deleted video does not count"
    );
    q(`set session_replication_role=replica;
      delete from private.media_objects where id='${id}';`);
  });

  await checkBodiesPreflightAndApply(kit, database, check, {
    label: LABEL,
    bodies: BODIES,
    notApplied: NOT_APPLIED,
    applied: APPLIED,
    rows: 2,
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

  const moves = (limit = 4) => json(service(`select api.claim_withheld_video_moves(${limit});`));
  const recordMove = (job, moved = true) =>
    json(
      service(`select api.record_withheld_video_move('${job.object_id}','${job.move}',${moved});`)
    ).status;
  const withheldAt = (id) =>
    q(`select withheld_at is not null from private.media_objects where id='${id}';`);
  /** A hold written directly (its notice and media snapshot triggers off). */
  const holdPost = (post) => {
    const hold = randomUUID();
    q(`set session_replication_role=replica;
      insert into private.frontend_content_holds(id,post_id,account_id,reason,applied_at)
        values('${hold}','${post}','${seller.id}','Fixture hold for a video',now());`);
    return hold;
  };
  const release = (hold = null) =>
    q(`set session_replication_role=replica;
      update private.frontend_content_holds set released_at=now(),release_reason='Checked and fine'
        where released_at is null ${hold ? `and id='${hold}'` : ""};`);
  /** No hold is active and no video is withheld or mid-move. */
  const calm = () => {
    release();
    q(`update private.media_objects set withheld_at=null,withheld_move_until=null;`);
  };
  const leaseEnded = (id) =>
    q(
      `update private.media_objects set withheld_move_until=now()-interval '1 second' where id='${id}';`
    );

  await check("taken-down videos: withhold, lease skip, claim skip, restore", () => {
    settle();
    const id = q(`select vmtest.video('${seller.id}');`);
    q(`update private.media_objects set light_key=object_key||'.light.mp4' where id='${id}';`);
    const post = q(`select vmtest.posted('${seller.id}','${id}');`);
    const withheld = () => withheldAt(id);
    assert.deepEqual(moves(), [], "no hold: nothing to move");
    const hold = holdPost(post);
    // A live copy claim on the video: it waits.
    q(
      `update private.media_objects set copy_token=gen_random_uuid(),copy_lease_until=now()+interval '5 minutes' where id='${id}';`
    );
    assert.deepEqual(moves(), [], "a live copy claim waits");
    settle();
    q(`update private.media_objects set copied_at=null where id='${id}';`);
    const [job, ...rest] = moves();
    assert.deepEqual(rest, []);
    assert.deepEqual(job, {
      object_id: id,
      object_key: `media/${id}`,
      move: "withhold",
      light: true,
      held: false,
    });
    assert.deepEqual(moves(), [], "the move's lease is live");
    assert.deepEqual(claim(), [], "no copy claim while the move is not recorded");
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
    // A failed move waits 30 minutes, then is named again.
    release(hold);
    const [back] = moves();
    assert.equal(back?.move, "restore", "released: restore");
    assert.equal(recordMove(back, false), "failed");
    assert.equal(withheld(), "t", "still withheld after a failed move");
    assert.deepEqual(moves(), [], "a failed move waits");
    assert.equal(
      q(
        `select withheld_move_until > now()+interval '29 minutes' from private.media_objects where id='${id}';`
      ),
      "t"
    );
    leaseEnded(id);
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

  await check("a withhold never recorded, then the hold released: it is restored", () => {
    settle();
    calm();
    const id = video();
    const post = q(`select post_id from private.post_media where object_id='${id}';`);
    const hold = holdPost(post);
    const [job] = moves();
    assert.equal(job?.move, "withhold");
    // The request died: nothing recorded. The hold is released meanwhile.
    release(hold);
    assert.deepEqual(moves(), [], "its lease is still live");
    leaseEnded(id);
    const [back] = moves();
    assert.deepEqual([back?.object_id, back?.move], [id, "restore"], "the files go back");
    assert.equal(recordMove(back), "restored");
    assert.equal(withheldAt(id), "f");
    assert.equal(
      q(`select withheld_move_until is null from private.media_objects where id='${id}';`),
      "t"
    );
    assert.deepEqual(moves(), []);
  });

  await check("a failed restore, then a new hold: it is withheld", () => {
    settle();
    calm();
    const id = video();
    const post = q(`select post_id from private.post_media where object_id='${id}';`);
    const first = holdPost(post);
    assert.equal(recordMove(moves()[0]), "withheld");
    release(first);
    const [back] = moves();
    assert.equal(back?.move, "restore");
    assert.equal(recordMove(back, false), "failed");
    holdPost(post);
    leaseEnded(id);
    const [job] = moves();
    assert.deepEqual([job?.object_id, job?.move], [id, "withhold"], "the files stay private");
    assert.equal(recordMove(job), "withheld");
    assert.equal(withheldAt(id), "t");
    assert.deepEqual(moves(), []);
  });

  await check("a failed move backs off; an unrecorded move blocks no other copy claim", () => {
    settle();
    calm();
    const older = video();
    const newer = video();
    q(`update private.media_objects set created_at=now()-interval '1 day' where id='${older}';`);
    for (const id of [older, newer])
      holdPost(q(`select post_id from private.post_media where object_id='${id}';`));
    const [first] = moves(1);
    assert.equal(first?.object_id, older, "oldest first");
    assert.equal(recordMove(first, false), "failed");
    const [next] = moves(1);
    assert.equal(next?.object_id, newer, "the other video gets its turn");
    // newer's move is not recorded; another video still gets its copy claim.
    settle();
    const other = video();
    const [copy] = claim();
    assert.equal(copy?.object_id, other, "an unrecorded move blocks no other video");
    q(
      `update private.media_objects set copied_at=null,copy_token=null,copy_lease_until=null where id='${newer}';`
    );
    q(
      `update private.media_objects set copy_token=null,copy_lease_until=null,copied_at=now() where id='${other}';`
    );
    assert.deepEqual(claim(), [], "the video mid-move is not claimed for copies");
    assert.equal(recordMove(next), "withheld");
    kit.fails(
      service(`select api.record_withheld_video_move('${newer}','withhold',true);`),
      "PT409",
      /move claim not found/
    );
  });

  await check("api.requeue_video_copies resets the try-later count", () => {
    settle();
    calm();
    const id = video();
    q(
      `update private.media_objects set copied_at=null,copy_attempt=3,copy_given_back=12 where id='${id}';`
    );
    assert.equal(json(service("select api.requeue_video_copies();")).gave_up, 1);
    assert.deepEqual(row(id), { copy_attempt: 0, given_back: 0, claimed: false });
  });

  await check(
    "server-made cover: submit with only a held video; approval waits for the cover; every photo-less post gets it once",
    () => {
      settle();
      const { submitSql, approveSql, row } = postReviewHelpers(kit);
      const terms = (owner) =>
        q(`insert into private.posting_terms_acceptances(owner_id,version,document_hash)
            select '${owner.id}',v.version,v.document_hash from private.posting_terms_current c
              join private.posting_terms_versions v using(version) where c.singleton
            on conflict do nothing;`);
      terms(seller);
      const moderator = world.staffUser("vcs-mod", "moderator");
      world.review(moderator, admin2, "vcs-mod");
      const heldVideo = () => {
        const id = q(`select vmtest.video('${seller.id}');`);
        q(`update private.media_objects set duration_ms=10000,
            video_facts='{"problem":"playback","held":true}' where id='${id}';`);
        return id;
      };
      const photos = (post) =>
        q(`select coalesce(string_agg(m.object_key||':'||pm.purpose,',' order by pm.purpose),'')
            from private.post_media pm join private.media_objects m on m.id=pm.object_id
            where pm.post_id='${post}' and pm.purpose in ('cover','gallery');`);
      // A video that is not held still needs a photo.
      const plain = q(`select vmtest.video('${seller.id}');`);
      q(`update private.media_objects set duration_ms=10000 where id='${plain}';`);
      const plainPost = q(`select vmtest.posted('${seller.id}','${plain}');`);
      kit.fails(submitSql(seller, plainPost), "22023", /at least one photo is required/);

      const id = heldVideo();
      const post = q(`select vmtest.posted('${seller.id}','${id}');`);
      const other = q(`select vmtest.posted('${seller.id}','${id}');`);
      const withPhoto = q(`select vmtest.posted('${seller.id}','${id}');`);
      const photo = randomUUID();
      q(`insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values('${photo}','${seller.id}','image','media/${photo}',1024,1024,'${"b".repeat(64)}','image/jpeg',800,600,'ready');
        insert into private.post_media(post_id,object_id,purpose,position) values('${withPhoto}','${photo}','cover',0);`);
      assert.equal(
        json(submitSql(seller, post)).status,
        "pending_moderation",
        "held video, no photo"
      );
      kit.fails(approveSql(moderator, post), "PT409", /still being processed/);

      // The copies job makes the cover while its claim is live.
      const [job] = claim();
      assert.equal(job?.object_id, id);
      const cover = `media/${randomUUID()}`;
      const recordCover = (token, key = cover) =>
        service(`select api.record_video_cover('${id}','${token}','${key}',2048,
          '${"a".repeat(64)}',1080,608);`);
      kit.fails(recordCover(randomUUID()), "PT409", /copy claim not found/);
      // The job asks first, with the same rule as the record.
      const needed = (token) => service(`select api.video_cover_needed('${id}','${token}');`);
      kit.fails(needed(randomUUID()), "PT409", /copy claim not found/);
      assert.equal(q(needed(job.claim_token)), "t", "photo-less posts need a cover");
      // LIM-SQL-video-cover-picture: at most 5 MB, within 1080 x 1080.
      for (const [size, width, height] of [
        [5242881, 1080, 608],
        [2048, 1081, 608],
        [2048, 1080, 1081],
      ])
        kit.fails(
          service(`select api.record_video_cover('${id}','${job.claim_token}','${cover}',${size},
            '${"a".repeat(64)}',${width},${height});`),
          "22023",
          /cover picture required/
        );
      assert.deepEqual(json(recordCover(job.claim_token)), { status: "recorded", posts: 2 });
      for (const each of [post, other]) assert.equal(photos(each), `${cover}:cover`, each);
      assert.equal(photos(withPhoto), `media/${photo}:cover`, "a post with a photo keeps it");
      assert.equal(
        q(`select owner_id||' '||kind||' '||mime||' '||state||' '||width||'x'||height
            from private.media_objects where object_key='${cover}';`),
        `${seller.id} image image/jpeg ready 1080x608`
      );
      assert.deepEqual(
        json(recordCover(job.claim_token, `media/${randomUUID()}`)),
        { status: "not_needed" },
        "no second cover"
      );
      assert.equal(q(needed(job.claim_token)), "f", "no post needs a cover any more");
      assert.equal(record(id, job.claim_token, "done").status, "recorded");
      q(approveSql(moderator, post));
      assert.equal(row(post).status, "live");

      // Never approved without a photo where submitting needs one (another
      // member: the seller's free first post is used).
      const owner = world.verified("vcs-cover-owner", admin);
      terms(owner);
      const second = q(`select vmtest.video('${owner.id}');`);
      q(`update private.media_objects set duration_ms=10000,
          video_facts='{"problem":"playback","held":true}' where id='${second}';`);
      const bare = q(`select vmtest.posted('${owner.id}','${second}');`);
      assert.equal(json(submitSql(owner, bare)).status, "pending_moderation");
      q(`update private.media_objects set copied_at=now() where id='${second}';`);
      kit.fails(approveSql(moderator, bare), "PT409", /at least one photo is required/);
    }
  );

  await check(
    "rollback waits only for a post waiting for review without its cover, not a draft",
    () => {
      // The rollback's precondition alone, in a transaction that is undone,
      // with nothing withheld (earlier checks may leave a video withheld).
      const precondition = kit.rollbackSql.match(/^do \$\$[\s\S]*?^end\$\$;/m)?.[0];
      assert.ok(precondition, "the rollback has one precondition block");
      const tryRollback = `begin;
        update private.media_objects set withheld_at=null,withheld_move_until=null;
        ${precondition}
        rollback;`;
      const id = q(`select vmtest.video('${seller.id}');`);
      q(`update private.media_objects set duration_ms=10000,
          video_facts='{"problem":"playback","held":true}' where id='${id}';`);
      const draft = q(`select vmtest.posted('${seller.id}','${id}');`);
      q(tryRollback);
      // Its state set directly (the transition guard off).
      q(`set session_replication_role=replica;
        update private.posts set status='pending_moderation',submitted_at=now() where id='${draft}';`);
      kit.fails(tryRollback, "55000", /waiting for review waits for its server-made cover/);
      q(`set session_replication_role=replica;
        update private.posts set status='draft',submitted_at=null where id='${draft}';`);
    }
  );

  await check("preflight after the update: applied", () => {
    const [summary, ...problems] = kit.preflight();
    assert.deepEqual(problems, []);
    assert.match(summary[1], APPLIED);
  });
});
