-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.join_organisation_by_invite(p_token_hash text, p_consent boolean, p_member_reference text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.join_organisation_by_invite(p_token_hash,p_consent,p_member_reference);
$function$;
alter function api.join_organisation_by_invite(text,boolean,text) owner to postgres;
revoke all on function api.join_organisation_by_invite(text,boolean,text) from public;
grant execute on function api.join_organisation_by_invite(text,boolean,text) to authenticated;
