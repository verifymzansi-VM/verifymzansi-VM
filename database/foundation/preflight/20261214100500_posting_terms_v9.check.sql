-- Read-only preflight for updates/20261214100500_posting_terms_v9.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result is one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "current posting-v8 (update not applied);
-- posting-v9 not published; accounts that accepted posting-v9: 0", and only
-- after the website release that contains posting-v9 is deployed. After the
-- update it reads "current posting-v9 (update already applied); posting-v9
-- published; accounts that accepted posting-v9: N", N being how many members
-- have accepted it so far.
do $$begin
  set transaction read only;
end$$;
with t as (
  select (select c.version from private.posting_terms_current c where c.singleton) as current_version,
    (select v.document_hash from private.posting_terms_versions v where v.version = 'posting-v9') as v9_hash,
    to_regprocedure('internal.social_share_terms_versions()') is not null as sharing_applied
)
select 'summary' as kind,
  'current ' || coalesce(t.current_version, 'missing')
    || case t.current_version when 'posting-v8' then ' (update not applied)'
         when 'posting-v9' then ' (update already applied)' else ' (unexpected)' end
    || '; posting-v9 ' || case when t.v9_hash is null then 'not published'
         when t.v9_hash = 'hCbFz8tn6t8dbSh4GsW4bRC5t1FFY-K7e-tetdbiFmM' then 'published' else 'published with another document' end
    || '; accounts that accepted posting-v9: ' || (select count(*) from private.posting_terms_acceptances a where a.version = 'posting-v9')
    as detail
from t
union all
select 'problem', 'current posting terms are ' || coalesce(t.current_version, 'missing') || ', expected posting-v8 or posting-v9'
from t where t.current_version is null or t.current_version not in ('posting-v8', 'posting-v9')
union all
select 'problem', 'posting-v9 is published with another document'
from t where t.v9_hash is not null and t.v9_hash <> 'hCbFz8tn6t8dbSh4GsW4bRC5t1FFY-K7e-tetdbiFmM'
union all
select 'problem', 'the social share update is not applied (apply 20261205214500_post_social_share_choice.sql first)'
from t where not t.sharing_applied;
