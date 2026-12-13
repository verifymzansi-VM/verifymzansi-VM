-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.viewing_selfie_object(p_case uuid, p_artifact uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object('case_id',a.case_id,'object_key',a.object_key,'sha256',a.sha256,'size_bytes',a.size_bytes)
  from private.frontend_business_checks x join private.evidence_artifacts a on a.owner_id=x.owner_id
  where x.id=p_case and x.status='pending' and x.seen_method='video' and x.visit_report is null
    and statement_timestamp() between x.scheduled_for and x.scheduled_for+interval '1 hour'
    and a.id=p_artifact and a.id=internal.viewing_selfie(x.owner_id);
$function$;
alter function internal.viewing_selfie_object(uuid,uuid) owner to postgres;
revoke all on function internal.viewing_selfie_object(uuid,uuid) from public;
grant execute on function internal.viewing_selfie_object(uuid,uuid) to service_role;
