-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.registration_letter_object(p_registration uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object('object_key',a.object_key,'sha256',a.sha256,'content_sha256',a.content_sha256,
    'size_bytes',a.size_bytes,'mime',r.letter_mime)
  from private.organisation_registrations r join private.evidence_artifacts a on a.id=r.letter_artifact_id
    and a.case_id=r.letter_case_id
  where r.id=p_registration and a.purpose='registration' and a.state='clean' and a.content_sha256=r.letter_digest
    and (a.retain_until is null or a.retain_until>statement_timestamp());
$function$;
alter function internal.registration_letter_object(uuid) owner to postgres;
revoke all on function internal.registration_letter_object(uuid) from public;
grant execute on function internal.registration_letter_object(uuid) to service_role;
