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
--   separate '.hd.mp4' file). Until then they play as before.
-- - internal.finalize_media: a video may also be stored as video/quicktime
--   (a MOV the phone could not convert). The website keeps such a file
--   private and the video copies job converts it to MP4 at the video's
--   address.
--
-- Two replaced bodies and two new commands; no removed command, argument or
-- result field, and no read changes shape.
-- ORDER: apply first, then deploy. The live website never sends
-- video/quicktime, never calls the new commands, and reads the same answers
-- from record_video_copies.
-- It refuses with 55000 unless the two replaced functions have their reviewed
-- bodies, or the update is already fully in place.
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
      ('internal.finalize_media(uuid,integer,text,text,integer,integer)', '533419a72ea0057c668ac6aff819f2cd', '437986d8daff609f68bb2cfcadd76789')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'video copy retries precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 2) then
    raise exception 'video copy retries precondition: % of 2 functions are in place', applied using errcode='55000';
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
-- the converted file replaces the original at the video's own address).
-- Videos with a live claim are left alone.
create or replace function internal.requeue_video_copies()
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare gave_up integer; converted integer;
begin
  update private.media_objects m set copy_attempt = 0, copy_token = null, copy_lease_until = null
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics gave_up = row_count;
  update private.media_objects m set copied_at = null, light_key = null, converted_key = null,
      copy_attempt = 0, copy_token = null, copy_lease_until = null
    where m.kind = 'video' and m.state = 'ready' and m.converted_key is not null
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

commit;
