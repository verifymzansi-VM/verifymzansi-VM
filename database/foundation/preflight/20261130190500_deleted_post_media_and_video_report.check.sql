-- Read-only preflight for updates/20261130190500_deleted_post_media_and_video_report.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether internal.delete_post and
-- internal.complete_frontend_video_upload have the reviewed bodies (update not
-- applied) or the update's (already applied), and counts the stored files that
-- belong to no post, hold, profile or organisation yet wait for the day after
-- their unlink (they go at the next clean-up either way).
do $$begin
  set transaction read only;
end$$;
with expected(sig, reviewed, updated) as (values
  ('internal.delete_post(uuid,integer)', '009322bbbd81a75ceaa3ec8fe3f4fef3', '547ede863e26cf603feb75e079554203'),
  ('internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb)', '253bc5ca5f4c9f8d85484e9a8bdfb7b7', 'd8c83c6aeda8ea7a27d1efba2ddb6d81')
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
  'deleted post media: '
    || case when s.not_applied then 'update not applied'
         when s.applied then 'already applied'
         else 'unexpected state' end
    || '; unused files waiting for the day after their unlink: ' || (select count(*) from private.media_objects m
         where m.state = 'ready' and m.unlinked_at is not null and not internal.media_object_in_use(m.id)) as detail
from state s
union all
select kind, detail from problems;
