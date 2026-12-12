-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.set_visit_coverage(p_city text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$

declare actor uuid:=internal.staff_actor('decision:approve'); recipient record;
begin
  if p_enabled is null or not exists(select 1 from private.cities where id=p_city)
    then raise exception 'choose a city' using errcode='22023';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_city,9254));
  if p_enabled then
    insert into private.visit_cities(city_id,changed_by) values(p_city,actor) on conflict do nothing;
    for recipient in delete from private.visit_alerts where city_id=p_city returning * loop
      if exists(select 1 from private.posts p join private.current_account_access a on a.id=p.owner_id
          where p.id=recipient.business_id and p.owner_id=recipient.owner_id and p.city_id=p_city and p.status not in('archived','sold')) then
        insert into private.notifications(account_id,kind,subject_id,post_id)
          values(recipient.owner_id,'business_check_update',recipient.business_id,recipient.business_id);
        perform internal.signal_owner_inbox(recipient.owner_id);
      end if;
    end loop;
  else
    delete from private.visit_cities where city_id=p_city;
  end if;
  perform internal.staff_actor('decision:approve');
  return jsonb_build_object('ok',true);
end
$function$;
alter function internal.set_visit_coverage(text,boolean) owner to postgres;
revoke all on function internal.set_visit_coverage(text,boolean) from public;
grant execute on function internal.set_visit_coverage(text,boolean) to authenticated;
