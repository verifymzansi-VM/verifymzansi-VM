-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.check_seen_conflict(x private.frontend_business_checks, verifier uuid, t timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform internal.validate_seen_hour(t);
  perform pg_advisory_xact_lock(9325,(extract(epoch from t)/3600)::integer);
  if verifier is not null and x.seen_method='video' and not exists(select 1 from private.viewing_lines where viewing_lines.verifier=$2)
    then raise exception 'verifier unavailable' using errcode='PT409';end if;
  if t=any(internal.unavailable_viewing_hours(x.owner_id,verifier,x.id,x.seen_method='video')) then
    raise exception 'appointment conflict' using errcode='PT409';
  end if;
end$function$;
alter function internal.check_seen_conflict(private.frontend_business_checks,uuid,timestamp with time zone) owner to postgres;
revoke all on function internal.check_seen_conflict(private.frontend_business_checks,uuid,timestamp with time zone) from public;
