-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.org_update_affiliation(p_affiliation uuid, p_action text, p_value text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; f private.organisation_affiliations; until date;
begin
  select * into f from private.organisation_affiliations where id=p_affiliation;
  if not found then raise exception 'affiliation not found' using errcode='PT404',detail='affiliation_unavailable'; end if;
  actor:=internal.organisation_actor(f.organisation_id);
  select * into f from private.organisation_affiliations where id=f.id for update;
  actor:=internal.organisation_actor(f.organisation_id);
  if f.status<>'active' then
    raise exception 'affiliation is not active' using errcode='PT409',detail='affiliation_state'; end if;
  if p_action='revoke' then
    perform internal.organisation_reason(p_value);
    update private.organisation_affiliations set status='revoked',revoked_at=statement_timestamp(),revoked_by=actor,
      revoke_reason=p_value where id=f.id returning * into f;
    perform internal.notify_account(f.account_id,'organisation_affiliation_ended',f.id,f.post_id,f.organisation_id);
    perform internal.queue_organisation_email('organisation_membership_ended',f.id,f.account_id,
      'organisation_membership_ended:'||f.id);
  elsif p_action='set_type' then
    -- Fixed wording only: "Member of" or "Part of the {programme} programme".
    if p_value is null or p_value not in('participant','member') then
      raise exception 'unknown affiliation type' using errcode='22023',detail='affiliation_invalid'; end if;
    update private.organisation_affiliations set affiliation_type=p_value where id=f.id returning * into f;
  elsif p_action='set_member_until' then
    -- A date from today on (South African time), or none.
    if p_value is not null and p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'valid date required' using errcode='22023',detail='affiliation_invalid'; end if;
    begin
      until:=p_value::date;
    exception when invalid_datetime_format or datetime_field_overflow then
      raise exception 'valid date required' using errcode='22023',detail='affiliation_invalid';
    end;
    if until is not null and (until<internal.customer_invoice_day(statement_timestamp()) or until>internal.customer_invoice_day(statement_timestamp())+3660) then
      raise exception 'choose a date from today' using errcode='22023',detail='affiliation_invalid'; end if;
    update private.organisation_affiliations set member_until=until where id=f.id returning * into f;
  else
    raise exception 'unknown action' using errcode='22023',detail='affiliation_invalid';
  end if;
  perform internal.record_organisation_event(f.organisation_id,actor,'affiliation_'||p_action,f.id,
    case when p_action='revoke' then p_value end);
  return jsonb_build_object('id',f.id,'status',f.status,'affiliation_type',f.affiliation_type);
end;
$function$;
alter function internal.org_update_affiliation(uuid,text,text) owner to postgres;
revoke all on function internal.org_update_affiliation(uuid,text,text) from public;
grant execute on function internal.org_update_affiliation(uuid,text,text) to authenticated;
