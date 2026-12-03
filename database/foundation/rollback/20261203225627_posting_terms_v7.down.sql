-- Reviewed rollback for updates/20261203225627_posting_terms_v7.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so.
--
-- It makes posting-v6 the current posting terms again. The posting-v7 row
-- stays (published terms are immutable) and acceptances of posting-v7 stay as
-- history; members accept posting-v6 again before their next submission or
-- edit only if they have not accepted it before. The website release with
-- posting-v7 serves either version, so it can stay deployed. It refuses
-- (55000) unless posting-v7 is current.
begin;
set local lock_timeout='5s';

do $$begin
  if (select c.version from private.posting_terms_current c where c.singleton for update) is distinct from 'posting-v7' then
    raise exception 'rollback precondition: posting-v7 is not the current posting terms' using errcode='55000';
  end if;
end$$;

update private.posting_terms_current set version='posting-v6' where singleton and version='posting-v7';

do $$begin
  if (select c.version from private.posting_terms_current c where c.singleton) is distinct from 'posting-v6' then
    raise exception 'posting-v6 was not made current again';
  end if;
end$$;
commit;
