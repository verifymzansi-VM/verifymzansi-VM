-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.org_decide_application(p_application uuid, p_decision text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; a private.organisation_applications; o private.organisations; aff uuid; actor_identity text;
begin
  select * into a from private.organisation_applications where id=p_application;
  if not found then raise exception 'request not found' using errcode='PT404',detail='application_unavailable'; end if;
  actor:=internal.organisation_actor(a.organisation_id);
  select * into o from private.organisations where id=a.organisation_id for share;
  select * into a from private.organisation_applications where id=a.id for update;
  actor:=internal.organisation_actor(a.organisation_id);
  if a.status not in('submitted','more_info_required') then
    raise exception 'request already decided' using errcode='PT409',detail='application_state'; end if;
  if o.programme_status in('suspended','ended') then
    raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
  if p_note is not null and not internal.plain_text_valid(p_note,1,1000,true) then
    raise exception 'note is invalid' using errcode='22023',detail='application_invalid'; end if;
  if p_decision not in('approve','decline','request_info') then
    raise exception 'unknown decision' using errcode='22023',detail='application_invalid'; end if;
  -- No one decides on their own business: not the applicant's account, and
  -- not a second account of the same person (one accepted ID review).
  actor_identity:=internal.current_verified_identity(actor);
  if a.applicant_id=actor or (actor_identity is not null
      and internal.current_verified_identity(a.applicant_id) is not distinct from actor_identity) then
    raise exception 'another administrator must decide on your own business' using errcode='PT403',detail='self_approval'; end if;
  if p_decision='approve' then
    if internal.current_verified_identity(a.applicant_id) is null then
      raise exception 'the applicant''s ID review is not accepted' using errcode='PT412',detail='verification_required'; end if;
    update private.organisation_applications set status='approved',decision_by=actor,decision_at=statement_timestamp(),
      decision_note=p_note,updated_at=statement_timestamp() where id=a.id;
    -- An institution (membership only) confirms members; a funder's
    -- programme has participants.
    insert into private.organisation_affiliations(organisation_id,programme_id,post_id,post_kind,account_id,application_id,
        affiliation_type,confirmed_by)
      values(a.organisation_id,a.programme_id,a.post_id,a.post_kind,a.applicant_id,a.id,
        case when o.programme_status='affiliation_only' then 'member' else 'participant' end,actor)
      on conflict(organisation_id,account_id) where status='active' do nothing returning id into aff;
  elsif p_decision='decline' then
    perform internal.organisation_reason(p_note);
    update private.organisation_applications set status='declined',decision_by=actor,decision_at=statement_timestamp(),
      decision_note=p_note,updated_at=statement_timestamp() where id=a.id;
  else
    if p_note is null or not internal.plain_text_valid(p_note,5,1000,true) then
      raise exception 'describe the information required' using errcode='22023',detail='application_invalid'; end if;
    update private.organisation_applications set status='more_info_required',info_request=p_note,
      updated_at=statement_timestamp() where id=a.id;
  end if;
  perform internal.notify_account(a.applicant_id,'organisation_application_decided',a.id,a.post_id,a.organisation_id);
  perform internal.queue_organisation_email('organisation_application_decided',a.id,a.applicant_id,
    'organisation_application_decided:'||a.id||':'||p_decision||':'||(select count(*) from private.organisation_events e
      where e.subject_id=a.id and e.action like 'application_%'));
  perform internal.record_organisation_event(a.organisation_id,actor,'application_'||p_decision,a.id,p_note);
  return jsonb_build_object('id',a.id,'decision',p_decision,'affiliation_id',aff);
end;
$function$;
alter function internal.org_decide_application(uuid,text,text) owner to postgres;
revoke all on function internal.org_decide_application(uuid,text,text) from public;
grant execute on function internal.org_decide_application(uuid,text,text) to authenticated;
