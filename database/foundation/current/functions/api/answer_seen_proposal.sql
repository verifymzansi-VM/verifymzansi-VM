-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.answer_seen_proposal(p_business uuid, p_case uuid, p_expected timestamp with time zone, p_accept boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
select internal.answer_seen_proposal(p_business,p_case,p_expected,p_accept);
$function$;
alter function api.answer_seen_proposal(uuid,uuid,timestamp with time zone,boolean) owner to postgres;
revoke all on function api.answer_seen_proposal(uuid,uuid,timestamp with time zone,boolean) from public;
grant execute on function api.answer_seen_proposal(uuid,uuid,timestamp with time zone,boolean) to authenticated;
