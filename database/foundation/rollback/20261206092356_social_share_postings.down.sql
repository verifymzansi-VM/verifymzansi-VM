-- Reviewed rollback for updates/20261206092356_social_share_postings.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. Revert the website release first
-- (it calls the new commands), then run this.
-- It refuses (55000) unless the replaced function has the update's body. It
-- puts back the earlier body byte for byte, drops the new commands and drops
-- the table with the staff marks. Those marks say where shared posts are still
-- on our social media accounts: before running this, note every post the
-- staff page lists as posted (api.list_social_share_postings), so no share is
-- left up unseen.
begin;
set local lock_timeout='5s';

do $$
declare body record;
begin
  for body in select * from (values
      ('internal.retention_social_share(integer)', 'db14d7b3967eb6f0ded8176a1890b15a', 'b44f3e70aef47486fb49095b2ebd9fe2')
    ) v(sig, reviewed, applied) loop
    if (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig)) is distinct from body.applied then
      raise exception 'social share postings rollback precondition: % is not the update''s body', body.sig using errcode='55000';
    end if;
  end loop;
end$$;

CREATE OR REPLACE FUNCTION internal.retention_social_share(p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare n integer;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023'; end if;
  delete from private.post_social_share_events e where e.id in (
    select s.id from private.post_social_share_events s join private.account_erasures x on x.user_id = s.account_id
    where x.closed_at <= statement_timestamp() - interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id = s.account_id and h.released_at is null)
    order by s.recorded_at, s.id limit p_limit);
  get diagnostics n = row_count;
  return n;
end;
$function$;
alter function internal.retention_social_share(integer) owner to postgres;
revoke all on function internal.retention_social_share(integer) from public;

drop function if exists api.list_social_share_postings(integer);
drop function if exists api.clear_social_share_posting(uuid,text);
drop function if exists api.mark_social_share_posting(uuid,text);
drop function if exists internal.list_social_share_postings(integer);
drop function if exists internal.change_social_share_posting(uuid,text,boolean);
drop function if exists internal.post_social_shareable(uuid);
drop table if exists private.social_share_posting_events;
commit;
