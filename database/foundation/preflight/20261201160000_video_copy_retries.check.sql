-- Read-only preflight for updates/20261201160000_video_copy_retries.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether internal.record_video_copies,
-- internal.finalize_media and internal.moderate_post have the reviewed bodies
-- (update not applied) or the
-- update's (already applied), and counts the posted videos waiting for copies,
-- those that gave up after three tries, and those converted to a separate
-- '.hd.mp4' file (api.requeue_video_copies sends both of the last two through
-- the job again once the new website is live).
do $$begin
  set transaction read only;
end$$;
with expected(sig, reviewed, updated) as (values
  ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)', 'c5fd63cc84ece2387f825562b0c870a0', 'fa2c436b4a1d5dcc10da8d9e1901fa56'),
  ('internal.finalize_media(uuid,integer,text,text,integer,integer)', '533419a72ea0057c668ac6aff819f2cd', '437986d8daff609f68bb2cfcadd76789'),
  ('internal.moderate_post(uuid,integer,text,text,text,uuid)', '10379c34d9570cdd28e07eed9d099ff9', '2a3cee5f6c04d1e6f4e27bfdb0274d74'),
  ('internal.complete_frontend_video_upload(uuid,integer,text,text,integer,jsonb)', 'd8c83c6aeda8ea7a27d1efba2ddb6d81', '65ecf56e24623d3fe118ce3468101d75')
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
videos as (
  select m.* from private.media_objects m
  where m.kind = 'video' and m.state = 'ready'
    and exists (select 1 from private.post_media pm where pm.object_id = m.id)
),
problems as (
  select 'problem' as kind,
    sig || ' is neither the reviewed body nor the update''s (md5 ' || coalesce(body, 'absent') || '); do not apply the update' as detail
  from bodies
  where body is distinct from reviewed and body is distinct from updated
)
select 'summary' as kind,
  'video copy retries: '
    || case when s.not_applied then 'update not applied'
         when s.applied then 'already applied'
         else 'unexpected state' end
    || '; waiting for copies: ' || (select count(*) from videos v where v.copied_at is null and v.copy_attempt < 3)
    || '; gave up: ' || (select count(*) from videos v where v.copied_at is null and v.copy_attempt >= 3)
    || '; converted to a separate file: ' || (select count(*) from videos v where v.converted_key is not null) as detail
from state s
union all
select kind, detail from problems;
