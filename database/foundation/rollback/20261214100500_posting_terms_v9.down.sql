-- Reviewed rollback for updates/20261214100500_posting_terms_v9.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so.
--
-- It makes posting-v8 the current posting terms again and restores
-- internal.social_share_terms_versions() to its previous body. The posting-v9
-- row stays (published terms are immutable) and acceptances of posting-v9 stay
-- as history; members accept posting-v8 again before their next submission or
-- edit only if they have not accepted it before. The website release with
-- posting-v9 serves either version, so it can stay deployed. Social media
-- sharing stays offered under posting-v8. It refuses (55000) unless posting-v9
-- is current.
begin;
set local lock_timeout='5s';

do $$begin
  if (select c.version from private.posting_terms_current c where c.singleton for update) is distinct from 'posting-v9' then
    raise exception 'rollback precondition: posting-v9 is not the current posting terms' using errcode='55000';
  end if;
end$$;

update private.posting_terms_current set version='posting-v8' where singleton and version='posting-v9';

create or replace function internal.social_share_terms_versions()
 returns text[]
 language sql
 stable
 set search_path to 'pg_catalog'
as $function$
  select array['posting-v8']::text[];
$function$;
alter function internal.social_share_terms_versions() owner to postgres;
revoke all on function internal.social_share_terms_versions() from public;

do $$begin
  if (select c.version from private.posting_terms_current c where c.singleton) is distinct from 'posting-v8' then
    raise exception 'posting-v8 was not made current again';
  end if;
end$$;
commit;
