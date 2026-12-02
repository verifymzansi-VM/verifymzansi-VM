-- Reviewed rollback for updates/20261202091521_video_copies_simplify.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the bodies of
-- internal.claim_video_copy_jobs, internal.record_video_copies,
-- internal.held_videos, internal.moderate_post, internal.video_copy_claim,
-- internal.video_copies_health and internal.requeue_video_copies byte for
-- byte (same signatures, grants and owners), and drops internal.video_is_held,
-- the withheld-video commands (api.claim_withheld_video_moves,
-- api.record_withheld_video_move, api.withheld_videos and their internal
-- functions), the index media_objects_copy_claim_idx and the columns
-- media_objects.copy_given_back, media_objects.withheld_at and
-- media_objects.withheld_move_until.
-- It refuses (55000) while a video is withheld or a move is not recorded: its
-- files are, or may be, in the private bucket. Release its post's hold, or
-- wait for the copies job to move it back once that happens (the preflight
-- counts both), before rolling back.
-- Claims then no longer wait for a live claim, 'busy' always gives the attempt
-- back, and staff need post:moderate to see held videos.
-- Revert the website (its pull request) first: its Worker relies on the
-- claim being the only lock.
-- It refuses (55000) unless the seven functions have this update's bodies (a
-- later update changed one: undo that update first).
begin;
set local lock_timeout='5s';

do $$
declare shape text;
begin
  for shape in
    select v.sig||' '||coalesce((select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(v.sig)),'absent')
    from (values ('internal.claim_video_copy_jobs(integer)'),
      ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)'),
      ('internal.held_videos(uuid[])'),
      ('internal.moderate_post(uuid,integer,text,text,text,uuid)'),
      ('internal.video_copy_claim(uuid,uuid)'),
      ('internal.video_copies_health()'),
      ('internal.requeue_video_copies()')) v(sig)
  loop
    if shape not in (
        'internal.claim_video_copy_jobs(integer) 1af9ab3c4d7b1b67405373d9a9ad5804',
        'internal.record_video_copies(uuid,uuid,boolean,boolean,text) a4c2edfb32fb5a44157add899a271503',
        'internal.held_videos(uuid[]) 30d84f91ff59083c14f518d4253a32a1',
        'internal.moderate_post(uuid,integer,text,text,text,uuid) 72506176f365cb9f4e120332941d14de',
        'internal.video_copy_claim(uuid,uuid) 04a5b1e87995f03b9f1adde33d4b8546',
        'internal.video_copies_health() ba875bdfcffae8bf4863ab2af48a1bd0',
        'internal.requeue_video_copies() 62c628244ce29562d37969fe18026185') then
      raise exception 'rollback precondition: % is not this update''s body', shape using errcode='55000';
    end if;
  end loop;
  if exists (select 1 from private.media_objects m
      where m.withheld_at is not null or m.withheld_move_until is not null) then
    raise exception 'rollback precondition: a video is withheld or its move is not recorded (its files are private)' using errcode='55000';
  end if;
end$$;

create or replace function internal.claim_video_copy_jobs(p_limit integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid;
begin
  if p_limit is null or p_limit not between 1 and 4 then
    raise exception 'limit 1 to 4' using errcode = '22023';
  end if;
  for obj in
    select m.* from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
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

create or replace function internal.video_copy_claim(p_object_id uuid, p_claim_token uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select jsonb_build_object('object_key', m.object_key, 'duration_ms', m.duration_ms)
  from private.media_objects m
  where m.id = p_object_id and m.kind = 'video' and m.state = 'ready'
    and m.copy_token = p_claim_token and m.copy_lease_until > statement_timestamp()
$$;
revoke all on function internal.video_copy_claim(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function internal.video_copy_claim(uuid,uuid) to service_role;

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

drop function api.withheld_videos(uuid[]);
drop function api.record_withheld_video_move(uuid,text,boolean);
drop function api.claim_withheld_video_moves(integer);
drop function internal.withheld_videos(uuid[]);
drop function internal.record_withheld_video_move(uuid,text,boolean);
drop function internal.claim_withheld_video_moves(integer);
drop function internal.video_is_held(private.media_objects);
drop index private.media_objects_copy_claim_idx;
alter table private.media_objects drop column copy_given_back;
alter table private.media_objects drop column withheld_at;
alter table private.media_objects drop column withheld_move_until;

commit;
