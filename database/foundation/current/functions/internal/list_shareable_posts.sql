-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.list_shareable_posts(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare shareable jsonb; withdrawn jsonb;
begin
  perform internal.staff_actor('social:share');
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'limit 1 to 500' using errcode='22023';
  end if;
  with latest as (
    select distinct on (e.post_id) e.post_id, e.granted, e.recorded_at
      from private.post_social_share_events e
      order by e.post_id, e.recorded_at desc, e.id desc)
  select coalesce(jsonb_agg(jsonb_build_object('post_id', x.id, 'kind', x.kind, 'area', x.area, 'title', x.title,
      'public_path', case when x.kind = 'listing' then '/listing/' when x.area = 'business' then '/mzansi-business/'
        else '/tourism-events/' end || x.id::text,
      'shared_since', x.recorded_at) order by x.recorded_at desc, x.id), '[]'::jsonb)
    into shareable
    from (select p.id, p.kind, p.area, p.title, l.recorded_at
      from latest l join private.posts p on p.id = l.post_id
      where l.granted and p.edit_of is null and p.status = 'live'
        and exists(select 1 from private.public_eligible_posts v where v.id = p.id)
        and not exists(select 1 from private.reports r where r.post_id = p.id and r.status = 'open')
      order by l.recorded_at desc, p.id limit p_limit) x;
  with latest as (
    select distinct on (e.post_id) e.post_id, e.granted, e.recorded_at
      from private.post_social_share_events e
      order by e.post_id, e.recorded_at desc, e.id desc)
  select coalesce(jsonb_agg(jsonb_build_object('post_id', w.post_id, 'kind', w.kind, 'area', w.area, 'title', w.title,
      'public_path', case when w.kind is null then null when w.kind = 'listing' then '/listing/'
        when w.area = 'business' then '/mzansi-business/' else '/tourism-events/' end || w.post_id::text,
      'shared_since', w.shared_since, 'withdrawn_at', w.withdrawn_at) order by w.withdrawn_at desc, w.post_id), '[]'::jsonb)
    into withdrawn
    from (select l.post_id, p.kind, p.area, p.title, l.recorded_at as withdrawn_at,
        (select max(y.recorded_at) from private.post_social_share_events y
          where y.post_id = l.post_id and y.granted and y.recorded_at < l.recorded_at) as shared_since
      from latest l left join private.posts p on p.id = l.post_id
      where not l.granted and l.recorded_at > statement_timestamp() - interval '30 days'
        and exists(select 1 from private.post_social_share_events y
          where y.post_id = l.post_id and y.granted and y.recorded_at < l.recorded_at)
      order by l.recorded_at desc, l.post_id limit p_limit) w;
  perform internal.staff_actor('social:share');
  return jsonb_build_object('shareable', shareable, 'withdrawn_recently', withdrawn);
end;
$function$;
alter function internal.list_shareable_posts(integer) owner to postgres;
revoke all on function internal.list_shareable_posts(integer) from public;
grant execute on function internal.list_shareable_posts(integer) to authenticated;
