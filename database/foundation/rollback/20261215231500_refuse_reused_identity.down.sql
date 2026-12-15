-- Reviewed rollback for updates/20261215231500_refuse_reused_identity.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It restores the three function
-- bodies byte for byte: an ID number verified on another account then goes to
-- staff again (risk score 75) instead of being refused, and a decline for a
-- banned or already verified ID number can be sent to a person again. No
-- stored row changes. The website reads decline_reason identity_blocked only
-- when the database sends it, so it needs no change first.
-- It refuses (55000) unless all three functions have the update's bodies.
begin;
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.assess_identity_upload(uuid,text,text,text)');
  if body is null or not body=any(array['ec8355fe3797a0ecdc58a0d8494c1cb5']) then
    raise exception 'refuse reused identity rollback precondition: internal.assess_identity_upload(uuid,text,text,text) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.identity_check_askable(private.identity_checks)');
  if body is null or not body=any(array['d20f9a978f86377e47054bb3df9efb86']) then
    raise exception 'refuse reused identity rollback precondition: internal.identity_check_askable(private.identity_checks) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.identity_check_summary(private.identity_checks)');
  if body is null or not body=any(array['ad5432395ff703cc50be3f319a463e2a']) then
    raise exception 'refuse reused identity rollback precondition: internal.identity_check_summary(private.identity_checks) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.assess_identity_upload(p_owner uuid, p_fingerprint text, p_document_sha256 text, p_selfie_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare risk integer:=0; blocked boolean;
begin
  if p_owner is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_document_sha256 !~ '^[a-f0-9]{64}$' or p_selfie_sha256 !~ '^[a-f0-9]{64}$' then raise exception 'bounded processing receipt required' using errcode='22023'; end if;
  blocked:=exists(select 1 from private.banned_identities b where b.identity_hmac=p_fingerprint and b.retain_until>clock_timestamp());
  if exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null)
    or exists(select 1 from private.evidence_artifacts a where a.owner_id<>p_owner and a.content_sha256 in(p_document_sha256,p_selfie_sha256) and a.state in('clean','uploaded')) then risk:=75; end if;
  if (select count(*) from private.verification_identity_submissions s where s.owner_id=p_owner and s.created_at>clock_timestamp()-interval '24 hours')>=3 then risk:=greatest(risk,80); end if;
  return jsonb_build_object('blocked',blocked,'risk_score',risk);
end;
$function$;
alter function internal.assess_identity_upload(uuid,text,text,text) owner to postgres;
revoke all on function internal.assess_identity_upload(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.assess_identity_upload(uuid,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION internal.identity_check_askable(k private.identity_checks)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select k.status='declined' and k.declined_at+interval '5 days'>statement_timestamp()
    and k.asked_at is null
    and exists(select 1 from private.evidence_cases c join private.verification_identity_submissions s on s.id=k.submission_id
      where c.id=k.case_id and c.status='open' and c.version=s.case_version)
    and not exists(select 1 from private.verification_current_submissions v where v.case_id=k.case_id)
    and not exists(select 1 from private.accepted_identity_facts f where f.owner_id=k.owner_id)
    and not exists(select 1 from private.identity_checks n where n.owner_id=k.owner_id and n.status='started'
      and n.expires_at>statement_timestamp());
$function$;
alter function internal.identity_check_askable(private.identity_checks) owner to postgres;
revoke all on function internal.identity_check_askable(private.identity_checks) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.identity_check_summary(k private.identity_checks)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object('id',k.id,
    'status',case when k.status='started' and k.expires_at<=statement_timestamp() then 'not_finished' else k.status end,
    'created_at',k.created_at,'expires_at',k.expires_at,'finished_at',k.finished_at,
    'session_id',case when k.status='started' and k.expires_at>statement_timestamp() then k.session_id end,
    'session_url',case when k.status='started' and k.expires_at>statement_timestamp() then k.session_url end,
    'declined_at',k.declined_at,'ask_person_until',k.declined_at+interval '5 days',
    'decline_reason',case when k.status='declined' then case
      when k.reasons && array['banned','duplicate','high_risk']::text[] then 'not_confirmed'
      when 'under_18'=any(k.reasons) then 'under_18'
      when k.reasons && array['document_not_accepted','id_number_invalid']::text[] then 'id_unreadable'
      when 'names_differ'=any(k.reasons) then 'names_differ'
      when k.reasons && array['provider_declined','provider_in_review']::text[] then 'photo_not_matched'
      else 'not_confirmed' end end,
    'can_ask_person',internal.identity_check_askable(k),
    'asked_at',k.asked_at,'with_person',internal.identity_check_with_person(k));
$function$;
alter function internal.identity_check_summary(private.identity_checks) owner to postgres;
revoke all on function internal.identity_check_summary(private.identity_checks) from public, anon, authenticated, service_role;

commit;
