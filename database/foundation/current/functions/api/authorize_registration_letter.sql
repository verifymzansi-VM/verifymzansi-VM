-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.authorize_registration_letter(p_registration uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.authorize_registration_letter(p_registration);
$function$;
alter function api.authorize_registration_letter(uuid) owner to postgres;
revoke all on function api.authorize_registration_letter(uuid) from public;
grant execute on function api.authorize_registration_letter(uuid) to authenticated;
