-- Posting terms posting-v7: the institution badge and sponsored places (launch
-- checklist item 88, plan B5). Publishes posting-v7 and makes it current, in
-- one transaction.
--
-- posting-v7 (src/lib/legal/terms-documents/posting-v7.json, canonical hash
-- pinned below and in src/lib/legal/terms-documents/catalogue.json) is
-- posting-v6 plus: what the "Member of" an institution badge means (the
-- institution confirmed the membership; VerifyMzansi checks the person's ID,
-- not the membership; paid posts and that organisation's own sponsored
-- places only); what an organisation (an institution or a sponsor) sees,
-- with the business's consent; and that a programme we
-- suspend (for example for abuse) ends its sponsored places at once, as
-- internal.organisation_sponsorship_rules and internal.finish_sponsorship do
-- (the places are revoked, their posts hidden as expired). It also states each
-- package and enforcement rule once instead of twice, and drops the old
-- "standard placement" line about free posts.
--
-- It changes only private.posting_terms_versions (one new row) and
-- private.posting_terms_current: no function, table, grant, plan, price,
-- payment or acceptance. Every member then accepts posting-v7 once before
-- their next submission or edit; new payments record posting-v7 with their
-- cooling-off consent. Run again, it changes nothing.
--
-- It refuses (55000) unless posting-v6 (or posting-v7) is current, posting-v7
-- is absent or published with the hash below, and the sponsors and
-- institutions update (20261203200027_sponsors_and_institutions.sql, which
-- posting-v7 describes) is applied.
--
-- ORDER: website-first. Apply it straight AFTER the website release that
-- contains posting-v7.json is deployed. That release serves posting-v6 or
-- posting-v7, whichever the database says is current; an earlier website
-- knows no posting-v7 and would refuse the current terms (no post could be
-- submitted or edited) until it is replaced.
-- Read-only preflight: ../preflight/20261203225627_posting_terms_v7.check.sql.
-- Rollback: ../rollback/20261203225627_posting_terms_v7.down.sql.
begin;
set local lock_timeout='5s';

do $$
declare current_version text; v7_hash text;
begin
  select c.version into current_version from private.posting_terms_current c where c.singleton for update;
  if current_version is null or current_version not in('posting-v6','posting-v7') then
    raise exception 'posting-v7 precondition: current posting terms are %, expected posting-v6',
      coalesce(current_version,'missing') using errcode='55000';
  end if;
  select v.document_hash into v7_hash from private.posting_terms_versions v where v.version='posting-v7';
  if v7_hash is not null and v7_hash<>'LSR8LKX3bez0ozupjL1O6x3PJqULYSjl3KoIj3BJ7PY' then
    raise exception 'posting-v7 is already published with a different document' using errcode='55000';
  end if;
  if to_regprocedure('internal.organisation_tag_visible(uuid,uuid)') is null then
    raise exception 'posting-v7 precondition: apply 20261203200027_sponsors_and_institutions.sql first'
      using errcode='55000';
  end if;
end$$;

insert into private.posting_terms_versions(version,document_hash) values('posting-v7','LSR8LKX3bez0ozupjL1O6x3PJqULYSjl3KoIj3BJ7PY')
  on conflict(version) do nothing;

update private.posting_terms_current set version='posting-v7' where singleton and version<>'posting-v7';

do $$begin
  if not exists(select 1 from private.posting_terms_versions v
      where v.version='posting-v7' and v.document_hash='LSR8LKX3bez0ozupjL1O6x3PJqULYSjl3KoIj3BJ7PY') then
    raise exception 'posting-v7 was not published';
  end if;
  if (select c.version from private.posting_terms_current c where c.singleton) is distinct from 'posting-v7' then
    raise exception 'posting-v7 was not made current';
  end if;
end$$;
commit;
