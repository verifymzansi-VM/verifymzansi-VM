-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.validate_seen_hour(t timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if t is null or not isfinite(t) or t<=clock_timestamp() or t>clock_timestamp()+interval '30 days'
    or t<>date_trunc('hour',t) or extract(hour from t at time zone 'Africa/Johannesburg') not between 10 and 16
    then raise exception 'choose a future working hour' using errcode='22023';end if;
  -- Closed on Sundays and on South African public holidays.
  if extract(isodow from t at time zone 'Africa/Johannesburg')=7
    or internal.is_sa_public_holiday((t at time zone 'Africa/Johannesburg')::date)
    then raise exception 'choose a future working day' using errcode='22023';end if;
end$function$;
alter function internal.validate_seen_hour(timestamp with time zone) owner to postgres;
revoke all on function internal.validate_seen_hour(timestamp with time zone) from public;
