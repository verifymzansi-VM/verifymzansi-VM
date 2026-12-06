-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.retention_social_share(p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare n integer; marks integer;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023'; end if;
  delete from private.post_social_share_events e where e.id in (
    select s.id from private.post_social_share_events s join private.account_erasures x on x.user_id = s.account_id
    where x.closed_at <= statement_timestamp() - interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id = s.account_id and h.released_at is null)
    order by s.recorded_at, s.id limit p_limit);
  get diagnostics n = row_count;
  -- 20261206092356_social_share_postings.sql: staff marks.
  delete from private.social_share_posting_events e where e.id in (
    select s.id from private.social_share_posting_events s
    where exists(select 1 from private.social_share_posting_events r
        where r.post_id = s.post_id and r.platform = s.platform and r.action = 'removed'
          and r.recorded_at < statement_timestamp() - interval '12 months'
          and (r.recorded_at, r.id) >= (s.recorded_at, s.id))
    order by s.recorded_at, s.id limit p_limit);
  get diagnostics marks = row_count;
  return n + marks;
end;
$function$;
alter function internal.retention_social_share(integer) owner to postgres;
revoke all on function internal.retention_social_share(integer) from public;
