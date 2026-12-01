-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_package_team_copy()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  insert into private.entitlement_members (entitlement_id, member_id, added_by)
    select distinct on (m.member_id) new.id, m.member_id, m.added_by
    from private.entitlement_members m join private.entitlements e on e.id = m.entitlement_id
    where e.package_id = new.package_id and e.id <> new.id
    order by m.member_id, m.created_at
  on conflict do nothing;
  return null;
end;
$function$;
alter function internal.slot_package_team_copy() owner to postgres;
revoke all on function internal.slot_package_team_copy() from public;
