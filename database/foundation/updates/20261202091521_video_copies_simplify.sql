-- Video copies, simplified (video plan, phase 3 follow-up).
--
-- From this update:
-- - One lock: api.claim_video_copy_jobs answers nothing while another video's
--   copy claim is live, and claims wait for each other (a transaction lock),
--   so the database claim is the copies job's only lock (the Worker no longer
--   reserves its container separately). A run that died keeps its claim until
--   the claim's 30 minutes end, as before.
-- - Try later: 'busy' now means the container or the app could not run the
--   copy (Cloudflare could not start the container, or either answered with a
--   server error). It still gives the attempt back and frees the video at
--   once, but at most 12 times a video (copy_given_back; about an hour of
--   5-minute runs); after that it counts as a failed try (30 minutes, then 2
--   hours, then gave up), so an outage cannot loop forever. The hourly health
--   ALERT names the recovery step: `select api.requeue_video_copies();`.
-- - Held videos for staff: api.held_videos lists a post's held videos to staff
--   who can view the review queues (queue:view), not only to staff with a
--   second-factor code from the last 15 minutes (post:moderate). Approving
--   such a post still needs post:moderate, and is still refused while a video
--   is held.
-- - The "held" rule is written once: internal.video_is_held(media object),
--   used by internal.held_videos and internal.moderate_post (whose body is
--   otherwise unchanged).
-- - The website no longer has '.hd.mp4' code: a converted file replaces the
--   original at the video's own key, and record_video_copies is always sent
--   p_converted = false. Contract later: drop media_objects.converted_key, its
--   check and the coalesce(converted_key, object_key) in the public reads,
--   once the preflight's "converted to a separate file" count is 0 in
--   production (before then, `select api.requeue_video_copies();` sends those
--   videos through the job again).
-- - Taken-down videos go private: while a content hold is active on a post
--   (private.frontend_content_holds, released_at null), its videos and their
--   light copies move from the public bucket to the private one (and out of
--   the edge cache), unless a publicly eligible post still uses them; when the
--   hold is released they move back. media_objects.withheld_at says a video's
--   files are in the private bucket. api.claim_withheld_video_moves names the
--   videos to move (the video copies job moves them every 5 minutes) and
--   api.record_withheld_video_move records each move; api.withheld_videos lets
--   the post's owner and staff who can view the review queues play them, for
--   the appeal. No copies are made of a withheld video.
--
-- Each part of this update has its own section below (between banner lines).
--
-- Two new columns, two new indexes, five new internal functions, three new API
-- commands and six replaced bodies; no removed command, argument, result field
-- or status, and no read changes shape.
-- ORDER: apply first, then deploy. The live website's Worker still reserves
-- its container and sends 'busy' only when the container is busy, which this
-- update still gives back; its claims (one at a time) never meet the new
-- live-claim rule; api.held_videos answers the same rows in the same shape;
-- the live website never moves a video, so nothing is withheld before the
-- new website is deployed.
-- It refuses with 55000 unless the six replaced functions have their
-- reviewed bodies, or the update is already fully in place.
-- Read-only preflight: ../preflight/20261202091521_video_copies_simplify.check.sql.
-- Rollback: ../rollback/20261202091521_video_copies_simplify.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body record; reviewed integer:=0; applied integer:=0;
begin
  for body in select * from (values
      ('internal.claim_video_copy_jobs(integer)', '4eda05dbc12c86383cc15be32388011c', 'dc1085a8bd4c5899c419a839c132b831'),
      ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)', 'fa2c436b4a1d5dcc10da8d9e1901fa56', 'a4c2edfb32fb5a44157add899a271503'),
      ('internal.held_videos(uuid[])', '107ef4f525b4b4016ee3a38e3dec7108', '30d84f91ff59083c14f518d4253a32a1'),
      ('internal.moderate_post(uuid,integer,text,text,text,uuid)', '2a3cee5f6c04d1e6f4e27bfdb0274d74', '72506176f365cb9f4e120332941d14de'),
      ('internal.video_copy_claim(uuid,uuid)', '4eecb40bc5d07bd3ee70a7d66186cd6e', '779edbea7577b7e8dc2e3be424886cc0'),
      ('internal.video_copies_health()', '4f79e3f1f7a623041123ffdbcab37643', 'ba875bdfcffae8bf4863ab2af48a1bd0')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'video copies simplify precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 6) then
    raise exception 'video copies simplify precondition: % of 6 functions are in place', applied using errcode='55000';
  end if;
end$$;

