-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.set_visit_alert(p_business uuid, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$

declare actor uuid:=internal.price_draft_actor(); city text;
begin
  perform internal.lock_verification_subject(actor);
  select city_id into city from private.posts where id=p_business and owner_id=actor and kind='business'
    and edit_of is null and status not in('archived','sold') for update;
  if city is null or p_enabled is null then raise exception 'business city required' using errcode='PT404'; end if;
  perform pg_advisory_xact_lock(hashtextextended(city,9254));
  delete from private.visit_alerts where business_id=p_business;
  if p_enabled then
    if exists(select 1 from private.visit_cities where city_id=city) then raise exception 'visits available' using errcode='PT409';end if;
    insert into private.visit_alerts values(p_business,actor,city);
  end if;
  return jsonb_build_object('ok',true);
end
$function$;
alter function internal.set_visit_alert(uuid,boolean) owner to postgres;
revoke all on function internal.set_visit_alert(uuid,boolean) from public;
grant execute on function internal.set_visit_alert(uuid,boolean) to authenticated;
