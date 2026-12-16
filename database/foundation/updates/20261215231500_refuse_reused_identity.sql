-- Refuse an ID number that is banned or already verified on another account,
-- at the start, on every ID route (owner decision, 16 December 2026: a second
-- account made with an ID number already verified elsewhere reached the staff
-- review queue; "it should not pass it on").
--
-- 1. internal.assess_identity_upload (full body): "blocked" is now also true
--    when another account has an active accepted identity with the same keyed
--    fingerprint (until now only a ban blocked; another account's identity
--    only raised the risk score to 75, which sent the upload to staff with no
--    reason shown). The manual upload and the phone-camera upload already
--    refuse a blocked upload with one neutral message ("These identity details
--    cannot be used for this submission. Contact support."), which never says
--    whether the ID is banned or in use, so nothing reaches the queue. The risk
--    score is computed as before.
-- 2. internal.identity_check_askable (full body): an automatic check declined
--    because its ID number is banned or verified on another account
--    (reasons banned or duplicate) can no longer be sent to a person. Staff
--    could never accept it (internal.accept_identity_submission refuses a
--    banned or already accepted identity), so asking only filled the queue.
-- 3. internal.identity_check_summary (full body): such a decline carries the
--    new decline_reason identity_blocked (one category for both, so the page
--    never says which), and the page tells the member to contact support
--    instead of offering another paid attempt or a person. Every other
--    decline_reason is unchanged.
--
-- Unchanged: the database still refuses to accept a banned or already
-- accepted identity, and still allows one active accepted identity per
-- fingerprint. Photos of a declined automatic check are deleted 5 days after
-- the decline, as before.
--
-- Expand only: three replaced function bodies (signatures, owners, grants and
-- security unchanged); no table, command, argument, grant or stored row changes.
-- ORDER: apply first, then merge the website. The live website reads an
-- unknown decline_reason as "not confirmed", so it keeps working in between.
-- It refuses with 55000 unless all three functions have their reviewed bodies
-- (or this update's).
-- Read-only preflight: ../preflight/20261215231500_refuse_reused_identity.check.sql.
-- Rollback: ../rollback/20261215231500_refuse_reused_identity.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.assess_identity_upload(uuid,text,text,text)');
  if body is null or not body=any(array['af2b7b7c47b9ff76165a4e8f1b436559','ec8355fe3797a0ecdc58a0d8494c1cb5']) then
    raise exception 'refuse reused identity precondition: internal.assess_identity_upload(uuid,text,text,text) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.identity_check_askable(private.identity_checks)');
  if body is null or not body=any(array['f8828a3db145e346fcceefc7d259b2f5','d20f9a978f86377e47054bb3df9efb86']) then
    raise exception 'refuse reused identity precondition: internal.identity_check_askable(private.identity_checks) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.identity_check_summary(private.identity_checks)');
  if body is null or not body=any(array['73fdd37368b8112a6e0af490a29e935c','ad5432395ff703cc50be3f319a463e2a']) then
    raise exception 'refuse reused identity precondition: internal.identity_check_summary(private.identity_checks) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

-- An ID number that is banned, or verified on another account, is blocked.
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
  blocked:=exists(select 1 from private.banned_identities b where b.identity_hmac=p_fingerprint and b.retain_until>clock_timestamp())
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null);
  if exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null)
    or exists(select 1 from private.evidence_artifacts a where a.owner_id<>p_owner and a.content_sha256 in(p_document_sha256,p_selfie_sha256) and a.state in('clean','uploaded')) then risk:=75; end if;
  if (select count(*) from private.verification_identity_submissions s where s.owner_id=p_owner and s.created_at>clock_timestamp()-interval '24 hours')>=3 then risk:=greatest(risk,80); end if;
  return jsonb_build_object('blocked',blocked,'risk_score',risk);
end;
$function$;
alter function internal.assess_identity_upload(uuid,text,text,text) owner to postgres;
revoke all on function internal.assess_identity_upload(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.assess_identity_upload(uuid,text,text,text) to service_role;

-- A decline for a banned or already verified ID number cannot go to a person.
CREATE OR REPLACE FUNCTION internal.identity_check_askable(k private.identity_checks)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select k.status='declined' and k.declined_at+interval '5 days'>statement_timestamp()
    and k.asked_at is null
    and not (k.reasons && array['banned','duplicate']::text[])
    and exists(select 1 from private.evidence_cases c join private.verification_identity_submissions s on s.id=k.submission_id
      where c.id=k.case_id and c.status='open' and c.version=s.case_version)
    and not exists(select 1 from private.verification_current_submissions v where v.case_id=k.case_id)
    and not exists(select 1 from private.accepted_identity_facts f where f.owner_id=k.owner_id)
    and not exists(select 1 from private.identity_checks n where n.owner_id=k.owner_id and n.status='started'
      and n.expires_at>statement_timestamp());
$function$;
alter function internal.identity_check_askable(private.identity_checks) owner to postgres;
revoke all on function internal.identity_check_askable(private.identity_checks) from public, anon, authenticated, service_role;

-- Such a decline reads identity_blocked (never which of the two).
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
      when k.reasons && array['banned','duplicate']::text[] then 'identity_blocked'
      when 'high_risk'=any(k.reasons) then 'not_confirmed'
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
