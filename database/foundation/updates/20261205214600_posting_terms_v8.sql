-- Posting terms posting-v8: sharing posts on our social media (social media
-- plan, WP6). Publishes posting-v8 and makes it current, in one transaction.
--
-- posting-v8 (src/lib/legal/terms-documents/posting-v8.json, canonical hash
-- pinned below and in src/lib/legal/terms-documents/catalogue.json) is
-- posting-v7 with two changes: the licence paragraph of "Promotion &
-- distribution rights" no longer covers publishing a post, or a link to it,
-- on our own social media accounts (that needs the poster's yes for that
-- post), and a new section "Sharing your post on our social media"
-- (social-share) says what a yes covers, what we leave out, the people shown
-- in the media, removal within 5 working days after a change to no, and that
-- sharing is our editorial choice, free and not an endorsement.
--
-- It changes only private.posting_terms_versions (one new row) and
-- private.posting_terms_current: no function, table, grant, plan, price,
-- payment or acceptance. Every member then accepts posting-v8 once before
-- their next submission or edit; new payments record posting-v8 with their
-- cooling-off consent. Once it is current, internal.social_share_terms_versions()
-- (20261205214500_post_social_share_choice.sql) offers social media sharing:
-- the create forms ask the question and the dashboard shows the answer. Run
-- again, it changes nothing.
--
-- It refuses (55000) unless posting-v7 (or posting-v8) is current, posting-v8
-- is absent or published with the hash below, and the social share update
-- (20261205214500_post_social_share_choice.sql) is applied.
--
-- ORDER: website-first. Apply it straight AFTER the website release that
-- contains posting-v8.json is deployed. That release serves posting-v7 or
-- posting-v8, whichever the database says is current; an earlier website
-- knows no posting-v8 and would refuse the current terms (no post could be
-- submitted or edited) until it is replaced.
-- Read-only preflight: ../preflight/20261205214600_posting_terms_v8.check.sql.
-- Rollback: ../rollback/20261205214600_posting_terms_v8.down.sql.
begin;
set local lock_timeout='5s';

do $$
declare current_version text; v8_hash text;
begin
  select c.version into current_version from private.posting_terms_current c where c.singleton for update;
  if current_version is null or current_version not in('posting-v7','posting-v8') then
    raise exception 'posting-v8 precondition: current posting terms are %, expected posting-v7',
      coalesce(current_version,'missing') using errcode='55000';
  end if;
  select v.document_hash into v8_hash from private.posting_terms_versions v where v.version='posting-v8';
  if v8_hash is not null and v8_hash<>'g_BuVTpXt59Uq1obnIdX9g2Ni9-4uyKDp3kY1S3PFyk' then
    raise exception 'posting-v8 is already published with a different document' using errcode='55000';
  end if;
  if to_regprocedure('internal.social_share_terms_versions()') is null then
    raise exception 'posting-v8 precondition: apply 20261205214500_post_social_share_choice.sql first'
      using errcode='55000';
  end if;
end$$;

insert into private.posting_terms_versions(version,document_hash) values('posting-v8','g_BuVTpXt59Uq1obnIdX9g2Ni9-4uyKDp3kY1S3PFyk')
  on conflict(version) do nothing;

update private.posting_terms_current set version='posting-v8' where singleton and version<>'posting-v8';

do $$begin
  if not exists(select 1 from private.posting_terms_versions v
      where v.version='posting-v8' and v.document_hash='g_BuVTpXt59Uq1obnIdX9g2Ni9-4uyKDp3kY1S3PFyk') then
    raise exception 'posting-v8 was not published';
  end if;
  if (select c.version from private.posting_terms_current c where c.singleton) is distinct from 'posting-v8' then
    raise exception 'posting-v8 was not made current';
  end if;
end$$;
commit;
