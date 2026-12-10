-- Read-only preflight for updates/20261210104628_quieter_scheduled_jobs.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "quieter scheduled jobs: update not applied". After
-- the update it reads "quieter scheduled jobs: already applied".
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.list_reconcilable_payments(integer)', '1b57a44a8df95030317a71e46d90d2b7', '6401cd19f7ca9ddbd3c73432f4dfb4a6'),
    ('internal.claim_supported_notification_outbox(text[],integer)', '9fcd14913cb3c2c214b7b4c7eb88c296', '42ae45458ea73d1a02da1817d2476306'),
    ('internal.scheduled_job_catalogue()', '64487ac2aa106de196e413992e126488', '69cac13a017bb7ee1f654e9befa946c3'),
    ('internal.run_database_sweeps(boolean)', null, '3df9d31460620557b142f5fd6c360f01')
  ) v(sig, reviewed, updated)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total,
    case when to_regclass('cron.job') is null then 0 else
      (xpath('/row/n/text()', query_to_xml('select count(*) as n from cron.job where active and jobname in (''vm_database_sweeps'',''vm_database_cleanups'')', false, true, '')))[1]::text::int end
      as scheduled
  from bodies
)
select 'summary' as kind,
  'quieter scheduled jobs: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; payments to check: ' || (select count(*) from private.payments
      where status in ('pending','failed','expired','cancelled') and provider_request_id is not null
        and created_at > statement_timestamp() - interval '14 days')
    || '; database sweeps scheduled: ' || s.scheduled
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated
union all
select 'problem', 'pg_cron is not available in this database, so the database sweeps cannot be scheduled; do not apply the update'
  where not exists(select 1 from pg_available_extensions where name = 'pg_cron')
union all
-- After the update both jobs must be scheduled and active: the Workers no
-- longer run these sweeps.
select 'problem', 'the database sweeps are not scheduled (' || s.scheduled
    || ' of 2 pg_cron jobs active); the sweeps are not running'
  from state s where s.updated = s.total and s.scheduled < 2;
