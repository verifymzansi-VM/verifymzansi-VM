-- Read-only preflight for updates/20261130230100_staff_tools_and_closure_credit.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether the eleven replaced functions have the reviewed
-- bodies (update not applied) or the update's (already applied), and counts
-- the closed, not yet erased accounts (the credit hold applies to them from
-- the update on) and their unpaid invoices (left as they are: only closures
-- after the update cancel invoices).
do $$begin
  set transaction read only;
end$$;
with expected(sig, reviewed, updated) as (values
  ('internal.order_account_erasure(uuid,integer,uuid)', '7737a3b08c8be2a3115385db2dfe416b', 'b7bf8c96b8fac154f12adc3d2ec5dd5b'),
  ('internal.close_account_now(uuid,text,uuid)', '5d508e7a4d22edd7c09e8698c42a42be', '4890b77bc4f2fbbc1c30783907277514'),
  ('internal.account_erasure_hold(uuid)', 'd84c73cafadff7e431d14f90a8ee4c1b', '2f68c8282da8d17d0831394cda7226b5'),
  ('internal.run_account_erasures(integer)', 'a0178c6f0cf9ad67d9772cdba19c26ac', '1a8b446f7bfed523d9e2f9586c28a4f7'),
  ('internal.customer_invoice_system_void_guard()', 'a1d39d5a6c7b1d3eb7ca85bdf8b9533b', 'f36269d88c7ff8a9361efa277ebdd8f7'),
  ('internal.claim_frontend_privacy_notice()', 'ab583eeac94d2d46cee6344b5e0d6ef6', 'ae4931986929d08f9badd524ef624dd8'),
  ('internal.get_frontend_area_activity(text,integer)', '9be06bda12fd85ccd23bf0730b8ec66e', '6b99401d5791167f0c1b43fdc5005dad'),
  ('internal.get_frontend_staff_audit_page(jsonb)', '29da98feb492aae96c505dce256d40ab', 'eb8432ce7dcb17510868435a35562c50'),
  ('internal.staff_dashboard_overview()', '575b368298007e14e2935224362ac0b8', 'dc6c8b614ec04dd08a3bfb0006fb4c38'),
  ('internal.get_frontend_staff_moderation_queue(text,integer)', '6a2534b1db198b8296c9cf6c1512cdb1', '282716c413455afded61d3a783bd4807'),
  ('internal.process_frontend_privacy_request(uuid,integer,text,text,uuid,text)', '5768350a58e5996003bed441166eb0af', '38132e7fdbf8de479ebf462a71b4c40f')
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
  'staff tools: '
    || case when s.not_applied then 'update not applied'
         when s.applied then 'already applied'
         else 'unexpected state' end
    || '; closed accounts waiting for erasure: ' || (select count(*) from private.account_erasures e where e.erased_at is null)
    || '; their unpaid invoices: ' || (select count(*) from private.customer_invoices i
         join private.account_erasures e on e.user_id = i.account_id where e.erased_at is null and i.status = 'issued') as detail
from state s
union all
select kind, detail from problems;
