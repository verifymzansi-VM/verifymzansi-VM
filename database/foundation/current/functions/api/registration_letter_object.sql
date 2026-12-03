-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.registration_letter_object(p_registration uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.registration_letter_object(p_registration);
$function$;
alter function api.registration_letter_object(uuid) owner to postgres;
revoke all on function api.registration_letter_object(uuid) from public;
grant execute on function api.registration_letter_object(uuid) to service_role;
