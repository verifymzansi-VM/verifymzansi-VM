-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.za_notice_end(p_from timestamp with time zone)
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare day date := (p_from at time zone 'Africa/Johannesburg')::date; counted integer := 0;
begin
  if p_from is null then return null; end if;
  while counted < 20 loop
    day := day + 1;
    if internal.za_business_day(day) then counted := counted + 1; end if;
  end loop;
  return day;
end;
$function$;
alter function internal.za_notice_end(timestamp with time zone) owner to postgres;
revoke all on function internal.za_notice_end(timestamp with time zone) from public;
