-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.closure_notice_ends_at(p_user uuid, p_closed timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select (internal.za_notice_end(coalesce((select max(r.received_at) from private.account_erasure_requests l
      join private.privacy_requests r on r.id = l.request_id
      where l.user_id = p_user and r.received_at <= p_closed), p_closed)) + 1)::timestamp
    at time zone 'Africa/Johannesburg';
$function$;
alter function internal.closure_notice_ends_at(uuid,timestamp with time zone) owner to postgres;
revoke all on function internal.closure_notice_ends_at(uuid,timestamp with time zone) from public;
