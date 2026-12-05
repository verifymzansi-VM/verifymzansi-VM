-- Read-only preflight for updates/20261205214500_post_social_share_choice.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "social share: update not applied" with
-- choices 0. After the update it reads "social share: already applied".
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.consume_frontend_post_command(uuid)', 'ac18d7da42fe46c377abfbca8c2936c5', 'b661c504e9fb72d5a7394c68a7676e57'),
    ('internal.erase_closed_account(uuid,text)', '4ea5aedb2d558311a078dde54f93d402', '691c89da634c47d97de82ecd18bed619'),
    ('internal.frontend_privacy_export_data(uuid)', '4da498a9fcd5112b164f1f1b2f0f59a0', 'e9613ee1d4063df2b5513f850d7e6718'),
    ('internal.run_retention(integer)', '55c133c8f2f031c62aac57eca13fb3b5', 'dec83be8e04e5283c9c73c50afd88d2a')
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
  'social share: '
    || case when s.updated = s.total and to_regclass('private.post_social_share_events') is not null then 'already applied'
         when s.reviewed = s.total and to_regclass('private.post_social_share_events') is null then 'update not applied'
         else 'unexpected state' end
    || '; current posting terms: ' || coalesce((select c.version from private.posting_terms_current c where c.singleton), 'missing')
    || '; choices: ' || case when to_regclass('private.post_social_share_events') is null then '0 (table absent)'
         else (xpath('/row/n/text()', query_to_xml('select count(*) as n from private.post_social_share_events', false, true, '')))[1]::text end
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
