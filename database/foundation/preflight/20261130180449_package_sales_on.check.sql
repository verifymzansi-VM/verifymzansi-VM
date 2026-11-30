-- Read-only preflight for updates/20261130180449_package_sales_on.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "update not applied".
--
-- The summary says whether the packages sales switch is off (update not
-- applied) or on (already applied), when and why it last changed, the current
-- posting terms, and counts packages and package payments (both 0 before the
-- first sale). A missing switch row, or posting terms older than posting-v6
-- (they do not state the package rules), is a problem row.
do $$begin
  set transaction read only;
end$$;
with switch as (
  select s.on_sale, s.changed_at, s.reason from private.slot_package_sales s where s.singleton
),
terms as (
  select c.version from private.posting_terms_current c where c.singleton
)
select 'summary' as kind,
  'package sales: '
    || case (select on_sale from switch) when true then 'already applied (on sale)'
         when false then 'update not applied (off)' else 'unexpected state (no switch row)' end
    || '; last changed: ' || coalesce((select to_char(changed_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' from switch), 'never')
    || '; reason: ' || coalesce((select reason from switch), 'none')
    || '; posting terms: ' || coalesce((select version from terms), 'missing')
    || '; packages: ' || (select count(*) from private.slot_packages)
    || '; package payments: ' || (select count(*) from private.payment_lines l where l.slot_count > 1) as detail
union all
select 'problem', 'the packages sales switch row is missing; do not apply the update'
  where not exists (select 1 from switch)
union all
select 'problem', 'current posting terms are ' || coalesce((select version from terms), 'missing')
    || ', which do not state the package rules; do not apply the update'
  where coalesce((select version from terms), 'missing')
    in ('missing', 'posting-v1', 'posting-v2', 'posting-v3', 'posting-v4', 'posting-v5');
