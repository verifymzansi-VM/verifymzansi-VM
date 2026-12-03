-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.register_institution(p_name text, p_type text, p_website text, p_official_email text, p_letter_digest text, p_letter_mime text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); r private.organisation_registrations; case_id uuid;
  art private.evidence_artifacts;
begin
  if p_letter_digest is null or p_letter_digest !~ '^[a-f0-9]{64}$' or p_letter_mime is null
      or p_letter_mime not in('application/pdf','image/jpeg','image/png') then
    raise exception 'a letter on letterhead is required' using errcode='22023', detail='registration_invalid'; end if;
  perform internal.lock_verification_subject(actor);
  actor:=internal.price_draft_actor();
  if internal.current_verified_identity(actor) is null then
    raise exception 'finish your ID review first' using errcode='PT412', detail='verification_required'; end if;
  select * into r from private.organisation_registrations x where x.applicant_id=actor and x.status='submitted';
  if found then
    if r.letter_digest=p_letter_digest and r.name=p_name then
      return jsonb_build_object('registration_id',r.id,'case_id',r.letter_case_id,'artifact_id',r.letter_artifact_id,
        'owner_id',actor,'completed',exists(select 1 from private.evidence_artifacts a where a.id=r.letter_artifact_id
          and a.state<>'intent'));
    end if;
    raise exception 'a registration is already waiting for review' using errcode='PT409', detail='registration_open';
  end if;
  if (select count(*) from private.organisation_registrations x where x.applicant_id=actor
      and x.created_at>statement_timestamp()-interval '30 days')>=3 then
    raise exception 'too many registrations this month' using errcode='PT429', detail='registration_limit'; end if;
  insert into private.evidence_cases(subject_id,kind) values(actor,'registration') returning id into case_id;
  insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
    values(case_id,actor,'registration','evidence/'||case_id||'/'||gen_random_uuid()) returning * into art;
  begin
    insert into private.organisation_registrations(applicant_id,name,organisation_type,website,official_email,
        letter_case_id,letter_artifact_id,letter_mime,letter_digest)
      values(actor,btrim(p_name),p_type,nullif(btrim(coalesce(p_website,'')),''),lower(btrim(coalesce(p_official_email,''))),
        case_id,art.id,p_letter_mime,p_letter_digest)
      returning * into r;
  exception when check_violation or not_null_violation then
    raise exception 'registration details are invalid' using errcode='22023', detail='registration_invalid';
  end;
  return jsonb_build_object('registration_id',r.id,'case_id',case_id,'artifact_id',art.id,'owner_id',actor,
    'completed',false);
end;
$function$;
alter function internal.register_institution(text,text,text,text,text,text) owner to postgres;
revoke all on function internal.register_institution(text,text,text,text,text,text) from public;
grant execute on function internal.register_institution(text,text,text,text,text,text) to authenticated;
