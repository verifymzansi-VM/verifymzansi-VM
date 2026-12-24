-- Read-only preflight for updates/20261224061318_more_messages_per_post.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "messages per post: update not applied". After
-- the update it reads "messages per post: already applied".
do $$begin
  set transaction read only;
end$$;
with state as (
  select (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure('internal.submit_enquiry(uuid,uuid,uuid,text,text,text,text)')) as body,
    (select a.free_quantity from private.cost_allowances a where a.metric='worker_requests_day') as requests
)
select 'summary' as kind,
  'messages per post: '
    || case body when 'bfbbb38b2338fc25191f8c55fc4a0efb' then 'already applied'
         when '235acdb7074250bc15aeabc4e14f1a0f' then 'update not applied'
         else 'unexpected state' end
    || '; website requests a day on record: ' || coalesce(requests::text,'none') as detail
from state
union all
select 'problem', 'internal.submit_enquiry(uuid,uuid,uuid,text,text,text,text) is neither the reviewed body nor the update''s (md5 '
    || coalesce(body,'missing') || '); do not apply the update'
  from state where body is null or body not in('235acdb7074250bc15aeabc4e14f1a0f','bfbbb38b2338fc25191f8c55fc4a0efb');
