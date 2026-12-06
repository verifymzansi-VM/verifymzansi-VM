-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.list_social_share_postings(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('social:share'); items jsonb;
begin
  if p_limit is null or p_limit not between 1 and 2000 then
    raise exception 'limit 1 to 2000' using errcode='22023';
  end if;
  with latest as (
    select distinct on (e.post_id, e.platform) e.post_id, e.platform, e.action, e.staff_id, e.recorded_at
      from private.social_share_posting_events e
      order by e.post_id, e.platform, e.recorded_at desc, e.id desc)
  select coalesce(jsonb_agg(jsonb_build_object('post_id', x.post_id, 'platform', x.platform,
      'posted_at', x.recorded_at, 'posted_by_me', x.staff_id = actor,
      'posted_by_name', internal.profile_public_name((select f.display_name from private.profiles f
        where f.account_id = x.staff_id)),
      'kind', x.kind, 'area', x.area, 'title', x.title,
      'public_path', case when x.kind is null or not (x.shareable
          or exists(select 1 from private.public_eligible_posts v where v.id = x.post_id)) then null
        when x.kind = 'listing' then '/listing/'
        when x.area = 'business' then '/mzansi-business/' else '/tourism-events/' end || x.post_id::text,
      'shareable', x.shareable)
      order by x.shareable, x.recorded_at desc, x.post_id, x.platform), '[]'::jsonb)
    into items
    from (select y.* from (select l.post_id, l.platform, l.staff_id, l.recorded_at, p.kind, p.area,
        p.title, internal.post_social_shareable(l.post_id) as shareable
      from latest l left join private.posts p on p.id = l.post_id
      where l.action = 'posted') y
      order by y.shareable, y.recorded_at desc, y.post_id, y.platform limit p_limit) x;
  actor:=internal.staff_actor('social:share');
  return jsonb_build_object('items', items);
end;
$function$;
alter function internal.list_social_share_postings(integer) owner to postgres;
revoke all on function internal.list_social_share_postings(integer) from public;
grant execute on function internal.list_social_share_postings(integer) to authenticated;
