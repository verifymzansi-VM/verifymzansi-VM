-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.viewing_selfie(subject uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select a.id from private.accepted_identity_facts f
  join private.verification_identity_submissions s on s.id=f.submission_id and s.owner_id=f.owner_id
  join private.evidence_artifacts a on a.id=s.selfie_artifact_id and a.case_id=s.case_id and a.owner_id=s.owner_id
  where f.owner_id=subject and f.revoked_at is null and a.state='clean' and a.purpose='selfie'
    and (a.retain_until is null or a.retain_until>statement_timestamp() or internal.identity_record_kept(s.id))
    and internal.frontend_business_identity_reviewed(subject)
  order by f.reviewed_at desc limit 1;
$function$;
alter function internal.viewing_selfie(uuid) owner to postgres;
revoke all on function internal.viewing_selfie(uuid) from public;
