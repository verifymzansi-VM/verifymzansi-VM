-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.post_social_shareable(p_post uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select exists(select 1 from private.posts p
    where p.id = p_post and p.edit_of is null and p.status = 'live'
      and exists(select 1 from private.public_eligible_posts v where v.id = p.id)
      and not exists(select 1 from private.reports r where r.post_id = p.id and r.status = 'open')
      and coalesce((select e.granted from private.post_social_share_events e where e.post_id = p.id
        order by e.recorded_at desc, e.id desc limit 1), false));
$function$;
alter function internal.post_social_shareable(uuid) owner to postgres;
revoke all on function internal.post_social_shareable(uuid) from public;