-- ===========================================================================
-- Video copies: one lock, try later, held videos
-- ===========================================================================

-- Attempts given back for 'busy' (try later), at most 12 a video.
alter table private.media_objects
  add column if not exists copy_given_back integer not null default 0;
-- Set while the video's files are in the private bucket because its post is
-- taken down (the section "Taken-down videos" below); null: public as usual.
alter table private.media_objects
  add column if not exists withheld_at timestamptz;
-- The claim's check for a live copy claim.
create index if not exists media_objects_copy_claim_idx on private.media_objects (copy_lease_until)
  where copy_token is not null;

-- A video kept private until the video copies job converts it: its upload
-- facts say held and it has no recorded copies yet.
create or replace function internal.video_is_held(p_object private.media_objects)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_object.kind = 'video' and p_object.copied_at is null
    and coalesce(p_object.video_facts @> '{"held": true}'::jsonb, false)
$$;
revoke all on function internal.video_is_held(private.media_objects) from public,anon,authenticated,service_role;

-- Service role: claim up to p_limit videos for the copy job. Nothing is
-- claimed while another video's claim is live: the job copies one video at a
-- time and this claim is its only lock (claims wait for each other here). A
-- claim lasts 30 minutes; a video is claimed at most 3 times. A withheld video
-- (its post taken down) is not copied until it is public again.
create or replace function internal.claim_video_copy_jobs(p_limit integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid;
begin
  if p_limit is null or p_limit not between 1 and 4 then
    raise exception 'limit 1 to 4' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('internal.claim_video_copy_jobs'));
  if exists (select 1 from private.media_objects m
      where m.copy_token is not null and m.copy_lease_until > statement_timestamp()) then
    return rows;
  end if;
  for obj in
    select m.* from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
      and m.withheld_at is null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
      and exists (select 1 from private.post_media pm where pm.object_id = m.id)
    order by m.created_at desc limit p_limit
    for update skip locked
  loop
    token := pg_catalog.gen_random_uuid();
    update private.media_objects set copy_token = token, copy_attempt = copy_attempt + 1,
        copy_lease_until = statement_timestamp() + interval '30 minutes'
      where id = obj.id;
    rows := rows || jsonb_build_array(jsonb_build_object('object_id', obj.id,
      'object_key', obj.object_key, 'claim_token', token, 'size_bytes', obj.size_bytes,
      'convert', coalesce(jsonb_typeof(obj.video_facts->'problem') = 'string', false)));
  end loop;
  return rows;
end;
$$;
revoke all on function internal.claim_video_copy_jobs(integer) from public,anon,authenticated,service_role;
grant execute on function internal.claim_video_copy_jobs(integer) to service_role;

-- Service role: end a claim. 'done' records the copies stored (keys made here
-- from the video's own key); 'failed' frees the video for a later run (not
-- before 30 minutes after the first failure, 2 hours after the second), or
-- answers 'gave_up' after the third attempt. 'busy' (try later: the container
-- or the app could not run the copy) frees the video and gives the attempt
-- back, at most 12 times a video; after that it counts as 'failed'. A video
-- removed meanwhile answers 'removed': the caller deletes the copies under
-- the key answered here.
create or replace function internal.record_video_copies(p_object_id uuid, p_claim_token uuid,
  p_light boolean, p_converted boolean, p_outcome text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare obj private.media_objects; later boolean;
begin
  if p_object_id is null or p_claim_token is null or p_light is null or p_converted is null
      or p_outcome is null or p_outcome not in ('done', 'busy', 'failed')
      or (p_outcome <> 'done' and (p_light or p_converted)) then
    raise exception 'copy result required' using errcode = '22023';
  end if;
  select m.* into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or obj.kind <> 'video' or obj.copy_token is distinct from p_claim_token then
    raise exception 'copy claim not found' using errcode = 'PT409';
  end if;
  if obj.state <> 'ready' then
    update private.media_objects set copy_token = null, copy_lease_until = null where id = obj.id;
    return jsonb_build_object('status', 'removed', 'object_key', obj.object_key);
  end if;
  if p_outcome = 'done' then
    update private.media_objects set
        light_key = case when p_light then obj.object_key || '.light.mp4' end,
        converted_key = case when p_converted then obj.object_key || '.hd.mp4' end,
        copied_at = statement_timestamp(), copy_token = null, copy_lease_until = null
      where id = obj.id;
    return jsonb_build_object('status', 'recorded', 'object_key', obj.object_key);
  end if;
  later := p_outcome = 'busy' and obj.copy_given_back < 12;
  update private.media_objects set copy_token = null,
      copy_lease_until = case when later or copy_attempt >= 3 then null
        else statement_timestamp() + case when copy_attempt >= 2 then interval '2 hours'
          else interval '30 minutes' end end,
      copy_attempt = case when later then greatest(copy_attempt - 1, 0) else copy_attempt end,
      copy_given_back = copy_given_back + case when later then 1 else 0 end
    where id = obj.id;
  return jsonb_build_object('object_key', obj.object_key, 'status',
    case when later then 'released' when obj.copy_attempt >= 3 then 'gave_up' else 'failed' end);
end;
$$;
revoke all on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) from public,anon,authenticated,service_role;
grant execute on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) to service_role;

