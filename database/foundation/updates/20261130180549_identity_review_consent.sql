-- The member's consent before staff compare their selfie with their ID photo
-- (launch checklist item 92; the owner's answer to question Q22 of 28
-- November 2026; legal review pack question L1; settled answers D5 and D6).
--
-- The automatic route already records the member's consent to the
-- independent verification partner on each check
-- (20261124235920_identity_check_consent.sql). The staff route (the camera
-- photos a person at VerifyMzansi compares) now asks for the same separate,
-- recorded consent, and SQL refuses a staff-route submission without it.
-- 1. internal.identity_review_consent_version() is the one place that names
--    the current consent words: 'identity-review-consent-v1' (the website's
--    IDENTITY_REVIEW_CONSENT_VERSION). Change both together when the words
--    change.
-- 2. The consent is given on the ID step, before the ID photo is sent:
--    api.reserve_frontend_verification_upload gains the optional argument
--    p_consent_version (the member's own call), and api.start_capture_handoff
--    gains it too for a "Continue on your phone" link that takes the ID photo.
--    Both refuse a new ID photo or such a link without the current version
--    (PT409, detail identity_review_consent_required) and record the version
--    and the time on the upload receipt or the link
--    (private.frontend_verification_uploads and private.capture_handoffs gain
--    consent_version and consented_at). The phone's ID photo takes the link's
--    consent. A selfie-only link and the selfie itself ask nothing more: the
--    consent given with the ID photo covers them.
-- 3. The submission keeps it: private.verification_identity_submissions gains
--    consent_version and consented_at, so the consent is kept exactly as long
--    as the identity record it allowed (settled answer D5) and goes with it.
--    internal.register_identity_submission gains p_consent_version and
--    p_consented_at and refuses a staff-route submission without the current
--    version (PT409, detail identity_review_consent_required). The website's
--    upload completion passes the consent of the submission's ID photo. A
--    new service command, api.register_identity_submission_with_consent,
--    registers a submission the website's server makes itself with the
--    member's consent (recorded at the time of the call); the baseline
--    service command api.register_identity_submission keeps its arguments and
--    body, so without consent it now registers only automatic-route
--    submissions. A submission made by the automatic route (its receipt is an
--    identity check) asks nothing more: its check holds its own recorded
--    consent, so nobody is asked twice.
--    internal.verification_submission_immutable keeps the recorded consent
--    unchangeable, like the rest of the submission.
--
-- Expand only: every command keeps its name and every caller's call; each new
-- argument is optional. Existing uploads, links and submissions keep their
-- empty consent and carry on; only a new ID photo, a new link with the ID
-- photo, and a new staff-route submission need it. Replaces
-- internal.reserve_frontend_verification_upload and
-- internal.start_capture_handoff (and their api wrappers) and
-- internal.register_identity_submission by versions with the arguments, and
-- replaces the full bodies of internal.reserve_handoff_verification_upload,
-- internal.complete_frontend_verification_upload and
-- internal.verification_submission_immutable; adds six columns, a helper and
-- one service command.
-- ORDER: apply-first (apply, then merge and deploy straight after): the
-- website of this pull request sends the new argument, which exists only once
-- the update is applied. Between the apply and the deploy the live website
-- sends no consent, so a member who sends an ID photo or makes a phone link
-- in those minutes is refused and sends it again from the new page; a member
-- who already sent the ID photo before the apply is refused at the selfie and
-- starts the ID step again.
-- Read-only preflight: ../preflight/20261130180549_identity_review_consent.check.sql.
-- To undo it, write a forward update: recorded consent is evidence and stays.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

-- Precondition: every function this update replaces has its reviewed body (or
-- this update's), and the new pieces are all absent or all present.
do $$
declare present integer; body record;
begin
  select (to_regprocedure('internal.identity_review_consent_version()') is not null)::integer
    + (to_regprocedure('internal.reserve_frontend_verification_upload(uuid,text,text,text,text,text)') is not null)::integer
    + (to_regprocedure('api.reserve_frontend_verification_upload(uuid,text,text,text,text,text)') is not null)::integer
    + (to_regprocedure('internal.reserve_frontend_verification_upload(uuid,text,text,text,text)') is null)::integer
    + (to_regprocedure('api.reserve_frontend_verification_upload(uuid,text,text,text,text)') is null)::integer
    + (to_regprocedure('internal.start_capture_handoff(text,text,text,boolean,text)') is not null)::integer
    + (to_regprocedure('api.start_capture_handoff(text,text,text,boolean,text)') is not null)::integer
    + (to_regprocedure('internal.start_capture_handoff(text,text,text,boolean)') is null)::integer
    + (to_regprocedure('api.start_capture_handoff(text,text,text,boolean)') is null)::integer
    + (to_regprocedure('internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text,timestamp with time zone)') is not null)::integer
    + (to_regprocedure('internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer)') is null)::integer
    + (to_regprocedure('api.register_identity_submission_with_consent(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text)') is not null)::integer
    + (select count(*) from pg_attribute a where a.attname in ('consent_version','consented_at') and not a.attisdropped
        and a.attrelid in ('private.frontend_verification_uploads'::regclass,'private.capture_handoffs'::regclass,
          'private.verification_identity_submissions'::regclass))::integer
  into present;
  if present not in (0, 18) then
    raise exception 'identity review consent precondition: % of 18 pieces are in place', present using errcode='55000';
  end if;
  for body in select * from (values
      ('internal.reserve_frontend_verification_upload(uuid,text,text,text,text)', '9fb531bbc935aa42bc32cd9a0301d6e6'),
      ('api.reserve_frontend_verification_upload(uuid,text,text,text,text)', 'a4c5578a4af9de914c88a3c5358252ba'),
      ('internal.start_capture_handoff(text,text,text,boolean)', '991dc65708416c59905ee4427ac14130'),
      ('api.start_capture_handoff(text,text,text,boolean)', '2540154d1d2341c08d166db4e447bdea'),
      ('internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer)', 'b8d825cea8120b23aebfc42bb3f3b1ce'),
      -- Kept as it is; its call now reaches the new internal version.
      ('api.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer)', '74f78f3961f476273614a8c8b22da8cc'),
      ('internal.reserve_handoff_verification_upload(text,uuid,uuid,text,text,boolean)', '502cab5a3994fe4ad683a082cfbeb131'),
      ('internal.complete_frontend_verification_upload(uuid,uuid,text,text,integer,jsonb,integer)', '737041e48e8be2f17d7eb0e4a3dd2ba3'),
      ('internal.verification_submission_immutable()', '87a91a6a54fa8e9b01fbf538517d3cb3')
    ) v(sig, reviewed) loop
    if present = 0 and (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc
        where oid=to_regprocedure(body.sig)) is distinct from body.reviewed then
      raise exception 'identity review consent drift: % is not the reviewed body', body.sig using errcode='55000';
    end if;
  end loop;
end$$;

-- ------------------------------------------------------------- the consent

alter table private.frontend_verification_uploads
  add column if not exists consent_version text,
  add column if not exists consented_at timestamp with time zone;
comment on column private.frontend_verification_uploads.consent_version is
  'ID photo receipts only: the version of the consent words (internal.identity_review_consent_version()) the member agreed to before sending the ID photo for staff to compare with the selfie. Empty on receipts made before the consent was recorded.';
comment on column private.frontend_verification_uploads.consented_at is
  'ID photo receipts only: when the member agreed to the consent words.';
alter table private.capture_handoffs
  add column if not exists consent_version text,
  add column if not exists consented_at timestamp with time zone;
comment on column private.capture_handoffs.consent_version is
  'Links that take the ID photo only: the version of the consent words the member agreed to on the computer before making the link; the phone''s ID photo receipt takes it.';
comment on column private.capture_handoffs.consented_at is
  'Links that take the ID photo only: when the member agreed to the consent words.';
alter table private.verification_identity_submissions
  add column if not exists consent_version text,
  add column if not exists consented_at timestamp with time zone;
comment on column private.verification_identity_submissions.consent_version is
  'Staff-route submissions: the version of the consent words the member agreed to before staff compare the selfie with the ID photo. Kept as long as the submission. Empty on automatic-route submissions (their identity check holds the consent) and on submissions made before the consent was recorded.';
comment on column private.verification_identity_submissions.consented_at is
  'Staff-route submissions: when the member agreed to the consent words.';

-- The current consent words. The website's IDENTITY_REVIEW_CONSENT_VERSION
-- names the same words; change both together.
CREATE OR REPLACE FUNCTION internal.identity_review_consent_version()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select 'identity-review-consent-v1'::text;
$function$;
alter function internal.identity_review_consent_version() owner to postgres;
revoke all on function internal.identity_review_consent_version() from public, anon, authenticated, service_role;

-- ------------------------------------------------- the ID photo on the computer

-- The command keeps its name; the argument is new and optional, so the old
-- versions go first (a call without the argument then reaches the new one).
drop function if exists api.reserve_frontend_verification_upload(uuid,text,text,text,text);
drop function if exists internal.reserve_frontend_verification_upload(uuid,text,text,text,text);

CREATE OR REPLACE FUNCTION internal.reserve_frontend_verification_upload(p_request uuid, p_purpose text, p_digest text, p_first_name text DEFAULT NULL::text, p_last_name text DEFAULT NULL::text, p_consent_version text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); old private.frontend_verification_uploads;
  opened jsonb; reserved jsonb; prior uuid; profile private.profiles; version integer;
begin
  if p_request is null or p_purpose is null or p_purpose not in('id_front','selfie')
    or p_digest is null or p_digest !~ '^[a-f0-9]{64}$' then
    raise exception 'upload request required' using errcode='22023'; end if;
  if p_purpose='selfie' and p_consent_version is not null then
    raise exception 'unexpected consent' using errcode='22023'; end if;
  perform internal.lock_verification_subject(actor);
  perform internal.price_draft_actor();
  select * into old from private.frontend_verification_uploads where owner_id=actor and request_id=p_request;
  if found then
    if old.request_digest<>p_digest or old.purpose<>p_purpose or old.expires_at<=clock_timestamp() then
      raise exception 'upload request changed or expired' using errcode='PT409'; end if;
    if exists(select 1 from private.verification_return_requests v where v.case_id=old.case_id and v.case_version>=old.case_version) then raise exception 'upload belongs to a returned submission; reload verification' using errcode='PT409';end if;
    return jsonb_build_object('artifact_id',old.artifact_id,'completed',old.completed_at is not null);
  end if;
  if p_purpose='id_front' then
    -- Staff compare the selfie with this photo: the member's separate consent
    -- to the current words comes first.
    if p_consent_version is distinct from internal.identity_review_consent_version() then
      raise exception 'identity review consent required' using errcode='PT409',detail='identity_review_consent_required'; end if;
    select * into profile from private.profiles where account_id=actor for update;
    if (profile.legal_first_name,profile.legal_last_name) is distinct from (p_first_name,p_last_name) then
      perform internal.save_my_legal_name(profile.revision,p_first_name,p_last_name);
    end if;
  elsif p_first_name is not null or p_last_name is not null then
    raise exception 'unexpected names' using errcode='22023';
  end if;
  opened:=internal.open_verification_case();
  if (opened->>'read_only')::boolean then
    raise exception 'identity is accepted or under independent review' using errcode='PT409'; end if;
  if p_purpose='selfie' then
    select r.request_id into prior from private.frontend_verification_uploads r
      join private.evidence_artifacts a on a.id=r.artifact_id and a.owner_id=r.owner_id and a.case_id=r.case_id
      where r.owner_id=actor and r.case_id=(opened->>'case_id')::uuid and r.purpose='id_front'
      and r.completed_at is not null and r.expires_at>clock_timestamp() and r.fingerprint is not null
      and a.state='clean' and (a.retain_until is null or a.retain_until>clock_timestamp())
      order by r.created_at desc,r.request_id limit 1;
    if prior is null then raise exception 'upload the ID document first' using errcode='PT409'; end if;
  end if;
  reserved:=internal.begin_evidence_upload((opened->>'case_id')::uuid,p_purpose);
  select c.version into version from private.evidence_cases c where c.id=(opened->>'case_id')::uuid;
  insert into private.frontend_verification_uploads(owner_id,request_id,session_id,case_id,case_version,purpose,request_digest,artifact_id,id_request,
      consent_version,consented_at)
    values(actor,p_request,(auth.jwt()->>'session_id')::uuid,(opened->>'case_id')::uuid,version,p_purpose,p_digest,
      (reserved->>'artifact_id')::uuid,prior,
      case when p_purpose='id_front' then p_consent_version end,case when p_purpose='id_front' then clock_timestamp() end);
  perform internal.price_draft_actor();
  return jsonb_build_object('artifact_id',(reserved->>'artifact_id')::uuid,'completed',false);
end$function$;
alter function internal.reserve_frontend_verification_upload(uuid,text,text,text,text,text) owner to postgres;
revoke all on function internal.reserve_frontend_verification_upload(uuid,text,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.reserve_frontend_verification_upload(uuid,text,text,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION api.reserve_frontend_verification_upload(p_request uuid, p_purpose text, p_digest text, p_first_name text DEFAULT NULL::text, p_last_name text DEFAULT NULL::text, p_consent_version text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
 select internal.reserve_frontend_verification_upload(p_request,p_purpose,p_digest,p_first_name,p_last_name,p_consent_version);
$function$;
alter function api.reserve_frontend_verification_upload(uuid,text,text,text,text,text) owner to postgres;
revoke all on function api.reserve_frontend_verification_upload(uuid,text,text,text,text,text) from public, anon, authenticated, service_role;
grant execute on function api.reserve_frontend_verification_upload(uuid,text,text,text,text,text) to authenticated;

-- --------------------------------------------------- the ID photo on the phone

drop function if exists api.start_capture_handoff(text,text,text,boolean);
drop function if exists internal.start_capture_handoff(text,text,text,boolean);

CREATE OR REPLACE FUNCTION internal.start_capture_handoff(p_token_sha256 text, p_first_name text DEFAULT NULL::text, p_last_name text DEFAULT NULL::text, p_with_id boolean DEFAULT false, p_consent_version text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); opened jsonb; profile private.profiles;
  made timestamptz; h private.capture_handoffs;
begin
  if p_token_sha256 is null or p_token_sha256 !~ '^[a-f0-9]{64}$' then
    raise exception 'phone link token required' using errcode='22023'; end if;
  if p_with_id is null or (p_first_name is null)<>(p_last_name is null) or (p_first_name is not null)<>p_with_id then
    raise exception 'names and ID details come together' using errcode='22023'; end if;
  if not p_with_id and p_consent_version is not null then
    raise exception 'unexpected consent' using errcode='22023'; end if;
  -- The phone takes the ID photo staff compare with the selfie: the member's
  -- separate consent to the current words comes first.
  if p_with_id and p_consent_version is distinct from internal.identity_review_consent_version() then
    raise exception 'identity review consent required' using errcode='PT409',detail='identity_review_consent_required'; end if;
  perform internal.lock_verification_subject(actor);
  actor:=internal.price_draft_actor();
  if (select count(*) from private.capture_handoffs x where x.owner_id=actor
      and x.created_at>clock_timestamp()-interval '1 hour')>=5 then
    raise exception 'too many phone links' using errcode='PT429',detail='handoff_rate_limited'; end if;
  if exists(select 1 from private.capture_handoffs x where x.token_sha256=p_token_sha256) then
    raise exception 'phone link token already used' using errcode='PT409'; end if;
  if p_first_name is not null then
    select * into profile from private.profiles where account_id=actor for update;
    if (profile.legal_first_name,profile.legal_last_name) is distinct from (p_first_name,p_last_name) then
      perform internal.save_my_legal_name(profile.revision,p_first_name,p_last_name);
    end if;
  end if;
  opened:=internal.open_verification_case();
  if (opened->>'read_only')::boolean then
    raise exception 'identity is accepted or under independent review' using errcode='PT409'; end if;
  if not p_with_id and internal.capture_handoff_prior_id(actor,(opened->>'case_id')::uuid) is null then
    raise exception 'ID details required' using errcode='PT409',detail='handoff_needs_id'; end if;
  made:=clock_timestamp();
  insert into private.capture_handoffs(token_sha256,owner_id,case_id,session_id,created_at,expires_at,expects_id,
      consent_version,consented_at)
    values(p_token_sha256,actor,(opened->>'case_id')::uuid,(auth.jwt()->>'session_id')::uuid,made,
      made+interval '15 minutes',p_with_id,
      case when p_with_id then p_consent_version end,case when p_with_id then made end)
    returning * into h;
  perform internal.price_draft_actor();
  return jsonb_build_object('expires_at',h.expires_at,'needs_id',h.expects_id);
end;
$function$;
alter function internal.start_capture_handoff(text,text,text,boolean,text) owner to postgres;
revoke all on function internal.start_capture_handoff(text,text,text,boolean,text) from public, anon, authenticated, service_role;
grant execute on function internal.start_capture_handoff(text,text,text,boolean,text) to authenticated;

CREATE OR REPLACE FUNCTION api.start_capture_handoff(p_token_sha256 text, p_first_name text DEFAULT NULL::text, p_last_name text DEFAULT NULL::text, p_with_id boolean DEFAULT false, p_consent_version text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.start_capture_handoff(p_token_sha256,p_first_name,p_last_name,p_with_id,p_consent_version);
$function$;
alter function api.start_capture_handoff(text,text,text,boolean,text) owner to postgres;
revoke all on function api.start_capture_handoff(text,text,text,boolean,text) from public, anon, authenticated, service_role;
grant execute on function api.start_capture_handoff(text,text,text,boolean,text) to authenticated;

-- The phone's ID photo takes the consent the member gave for its link.
CREATE OR REPLACE FUNCTION internal.reserve_handoff_verification_upload(p_grant_sha256 text, p_signed_in uuid, p_request uuid, p_purpose text, p_digest text, p_browser_liveness_passed boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare h private.capture_handoffs; old private.frontend_verification_uploads; prior uuid;
  version integer; artifact uuid;
begin
  if p_request is null or p_purpose is null or p_purpose not in('id_front','selfie')
    or p_digest is null or p_digest !~ '^[a-f0-9]{64}$'
    or (p_purpose='selfie')<>(p_browser_liveness_passed is not null) then
    raise exception 'upload request required' using errcode='22023'; end if;
  h:=internal.capture_handoff_by_grant(p_grant_sha256,p_signed_in);
  select * into old from private.frontend_verification_uploads where owner_id=h.owner_id and request_id=p_request;
  if found then
    if old.request_digest<>p_digest or old.purpose<>p_purpose or old.case_id<>h.case_id
      or old.expires_at<=clock_timestamp() then
      raise exception 'upload request changed or expired' using errcode='PT409'; end if;
    if exists(select 1 from private.verification_return_requests v where v.case_id=old.case_id and v.case_version>=old.case_version) then
      raise exception 'upload belongs to a returned submission; reload verification' using errcode='PT409'; end if;
    return jsonb_build_object('artifact_id',old.artifact_id,'completed',old.completed_at is not null,
      'identity',case when old.purpose='id_front' and old.completed_at is null then
        jsonb_build_object('fingerprint',h.fingerprint,'encrypted_number',h.encrypted_number) end);
  end if;
  -- Both photos of this link are in: nothing more is taken through it.
  if not (internal.capture_handoff_state(h)->>'needs_id')::boolean
    and not (internal.capture_handoff_state(h)->>'needs_selfie')::boolean then
    raise exception 'this phone link has both photos' using errcode='PT409',detail='handoff_done'; end if;
  if p_purpose='id_front' and h.fingerprint is null then
    raise exception 'ID details required' using errcode='PT409',detail='handoff_needs_id'; end if;
  -- A link made before the consent was recorded cannot take the ID photo.
  if p_purpose='id_front' and (h.consent_version is distinct from internal.identity_review_consent_version()
      or h.consented_at is null) then
    raise exception 'identity review consent required' using errcode='PT409',detail='identity_review_consent_required'; end if;
  perform c.id from private.evidence_cases c where c.id=h.case_id and c.subject_id=h.owner_id
    and c.kind='kyc' and c.status='open' for update;
  if p_purpose='selfie' then
    prior:=internal.capture_handoff_prior_id(h.owner_id,h.case_id);
    if prior is null then raise exception 'upload the ID document first' using errcode='PT409'; end if;
  end if;
  if (select count(*) from private.evidence_artifacts a where a.case_id=h.case_id and a.state='intent')>=5 then
    raise exception 'too many unfinished uploads' using errcode='PT429'; end if;
  insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
    values(h.case_id,h.owner_id,p_purpose,'evidence/'||h.case_id||'/'||pg_catalog.gen_random_uuid())
    returning id into artifact;
  select c.version into version from private.evidence_cases c where c.id=h.case_id;
  insert into private.frontend_verification_uploads(owner_id,request_id,session_id,case_id,case_version,purpose,
      request_digest,artifact_id,id_request,capture_method,browser_liveness_passed,consent_version,consented_at)
    values(h.owner_id,p_request,h.session_id,h.case_id,version,p_purpose,p_digest,artifact,prior,
      case when p_purpose='selfie' then 'camera' end,p_browser_liveness_passed,
      case when p_purpose='id_front' then h.consent_version end,case when p_purpose='id_front' then h.consented_at end);
  return jsonb_build_object('artifact_id',artifact,'completed',false,
    'identity',case when p_purpose='id_front' then
      jsonb_build_object('fingerprint',h.fingerprint,'encrypted_number',h.encrypted_number) end);
end;
$function$;
alter function internal.reserve_handoff_verification_upload(text,uuid,uuid,text,text,boolean) owner to postgres;
revoke all on function internal.reserve_handoff_verification_upload(text,uuid,uuid,text,text,boolean) from public;
grant execute on function internal.reserve_handoff_verification_upload(text,uuid,uuid,text,text,boolean) to service_role;

-- ----------------------------------------------------------- the submission

-- The internal function gains two optional arguments, so its old version goes
-- first. The baseline service command api.register_identity_submission keeps
-- its arguments and body: its call (without consent) now reaches the new
-- version, so it registers only automatic-route submissions.
drop function if exists internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer);

CREATE OR REPLACE FUNCTION internal.register_identity_submission(p_case uuid, p_expected_version integer, p_id_artifact uuid, p_selfie_artifact uuid, p_fingerprint text, p_identity_key text, p_encrypted_number jsonb, p_receipt uuid, p_risk_score integer, p_consent_version text DEFAULT NULL::text, p_consented_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare c private.evidence_cases; s private.verification_identity_submissions; subject uuid;
begin
  if p_expected_version is null or p_expected_version not between 1 and 2147483646
    or p_fingerprint is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_identity_key is distinct from 'identity-match-v1' or p_receipt is null
    or p_risk_score is null or p_risk_score not between 0 and 100
    or p_encrypted_number is null or jsonb_typeof(p_encrypted_number)<>'object'
    or jsonb_typeof(p_encrypted_number->'ciphertext') is distinct from 'string'
    or jsonb_typeof(p_encrypted_number->'iv') is distinct from 'string'
    or jsonb_typeof(p_encrypted_number->'tag') is distinct from 'string'
    or jsonb_typeof(p_encrypted_number->'key_id') is distinct from 'string'
    or not(p_encrypted_number ?& array['ciphertext','iv','tag','key_id'])
    or p_encrypted_number-array['ciphertext','iv','tag','key_id']<>'{}'::jsonb
    or p_encrypted_number->>'ciphertext' !~ '^[a-f0-9]{26}$'
    or p_encrypted_number->>'iv' !~ '^[a-f0-9]{24}$' or p_encrypted_number->>'tag' !~ '^[a-f0-9]{32}$'
    or p_encrypted_number->>'key_id' is distinct from 'identity-number-v1' then
    raise exception 'bound processing receipt required' using errcode='22023'; end if;
  if (p_consent_version is null)<>(p_consented_at is null) or p_consented_at>clock_timestamp() then
    raise exception 'consent and its time come together' using errcode='22023'; end if;
  select e.subject_id into subject from private.evidence_cases e where e.id=p_case;
  if not found then raise exception 'case unavailable' using errcode='22023'; end if;
  perform internal.lock_verification_subject(subject);
  select e.* into c from private.evidence_cases e where e.id=p_case;
  if c.kind<>'kyc' or not exists(select 1 from private.current_account_access a where a.id=subject) then
    raise exception 'active identity case required' using errcode='42501'; end if;
  if exists(select 1 from private.accepted_identity_facts f where f.owner_id=subject) then
    raise exception 'accepted identity requires authorised resubmission' using errcode='PT409'; end if;
  if c.status<>'open' then raise exception 'open identity case required' using errcode='42501'; end if;
  if exists(select 1 from private.decisions d where d.case_id=c.id and d.status='proposed'
    and d.action='approve_override' and d.payload ? 'identity_submission_id') then
    raise exception 'independent identity review is pending' using errcode='PT409'; end if;
  select x.* into s from private.verification_identity_submissions x where x.receipt_id=p_receipt;
  if found then
    if (s.case_id,s.owner_id,s.case_version,s.id_artifact_id,s.selfie_artifact_id,s.identity_hmac,s.identity_key_id,
        s.number_ciphertext,s.number_iv,s.number_tag,s.encryption_key_id,s.risk_score)
      is distinct from (c.id,subject,p_expected_version+1,p_id_artifact,p_selfie_artifact,p_fingerprint,p_identity_key,
        p_encrypted_number->>'ciphertext',p_encrypted_number->>'iv',p_encrypted_number->>'tag',p_encrypted_number->>'key_id',p_risk_score)
      or c.version<>s.case_version or not exists(select 1 from private.verification_current_submissions v where v.case_id=c.id and v.submission_id=s.id)
      or not internal.verification_artifacts_ready(s.id) then
      raise exception 'receipt retry conflicts with current submission' using errcode='PT409'; end if;
    return jsonb_build_object('submission_id',s.id,'case_version',s.case_version,'reused',true);
  end if;
  -- Staff compare the selfie with the ID photo only with the member's separate
  -- consent to the current words. An automatic check (the receipt) holds its
  -- own recorded consent, so its submission asks nothing more.
  if not exists(select 1 from private.identity_checks k where k.id=p_receipt and k.owner_id=subject)
    and p_consent_version is distinct from internal.identity_review_consent_version() then
    raise exception 'identity review consent required' using errcode='PT409',detail='identity_review_consent_required'; end if;
  if c.version<>p_expected_version then raise exception 'case changed' using errcode='PT409'; end if;
  if not exists(select 1 from private.evidence_artifacts a where a.id=p_id_artifact and a.case_id=c.id and a.owner_id=subject
      and a.purpose='id_front' and a.state='clean' and (a.retain_until is null or a.retain_until>clock_timestamp()))
    or not exists(select 1 from private.evidence_artifacts a where a.id=p_selfie_artifact and a.case_id=c.id and a.owner_id=subject
      and a.purpose='selfie' and a.state='clean' and (a.retain_until is null or a.retain_until>clock_timestamp())) then
    raise exception 'clean subject-bound document and selfie required' using errcode='22023'; end if;
  if exists(select 1 from private.evidence_cases e where e.subject_id=subject and e.status='open' and e.kind in('kyc','business') and e.version=2147483647) then
    raise exception 'case revision exhausted' using errcode='22023'; end if;
  -- A typed-number/receipt replacement also invalidates other pending subject decisions.
  update private.evidence_cases set version=version+1 where subject_id=subject and status='open' and kind in('kyc','business');
  update private.accepted_identity_facts set revoked_at=clock_timestamp() where owner_id=subject and revoked_at is null;
  insert into private.verification_identity_submissions(case_id,owner_id,case_version,id_artifact_id,selfie_artifact_id,
    identity_hmac,identity_key_id,number_ciphertext,number_iv,number_tag,encryption_key_id,receipt_id,recipe,risk_score,
    consent_version,consented_at)
  values(c.id,subject,c.version+1,p_id_artifact,p_selfie_artifact,p_fingerprint,p_identity_key,
    p_encrypted_number->>'ciphertext',p_encrypted_number->>'iv',p_encrypted_number->>'tag',p_encrypted_number->>'key_id',p_receipt,'manual-id-selfie-v1',p_risk_score,
    p_consent_version,p_consented_at)
  returning * into s;
  insert into private.verification_current_submissions(case_id,submission_id) values(c.id,s.id)
    on conflict(case_id) do update set submission_id=excluded.submission_id;
  return jsonb_build_object('submission_id',s.id,'case_version',s.case_version,'reused',false);
end;
$function$;
alter function internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text,timestamp with time zone) owner to postgres;
revoke all on function internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text,timestamp with time zone) from public, anon, authenticated, service_role;
grant execute on function internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text,timestamp with time zone) to service_role;

-- The service command for a staff-route submission the website's server
-- registers itself: the server forwards the member's consent, recorded at the
-- time of the call.
CREATE OR REPLACE FUNCTION api.register_identity_submission_with_consent(p_case uuid, p_expected_version integer, p_id_artifact uuid, p_selfie_artifact uuid, p_fingerprint text, p_identity_key text, p_encrypted_number jsonb, p_receipt uuid, p_risk_score integer, p_consent_version text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.register_identity_submission(p_case,p_expected_version,p_id_artifact,p_selfie_artifact,p_fingerprint,p_identity_key,p_encrypted_number,p_receipt,p_risk_score,
    p_consent_version,case when p_consent_version is not null then clock_timestamp() end);
$function$;
alter function api.register_identity_submission_with_consent(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text) owner to postgres;
revoke all on function api.register_identity_submission_with_consent(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text) from public, anon, authenticated, service_role;
grant execute on function api.register_identity_submission_with_consent(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text) to service_role;

-- The website's upload completion passes the consent of the submission's ID
-- photo.
CREATE OR REPLACE FUNCTION internal.complete_frontend_verification_upload(p_owner uuid, p_request uuid, p_stored_sha256 text, p_content_sha256 text, p_size integer, p_identity jsonb DEFAULT NULL::jsonb, p_risk_score integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare ctx jsonb; r private.frontend_verification_uploads; id private.frontend_verification_uploads; done jsonb; submitted jsonb;
begin
  ctx:=internal.frontend_verification_upload_context(p_owner,p_request);
  if (ctx->>'completed')::boolean then return ctx; end if;
  select * into r from private.frontend_verification_uploads where owner_id=p_owner and request_id=p_request;
  if r.purpose='id_front' then
    if p_identity is null or jsonb_typeof(p_identity)<>'object' or p_identity-array['fingerprint','encrypted_number']<>'{}'::jsonb
      or not(p_identity ?& array['fingerprint','encrypted_number'])
      or jsonb_typeof(p_identity->'fingerprint') is distinct from 'string'
      or p_identity->>'fingerprint' !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
      or jsonb_typeof(p_identity->'encrypted_number') is distinct from 'object'
      or (p_identity->'encrypted_number')-array['ciphertext','iv','tag','key_id']<>'{}'::jsonb
      or not(p_identity->'encrypted_number' ?& array['ciphertext','iv','tag','key_id'])
      or jsonb_typeof(p_identity->'encrypted_number'->'ciphertext') is distinct from 'string'
      or jsonb_typeof(p_identity->'encrypted_number'->'iv') is distinct from 'string'
      or jsonb_typeof(p_identity->'encrypted_number'->'tag') is distinct from 'string'
      or jsonb_typeof(p_identity->'encrypted_number'->'key_id') is distinct from 'string'
      or p_identity->'encrypted_number'->>'ciphertext' !~ '^[a-f0-9]{26}$'
      or p_identity->'encrypted_number'->>'iv' !~ '^[a-f0-9]{24}$'
      or p_identity->'encrypted_number'->>'tag' !~ '^[a-f0-9]{32}$'
      or p_identity->'encrypted_number'->>'key_id' is distinct from 'identity-number-v1' then
      raise exception 'encrypted identity receipt required' using errcode='22023'; end if;
  elsif p_identity is not null or p_risk_score is null or p_risk_score not between 0 and 100 then
    raise exception 'server assessment required' using errcode='22023';
  end if;
  done:=internal.complete_evidence_upload(r.artifact_id,p_stored_sha256,p_content_sha256,p_size);
  if r.purpose='selfie' then
    select * into id from private.frontend_verification_uploads where owner_id=p_owner and request_id=r.id_request;
    -- The consent given with the ID photo; the registration refuses none.
    submitted:=internal.register_identity_submission(r.case_id,(done->>'case_version')::integer,id.artifact_id,r.artifact_id,
      id.fingerprint,'identity-match-v1',id.encrypted_number,r.request_id,p_risk_score,id.consent_version,id.consented_at);
    update private.frontend_verification_uploads set fingerprint=null,encrypted_number=null
      where owner_id=p_owner and request_id=r.id_request;
  end if;
  update private.frontend_verification_uploads set completed_at=clock_timestamp(),
    fingerprint=case when r.purpose='id_front' then p_identity->>'fingerprint' end,
    encrypted_number=case when r.purpose='id_front' then p_identity->'encrypted_number' end,
    submission_id=(submitted->>'submission_id')::uuid where owner_id=p_owner and request_id=p_request;
  -- Session revocation during an in-flight object write must prevent submission.
  if not exists(select 1 from auth.sessions s where s.id=r.session_id and s.user_id=p_owner
    and (s.not_after is null or s.not_after>clock_timestamp())) then
    raise exception 'upload session expired' using errcode='42501'; end if;
  return jsonb_build_object('completed',true,'artifact_id',r.artifact_id,'purpose',r.purpose);
end$function$;
alter function internal.complete_frontend_verification_upload(uuid,uuid,text,text,integer,jsonb,integer) owner to postgres;
revoke all on function internal.complete_frontend_verification_upload(uuid,uuid,text,text,integer,jsonb,integer) from public;
grant execute on function internal.complete_frontend_verification_upload(uuid,uuid,text,text,integer,jsonb,integer) to service_role;

-- The recorded consent is as unchangeable as the rest of the submission.
CREATE OR REPLACE FUNCTION internal.verification_submission_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if old.number_erased_at is null and new.number_erased_at is not null
    and new.number_ciphertext is null and new.number_iv is null and new.number_tag is null
    and (new.id,new.case_id,new.owner_id,new.case_version,new.id_artifact_id,new.selfie_artifact_id,
      new.identity_hmac,new.identity_key_id,new.protocol,new.encryption_key_id,new.receipt_id,new.recipe,
      new.risk_score,new.created_at,new.consent_version,new.consented_at)
    is not distinct from (old.id,old.case_id,old.owner_id,old.case_version,old.id_artifact_id,old.selfie_artifact_id,
      old.identity_hmac,old.identity_key_id,old.protocol,old.encryption_key_id,old.receipt_id,old.recipe,
      old.risk_score,old.created_at,old.consent_version,old.consented_at) then
    return new;
  end if;
  raise exception 'verification submission is immutable; replace with a new receipt' using errcode='23514';
end;
$function$;
alter function internal.verification_submission_immutable() owner to postgres;
revoke all on function internal.verification_submission_immutable() from public;

commit;
