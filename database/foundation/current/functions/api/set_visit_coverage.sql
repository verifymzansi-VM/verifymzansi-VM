-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.set_visit_coverage(p_city text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
select internal.set_visit_coverage(p_city,p_enabled);
$function$;
alter function api.set_visit_coverage(text,boolean) owner to postgres;
revoke all on function api.set_visit_coverage(text,boolean) from public;
grant execute on function api.set_visit_coverage(text,boolean) to authenticated;
