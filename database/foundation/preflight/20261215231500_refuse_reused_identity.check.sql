-- Read-only preflight for updates/20261215231500_refuse_reused_identity.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "refuse reused identity: update not
-- applied". After the update it reads "refuse reused identity: already
-- applied". The count is of ID checks now waiting for a person whose ID number
-- is banned or verified on another account (staff can only send those back).
do $$begin
  set transaction read only;
end$$;
with state as (
  select
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.assess_identity_upload(uuid,text,text,text)')) as assess,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.identity_check_askable(private.identity_checks)')) as askable,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
      where p.oid = to_regprocedure('internal.identity_check_summary(private.identity_checks)')) as summary
)
select 'summary' as kind,
  'refuse reused identity: '
    || case
         when s.assess = 'ec8355fe3797a0ecdc58a0d8494c1cb5' and s.askable = 'd20f9a978f86377e47054bb3df9efb86' and s.summary = 'ad5432395ff703cc50be3f319a463e2a' then 'already applied'
         when s.assess = 'af2b7b7c47b9ff76165a4e8f1b436559' and s.askable = 'f8828a3db145e346fcceefc7d259b2f5'
           and s.summary = '73fdd37368b8112a6e0af490a29e935c' then 'update not applied'
         else 'unexpected state' end
    || '; reused or banned ID numbers waiting for a person: ' || (select count(*)
         from private.verification_current_submissions v
         join private.verification_identity_submissions x on x.id = v.submission_id
         where exists (select 1 from private.banned_identities b
                 where b.identity_hmac = x.identity_hmac and b.retain_until > clock_timestamp())
            or exists (select 1 from private.accepted_identity_facts f
                 where f.identity_hmac = x.identity_hmac and f.owner_id <> x.owner_id and f.revoked_at is null))
    as detail
from state s
union all
select 'problem', 'internal.assess_identity_upload(uuid,text,text,text) is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.assess, 'missing') || '); do not apply the update'
  from state s where s.assess is distinct from 'af2b7b7c47b9ff76165a4e8f1b436559' and s.assess is distinct from 'ec8355fe3797a0ecdc58a0d8494c1cb5'
union all
select 'problem', 'internal.identity_check_askable(private.identity_checks) is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.askable, 'missing') || '); do not apply the update'
  from state s where s.askable is distinct from 'f8828a3db145e346fcceefc7d259b2f5' and s.askable is distinct from 'd20f9a978f86377e47054bb3df9efb86'
union all
select 'problem', 'internal.identity_check_summary(private.identity_checks) is neither the reviewed body nor the update''s (md5 '
    || coalesce(s.summary, 'missing') || '); do not apply the update'
  from state s where s.summary is distinct from '73fdd37368b8112a6e0af490a29e935c' and s.summary is distinct from 'ad5432395ff703cc50be3f319a463e2a';
