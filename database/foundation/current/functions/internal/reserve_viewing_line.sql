-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.reserve_viewing_line(p_case uuid, p_phone text, t timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare chosen text;
begin
  perform pg_advisory_xact_lock(9325,(extract(epoch from t)/3600)::integer);
  select l.phone into chosen from private.viewing_lines l where (p_phone is null or l.phone=p_phone)
    and not exists(select 1 from private.frontend_business_checks b where b.kind='seen'
      and b.status in('pending','info_requested') and b.id<>p_case and
      ((b.caller_phone=l.phone and b.scheduled_for between t-interval '59 minutes' and t+interval '59 minutes')
        or (b.proposed_phone=l.phone and b.proposed_for between t-interval '59 minutes' and t+interval '59 minutes')))
    order by l.added_at,l.phone limit 1 for share;
  if chosen is null then raise exception 'appointment conflict' using errcode='PT409';end if;
  return chosen;
end$function$;
alter function internal.reserve_viewing_line(uuid,text,timestamp with time zone) owner to postgres;
revoke all on function internal.reserve_viewing_line(uuid,text,timestamp with time zone) from public;
