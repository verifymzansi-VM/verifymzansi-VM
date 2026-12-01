-- Reviewed rollback for updates/20261201160000_video_copy_retries.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the bodies of
-- internal.record_video_copies, internal.finalize_media, internal.moderate_post
-- and internal.complete_frontend_video_upload byte for byte (same signatures, grants and owners)
-- and drops api/internal.video_copies_health, api/internal.requeue_video_copies
-- and api/internal.held_videos. Failed copies are then tried again at once, no
-- new video can be stored as video/quicktime, and a post may be approved while
-- its video waits for the conversion.
-- Revert the website (its pull request) first: it calls the two dropped
-- commands and stores MOV files, so it must be gone before they are.
-- It refuses (55000) unless the four functions have this update's bodies (a
-- later update changed one: undo that update first).
begin;
set local lock_timeout='5s';

do $$
declare shape text;
begin
  for shape in
    select v.sig||' '||coalesce((select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(v.sig)),'absent')
    from (values ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)'),
      ('internal.finalize_media(uuid,integer,text,text,integer,integer)'),
      ('internal.moderate_post(uuid,integer,text,text,text,uuid)'),
      ('internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb)')) v(sig)
  loop
    if shape not in (
        'internal.record_video_copies(uuid,uuid,boolean,boolean,text) fa2c436b4a1d5dcc10da8d9e1901fa56',
        'internal.finalize_media(uuid,integer,text,text,integer,integer) 437986d8daff609f68bb2cfcadd76789',
        'internal.moderate_post(uuid,integer,text,text,text,uuid) 2a3cee5f6c04d1e6f4e27bfdb0274d74',
        'internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb) 65ecf56e24623d3fe118ce3468101d75') then
      raise exception 'rollback precondition: % is not this update''s body', shape using errcode='55000';
    end if;
  end loop;
end$$;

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
  update private.media_objects set copy_token = null, copy_lease_until = null,
      copy_attempt = case when p_outcome = 'busy' then greatest(copy_attempt - 1, 0) else copy_attempt end
    where id = obj.id;
  return jsonb_build_object('object_key', obj.object_key, 'status',
    case when p_outcome = 'busy' then 'released' when obj.copy_attempt >= 3 then 'gave_up' else 'failed' end);
end;
$$;
revoke all on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) from public,anon,authenticated,service_role;
grant execute on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) to service_role;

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
      or (obj.kind = 'video' and p_mime in ('video/mp4', 'video/webm')));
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
        or (f.key='faststart' and jsonb_typeof(f.value)='boolean')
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

drop function api.held_videos(uuid[]);
drop function internal.held_videos(uuid[]);
drop function api.requeue_video_copies();
drop function api.video_copies_health();
drop function internal.requeue_video_copies();
drop function internal.video_copies_health();

commit;
