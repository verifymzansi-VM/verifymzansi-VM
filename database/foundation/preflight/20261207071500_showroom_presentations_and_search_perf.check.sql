-- Read-only preflight for updates/20261207071500_showroom_presentations_and_search_perf.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "showroom presentations and search perf:
-- update not applied". After the update it reads "showroom presentations and
-- search perf: already applied".
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.showroom_feed(jsonb)', 'ff23c44c009d6bd8bc4c1907ea3f180a', '090e1efb3c3551c0e7a3a0552e7dfc0e'),
    ('internal.search_post_cards(jsonb)', '59eb0d977dcc5eae5e4adaf20f5f420a', 'de29424736491b1d362613faa5fff4b1'),
    ('internal.search_posts(jsonb)', 'c58780b42b01f82bc5d86c7bd4a2fe68', '779c539f9db447f6828fa270fe286442')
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
  'showroom presentations and search perf: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; live posts: ' || (select count(*) from private.public_eligible_posts)
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
