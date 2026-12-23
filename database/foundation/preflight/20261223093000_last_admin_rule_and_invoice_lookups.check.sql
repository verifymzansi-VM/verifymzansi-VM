-- Read-only preflight for updates/20261223093000_last_admin_rule_and_invoice_lookups.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "last admin rule and invoice lookups:
-- update not applied". After the update it reads "last admin rule and invoice lookups:
-- already applied". "admins who can work" counts the active admins with account
-- access and a verified authenticator app.
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.staff_last_admin_guard()', '437810f4331f32eccdd5a22b5231ba1a', '93dda2731023d0d049e9d028b9481a55'),
    ('internal.get_staff_invoice_customer(text)', '6a57d5ad1c9ab0ff8cd97c991afd38b7', '02bf833c18fd5c05cfa621ff54503242')
  ) v(sig, reviewed, updated)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total
  from bodies
),
admins as (
  select r.user_id from private.staff_roles r where r.role = 'admin' and r.revoked_at is null
)
select 'summary' as kind,
  'last admin rule and invoice lookups: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; active admins: ' || (select count(*) from admins)
    || '; admins who can work: ' || (select count(*) from admins a
         join private.current_account_access x on x.id = a.user_id
         where exists (select 1 from auth.mfa_factors f where f.user_id = a.user_id
           and f.factor_type = 'totp' and f.status = 'verified'))
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
