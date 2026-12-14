-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.schedule_viewing_call(p_case uuid, p_expected timestamp with time zone, p_scheduled timestamp with time zone, p_phone text, p_generation text DEFAULT NULL::text, p_nonce uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('case:claim');x private.frontend_business_checks;c private.evidence_cases;now_at timestamptz;line text;
begin
  x:=internal.lock_frontend_seen_case(p_case);actor:=internal.staff_actor('case:claim');now_at:=clock_timestamp();
  if x.owner_id=actor then raise exception 'self review is not allowed' using errcode='42501';end if;
  if x.updated_at is distinct from p_expected or x.visit_report is not null then raise exception 'business check changed' using errcode='PT409';end if;
  perform internal.check_seen_conflict(x,actor,p_scheduled);
  if x.assigned_to is distinct from actor then
    if x.assigned_to is not null then perform internal.staff_actor('decision:approve');end if;
    select * into c from private.evidence_cases where id=x.id;
    perform internal.assert_evidence_claim(c,actor,p_generation,p_nonce);
  end if;
  if x.seen_method='video' then
    perform internal.staff_actor('evidence:view');
    line:=internal.reserve_viewing_line(x.id,p_phone,p_scheduled);
  elsif p_phone is not null then raise exception 'appointment conflict' using errcode='PT409';end if;
  if x.seen_method='video' and x.scheduled_for=p_scheduled and x.assigned_to=actor and line is distinct from x.caller_phone then
    update private.frontend_business_checks set caller_phone=line,updated_at=now_at where id=x.id;
  elsif x.scheduled_for is null and x.available_slots=array[to_char(p_scheduled at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')] then
    update private.frontend_business_checks set assigned_to=actor,scheduled_for=p_scheduled,caller_phone=line,proposed_phone=null,proposed_for=null,proposed_by=null,updated_at=now_at where id=x.id;
  else
    if x.scheduled_for=p_scheduled or x.proposed_for=p_scheduled then raise exception 'choose another hour' using errcode='PT409';end if;
    update private.frontend_business_checks set proposed_phone=line,proposed_by=actor,proposed_for=p_scheduled,updated_at=now_at where id=x.id;
    insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
      values(x.id,actor,'staff','Can you make a one-hour check on '||to_char(p_scheduled at time zone 'Africa/Johannesburg','DD Mon YYYY at HH24:MI')||' SAST? Open the booking to respond.');
  end if;
  perform internal.staff_actor('case:claim');
  return jsonb_build_object('ok',true,'updatedAt',now_at);
end$function$;
alter function internal.schedule_viewing_call(uuid,timestamp with time zone,timestamp with time zone,text,text,uuid) owner to postgres;
revoke all on function internal.schedule_viewing_call(uuid,timestamp with time zone,timestamp with time zone,text,text,uuid) from public;
grant execute on function internal.schedule_viewing_call(uuid,timestamp with time zone,timestamp with time zone,text,text,uuid) to authenticated;
