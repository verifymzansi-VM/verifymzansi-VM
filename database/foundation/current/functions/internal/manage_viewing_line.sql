-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.manage_viewing_line(p_phone text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('decision:approve');
begin
  if p_phone is null or p_phone !~ '^[+]27[1-9][0-9]{8}$' or p_enabled is null then
    raise exception 'invalid viewing line' using errcode='22023';end if;
  if p_enabled then
    insert into private.viewing_lines(phone,verifier) values(p_phone,actor) on conflict do nothing;
  else
    perform 1 from private.viewing_lines where phone=p_phone for update;
    if exists(select 1 from private.frontend_business_checks b where b.status in ('pending','info_requested') and b.visit_report is null
      and ((b.caller_phone=p_phone and b.scheduled_for+interval '1 hour'>clock_timestamp())
        or (b.proposed_phone=p_phone and b.proposed_for>clock_timestamp()))) then
      raise exception 'appointment conflict' using errcode='PT409';end if;
    delete from private.viewing_lines where phone=p_phone;
  end if;
  perform internal.staff_actor('decision:approve');
  return jsonb_build_object('ok',true);
end$function$;
alter function internal.manage_viewing_line(text,boolean) owner to postgres;
revoke all on function internal.manage_viewing_line(text,boolean) from public;
grant execute on function internal.manage_viewing_line(text,boolean) to authenticated;
