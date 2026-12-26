-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.set_posting_route_mode(p_route text, p_mode text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); clean_reason text:=btrim(p_reason);
  before_mode text;
begin
  if p_route is null or p_route not in('shop_visit','company') then
    raise exception 'posting route required' using errcode='22023'; end if;
  if p_mode is null or p_mode not in('off','existing_only','on') then
    raise exception 'posting route mode required' using errcode='22023'; end if;
  if clean_reason is null or char_length(clean_reason) not between 5 and 500
    or clean_reason ~ U&'[\0001-\001F\007F\202A-\202E\2066-\2069\FEFF]' then
    raise exception 'posting route mode reason required' using errcode='22023'; end if;
  if p_mode<>'off' then
    raise exception 'this posting route is not available yet' using errcode='PT409',
      detail='posting_route_not_ready'; end if;
  insert into private.posting_route_settings(route,mode) values(p_route,p_mode) on conflict (route) do nothing;
  if not found then
    select s.mode into strict before_mode from private.posting_route_settings s where s.route=p_route for update;
  end if;
  if before_mode is distinct from p_mode then
    update private.posting_route_settings set mode=p_mode,changed_at=statement_timestamp() where route=p_route;
    insert into private.posting_route_mode_events(route,from_mode,to_mode,changed_by,reason)
      values(p_route,before_mode,p_mode,actor,clean_reason);
  end if;
  perform internal.staff_actor('posting_route:configure');
  return jsonb_build_object('route',p_route,'mode',p_mode,'changed',before_mode is distinct from p_mode);
end$function$;
alter function internal.set_posting_route_mode(text,text,text) owner to postgres;
revoke all on function internal.set_posting_route_mode(text,text,text) from public;
grant execute on function internal.set_posting_route_mode(text,text,text) to authenticated;
