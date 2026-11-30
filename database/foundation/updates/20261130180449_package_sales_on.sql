-- Multi-listing packages go on sale (launch checklist item 89; the owner's
-- answer to question Q10 of 28 November 2026: "Switch it on. Do not put any
-- restrictions.").
--
-- The database's packages sales switch, private.slot_package_sales (one row,
-- added off by 20261114154823_slot_packages.sql and read by
-- internal.slot_packages_on_sale()), is turned on with its reason and time.
-- Nothing else changes: no command, argument, grant, function body or other
-- row. Every limit already in the commands stays as it is (minimum slots,
-- the online maximum per payment, invoices for larger orders); the update adds
-- none.
--
-- The website already shows the Multi-listing page and the package checkout
-- (PACKAGES_ON_SALE in src/lib/constants/pricing.ts is on); while the switch
-- is off they refuse payment and invoices with "Multi-listing packages are not
-- on sale yet." From this update they follow the switch and sell.
--
-- Precondition: the switch row exists with its reviewed columns, and the
-- current posting terms state the package rules (posting-v6 or later), as
-- src/lib/legal/published-posting-terms.test.ts asks of any update that turns
-- the switch on. Applying it again changes nothing (the time and reason of
-- the first application stay).
--
-- ORDER: apply-first (or any time): the live website already reads the
-- switch, and nothing in this pull request needs it.
-- Read-only preflight: ../preflight/20261130180449_package_sales_on.check.sql.
-- To switch packages off again, write a forward update.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare terms text;
begin
  if to_regclass('private.slot_package_sales') is null
    or to_regprocedure('internal.slot_packages_on_sale()') is null then
    raise exception 'package sales precondition: apply 20261114154823_slot_packages.sql first' using errcode='55000';
  end if;
  if (select count(*) from pg_attribute a where a.attrelid='private.slot_package_sales'::regclass
      and a.attname in ('singleton','on_sale','changed_at','reason') and a.attnum>0 and not a.attisdropped)<>4 then
    raise exception 'package sales precondition: private.slot_package_sales is not the reviewed table' using errcode='55000';
  end if;
  if (select count(*) from private.slot_package_sales)<>1
    or not exists(select 1 from private.slot_package_sales s where s.singleton) then
    raise exception 'package sales precondition: the switch row is missing' using errcode='55000';
  end if;
  select c.version into terms from private.posting_terms_current c where c.singleton;
  if terms is null or terms in ('posting-v1','posting-v2','posting-v3','posting-v4','posting-v5') then
    raise exception 'package sales precondition: current posting terms are %, which do not state the package rules',
      coalesce(terms,'missing') using errcode='55000';
  end if;
end$$;

update private.slot_package_sales
  set on_sale=true, changed_at=statement_timestamp(),
    reason='Owner decision Q10, 28 November 2026: Multi-listing packages on sale now, with no extra limits (launch checklist item 89)'
  where singleton and not on_sale;

do $$begin
  if not internal.slot_packages_on_sale() then
    raise exception 'package sales were not switched on';
  end if;
end$$;

commit;