-- Signed in: the videos of up to 50 posts that still wait for the server's
-- conversion ('processing') or gave up ('failed'), on the caller's own posts,
-- or on any post for staff who can view the review queues. Each with its key,
-- so the website can play it from the private bucket to those people only.
create or replace function internal.held_videos(p_posts uuid[])
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare actor uuid := auth.uid(); staff boolean := false;
begin
  if actor is null then
    raise exception 'sign-in required' using errcode = '42501';
  end if;
  if p_posts is null or cardinality(p_posts) > 50 then
    raise exception 'up to 50 posts' using errcode = '22023';
  end if;
  begin
    perform internal.staff_actor('queue:view');
    staff := true;
  exception when insufficient_privilege then
    staff := false;
  end;
  return coalesce((select jsonb_agg(jsonb_build_object('post_id', pm.post_id, 'object_key', m.object_key,
      'state', case when m.copy_attempt >= 3
        and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
        then 'failed' else 'processing' end) order by pm.post_id, pm.position)
    from private.post_media pm
    join private.posts p on p.id = pm.post_id
    join private.media_objects m on m.id = pm.object_id
    where pm.post_id = any (p_posts) and (staff or p.owner_id = actor)
      and m.state = 'ready' and internal.video_is_held(m)), '[]'::jsonb);
end;
$$;
revoke all on function internal.held_videos(uuid[]) from public,anon,authenticated,service_role;
grant execute on function internal.held_videos(uuid[]) to authenticated;

