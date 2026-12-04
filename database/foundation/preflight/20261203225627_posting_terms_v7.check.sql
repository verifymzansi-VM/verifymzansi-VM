-- Read-only preflight for updates/20261203225627_posting_terms_v7.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result is one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "current posting-v6 (update not applied);
-- posting-v7 not published; accounts that accepted posting-v7: 0", and only
-- after the website release that contains posting-v7 is deployed. After the
-- update it reads "current posting-v7 (update already applied); posting-v7
-- published; accounts that accepted posting-v7: N", N being how many members
-- have accepted it so far.
do $$begin
  set transaction read only;
end$$;
with t as (
  select (select c.version from private.posting_terms_current c where c.singleton) as current_version,
    (select v.document_hash from private.posting_terms_versions v where v.version = 'posting-v7') as v7_hash,
    to_regprocedure('internal.organisation_tag_visible(uuid,uuid)') is not null as institutions_applied
)
select 'summary' as kind,
  'current ' || coalesce(t.current_version, 'missing')
    || case t.current_version when 'posting-v6' then ' (update not applied)'
         when 'posting-v7' then ' (update already applied)' else ' (unexpected)' end
    || '; posting-v7 ' || case when t.v7_hash is null then 'not published'
         when t.v7_hash = 'LSR8LKX3bez0ozupjL1O6x3PJqULYSjl3KoIj3BJ7PY' then 'published' else 'published with another document' end
    || '; accounts that accepted posting-v7: ' || (select count(*) from private.posting_terms_acceptances a where a.version = 'posting-v7')
    as detail
from t
union all
select 'problem', 'current posting terms are ' || coalesce(t.current_version, 'missing') || ', expected posting-v6 or posting-v7'
from t where t.current_version is null or t.current_version not in ('posting-v6', 'posting-v7')
union all
select 'problem', 'posting-v7 is published with another document'
from t where t.v7_hash is not null and t.v7_hash <> 'LSR8LKX3bez0ozupjL1O6x3PJqULYSjl3KoIj3BJ7PY'
union all
select 'problem', 'the sponsors and institutions update is not applied (apply 20261203200027_sponsors_and_institutions.sql first)'
from t where not t.institutions_applied;
