-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.accept_partner_agreement(p_version text, p_signed_name text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.accept_partner_agreement(p_version,p_signed_name);
$function$;
alter function api.accept_partner_agreement(text,text) owner to postgres;
revoke all on function api.accept_partner_agreement(text,text) from public;
grant execute on function api.accept_partner_agreement(text,text) to authenticated;
