-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_frontend_staff_live_posts(p_area text, p_query text DEFAULT NULL::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('queue:view'); query text := lower(btrim(coalesce(p_query, '')));
  page_size constant integer := 25; answer jsonb;
begin
  if p_area is null or p_area not in ('market', 'business', 'tourism_events')
    or p_page is null or p_page not between 1 and 10000 or length(query) > 100 then
    raise exception 'bounded live post search required' using errcode='22023'; end if;
  with found as materialized (
    select p.id, p.published_at from private.posts p
      left join private.profiles s on s.account_id = p.owner_id
      where p.status = 'live' and p.edit_of is null and p.area = p_area
        and exists(select 1 from private.public_eligible_posts e where e.id = p.id)
        -- Only what the public page shows is searched: the title, the seller's
        -- short public name, or the exact post number.
        and (query = '' or position(query in lower(p.title)) > 0 or p.id::text = query
          or position(query in lower(coalesce(internal.profile_public_name(s.display_name), ''))) > 0)
  ), page as (
    select f.id from found f order by f.published_at desc, f.id desc
      limit page_size offset (p_page - 1) * page_size
  )
  select jsonb_build_object('total', (select count(*) from found), 'page', p_page, 'page_size', page_size,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'area', p.area,
        'category', p.category_key, 'title', p.title, 'owner_name', internal.profile_public_name(s.display_name),
        'mine', p.owner_id = actor, 'published_at', p.published_at, 'revision', p.revision,
        'open_reports', (select count(*) from private.reports r where r.post_id = p.id and r.status = 'open'))
        order by p.published_at desc, p.id desc)
      from page g join private.posts p on p.id = g.id
      left join private.profiles s on s.account_id = p.owner_id), '[]'::jsonb))
    into answer;
  perform internal.staff_actor('queue:view');
  return answer;
end;
$function$;
alter function internal.get_frontend_staff_live_posts(text,text,integer) owner to postgres;
revoke all on function internal.get_frontend_staff_live_posts(text,text,integer) from public;
grant execute on function internal.get_frontend_staff_live_posts(text,text,integer) to authenticated;
