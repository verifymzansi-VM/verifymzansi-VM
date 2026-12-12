-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.reserve_cipc_identity(p_case uuid, p_kind text, p_digest text, p_mime text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$

declare actor uuid:=internal.price_draft_actor(); x private.frontend_business_checks; d private.frontend_cipc_reviews;
  f private.cipc_identity_files; a private.evidence_artifacts;
begin
  x:=internal.lock_frontend_cipc_case(p_case);
  if x.owner_id<>actor or x.kind<>'cipc' or not internal.frontend_business_identity_reviewed(actor)
    then raise exception 'current applicant required' using errcode='42501'; end if;
  select * into strict d from private.frontend_cipc_reviews where check_id=x.id;
  if d.submitted_at is not null or (p_kind='director_id' and d.route<>'representative')
    or exists(select 1 from private.frontend_cipc_documents where check_id=x.id and content_digest=p_digest)
    then raise exception 'check the application and ID files' using errcode='PT409'; end if;
  select * into f from private.cipc_identity_files where check_id=x.id and kind=p_kind;
  if found then
    select * into strict a from private.evidence_artifacts where id=f.artifact_id;
    if f.content_digest<>p_digest or f.mime<>p_mime or a.state not in ('intent','clean') then
      raise exception 'ID upload changed' using errcode='PT409';
    end if;
  else
    insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
      values(x.id,actor,'registration','evidence/'||x.id||'/'||gen_random_uuid()) returning * into a;
    insert into private.cipc_identity_files(check_id,artifact_id,kind,mime,content_digest) values(x.id,a.id,p_kind,p_mime,p_digest);
  end if;
  perform internal.price_draft_actor();
  return jsonb_build_object('case_id',x.id,'artifact_id',a.id,'owner_id',actor,'completed',a.state='clean');
end
$function$;
alter function internal.reserve_cipc_identity(uuid,text,text,text) owner to postgres;
revoke all on function internal.reserve_cipc_identity(uuid,text,text,text) from public;
grant execute on function internal.reserve_cipc_identity(uuid,text,text,text) to authenticated;
