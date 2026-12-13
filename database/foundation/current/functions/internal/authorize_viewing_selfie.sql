-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.authorize_viewing_selfie(p_case uuid, p_record boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('evidence:view');x private.frontend_business_checks; photo uuid;
begin
  x:=internal.lock_frontend_seen_case(p_case);
  if actor=x.owner_id or actor is distinct from x.assigned_to or x.seen_method<>'video' or x.visit_report is not null
    or x.scheduled_for is null or clock_timestamp() not between x.scheduled_for and x.scheduled_for+interval '1 hour'
    then raise exception 'assigned appointment required' using errcode='42501';end if;
  photo:=internal.viewing_selfie(x.owner_id);
  if photo is null then raise exception 'selfie unavailable' using errcode='PT404';end if;
  if p_record then
    insert into private.evidence_access_log(staff_id,case_id,purpose,case_version,claim_generation,artifact_ids)
      select actor,e.id,'routine_review',e.version,e.claim_generation,array[photo] from private.evidence_cases e where e.id=x.id;
  end if;
  perform internal.staff_actor('evidence:view');
  return jsonb_build_object('artifact_id',photo,'scheduled_for',x.scheduled_for);
end$function$;
alter function internal.authorize_viewing_selfie(uuid,boolean) owner to postgres;
revoke all on function internal.authorize_viewing_selfie(uuid,boolean) from public;
grant execute on function internal.authorize_viewing_selfie(uuid,boolean) to authenticated;
