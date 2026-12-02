-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.requeue_video_copies()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare gave_up integer; converted integer;
begin
  update private.media_objects m set copy_attempt = 0, copy_given_back = 0, copy_token = null,
      copy_lease_until = null
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics gave_up = row_count;
  update private.media_objects m set copied_at = null,
      copy_attempt = 0, copy_given_back = 0, copy_token = null, copy_lease_until = null
    where m.kind = 'video' and m.state = 'ready' and m.converted_key is not null
      and m.copied_at is not null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics converted = row_count;
  return jsonb_build_object('gave_up', gave_up, 'converted_before', converted);
end;
$function$;
alter function internal.requeue_video_copies() owner to postgres;
revoke all on function internal.requeue_video_copies() from public;
grant execute on function internal.requeue_video_copies() to service_role;
