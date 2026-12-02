-- Read-only preflight for updates/20261201090000_video_light_copies.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether internal.get_public_post, internal.showroom_feed
-- and internal.search_post_cards have the reviewed bodies (update not
-- applied) or the update's (already applied), and counts the ready videos
-- posts use (each gets copies, newest first, once the website runs).
do $$begin
  set transaction read only;
end$$;
with expected(sig, reviewed, updated) as (values
  ('internal.get_public_post(uuid)', '474d4b8c99272d9ef97d883fb6623e32', 'e487895fc28a71c4cf2beff6c5923420'),
  ('internal.showroom_feed(jsonb)', '405f59b149292741ecd6f5d4138ea489', 'ff23c44c009d6bd8bc4c1907ea3f180a'),
  ('internal.search_post_cards(jsonb)', '4d8eb454d3e5650e8bf9f553ae0c0b50', '59eb0d977dcc5eae5e4adaf20f5f420a')
),
bodies as (
  select e.*, (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
    where p.oid = to_regprocedure(e.sig)) as body
  from expected e
),
state as (
  select bool_and(body is not distinct from reviewed) as not_applied,
    bool_and(body is not distinct from updated) as applied
  from bodies
),
problems as (
  select 'problem' as kind,
    sig || ' is neither the reviewed body nor the update''s (md5 ' || coalesce(body, 'absent') || '); do not apply the update' as detail
  from bodies
  where body is distinct from reviewed and body is distinct from updated
)
select 'summary' as kind,
  'video light copies: '
    || case when s.not_applied then 'update not applied'
         when s.applied then 'already applied'
         else 'unexpected state' end
    || '; posted videos to copy: ' || (select count(*) from private.media_objects m
         where m.kind = 'video' and m.state = 'ready'
           and exists (select 1 from private.post_media pm where pm.object_id = m.id)) as detail
from state s
union all
select kind, detail from problems;
