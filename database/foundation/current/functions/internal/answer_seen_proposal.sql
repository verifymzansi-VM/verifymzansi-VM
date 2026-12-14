-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.answer_seen_proposal(p_business uuid, p_case uuid, p_expected timestamp with time zone, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$

declare actor uuid:=internal.price_draft_actor(); x private.frontend_business_checks;
begin
  x:=internal.lock_frontend_seen_case(p_case);
  if x.business_id<>p_business or x.owner_id<>actor then raise exception 'owner required' using errcode='42501';end if;
  if x.updated_at is distinct from p_expected or x.visit_report is not null or x.proposed_for is null or p_accept is null
    then raise exception 'booking changed' using errcode='PT409'; end if;
  if p_accept then
    if not internal.frontend_business_identity_reviewed(actor) then raise exception 'reviewed owner required' using errcode='PT409';end if;
    if not exists(select 1 from private.staff_roles r join private.staff_capabilities c on c.role=r.role and c.capability='case:claim'
        join private.current_account_access a on a.id=r.user_id where r.user_id=x.proposed_by and r.revoked_at is null)
      then raise exception 'verifier unavailable' using errcode='PT409'; end if;
    perform internal.check_seen_conflict(x,x.proposed_by,x.proposed_for);
    if x.seen_method='video' then x.proposed_phone:=internal.reserve_viewing_line(x.id,x.proposed_phone,x.proposed_for);end if;
  end if;
  update private.frontend_business_checks set caller_phone=case when p_accept then x.proposed_phone else x.caller_phone end,proposed_phone=null,proposed_for=null,proposed_by=null,updated_at=clock_timestamp(),
    scheduled_for=case when p_accept then x.proposed_for else x.scheduled_for end,
    assigned_to=case when p_accept then x.proposed_by else x.assigned_to end where id=x.id;
  insert into private.frontend_business_check_messages(check_id,author_id,author_role,body)
    values(x.id,actor,'owner',case when p_accept then 'I accepted the proposed time.' else 'I cannot make the proposed time. Please offer another hour.' end);
  return jsonb_build_object('ok',true);
end
$function$;
alter function internal.answer_seen_proposal(uuid,uuid,timestamp with time zone,boolean) owner to postgres;
revoke all on function internal.answer_seen_proposal(uuid,uuid,timestamp with time zone,boolean) from public;
grant execute on function internal.answer_seen_proposal(uuid,uuid,timestamp with time zone,boolean) to authenticated;
