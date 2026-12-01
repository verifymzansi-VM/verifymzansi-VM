-- Video copies, review fixes (video plan, phase 3 follow-up).
--
-- From this update:
-- - api.record_video_copies: a failed attempt no longer frees the video at
--   once. The next try waits 30 minutes after the first failure and 2 hours
--   after the second (copy_lease_until), so three tries no longer burn in a
--   quarter of an hour. A run that died without ending its claim already
--   counts as an attempt (the claim counts it) and is tried again when its
--   30-minute claim runs out. 'busy' still gives the attempt back at once.
-- - api.video_copies_health (service role): how many posted videos still have
--   no copies an hour after upload, and how many gave up after their last
--   try (including a last run that died without ending its claim). The video
--   copies job logs an alert when either is above zero.
-- - api.requeue_video_copies (service role; the owner runs
--   `select api.requeue_video_copies();` in the SQL editor): gives every
--   posted video that gave up three fresh tries, and sends the videos
--   converted before this update through the job again, so their original
--   upload is replaced by the converted file (the website no longer keeps a
--   separate '.hd.mp4' file). Their recorded copies stay until the new run
--   records its own, so they play as before meanwhile. It changes no post:
--   a video only becomes public through an approved post.
-- - internal.complete_frontend_video_upload: the upload facts may say
--   'held': true (the website kept the file in the private bucket until the
--   server converts it). A held video is one with that fact and no recorded
--   copies yet; every other video is public as before.
-- - internal.moderate_post: a post (or edit) is not approved while one of its
--   videos is held (PT409, video_processing).
-- - api.held_videos (signed in): for up to 50 posts, the videos still waiting
--   for the server's conversion ('processing') or that gave up ('failed'),
--   only on the caller's own posts or for staff who can moderate posts. The
--   website shows those states and plays such a video through a signed-in,
--   uncached route from the private bucket.
-- - internal.finalize_media: a video may also be stored as video/quicktime
--   (a MOV the phone could not convert). The website keeps such a file
--   private and the video copies job converts it to MP4 at the video's
--   address.
--
-- Four replaced bodies and three new commands; no removed command, argument
-- or result field, and no read changes shape.
-- ORDER: apply first, then deploy. The live website never sends
-- video/quicktime, never calls the new commands, and reads the same answers
-- from record_video_copies; it never sends the held fact, so its approvals are
-- not affected.
-- It refuses with 55000 unless the four replaced functions have their
-- reviewed bodies, or the update is already fully in place.
-- Read-only preflight: ../preflight/20261201160000_video_copy_retries.check.sql.
-- Rollback: ../rollback/20261201160000_video_copy_retries.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body record; reviewed integer:=0; applied integer:=0;
begin
  for body in select * from (values
      ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)', 'c5fd63cc84ece2387f825562b0c870a0', 'fa2c436b4a1d5dcc10da8d9e1901fa56'),
      ('internal.finalize_media(uuid,integer,text,text,integer,integer)', '533419a72ea0057c668ac6aff819f2cd', '437986d8daff609f68bb2cfcadd76789'),
      ('internal.moderate_post(uuid,integer,text,text,text,uuid)', '10379c34d9570cdd28e07eed9d099ff9', '2a3cee5f6c04d1e6f4e27bfdb0274d74'),
      ('internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb)', 'd8c83c6aeda8ea7a27d1efba2ddb6d81', '65ecf56e24623d3fe118ce3468101d75')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'video copy retries precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 4) then
    raise exception 'video copy retries precondition: % of 4 functions are in place', applied using errcode='55000';
  end if;
end$$;

-- Service role: end a claim. 'done' records the copies stored (keys made here
-- from the video's own key); 'busy' frees the video and gives the attempt
-- back; 'failed' frees it for a later run (not before 30 minutes after the
-- first failure, 2 hours after the second), or answers 'gave_up' after the
-- third attempt (no wait then). A video removed meanwhile answers 'removed': the caller
-- deletes the copies under the key answered here.
create or replace function internal.record_video_copies(p_object_id uuid, p_claim_token uuid,
  p_light boolean, p_converted boolean, p_outcome text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare obj private.media_objects;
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
  update private.media_objects set copy_token = null,
      copy_lease_until = case when p_outcome = 'busy' or copy_attempt >= 3 then null
        else statement_timestamp() + case when copy_attempt >= 2 then interval '2 hours'
          else interval '30 minutes' end end,
      copy_attempt = case when p_outcome = 'busy' then greatest(copy_attempt - 1, 0) else copy_attempt end
    where id = obj.id;
  return jsonb_build_object('object_key', obj.object_key, 'status',
    case when p_outcome = 'busy' then 'released' when obj.copy_attempt >= 3 then 'gave_up' else 'failed' end);
end;
$$;
revoke all on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) from public,anon,authenticated,service_role;
grant execute on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) to service_role;

