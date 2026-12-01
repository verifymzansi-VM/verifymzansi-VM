-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_staff_house_slots()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare answer jsonb;
begin
  perform internal.staff_actor('free_credit:view');
  select coalesce(jsonb_agg(jsonb_build_object('holder', h.holder, 'slots', h.slots, 'ends_at', h.ends_at)
      order by h.ends_at, h.holder), '[]'::jsonb)
    into answer
    from (select coalesce(internal.profile_public_name(p.display_name), 'An administrator') as holder,
        count(*) as slots, max(e.ends_at) as ends_at
      from private.entitlements e left join private.profiles p on p.account_id = e.owner_id
      where e.source = 'staff_grant' and e.status = 'active' and e.ends_at > statement_timestamp()
        and exists (select 1 from private.house_slot_events h where h.entitlement_id = e.id)
      group by e.owner_id, p.display_name) h;
  perform internal.staff_actor('free_credit:view');
  return jsonb_build_object('items', answer);
end;
$function$;
alter function internal.get_staff_house_slots() owner to postgres;
revoke all on function internal.get_staff_house_slots() from public;
grant execute on function internal.get_staff_house_slots() to authenticated;
