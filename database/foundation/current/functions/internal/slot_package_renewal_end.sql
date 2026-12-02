-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_package_renewal_end(p_owner uuid, p_package uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select n.ends_at from internal.slot_package_now(p_owner) n
  where n.package_id = p_package and n.ends_at <= statement_timestamp() + interval '14 days'
    and not exists(select 1 from private.entitlements e where e.package_id = p_package
      and e.status = 'active' and e.starts_at >= n.ends_at);
$function$;
alter function internal.slot_package_renewal_end(uuid,uuid) owner to postgres;
revoke all on function internal.slot_package_renewal_end(uuid,uuid) from public;
