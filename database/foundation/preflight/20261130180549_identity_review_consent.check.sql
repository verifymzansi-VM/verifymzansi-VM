-- Read-only preflight for updates/20261130180549_identity_review_consent.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied". It reports counts
-- only, never a stored value.
--
-- The summary says whether the commands the update replaces have their
-- reviewed bodies and the consent pieces (the commands with the argument, the
-- helper, the new service command and six columns) are absent (update not
-- applied), or everything is the update's (already applied), and counts:
-- - "ID photos waiting for a selfie": completed ID photo receipts, not yet
--   expired, whose case has no submission from them yet. From the update such
--   a member is refused at the selfie (the ID photo carries no consent) until
--   the receipt expires (24 hours after it was made) and they send the ID
--   photo again. Best applied while it is 0.
-- - "open phone links with the ID photo": links made in the last 15 minutes
--   that would take an ID photo; from the update they cannot (the member makes
--   a new link).
-- - after the update, "submissions with consent" and "ID photos with consent".
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.reserve_frontend_verification_upload(uuid,text,text,text,text)', '9fb531bbc935aa42bc32cd9a0301d6e6', null),
    ('api.reserve_frontend_verification_upload(uuid,text,text,text,text)', 'a4c5578a4af9de914c88a3c5358252ba', null),
    ('internal.start_capture_handoff(text,text,text,boolean)', '991dc65708416c59905ee4427ac14130', null),
    ('api.start_capture_handoff(text,text,text,boolean)', '2540154d1d2341c08d166db4e447bdea', null),
    ('internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer)', 'b8d825cea8120b23aebfc42bb3f3b1ce', null),
    ('api.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer)', '74f78f3961f476273614a8c8b22da8cc', '74f78f3961f476273614a8c8b22da8cc'),
    ('internal.reserve_handoff_verification_upload(text,uuid,uuid,text,text,boolean)', '502cab5a3994fe4ad683a082cfbeb131', '999f959c27b20b04286522bf97cd5859'),
    ('internal.complete_frontend_verification_upload(uuid,uuid,text,text,integer,jsonb,integer)', '737041e48e8be2f17d7eb0e4a3dd2ba3', '850c91bead2d87b52a35c03e5a5aea44'),
    ('internal.verification_submission_immutable()', '87a91a6a54fa8e9b01fbf538517d3cb3', '39cee8eb422280c377d786b1084c44e9'),
    ('internal.identity_review_consent_version()', null, '66095f7f2c8cfb640ace9dc44e5fa1e8'),
    ('internal.reserve_frontend_verification_upload(uuid,text,text,text,text,text)', null, '3e3caf40369a703c1c7ba07355a1b6fe'),
    ('api.reserve_frontend_verification_upload(uuid,text,text,text,text,text)', null, '264fded5415b48c54b69097836aa67e3'),
    ('internal.start_capture_handoff(text,text,text,boolean,text)', null, '52ba36d974a59a6fd69119eea6d95c20'),
    ('api.start_capture_handoff(text,text,text,boolean,text)', null, 'b86d5a3f1c419d25fb37c22f88f5b32f'),
    ('internal.register_identity_submission(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text,timestamp with time zone)', null, '97b7a32d600974661b7367642768d603'),
    ('api.register_identity_submission_with_consent(uuid,integer,uuid,uuid,text,text,jsonb,uuid,integer,text)', null, 'c2a34ded9b4f6a768ad36aeab920fb31')
  ) v(sig, reviewed, updated)
),
shape as (
  select count(*)::integer as present from pg_attribute a
  where a.attname in ('consent_version', 'consented_at') and not a.attisdropped
    and a.attrelid in ('private.frontend_verification_uploads'::regclass, 'private.capture_handoffs'::regclass,
      'private.verification_identity_submissions'::regclass)
),
state as (
  select
    count(*) filter (where b.body is not distinct from b.reviewed) as reviewed,
    count(*) filter (where b.body is not distinct from b.updated) as updated,
    count(*) as total,
    (select present from shape) as present
  from bodies b
)
select 'summary' as kind,
  'identity review consent: '
    || case when s.updated = s.total and s.present = 6 then 'already applied'
         when s.reviewed = s.total and s.present = 0 then 'update not applied'
         else 'unexpected state' end
    || '; ID photos waiting for a selfie: ' || (select count(*) from private.frontend_verification_uploads u
         where u.purpose = 'id_front' and u.completed_at is not null and u.expires_at > statement_timestamp()
           and u.fingerprint is not null)
    || '; open phone links with the ID photo: ' || (select count(*) from private.capture_handoffs h
         where h.expects_id and h.expires_at > statement_timestamp())
    -- The columns exist only after the update, so they are read through
    -- query_to_xml, which runs only on this branch.
    || case when s.updated = s.total and s.present = 6
         then '; submissions with consent: ' || (xpath('/row/n/text()', query_to_xml(
             'select count(*) as n from private.verification_identity_submissions where consent_version is not null', false, true, '')))[1]::text
           || '; ID photos with consent: ' || (xpath('/row/n/text()', query_to_xml(
             'select count(*) as n from private.frontend_verification_uploads where consent_version is not null', false, true, '')))[1]::text
         else '' end as detail
from state s
union all
select 'problem', sig || ' is not the reviewed body or the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated
union all
select 'problem', 'only part of the update is present'
  from state s
  where not exists (select 1 from bodies where body is distinct from reviewed and body is distinct from updated)
    and not ((s.reviewed = s.total and s.present = 0) or (s.updated = s.total and s.present = 6));