-- No approval while a video waits for the server's conversion (the held rule
-- is internal.video_is_held; the rest of the body is unchanged).
CREATE OR REPLACE FUNCTION internal.moderate_post(p_post_id uuid, p_expected_revision integer, p_decision text, p_reason text, p_claim_generation text, p_claim_nonce uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid := internal.staff_actor('post:moderate');
  post private.posts;
  original_id uuid;
  funded_until timestamptz;
  photo_limit integer;
  video_limit integer;
  rev integer;
  merged jsonb;
  v_self boolean;
begin
  perform internal.assert_post_revision(p_expected_revision);
  if p_decision is null or p_decision not in ('approve', 'reject')
    or (p_decision = 'reject' and length(btrim(coalesce(p_reason, ''))) not between 5 and 500) then
    raise exception 'decision and, for rejections, a reason are required' using errcode = '22023';
  end if;
  -- The owner's subject lock first, as every owner command takes it, so that
  -- starting the free week below never waits for it beneath the post rows.
  perform internal.lock_evidence_subject(p.owner_id) from private.posts p where p.id = p_post_id;
  -- An edit locks its live post before the copy, like every owner command.
  select p.edit_of into original_id from private.posts p where p.id = p_post_id;
  if original_id is not null then
    perform 1 from private.posts p where p.id = original_id for update;
  end if;
  select * into post from private.posts p where p.id = p_post_id for update;
  if not found or post.status <> 'pending_moderation' or post.edit_of is distinct from original_id then
    raise exception 'post is not awaiting moderation' using errcode = '22023';
  end if;
  actor := internal.staff_actor('post:moderate'); -- authority after any lock wait
  -- Single-administrator mode (internal.queue_conflict): the only ID-verified
  -- staff member may approve, never reject, their own post. post:moderate
  -- already needs an authenticator code from the last 15 minutes
  -- (internal.staff_actor, requires_recent_mfa).
  v_self := post.owner_id = actor;
  -- Every decision needs the reviewer's own ID review and no conflict.
  perform internal.assert_post_reviewer(actor, post.id);
  if v_self and p_decision <> 'approve' then
    raise exception 'self-review is not allowed' using errcode = '42501';
  end if;
  perform internal.consume_queue_claim('post', post.id, actor, p_claim_generation, p_claim_nonce);
  if post.revision <> p_expected_revision then raise exception 'post changed since review' using errcode = 'PT409'; end if;
  if p_decision='approve' then
    perform internal.assert_post_contacts_ready(post.id,true);
    perform internal.assert_posting_verification_ready(post.id,true);
    -- A video kept private until the server converts it (its upload facts
    -- say held) is never approved before that: the post waits for it.
    if exists (select 1 from private.post_media pm join private.media_objects m on m.id = pm.object_id
        where pm.post_id = post.id and internal.video_is_held(m)) then
      raise exception 'a video is still being processed' using errcode = 'PT409', detail = 'video_processing';
    end if;
  end if;
  if p_decision = 'reject' then
    update private.post_activations set released_at = statement_timestamp(), release_reason = 'moderation'
      where post_id = post.id and released_at is null;
    update private.posts set status = 'rejected', status_reason = btrim(p_reason), revision = revision + 1
      where id = post.id;
    -- A rejected post does not use the free week.
    delete from private.intro_trial_requests r where r.post_id = post.id;
  elsif original_id is not null then
    merged := internal.apply_post_edit(original_id, post.id);
    rev := (merged->>'revision')::integer;
  else
    if post.kind='event' then perform internal.assert_event_duplicate_absent(post.id,true); end if;
    if not exists(select 1 from private.current_account_access u where u.id=post.owner_id) then
      raise exception 'post owner is no longer eligible' using errcode='PT409';
    end if;
    -- A post submitted without a plan waits for the free week: its 7 days
    -- start now, at approval.
    if post.kind <> 'event' and exists(select 1 from private.intro_trial_requests r where r.post_id = post.id)
      and not exists(select 1 from internal.post_funding(post.id)) then
      perform internal.start_intro_trial(post.id);
    end if;
    delete from private.intro_trial_requests r where r.post_id = post.id;
    select f.funded_until, f.max_photos, f.max_videos into funded_until, photo_limit, video_limit
      from internal.post_funding(post.id) f;
    if funded_until is null or funded_until <= (case when post.kind='event' then clock_timestamp() else statement_timestamp() end) then
      raise exception 'funding or event window has ended' using errcode = 'PT409';
    end if;
    if (select count(distinct pm.object_id) from private.post_media pm where pm.post_id=post.id and pm.purpose<>'video')>photo_limit
      or (select count(distinct pm.object_id) from private.post_media pm where pm.post_id=post.id and pm.purpose='video')>video_limit then
      raise exception 'funded media allowance changed since submission' using errcode='PT409';
    end if;
    update private.posts set status = 'live', published_at = statement_timestamp(), visible_until = funded_until,
      revision = revision + 1 where id = post.id;
    perform internal.write_post_projection(post.id);
    if post.kind='event' and (funded_until<=clock_timestamp() or not exists(
      select 1 from private.current_account_access u where u.id=post.owner_id)) then
      raise exception 'event window or owner is no longer eligible' using errcode='PT409';
    end if;

  end if;
  if p_decision='approve' then
    perform internal.assert_post_contacts_ready(coalesce(original_id,post.id),true);
    perform internal.assert_posting_verification_ready(coalesce(original_id,post.id),true);
  end if;
  perform internal.staff_actor('post:moderate'); -- authority after claim-row and media waits
  insert into private.moderation_log (post_id, edit_id, staff_id, decision, post_revision, reason, price_only, self_approved)
  values (coalesce(original_id, post.id), case when original_id is not null then post.id end, actor, p_decision,
    p_expected_revision, nullif(btrim(coalesce(p_reason, '')), ''), coalesce((merged->>'price_only')::boolean, false),
    v_self);
  if original_id is not null then
    return jsonb_build_object('id', post.id, 'edit_of', original_id,
      'status', case when p_decision = 'approve' then 'merged' else 'rejected' end, 'post_revision', rev,
      'price_only', coalesce((merged->>'price_only')::boolean, false));
  end if;
  return jsonb_build_object('id', post.id, 'status', case when p_decision = 'approve' then 'live' else 'rejected' end,
    'visible_until', funded_until);
end;
$function$;
alter function internal.moderate_post(uuid,integer,text,text,text,uuid) owner to postgres;
revoke all on function internal.moderate_post(uuid,integer,text,text,text,uuid) from public;
grant execute on function internal.moderate_post(uuid,integer,text,text,text,uuid) to authenticated;

-- ===========================================================================
-- Taken-down videos: private while a content hold is active
-- ===========================================================================
-- Like YouTube or Facebook, a video whose post staff took down is no longer
-- reachable at its public address, but kept for the appeal, and public again
-- when the hold is released (appeal upheld or staff release). The video copies
-- job moves the files every 5 minutes: api.claim_withheld_video_moves names
-- the videos to move, the website copies each file to the other bucket at the
-- same key, deletes it from the first and purges the edge cache, then
-- api.record_withheld_video_move records where the files are now.
-- A move holds the video's copy claim (copy_token, 10 minutes), so a move and
-- a copy of the same video never overlap: claims skip a video under a live
-- claim and copy no withheld video.
-- Photos are not moved (out of scope here).

-- The withheld videos (for the moves and the owner's and staff reads).
create index if not exists media_objects_withheld_idx on private.media_objects (id)
  where withheld_at is not null;

-- Whether a video should be private: a post that uses it (or the post an edit
-- of it belongs to) is under an active content hold, or an active hold kept it
-- (private.frontend_content_hold_media, also after its post was deleted), and
-- no publicly eligible post uses it.
create or replace function internal.video_withheld_wanted(p_object_id uuid)
returns boolean language sql stable set search_path = pg_catalog as $$
  select (exists (select 1 from private.frontend_content_hold_media hm
        join private.frontend_content_holds h on h.id = hm.hold_id
        where hm.object_id = p_object_id and h.released_at is null)
      or exists (select 1 from private.post_media pm
        join private.posts p on p.id = pm.post_id
        join private.frontend_content_holds h on h.post_id = coalesce(p.edit_of, p.id)
        where pm.object_id = p_object_id and h.released_at is null))
    and not exists (select 1 from private.post_media pm
        join private.public_eligible_posts e on e.id = pm.post_id
        where pm.object_id = p_object_id)
$$;
revoke all on function internal.video_withheld_wanted(uuid) from public,anon,authenticated,service_role;

-- Service role: claim up to p_limit videos to move: 'withhold' (public, but
-- should be private) or 'restore' (withheld, but should be public). Each with
-- 'light' (it has a light copy) and 'held' (its original is kept private until
-- converted: its own key is never moved, nothing of it is public). A video
-- under a live copy claim waits. The claim lasts 10 minutes; recording the
-- move ends it.
create or replace function internal.claim_withheld_video_moves(p_limit integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid;
begin
  if p_limit is null or p_limit not between 1 and 4 then
    raise exception 'limit 1 to 4' using errcode = '22023';
  end if;
  for obj in
    select m.* from private.media_objects m
    where m.kind = 'video' and m.state = 'ready'
      and not (m.copy_token is not null and m.copy_lease_until > statement_timestamp())
      and (m.withheld_at is not null or m.id in (
        select hm.object_id from private.frontend_content_hold_media hm
          join private.frontend_content_holds h on h.id = hm.hold_id
          where h.released_at is null
        union all
        select pm.object_id from private.frontend_content_holds h
          join private.posts p on p.id = h.post_id or p.edit_of = h.post_id
          join private.post_media pm on pm.post_id = p.id
          where h.released_at is null))
      and (m.withheld_at is null) = internal.video_withheld_wanted(m.id)
    order by m.created_at limit p_limit
    for update of m skip locked
  loop
    token := pg_catalog.gen_random_uuid();
    update private.media_objects set copy_token = token,
        copy_lease_until = statement_timestamp() + interval '10 minutes'
      where id = obj.id;
    rows := rows || jsonb_build_array(jsonb_build_object('object_id', obj.id,
      'object_key', obj.object_key, 'claim_token', token,
      'move', case when obj.withheld_at is null then 'withhold' else 'restore' end,
      'light', obj.light_key is not null, 'held', internal.video_is_held(obj)));
  end loop;
  return rows;
end;
$$;
revoke all on function internal.claim_withheld_video_moves(integer) from public,anon,authenticated,service_role;
grant execute on function internal.claim_withheld_video_moves(integer) to service_role;

-- Service role: end a move claim. p_moved true records the files moved
-- ('withheld' or 'restored', whatever the hold says by now: the next run moves
-- them again if it changed); false (the move failed) only ends the claim. The
-- claim's wait is cleared too, so a video waiting after a failed copy try may
-- be tried again a little sooner.
create or replace function internal.record_withheld_video_move(p_object_id uuid,
  p_claim_token uuid, p_moved boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare obj private.media_objects;
begin
  if p_object_id is null or p_claim_token is null or p_moved is null then
    raise exception 'move result required' using errcode = '22023';
  end if;
  select m.* into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or obj.kind <> 'video' or obj.copy_token is distinct from p_claim_token then
    raise exception 'move claim not found' using errcode = 'PT409';
  end if;
  update private.media_objects set copy_token = null, copy_lease_until = null,
      withheld_at = case when not p_moved then withheld_at
        when withheld_at is null then statement_timestamp() end
    where id = obj.id;
  return jsonb_build_object('status', case when not p_moved then 'released'
    when obj.withheld_at is null then 'withheld' else 'restored' end);
end;
$$;
revoke all on function internal.record_withheld_video_move(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function internal.record_withheld_video_move(uuid,uuid,boolean) to service_role;

-- Signed in: the withheld videos of up to 50 posts, on the caller's own posts,
-- or on any post for staff who can view the review queues (as
-- api.held_videos), so they can play them from the private bucket for the
-- appeal. A separate read because the live website parses api.held_videos
-- strictly (its rows and states cannot grow).
create or replace function internal.withheld_videos(p_posts uuid[])
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare actor uuid := auth.uid(); staff boolean := false;
begin
  if actor is null then
    raise exception 'sign-in required' using errcode = '42501';
  end if;
  if p_posts is null or cardinality(p_posts) > 50 then
    raise exception 'up to 50 posts' using errcode = '22023';
  end if;
  begin
    perform internal.staff_actor('queue:view');
    staff := true;
  exception when insufficient_privilege then
    staff := false;
  end;
  return coalesce((select jsonb_agg(jsonb_build_object('post_id', pm.post_id, 'object_key', m.object_key)
      order by pm.post_id, pm.position)
    from private.post_media pm
    join private.posts p on p.id = pm.post_id
    join private.media_objects m on m.id = pm.object_id
    where pm.post_id = any (p_posts) and (staff or p.owner_id = actor)
      and m.kind = 'video' and m.state = 'ready' and m.withheld_at is not null), '[]'::jsonb);
end;
$$;
revoke all on function internal.withheld_videos(uuid[]) from public,anon,authenticated,service_role;
grant execute on function internal.withheld_videos(uuid[]) to authenticated;

create or replace function api.claim_withheld_video_moves(p_limit integer)
returns jsonb language sql set search_path = pg_catalog as $$
  select internal.claim_withheld_video_moves(p_limit)
$$;
revoke all on function api.claim_withheld_video_moves(integer) from public,anon,authenticated,service_role;
grant execute on function api.claim_withheld_video_moves(integer) to service_role;

create or replace function api.record_withheld_video_move(p_object_id uuid, p_claim_token uuid,
  p_moved boolean)
returns jsonb language sql set search_path = pg_catalog as $$
  select internal.record_withheld_video_move(p_object_id, p_claim_token, p_moved)
$$;
revoke all on function api.record_withheld_video_move(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function api.record_withheld_video_move(uuid,uuid,boolean) to service_role;

create or replace function api.withheld_videos(p_posts uuid[])
returns jsonb language sql set search_path = pg_catalog as $$
  select internal.withheld_videos(p_posts)
$$;
revoke all on function api.withheld_videos(uuid[]) from public,anon,authenticated,service_role;
grant execute on function api.withheld_videos(uuid[]) to authenticated;

-- A copy claim is live only while its video is not withheld (defensive: a
-- withheld video is never claimed).
create or replace function internal.video_copy_claim(p_object_id uuid, p_claim_token uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select jsonb_build_object('object_key', m.object_key, 'duration_ms', m.duration_ms)
  from private.media_objects m
  where m.id = p_object_id and m.kind = 'video' and m.state = 'ready' and m.withheld_at is null
    and m.copy_token = p_claim_token and m.copy_lease_until > statement_timestamp()
$$;
revoke all on function internal.video_copy_claim(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function internal.video_copy_claim(uuid,uuid) to service_role;

-- The copies health count leaves withheld videos out (they wait for their
-- post's appeal, not for the job).
create or replace function internal.video_copies_health()
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select jsonb_build_object(
    'waiting', count(*) filter (where m.copy_attempt < 3
      and m.created_at < statement_timestamp() - interval '1 hour'),
    'gave_up', count(*) filter (where m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()))
  from private.media_objects m
  where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.withheld_at is null
    and exists (select 1 from private.post_media pm where pm.object_id = m.id)
$$;
revoke all on function internal.video_copies_health() from public,anon,authenticated,service_role;
grant execute on function internal.video_copies_health() to service_role;

commit;
