-- A deleted post's photos and videos go at the next media clean-up, and the
-- posting form's video report is stored with the upload facts (video plan;
-- launch checklist item 86, findings 241 and 273).
--
-- From this update:
-- - internal.delete_post (the owner's Delete) marks the deleted post's photos
--   and videos, and its edit copy's, for clean-up (cleanup_required, no
--   lease) when nothing else uses them: no other post, staff hold, profile or
--   organisation (internal.media_object_in_use, the clean-up's own test, run
--   after the files are locked, so a link committed meanwhile counts). The
--   media clean-up (every 5 minutes) then deletes them from storage and purges
--   the edge cache by prefix, instead of waiting a day after the unlink. An
--   identical repost cannot reuse a marked file (reserve_frontend_media_upload
--   reuses only intent or ready ones), so it gets new ids and a live repost
--   is never deleted or purged. Edits, the post lifecycle and account erasure
--   keep the day's wait (an edit moves its files between rows).
-- - internal.complete_frontend_video_upload accepts two more facts the
--   posting form reports: encoder ('webcodecs', the phone's own encoder, or
--   'ffmpeg') and original_bytes (the picked file's size, 1 to 300 MB). Both
--   are measurements; nothing is decided from them. Other rules unchanged.
--
-- Two replaced function bodies; no new command, argument, result, table,
-- column or grant.
-- ORDER: apply first, then merge. The live website sends neither new fact and
-- deletes posts as before; the new website sends them, which only the new body
-- accepts.
-- It refuses with 55000 unless both functions have their reviewed bodies, or
-- the update is already fully in place.
-- Read-only preflight: ../preflight/20261130190500_deleted_post_media_and_video_report.check.sql.
-- Rollback: ../rollback/20261130190500_deleted_post_media_and_video_report.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body record; reviewed integer:=0; applied integer:=0;
begin
  for body in select * from (values
      ('internal.delete_post(uuid,integer)', '009322bbbd81a75ceaa3ec8fe3f4fef3', '547ede863e26cf603feb75e079554203'),
      ('internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb)', '253bc5ca5f4c9f8d85484e9a8bdfb7b7', 'd8c83c6aeda8ea7a27d1efba2ddb6d81')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'deleted post media precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 2) then
    raise exception 'deleted post media precondition: % of 2 functions are in place', applied using errcode='55000';
  end if;
end$$;

create or replace function internal.delete_post(p_post_id uuid, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare actor uuid := internal.price_draft_actor(); post private.posts; media uuid[];
begin
  perform internal.assert_post_revision(p_expected_revision);
  -- Match hold placement/closure ordering: account subject before post rows.
  perform internal.lock_evidence_subject(actor);
  select * into post from private.posts p where p.id = p_post_id and p.owner_id = actor for update;
  if not found or post.edit_of is not null then raise exception 'post not found' using errcode = '22023'; end if;
  if post.revision <> p_expected_revision then raise exception 'post changed' using errcode = 'PT409'; end if;
  if exists (select 1 from private.legal_holds h where h.subject_id = actor and h.released_at is null) then
    raise exception 'posts cannot be deleted during a legal hold' using errcode = 'PT409';
  end if;
  if exists (select 1 from private.frontend_content_holds h where h.post_id = post.id and h.released_at is null) then
    raise exception 'staff visibility hold requires independent release' using errcode = 'PT423', detail = 'staff_visibility_hold';
  end if;
  -- A post with an open report from the public waits until staff have looked
  -- at it: for at least 7 days after the report, and for as long as the
  -- scheduled clean-up waits (internal.post_report_deferred). A staff duplicate
  -- flag does not stop it. The owner can still hide it.
  if exists (select 1 from private.reports r where r.post_id = post.id and r.status = 'open' and r.report_origin = 'public'
      and (internal.post_report_deferred(post) or r.created_at > clock_timestamp() - interval '7 days')) then
    raise exception 'a reported post cannot be deleted until staff have looked at the report'
      using errcode = 'PT409', detail = 'post_report_open';
  end if;
  -- Owner decision DEC-32 (an owner answer on keeping it is pending; removing
  -- this one statement stops owner deletions returning places): deleting
  -- one's own free event before it ends returns its place in the rolling
  -- submission limit. An event that has ended keeps its place.
  update private.event_submissions set released_at = statement_timestamp(), release_reason = 'owner_deleted'
    where post_id = post.id and owner_id = actor and released_at is null
      and exists (select 1 from private.event_details e where e.post_id = post.id and e.ends_at > statement_timestamp());
  -- The post's photos and videos, and its edit copy's, before the links go.
  select array_agg(distinct l.object_id) into media from (
    select pm.object_id from private.post_media pm join private.posts p on p.id = pm.post_id
      where p.id = post.id or p.edit_of = post.id
    union all
    select pp.object_id from private.post_presentation_media pp join private.posts p on p.id = pp.post_id
      where p.id = post.id or p.edit_of = post.id) l;
  delete from private.posts where id = post.id; -- with its edit copy, links and queue claim
  -- Files nothing else uses go at the next media clean-up (every 5 minutes),
  -- which deletes them from storage and then purges the edge cache; not a day
  -- after the unlink. A marked file is never reused by an identical repost.
  -- Lock the files first: a link another post commits while this waits is
  -- then seen by the separate statement below, as in the clean-up's claim.
  perform 1 from private.media_objects m where m.id = any(media) and m.state = 'ready'
    order by m.id for update;
  update private.media_objects m set state = 'cleanup_required', cleanup_lease_until = null
    where m.id = any(media) and m.state = 'ready' and not internal.media_object_in_use(m.id);
  perform internal.price_draft_actor(); -- final live owner/session check after all waits
  return jsonb_build_object('id', post.id, 'status', 'deleted');
end;
$$;
revoke all on function internal.delete_post(uuid,integer) from public,anon,service_role;
grant execute on function internal.delete_post(uuid,integer) to authenticated;

-- Server: complete a content-bound video upload and store its length and
-- facts, read from the file by the upload server, with the posting form's
-- report (source, encoder, original size). Whole seconds decide the length:
-- up to 120 999 ms.
create or replace function internal.complete_frontend_video_upload(p_object_id uuid,p_size integer,p_sha256 text,
  p_mime text,p_duration_ms integer,p_facts jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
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
end$$;
revoke all on function internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb) to service_role;

commit;
