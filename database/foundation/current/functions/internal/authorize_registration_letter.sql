-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.authorize_registration_letter(p_registration uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); r private.organisation_registrations;
  c private.evidence_cases;
begin
  select * into r from private.organisation_registrations where id=p_registration;
  if found then select * into c from private.evidence_cases where id=r.letter_case_id; end if;
  if r.id is null or c.id is null or r.letter_artifact_id is null or not exists(select 1 from private.evidence_artifacts a
      where a.id=r.letter_artifact_id and a.state='clean' and (a.retain_until is null or a.retain_until>statement_timestamp())) then
    raise exception 'this letter is no longer available' using errcode='PT404', detail='registration_unavailable'; end if;
  -- A registration case is never claimed, so its one review is generation 1.
  insert into private.evidence_access_log(staff_id,case_id,purpose,case_version,claim_generation,artifact_ids)
    values(actor,c.id,'routine_review',c.version,greatest(c.claim_generation,1),array[r.letter_artifact_id]);
  return jsonb_build_object('registration_id',r.id,'case_id',r.letter_case_id,'artifact_id',r.letter_artifact_id,
    'mime',r.letter_mime);
end;
$function$;
alter function internal.authorize_registration_letter(uuid) owner to postgres;
revoke all on function internal.authorize_registration_letter(uuid) from public;
grant execute on function internal.authorize_registration_letter(uuid) to authenticated;
