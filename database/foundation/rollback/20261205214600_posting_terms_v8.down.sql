-- Reviewed rollback for updates/20261205214600_posting_terms_v8.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so.
--
-- It makes posting-v7 the current posting terms again. The posting-v8 row
-- stays (published terms are immutable) and acceptances of posting-v8 stay as
-- history; members accept posting-v7 again before their next submission or
-- edit only if they have not accepted it before. The website release with
-- posting-v8 serves either version, so it can stay deployed. Social media
-- sharing is then no longer offered: the website hides the question and the
-- dashboard line, and the database refuses Yes; answers already given stay
-- recorded. It refuses (55000) unless posting-v8 is current.
begin;
set local lock_timeout='5s';

do $$begin
  if (select c.version from private.posting_terms_current c where c.singleton for update) is distinct from 'posting-v8' then
    raise exception 'rollback precondition: posting-v8 is not the current posting terms' using errcode='55000';
  end if;
end$$;

update private.posting_terms_current set version='posting-v7' where singleton and version='posting-v8';

do $$begin
  if (select c.version from private.posting_terms_current c where c.singleton) is distinct from 'posting-v7' then
    raise exception 'posting-v7 was not made current again';
  end if;
end$$;
commit;