-- Service role: posted videos still without copies an hour after upload
-- (with tries left), and those that gave up (no tries left, no live claim).
create or replace function internal.video_copies_health()
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select jsonb_build_object(
    'waiting', count(*) filter (where m.copy_attempt < 3
      and m.created_at < statement_timestamp() - interval '1 hour'),
    'gave_up', count(*) filter (where m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()))
  from private.media_objects m
  where m.kind = 'video' and m.state = 'ready' and m.copied_at is null
    and exists (select 1 from private.post_media pm where pm.object_id = m.id)
$$;
revoke all on function internal.video_copies_health() from public,anon,authenticated,service_role;
grant execute on function internal.video_copies_health() to service_role;

-- Service role (the owner, in the SQL editor): three fresh tries for every
-- ready video that gave up, and a new run for every video converted to a
-- separate '.hd.mp4' file before this update (its copies are made again and
-- the converted file replaces the original at the video's own address; its
-- recorded copies stay until the new run records its own). Videos with a
-- live claim are left alone. No post changes: nothing becomes public here.
create or replace function internal.requeue_video_copies()
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare gave_up integer; converted integer;
begin
  update private.media_objects m set copy_attempt = 0, copy_token = null, copy_lease_until = null
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics gave_up = row_count;
  update private.media_objects m set copied_at = null,
      copy_attempt = 0, copy_token = null, copy_lease_until = null
    where m.kind = 'video' and m.state = 'ready' and m.converted_key is not null
      and m.copied_at is not null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics converted = row_count;
  return jsonb_build_object('gave_up', gave_up, 'converted_before', converted);
end;
$$;
revoke all on function internal.requeue_video_copies() from public,anon,authenticated,service_role;
grant execute on function internal.requeue_video_copies() to service_role;

create or replace function api.video_copies_health()
returns jsonb language sql stable set search_path = pg_catalog as $$
  select internal.video_copies_health()
$$;
revoke all on function api.video_copies_health() from public,anon,authenticated,service_role;
grant execute on function api.video_copies_health() to service_role;

create or replace function api.requeue_video_copies()
returns jsonb language sql set search_path = pg_catalog as $$
  select internal.requeue_video_copies()
$$;
revoke all on function api.requeue_video_copies() from public,anon,authenticated,service_role;
grant execute on function api.requeue_video_copies() to service_role;

-- A video may also be stored as video/quicktime (held private by the website
-- until the video copies job converts it).
CREATE OR REPLACE FUNCTION internal.finalize_media(p_object_id uuid, p_size integer, p_sha256 text, p_mime text, p_width integer, p_height integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare obj private.media_objects; ok boolean;
begin
  select * into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or obj.state <> 'intent' then raise exception 'upload not pending' using errcode = '22023'; end if;
  ok := p_size between 1 and obj.declared_bytes and p_sha256 ~ '^[a-f0-9]{64}$'
    and ((obj.kind = 'image' and p_mime in ('image/jpeg', 'image/png', 'image/webp', 'image/avif')
          and p_width between 1 and 20000 and p_height between 1 and 20000)
      or (obj.kind = 'video' and p_mime in ('video/mp4', 'video/webm', 'video/quicktime')));
  if ok then
    update private.media_objects set state = 'ready', size_bytes = p_size, sha256 = p_sha256, mime = p_mime,
      width = p_width, height = p_height where id = obj.id;
  else
    update private.media_objects set state = 'rejected',
      size_bytes = case when p_size > 0 then p_size else null end where id = obj.id;
  end if;
  return jsonb_build_object('object_id', obj.id, 'state', case when ok then 'ready' else 'rejected' end);
end;
$function$;
alter function internal.finalize_media(uuid,integer,text,text,integer,integer) owner to postgres;
revoke all on function internal.finalize_media(uuid,integer,text,text,integer,integer) from public;
grant execute on function internal.finalize_media(uuid,integer,text,text,integer,integer) to service_role;

-- Signed in: the videos of up to 50 posts that still wait for the server's
-- conversion ('processing') or gave up ('failed'), on the caller's own posts,
-- or on any post for staff who can moderate posts. Each with its key, so the
-- website can play it from the private bucket to those people only.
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
    perform internal.staff_actor('post:moderate');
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
      and m.kind = 'video' and m.state = 'ready' and m.copied_at is null
      and m.video_facts @> '{"held": true}'::jsonb), '[]'::jsonb);
