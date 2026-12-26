-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_posting_route_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); routes jsonb; changes jsonb;
begin
  select jsonb_agg(jsonb_build_object('route',v.route,'mode',internal.posting_route_mode(v.route),
      'changed_at',s.changed_at) order by v.place) into routes
    from (values(1,'shop_visit'),(2,'company')) v(place,route)
      left join private.posting_route_settings s on s.route=v.route;
  select coalesce(jsonb_agg(jsonb_build_object('route',e.route,'from_mode',e.from_mode,'to_mode',e.to_mode,
      'changed_by',e.changed_by,'reason',e.reason,'changed_at',e.changed_at) order by e.changed_at desc,e.id desc),'[]'::jsonb)
    into changes from (select * from private.posting_route_mode_events x order by x.changed_at desc,x.id desc limit 10) e;
  return jsonb_build_object('account_id',actor,'routes',routes,'recent_changes',changes);
end$function$;
alter function internal.get_posting_route_settings() owner to postgres;
revoke all on function internal.get_posting_route_settings() from public;
grant execute on function internal.get_posting_route_settings() to authenticated;
