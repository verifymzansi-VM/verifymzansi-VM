-- Read-only preflight for updates/20261201093857_b4_packages.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether the 12 replaced functions have the reviewed
-- bodies (update not applied) or the update's (already applied), and counts
-- the packages, the running ones, the team members on package grants (0
-- before the update) and the package renewals bought (0 before the update).
do $$begin
  set transaction read only;
end$$;
with expected(sig, reviewed, updated) as (values
  ('internal.manage_plan_member(uuid,text,text)', '285ce1cc4dc56a1e262811362a345da8', '002d7515706dfbbf6580db4a99491cd6'),
  ('internal.core_identity_guard()', '8d8ff75d485997d1dbcafe0bccc47d61', 'a6e27d2ebb37e49f179b2b7679339022'),
  ('internal.media_object_transition_guard()', 'e3add64969ae482cc7a65f147ecbcf42', 'b8d3afafd620d3f303ef7054bf70176b'),
  ('internal.refund_renewal_not_started(uuid,uuid)', '4d5c9cc568bfb4edd04da482d1a465dc', '86ac22dd99715fc44ad2f070aab04768'),
  ('internal.issue_slot_line_entitlements(uuid)', 'b81aadc5fd06b47c33fc96b81d49b586', 'f6c6b7c78fb0085a96476de6ab395395'),
  ('internal.claim_checkout_request(uuid,uuid)', '9d136593beb5f0e4aef35cb1f5fd5c75', 'd4888cb474ab79f2743c63d5adb52912'),
  ('internal.apply_provider_event(jsonb)', '3a7487b374df1d1334d007111fd1d97f', 'db7c1a08b3373651082bbad3162787e2'),
  ('internal.activate_staff_paid_payment(uuid,text)', '369ef2cc3b3a3139cfe83a3e7edb74eb', 'd72247d95bd24c8bb67c0f6758378e0e'),
  ('internal.run_slot_renewals(integer)', '287781841f49b3a0e2aa3a6d10280a5f', '743a4aed375e1f401142000ebe09fd22'),
  ('internal.claim_supported_notification_outbox(text[],integer)', '5956225673e82e882b257114e2b7d13a', '9db1592d57267bb54e9b34004c8cad6f'),
  ('internal.consume_frontend_post_command(uuid)', 'd765f1d3ae821aadea6f73e5f524b784', 'ac18d7da42fe46c377abfbca8c2936c5'),
  ('internal.slot_chain_end(uuid)', 'fe36eb29f4128a1eef3c967c9c501c76', 'cd8a7723258881556c6fd2dbc5f09093')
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
  'B4 packages: '
    || case when s.not_applied then 'update not applied'
         when s.applied then 'already applied'
         else 'unexpected state' end
    || '; packages: ' || (select count(*) from private.slot_packages)
    || '; running: ' || (select count(distinct e.package_id) from private.entitlements e
         where e.package_id is not null and e.status = 'active' and e.starts_at <= statement_timestamp()
           and e.ends_at > statement_timestamp())
    || '; team members on package grants: ' || (select count(*) from private.entitlement_members m
         join private.entitlements e on e.id = m.entitlement_id where e.package_id is not null)
    || '; renewals bought: ' || (select count(*) from private.payments p
         where p.snapshot->>'category' = 'slot_package_renewal') as detail
from state s
union all
select kind, detail from problems;
