-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.verification_evidence_reviewed(p_submission uuid)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select exists(select 1 from private.verification_identity_submissions s
    join private.identity_checks k on k.id=s.receipt_id and k.submission_id=s.id and k.case_id=s.case_id
    join private.accepted_identity_facts a on a.automatic_check_id=k.id and a.submission_id=s.id
    where s.id=p_submission and s.recipe='didit-decision-v1' and k.provider_only and k.status='approved'
      and k.owner_id=s.owner_id and a.owner_id=s.owner_id and a.identity_hmac=s.identity_hmac)
    or exists(select 1 from private.verification_identity_submissions s
    join private.evidence_artifacts i on i.id=s.id_artifact_id and i.owner_id=s.owner_id and i.case_id=s.case_id
    join private.evidence_artifacts f on f.id=s.selfie_artifact_id and f.owner_id=s.owner_id and f.case_id=s.case_id
    where s.id=p_submission and i.purpose='id_front' and f.purpose='selfie'
      and i.state in('clean','cleanup_required','deleted') and f.state in('clean','cleanup_required','deleted'));
$function$;
alter function internal.verification_evidence_reviewed(uuid) owner to postgres;
revoke all on function internal.verification_evidence_reviewed(uuid) from public;
