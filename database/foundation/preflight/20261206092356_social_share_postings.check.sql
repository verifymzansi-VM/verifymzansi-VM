-- Read-only preflight for updates/20261206092356_social_share_postings.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "social share postings: update not
-- applied" with marks 0. After the update it reads "social share postings:
-- already applied".
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.retention_social_share(integer)', 'db14d7b3967eb6f0ded8176a1890b15a', 'b44f3e70aef47486fb49095b2ebd9fe2')
  ) v(sig, reviewed, updated)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total
  from bodies
)
select 'summary' as kind,
  'social share postings: '
    || case when s.updated = s.total and to_regclass('private.social_share_posting_events') is not null then 'already applied'
         when s.reviewed = s.total and to_regclass('private.social_share_posting_events') is null then 'update not applied'
         else 'unexpected state' end
    || '; shareable answers table: ' || case when to_regclass('private.post_social_share_events') is null then 'missing' else 'present' end
    || '; marks: ' || case when to_regclass('private.social_share_posting_events') is null then '0 (table absent)'
         else (xpath('/row/n/text()', query_to_xml('select count(*) as n from private.social_share_posting_events', false, true, '')))[1]::text end
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
