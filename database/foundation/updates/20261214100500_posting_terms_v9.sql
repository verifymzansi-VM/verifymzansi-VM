-- Posting terms posting-v9: South African ID-only verification wording and
-- "Viewed by VerifyMzansi" badges. Publishes posting-v9, adds it to
-- internal.social_share_terms_versions(), and makes it current, in one
-- transaction.
--
-- posting-v9 (src/lib/legal/terms-documents/posting-v9.json, canonical hash
-- pinned below and in src/lib/legal/terms-documents/catalogue.json) is
-- posting-v8 with two clarifications matching live platform operations:
-- 1. ID review accepts a South African ID (Smart ID card or green barcoded ID
--    book) only — passports and foreign documents are not accepted;
-- 2. Verification badges use the live "Viewed by VerifyMzansi" badge wording
--    (replacing the older "Seen by VerifyMzansi" stickers wording).
--
-- It publishes one new row in private.posting_terms_versions, replaces
-- internal.social_share_terms_versions() to include posting-v9 alongside
-- posting-v8 (so social media sharing stays offered once posting-v9 is
-- current), and updates private.posting_terms_current to posting-v9. No API
-- command, argument, table, grant, plan, price, payment or existing acceptance
-- changes. Every member then accepts posting-v9 once before their next
-- submission or edit; new payments record posting-v9 with their cooling-off
-- consent. Run again, it changes nothing.
--
-- It refuses (55000) unless posting-v8 (or posting-v9) is current, posting-v9
-- is absent or published with the hash below, and the social share update
-- (20261205214500_post_social_share_choice.sql) is applied.
--
-- ORDER: website-first. Apply it straight AFTER the website release that
-- contains posting-v9.json is deployed. That release serves posting-v8 or
-- posting-v9, whichever the database says is current; an earlier website
-- knows no posting-v9 and would refuse the current terms until it is replaced.
-- Read-only preflight: ../preflight/20261214100500_posting_terms_v9.check.sql.
-- Rollback: ../rollback/20261214100500_posting_terms_v9.down.sql.
begin;
set local lock_timeout='5s';

do $$
declare current_version text; v9_hash text;
begin
  select c.version into current_version from private.posting_terms_current c where c.singleton for update;
  if current_version is null or current_version not in('posting-v8','posting-v9') then
    raise exception 'posting-v9 precondition: current posting terms are %, expected posting-v8',
      coalesce(current_version,'missing') using errcode='55000';
  end if;
  select v.document_hash into v9_hash from private.posting_terms_versions v where v.version='posting-v9';
  if v9_hash is not null and v9_hash<>'hCbFz8tn6t8dbSh4GsW4bRC5t1FFY-K7e-tetdbiFmM' then
    raise exception 'posting-v9 is already published with a different document' using errcode='55000';
  end if;
  if to_regprocedure('internal.social_share_terms_versions()') is null then
    raise exception 'posting-v9 precondition: apply 20261205214500_post_social_share_choice.sql first'
      using errcode='55000';
  end if;
end$$;

create or replace function internal.social_share_terms_versions()
 returns text[]
 language sql
 stable
 set search_path to 'pg_catalog'
as $function$
  select array['posting-v8', 'posting-v9']::text[];
$function$;
alter function internal.social_share_terms_versions() owner to postgres;
revoke all on function internal.social_share_terms_versions() from public;

insert into private.posting_terms_versions(version,document_hash) values('posting-v9','hCbFz8tn6t8dbSh4GsW4bRC5t1FFY-K7e-tetdbiFmM')
  on conflict(version) do nothing;

update private.posting_terms_current set version='posting-v9' where singleton and version<>'posting-v9';

do $$begin
  if not exists(select 1 from private.posting_terms_versions v
      where v.version='posting-v9' and v.document_hash='hCbFz8tn6t8dbSh4GsW4bRC5t1FFY-K7e-tetdbiFmM') then
    raise exception 'posting-v9 was not published';
  end if;
  if (select c.version from private.posting_terms_current c where c.singleton) is distinct from 'posting-v9' then
    raise exception 'posting-v9 was not made current';
  end if;
  if not ('posting-v8' = any(internal.social_share_terms_versions())
      and 'posting-v9' = any(internal.social_share_terms_versions())) then
    raise exception 'posting-v9 does not offer social media sharing';
  end if;
end$$;
commit;
