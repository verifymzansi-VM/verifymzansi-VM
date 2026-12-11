-- Read-only preflight for updates/20261211213000_main_button_and_surname_names.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "main button and names: update not
-- applied". After the update it reads "main button and names: already
-- applied". The counts show how many posts already hold a main button or an
-- app link (saved by the new forms, not yet shown) and how many members have
-- a name of two or more words (whose public name changes).
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.public_post_presentation_data(text,jsonb)', 'a07fefcadbed5f09ec48986f583008df', 'c690f4489033058eda4c18999e184b38'),
    ('internal.profile_public_name(text)', '4e5bc26d138b3abc6b7f33811e380c25', '106fba74c82baf04184271147da7e781')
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
  'main button and names: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; posts with a main button or app link: ' || (select count(*) from private.post_presentations pp
         where pp.data -> 'category_details' ?| array['primary_action', 'app_store_url', 'play_store_url', 'order_url']
            or pp.data -> 'event_details' ? 'primary_action'
            or pp.data ? 'primary_action')
    || '; members with a name of two or more words: ' || (select count(*) from private.profiles f
         where f.display_name ~ '\S\s+\S')
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
