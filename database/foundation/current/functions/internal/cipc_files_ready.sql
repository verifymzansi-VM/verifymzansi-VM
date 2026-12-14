-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.cipc_files_ready(p_case uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select exists(
    select 1 from private.frontend_cipc_reviews r
    join private.frontend_cipc_documents d on d.artifact_id=r.owner_file and d.check_id=r.check_id and d.source='owner_upload'
    join private.evidence_artifacts a on a.id=d.artifact_id and a.case_id=r.check_id and a.state='clean'
      and a.content_sha256=d.content_digest and a.retain_until>statement_timestamp()
    where r.check_id=p_case and d.recorded_at is not null
      and coalesce(d.summary->>'registrationNumber',r.registration_number)=r.registration_number
      and (select count(*) from private.cipc_identity_files f join private.evidence_artifacts i on i.id=f.artifact_id
        where f.check_id=r.check_id and i.case_id=r.check_id and i.state='clean' and i.content_sha256=f.content_digest
          and i.content_sha256<>d.content_digest and i.retain_until>statement_timestamp()
          and (f.kind='applicant_id' or r.route='representative'))=case when r.route='representative' then 2 else 1 end
  );
$function$;
alter function internal.cipc_files_ready(uuid) owner to postgres;
revoke all on function internal.cipc_files_ready(uuid) from public;