end;
$$;
revoke all on function internal.held_videos(uuid[]) from public,anon,authenticated,service_role;
grant execute on function internal.held_videos(uuid[]) to authenticated;

create or replace function api.held_videos(p_posts uuid[])
returns jsonb language sql set search_path = pg_catalog as $$
  select internal.held_videos(p_posts)
$$;
revoke all on function api.held_videos(uuid[]) from public,anon,authenticated,service_role;
grant execute on function api.held_videos(uuid[]) to authenticated;

-- No approval while a video waits for the server's conversion.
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
        where pm.post_id = post.id and m.kind = 'video' and m.copied_at is null
          and m.video_facts @> '{"held": true}'::jsonb) then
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

-- Upload facts may also say 'held' (kept private until the server converts it).
CREATE OR REPLACE FUNCTION internal.complete_frontend_video_upload(p_object_id uuid, p_size integer, p_sha256 text, p_mime text, p_duration_ms integer, p_facts jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare object private.media_objects;result jsonb;
begin
  if p_duration_ms is null or p_duration_ms not between 1 and 120999 then
    raise exception 'video length outside the limit' using errcode='22023',detail='video_length_invalid';end if;
  if p_facts is not null and (jsonb_typeof(p_facts)<>'object' or pg_column_size(p_facts)>512
      or exists(select 1 from jsonb_each(p_facts) f where not (
        (f.key in ('codec','audio') and jsonb_typeof(f.value)='string' and length(f.value#>>'{}') between 1 and 8)
        or (f.key in ('profile','level','width','height') and case when jsonb_typeof(f.value)='number'
          then f.value::numeric between 0 and 20000 and f.value::numeric%1=0 else false end)
        or (f.key='fps' and case when jsonb_typeof(f.value)='number'
          then f.value::numeric between 0 and 1000 else false end)
        or (f.key in ('faststart','held') and jsonb_typeof(f.value)='boolean')
        or (f.key='problem' and (jsonb_typeof(f.value)='null'
          or (jsonb_typeof(f.value)='string' and length(f.value#>>'{}') between 1 and 20)))
        or (f.key='source' and jsonb_typeof(f.value)='string' and f.value#>>'{}' in ('kept','remuxed','converted'))
        or (f.key='encoder' and jsonb_typeof(f.value)='string' and f.value#>>'{}' in ('webcodecs','ffmpeg'))
        or (f.key='original_bytes' and case when jsonb_typeof(f.value)='number'
          then f.value::numeric between 1 and 314572800 and f.value::numeric%1=0 else false end)))) then
    raise exception 'video facts invalid' using errcode='22023',detail='video_facts_invalid';end if;
  select m.* into object from private.media_objects m where m.id=p_object_id for update;
  if not found or object.kind<>'video' then
    raise exception 'video upload required' using errcode='22023';end if;
  if object.duration_ms is not null and object.duration_ms<>p_duration_ms then
    raise exception 'upload completion changed' using errcode='PT409';end if;
  -- Owner, receipt, digest and replay checks are the media completion's own.
  result:=internal.complete_frontend_media_upload(p_object_id,p_size,p_sha256,p_mime,null,null);
  if result->>'state'='ready' then
    -- The first facts stay: a replay may add them, never change them.
    update private.media_objects set duration_ms=coalesce(duration_ms,p_duration_ms),
        video_facts=coalesce(video_facts,p_facts)
      where id=object.id and (duration_ms is null or (video_facts is null and p_facts is not null));
  end if;
  return result;
end$function$;
alter function internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb) owner to postgres;
revoke all on function internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb) from public;
grant execute on function internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb) to service_role;

commit;
