-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.take_down_frontend_post(p_post uuid, p_expected_revision integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('content:hide'); subject uuid; post private.posts;
  take_down_reason text; hold uuid := gen_random_uuid(); prior uuid;
begin
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'represented post revision required' using errcode='22023'; end if;
  take_down_reason := internal.validate_attribute_value('{"type":"string","minLength":10,"maxLength":500}'::jsonb, to_jsonb(p_reason)) #>> '{}';
  if take_down_reason is null or take_down_reason ~ U&'[\0001-\0008\000B-\000C\000E-\001F\007F\202A-\202E\2066-\2069\FEFF]' then
    raise exception 'valid take-down reason required' using errcode='22023'; end if;
  select p.owner_id into subject from private.posts p where p.id = p_post and p.edit_of is null;
  if not found then raise exception 'post unavailable' using errcode='PT409'; end if;
  perform internal.lock_verification_subject(subject);
  select * into post from private.posts p where p.id = p_post for update;
  actor := internal.staff_actor('content:hide'); -- authority after any lock wait
  if post.id is null or post.owner_id is distinct from subject then
    raise exception 'post unavailable' using errcode='PT409'; end if;
  -- As with a reported post: never the staff member's own post, nor one they
  -- reported themselves (another reviewer decides that report).
  if actor = subject or exists(select 1 from private.reports r where r.post_id = p_post and r.status = 'open'
      and actor in (r.reporter_id, r.duplicate_created_by)) then
    raise exception 'independent reviewer required' using errcode='42501', detail='independent_reviewer_required'; end if;
  -- The same request sent twice answers with the hold it made.
  select h.id into prior from private.frontend_content_holds h where h.post_id = p_post and h.actor_id = actor
    and h.released_at is null and h.reason = take_down_reason and post.revision = p_expected_revision + 1 limit 1;
  if found then return jsonb_build_object('post_id', p_post, 'hold_id', prior, 'status', 'taken_down', 'reused', true); end if;
  if post.status <> 'live' or post.revision <> p_expected_revision or post.revision >= 2147483647 then
    raise exception 'post changed since it was shown' using errcode='PT409'; end if;
  insert into private.frontend_post_hold_state as s (post_id, prior_status, prior_reason, hidden_revision)
    values (post.id, post.status, post.status_reason, post.revision + 1)
    on conflict (post_id) do update set content_changed = s.content_changed or s.hidden_revision <> post.revision,
      hidden_revision = excluded.hidden_revision;
  update private.posts set status = 'paused', status_reason = 'staff_hidden', revision = revision + 1 where id = post.id;
  update private.post_search_documents set is_visible = false where post_id = post.id;
  -- The hold tells the member, lets them appeal, and keeps the media.
  insert into private.frontend_content_holds (id, post_id, account_id, actor_id, reporter_id, reason, applied_at)
    values (hold, post.id, subject, actor, null, take_down_reason, clock_timestamp());
  perform internal.staff_actor('content:hide');
  return jsonb_build_object('post_id', p_post, 'hold_id', hold, 'status', 'taken_down');
end;
$function$;
alter function internal.take_down_frontend_post(uuid,integer,text) owner to postgres;
revoke all on function internal.take_down_frontend_post(uuid,integer,text) from public;
grant execute on function internal.take_down_frontend_post(uuid,integer,text) to authenticated;
