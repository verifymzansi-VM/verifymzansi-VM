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
-- internal.video_copy_claim and internal.video_copies_health have the
-- reviewed bodies (update not applied) or the update's (already applied), and
-- counts live copy claims, the videos still converted to a separate '.hd.mp4'
-- file and (once applied) the withheld videos, whose files are private while
-- their post is taken down (the rollback refuses while any is). The new website has no
-- '.hd.mp4' code: when that count is above 0, run
-- `select api.requeue_video_copies();` and merge only once the copies job has
-- made those videos again and the count reads 0.
do $$begin
  set transaction read only;
end$$;
with expected(sig, reviewed, updated) as (values
  ('internal.claim_video_copy_jobs(integer)', '4eda05dbc12c86383cc15be32388011c', 'dc1085a8bd4c5899c419a839c132b831'),
  ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)', 'fa2c436b4a1d5dcc10da8d9e1901fa56', 'a4c2edfb32fb5a44157add899a271503'),
  ('internal.held_videos(uuid[])', '107ef4f525b4b4016ee3a38e3dec7108', '30d84f91ff59083c14f518d4253a32a1'),
  ('internal.moderate_post(uuid,integer,text,text,text,uuid)', '2a3cee5f6c04d1e6f4e27bfdb0274d74', '72506176f365cb9f4e120332941d14de'),
  ('internal.video_copy_claim(uuid,uuid)', '4eecb40bc5d07bd3ee70a7d66186cd6e', '779edbea7577b7e8dc2e3be424886cc0'),
  ('internal.video_copies_health()', '4f79e3f1f7a623041123ffdbcab37643', 'ba875bdfcffae8bf4863ab2af48a1bd0')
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
  'video copies simplify: '
    || case when s.not_applied then 'update not applied'
         when s.applied then 'already applied'
         else 'unexpected state' end
    || '; live copy claims: ' || (select count(*) from private.media_objects m
         where m.copy_token is not null and m.copy_lease_until > statement_timestamp())
    || '; converted to a separate file: ' || (select count(*) from private.media_objects m
         where m.converted_key is not null)
    || case when s.applied then '; withheld videos: ' || (select count(*)
         from private.media_objects m where (to_jsonb(m)->>'withheld_at') is not null) else '' end as detail
from state s
union all
select kind, detail from problems;
