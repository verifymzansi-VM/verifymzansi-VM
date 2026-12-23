-- Read-only preflight for updates/20261223171000_complete_staff_audit_log.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "complete staff audit log:
-- update not applied". After the update it reads "complete staff audit log:
-- already applied".
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select * from (values
    ('internal.get_frontend_staff_audit_page(jsonb)', 'eb8432ce7dcb17510868435a35562c50', 'a8e6215a584d4d16dcc5ab8c9e728500', (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.get_frontend_staff_audit_page(jsonb)'))),
    ('internal.staff_audit_page(jsonb)', '444e420d9958b85e01271da2e31be420', 'f48598fe159ecac495f08a5e20b9dbdd', (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.staff_audit_page(jsonb)'))),
    ('private.frontend_staff_nonpayment_audit_events', '3688de42784c3d474c109138e263ecb5', '57cc44fd737aa8e7728227fda5a296c9', md5(pg_get_viewdef(to_regclass('private.frontend_staff_nonpayment_audit_events')))),
    ('private.frontend_staff_audit_events', '79d4c93c1637629c23a46f077320addb', '21ba2236d807ecba62438002ab3823a6', md5(pg_get_viewdef(to_regclass('private.frontend_staff_audit_events'))))
  ) v(sig, reviewed, updated, body)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total,
    (select count(*) from unnest(array['internal.audit_reason(text)', 'internal.audit_action_needs_payments(text)', 'internal.audit_organisation_label(text,uuid)']) f
      where to_regprocedure(f) is not null) as helpers
  from bodies
)
select 'summary' as kind,
  'complete staff audit log: '
    || case when s.updated = s.total and s.helpers = 3 then 'already applied'
         when s.reviewed = s.total and s.helpers = 0 then 'update not applied'
         else 'unexpected state' end
    || '; roles that see payment entries: ' || coalesce((select string_agg(c.role, ', ' order by c.role)
         from private.staff_capabilities c where c.capability = 'payments:view'), 'none')
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
