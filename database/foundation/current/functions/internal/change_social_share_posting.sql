-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.change_social_share_posting(p_post uuid, p_platform text, p_posted boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('social:share'); latest private.social_share_posting_events;
  saved private.social_share_posting_events;
begin
  if p_post is null or p_posted is null or p_platform is null
    or p_platform not in ('facebook', 'instagram', 'tiktok', 'youtube') then
    raise exception 'post and social media account required' using errcode='22023', detail='social_share_posting_invalid';
  end if;
  -- One change at a time per post and account, then the staff check again
  -- after the wait.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('social-share-posting:'||p_post::text||':'||p_platform, 1709));
  actor:=internal.staff_actor('social:share');
  select * into latest from private.social_share_posting_events e
    where e.post_id = p_post and e.platform = p_platform order by e.recorded_at desc, e.id desc limit 1;
  if coalesce(latest.action = 'posted', false) = p_posted then
    return jsonb_build_object('post_id', p_post, 'platform', p_platform, 'posted', p_posted,
      'recorded_at', latest.recorded_at, 'repeated', true);
  end if;
  if p_posted and not internal.post_social_shareable(p_post) then
    raise exception 'this post may not be shared now' using errcode='PT409', detail='social_share_not_shareable';
  end if;
  insert into private.social_share_posting_events(post_id, platform, action, staff_id)
    values (p_post, p_platform, case when p_posted then 'posted' else 'removed' end, actor)
    returning * into saved;
  return jsonb_build_object('post_id', saved.post_id, 'platform', saved.platform, 'posted', p_posted,
    'recorded_at', saved.recorded_at, 'repeated', false);
end;
$function$;
alter function internal.change_social_share_posting(uuid,text,boolean) owner to postgres;
revoke all on function internal.change_social_share_posting(uuid,text,boolean) from public;
grant execute on function internal.change_social_share_posting(uuid,text,boolean) to authenticated;
