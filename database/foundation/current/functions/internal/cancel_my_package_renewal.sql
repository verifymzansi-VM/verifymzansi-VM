-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.cancel_my_package_renewal(p_package_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); n integer;
begin
  if p_package_id is null then
    raise exception 'package required' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||actor::text, 707));
  update private.entitlements e set renewal_cancel_requested_at = coalesce(e.renewal_cancel_requested_at, statement_timestamp())
    where e.package_id = p_package_id and e.owner_id = actor and e.status = 'active'
      and e.starts_at > statement_timestamp();
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'no renewal of this package is waiting to start' using errcode='PT409',
      detail='package_renewal_not_waiting';
  end if;
  perform internal.price_draft_actor();
  return jsonb_build_object('success', true);
end;
$function$;
alter function internal.cancel_my_package_renewal(uuid) owner to postgres;
revoke all on function internal.cancel_my_package_renewal(uuid) from public;
grant execute on function internal.cancel_my_package_renewal(uuid) to authenticated;
