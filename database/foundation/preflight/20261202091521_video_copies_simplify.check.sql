-- Read-only preflight for updates/20261202091521_video_copies_simplify.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether internal.claim_video_copy_jobs,
-- internal.record_video_copies, internal.held_videos, internal.moderate_post,
-- internal.video_copy_claim, internal.video_copies_health,
-- internal.requeue_video_copies and internal.submit_post have the reviewed bodies (update not applied)
-- or the update's (already applied), and counts live copy claims, the videos
-- (not deleted) still converted to a separate '.hd.mp4' file and (once
-- applied) the withheld videos, whose files are private while their post is
-- taken down, and the moves not recorded (the rollback refuses while either
-- count is above 0). The new website has no '.hd.mp4' code, so the update
-- refuses while that count is above 0 (a problem row says so): run
-- `select api.requeue_video_copies();` and apply only once the copies job has
-- made those videos again and the count reads 0.
do $$begin
  set transaction read only;
end$$;
with expected(sig, reviewed, updated) as (values
  ('internal.claim_video_copy_jobs(integer)', '4eda05dbc12c86383cc15be32388011c', '1af9ab3c4d7b1b67405373d9a9ad5804'),
  ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)', 'fa2c436b4a1d5dcc10da8d9e1901fa56', 'a4c2edfb32fb5a44157add899a271503'),
  ('internal.held_videos(uuid[])', '107ef4f525b4b4016ee3a38e3dec7108', '30d84f91ff59083c14f518d4253a32a1'),
  ('internal.moderate_post(uuid,integer,text,text,text,uuid)', '2a3cee5f6c04d1e6f4e27bfdb0274d74', '951d84e72631c5ac7a6888f6aaaf5a27'),
  ('internal.video_copy_claim(uuid,uuid)', '4eecb40bc5d07bd3ee70a7d66186cd6e', '04a5b1e87995f03b9f1adde33d4b8546'),
  ('internal.video_copies_health()', '4f79e3f1f7a623041123ffdbcab37643', 'ba875bdfcffae8bf4863ab2af48a1bd0'),
  ('internal.requeue_video_copies()', '8cccf34ecff0665d60611c7d5eaf89dd', '62c628244ce29562d37969fe18026185'),
  ('internal.submit_post(uuid,integer)', '56b073acfb683f53c9ae5639a3f0fa0e', 'a9901fa47665d628d7f1d6ce1d23093c')
),
bodies as (
  select e.*, (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p
    where p.oid = to_regprocedure(e.sig)) as body
  from expected e
),
state as (
  select bool_and(body is not distinct from reviewed) as not_applied,
    bool_and(body is not distinct from updated) as applied,
    (select count(*) from private.media_objects m
      where m.converted_key is not null and m.state <> 'deleted') as converted
  from bodies
),
problems as (
  select 'problem' as kind,
    sig || ' is neither the reviewed body nor the update''s (md5 ' || coalesce(body, 'absent') || '); do not apply the update' as detail
  from bodies
  where body is distinct from reviewed and body is distinct from updated
  union all
  select 'problem', 'a video still has a separate converted file; run select api.requeue_video_copies(); and wait for the copies job; do not apply the update'
  from state s
  where s.not_applied and s.converted > 0
)
select 'summary' as kind,
  'video copies simplify: '
    || case when s.not_applied then 'update not applied'
         when s.applied then 'already applied'
         else 'unexpected state' end
    || '; live copy claims: ' || (select count(*) from private.media_objects m
         where m.copy_token is not null and m.copy_lease_until > statement_timestamp())
    || '; converted to a separate file: ' || s.converted
    || case when s.applied then '; withheld videos: ' || (select count(*)
         from private.media_objects m where (to_jsonb(m)->>'withheld_at') is not null)
         || '; unrecorded moves: ' || (select count(*)
         from private.media_objects m where (to_jsonb(m)->>'withheld_move_until') is not null)
       else '' end as detail
from state s
union all
select kind, detail from problems;
