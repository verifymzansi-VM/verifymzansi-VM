-- Read-only preflight for updates/20261204101513_partner_programme.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied" with every count 0
-- (the live website's strict readers then never see the new fields).
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.frontend_privacy_export_data(uuid)', '6f3ddf9c21b43378c4026790522dee7d', '4da498a9fcd5112b164f1f1b2f0f59a0'),
    ('internal.get_frontend_partner_admin()', '0cb0d98d06162be7a9d34fe902127f4f', 'c0bb98a27742f30a00f9d4975544e5d2'),
    ('internal.my_partner_dashboard()', '5b8673477522e4e9360bf3f7de7e43ff', '5fc6096e202cc6dc55f831e1de68f8b2'),
    ('internal.partner_commission_guard()', 'a856ad39d36572068cf94647e3611eb1', '702f8c10a88c73afb5bd3f86ce5aedfa'),
    ('internal.payment_delivery_commission(uuid)', '173b97b47147f69d097daba72def56d9', '3703e545a484a08b9f5565938c84dc43'),
    ('internal.payment_partner_commission()', 'e99f071fae090328566a61186843c6e2', '1939f756b4dcd078ff3e7b994c88cf14'),
    ('internal.retention_commerce(integer)', '755823787c716f14012a64aad254134d', '271dd861aa8041d505ce9e5ebc55c6f0'),
    ('internal.staff_decide_commission(uuid,text,text,text)', '32779667cba3e8278505ab58acd19522', 'd028148a971cf61e525cb1b95254ddee'),
    ('internal.staff_save_partner(uuid,text,text,integer,text)', '84211230f68fc91ae0bc3e5545b64ede', 'a98783433580f31a5d2b51c918317a4b')
  ) v(sig, reviewed, updated)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total
  from bodies
)
select 'summary' as kind,
  'partner programme: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; partners: ' || (select count(*) from private.partners)
    || ', active partners: ' || (select count(*) from private.partners where status = 'active')
    || ', commissions: ' || (select count(*) from private.partner_commissions)
    || ', referred accounts: ' || (select count(*) from private.account_acquisitions where partner_id is not null) as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
