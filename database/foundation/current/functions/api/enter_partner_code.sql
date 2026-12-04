-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.enter_partner_code(p_code text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.enter_partner_code(p_code);
$function$;
alter function api.enter_partner_code(text) owner to postgres;
revoke all on function api.enter_partner_code(text) from public;
grant execute on function api.enter_partner_code(text) to authenticated;
