-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.check_seen_conflict(x private.frontend_business_checks, verifier uuid, t timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform internal.validate_seen_hour(t);
  perform pg_advisory_xact_lock(hashtextextended(verifier::text,9325));
  if exists(select 1 from private.frontend_business_checks b where b.id<>x.id and b.kind='seen'
    and b.status in ('pending','info_requested') and (b.assigned_to=verifier or b.owner_id=x.owner_id)
    and b.scheduled_for>t-interval '1 hour' and b.scheduled_for<t+interval '1 hour')
    then raise exception 'appointment conflict' using errcode='PT409';end if;
end$function$;
alter function internal.check_seen_conflict(private.frontend_business_checks,uuid,timestamp with time zone) owner to postgres;
revoke all on function internal.check_seen_conflict(private.frontend_business_checks,uuid,timestamp with time zone) from public;
