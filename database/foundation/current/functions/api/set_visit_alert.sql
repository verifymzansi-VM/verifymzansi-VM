-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.set_visit_alert(p_business uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
select internal.set_visit_alert(p_business,p_enabled);
$function$;
alter function api.set_visit_alert(uuid,boolean) owner to postgres;
revoke all on function api.set_visit_alert(uuid,boolean) from public;
grant execute on function api.set_visit_alert(uuid,boolean) to authenticated;
