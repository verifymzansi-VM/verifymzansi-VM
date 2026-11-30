-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.delete_post(p_post_id uuid, p_expected_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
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
$function$;
alter function internal.delete_post(uuid,integer) owner to postgres;
revoke all on function internal.delete_post(uuid,integer) from public;
grant execute on function internal.delete_post(uuid,integer) to authenticated;
