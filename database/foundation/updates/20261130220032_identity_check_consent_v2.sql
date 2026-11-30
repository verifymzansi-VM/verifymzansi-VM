-- New words for the member's consent to the automatic ID check (launch
-- checklist item 61; follows 20261124235920_identity_check_consent.sql).
--
-- On "Didit, staff have the final say", and when Didit is unsure or a member
-- asks a person to look again, VerifyMzansi staff also compare the member's
-- selfie with the ID photo. The consent words now say so: "and that, where
-- needed, VerifyMzansi staff also compare my selfie with my ID photo". The
-- version of the words changes with them, on both sides together:
-- 1. internal.identity_check_consent_version() returns
--    'identity-check-consent-v2' (the website's IDENTITY_CHECK_CONSENT_VERSION).
-- 2. internal.identity_check_consent_required() (the trigger on new checks)
--    accepts the current words and, for now, the earlier words
--    'identity-check-consent-v1' too, so the live website keeps starting
--    checks between this update and the deploy of the website with the new
--    words. A later update removes 'identity-check-consent-v1' once that
--    website is deployed. Checks already recorded keep the version the member
--    agreed to.
--
-- Expand only: no command, argument, grant, column or trigger changes; two
-- function bodies are replaced in full. The later removal of the earlier words
-- changes only the trigger function's body, so it needs no contract step.
-- ORDER: apply-first (apply, then merge and deploy): the website of this pull
-- request sends 'identity-check-consent-v2', which the database refuses until
-- this update is applied; after it, both versions are accepted, so neither the
-- live website nor the new one is refused while the change rolls out.
-- Read-only preflight: ../preflight/20261130220032_identity_check_consent_v2.check.sql.
-- No rollback file: undo it with a forward update.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

-- Precondition: both functions have the bodies of
-- 20261124235920_identity_check_consent.sql (or this update's).
do $$
declare body record; live text;
begin
  for body in select * from (values
      ('internal.identity_check_consent_version()', 'b4006d3e91c149d8b0abcd06ab5d93f4', 'f0b17ae9fb08cd71084c41a7cee1a87b'),
      ('internal.identity_check_consent_required()', '0297ae02575e99da2dd833ac433b35c5', 'f185c1b90bcfa2e459d64455c2c1dcbb')
    ) v(sig, reviewed, updated) loop
    select md5(replace(prosrc,E'\r\n',E'\n')) into live from pg_proc where oid=to_regprocedure(body.sig);
    if live is distinct from body.reviewed and live is distinct from body.updated then
      raise exception 'identity check consent v2 drift: % is not the reviewed body', body.sig using errcode='55000';
    end if;
  end loop;
end$$;

-- The current consent words. The website's IDENTITY_CHECK_CONSENT_VERSION
-- names the same words; change both together.
CREATE OR REPLACE FUNCTION internal.identity_check_consent_version()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select 'identity-check-consent-v2'::text;
$function$;
alter function internal.identity_check_consent_version() owner to postgres;
revoke all on function internal.identity_check_consent_version() from public, anon, authenticated, service_role;

-- A new check needs the member's consent to the current words, or, until a
-- later update removes it, to the earlier words 'identity-check-consent-v1'.
CREATE OR REPLACE FUNCTION internal.identity_check_consent_required()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if new.consented_at is null or new.consent_version is null
    or new.consent_version not in (internal.identity_check_consent_version(), 'identity-check-consent-v1') then
    raise exception 'identity check consent required' using errcode='PT409',detail='identity_check_consent_required';
  end if;
  return new;
end$function$;
alter function internal.identity_check_consent_required() owner to postgres;
revoke all on function internal.identity_check_consent_required() from public, anon, authenticated, service_role;

commit;
