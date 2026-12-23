-- Read-only preflight for updates/20261223192600_audit_log_admin_page_entries.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "audit log admin page entries:
-- update not applied" and the roles are "admin". After the update it reads
-- "audit log admin page entries: already applied".
do $$begin
  set transaction read only;
end$$;
with state as (
  select (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.audit_action_needs_payments(text)')) as body
)
select 'summary' as kind,
  'audit log admin page entries: '
    || case when s.body = '25d0426e889d9e24c61955564a8b943d' then 'already applied'
         when s.body = '2fb26839e79bedf984b47e3ce646942e' then 'update not applied'
         else 'unexpected state' end
    || '; roles that see these entries: ' || coalesce((select string_agg(c.role, ', ' order by c.role)
         from private.staff_capabilities c where c.capability = 'payments:view'), 'none')
    as detail
from state s
union all
select 'problem', 'internal.audit_action_needs_payments(text) is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from state where body is null or body not in ('2fb26839e79bedf984b47e3ce646942e', '25d0426e889d9e24c61955564a8b943d');
