-- Read-only preflight for updates/20261130220032_identity_check_consent_v2.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether the two consent functions have the bodies of
-- 20261124235920_identity_check_consent.sql (update not applied) or this
-- update's (already applied), and counts:
-- - "mode": the automatic ID check setting;
-- - "current words": what internal.identity_check_consent_version() returns;
-- - "checks with v1" and "checks with v2": checks that recorded each version
--   of the consent words.
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.identity_check_consent_version()', 'b4006d3e91c149d8b0abcd06ab5d93f4', 'f0b17ae9fb08cd71084c41a7cee1a87b'),
    ('internal.identity_check_consent_required()', '0297ae02575e99da2dd833ac433b35c5', 'f185c1b90bcfa2e459d64455c2c1dcbb')
  ) v(sig, reviewed, updated)
),
state as (
  select
    count(*) filter (where b.body is not distinct from b.reviewed) as reviewed,
    count(*) filter (where b.body is not distinct from b.updated) as updated,
    count(*) as total
  from bodies b
),
problems as (
  select 'problem' as kind, sig || ' is not the reviewed body or the update''s (md5 '
      || coalesce(body, 'missing') || '); do not apply the update' as detail
    from bodies where body is distinct from reviewed and body is distinct from updated
  union all
  select 'problem', 'only part of the update is present'
    from state s
    where not exists (select 1 from bodies where body is distinct from reviewed and body is distinct from updated)
      and s.reviewed <> s.total and s.updated <> s.total
)
select 'summary' as kind,
  'identity check consent v2: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; mode: ' || coalesce((select x.mode from private.identity_check_settings x where x.id), 'missing')
    || '; current words: ' || internal.identity_check_consent_version()
    || '; checks with v1: ' || (select count(*) from private.identity_checks k where k.consent_version = 'identity-check-consent-v1')
    || '; checks with v2: ' || (select count(*) from private.identity_checks k where k.consent_version = 'identity-check-consent-v2') as detail
from state s
union all
select kind, detail from problems;
