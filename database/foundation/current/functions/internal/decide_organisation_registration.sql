-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.decide_organisation_registration(p_registration uuid, p_decision text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); r private.organisation_registrations; made jsonb;
  base text; candidate text; n integer:=1; org uuid;
begin
  perform internal.organisation_reason(p_reason);
  if p_decision is null or p_decision not in('approve','refuse') then
    raise exception 'unknown decision' using errcode='22023', detail='registration_invalid'; end if;
  select * into r from private.organisation_registrations where id=p_registration for update;
  if not found then raise exception 'registration not found' using errcode='PT404', detail='registration_unavailable'; end if;
  actor:=internal.staff_actor('organisation:manage');
  if r.status<>'submitted' then
    raise exception 'registration already decided' using errcode='PT409', detail='registration_state'; end if;
  if internal.same_identity(actor, r.applicant_id) then
    raise exception 'another staff member must decide your own registration' using errcode='42501',
      detail='self_approval'; end if;
  if p_decision='approve' then
    base:=left(btrim(regexp_replace(regexp_replace(lower(r.name),'[^a-z0-9]+','-','g'),'(^-+|-+$)','','g')),50);
    if length(base)<3 then base:='institution'; end if;
    candidate:=base;
    while exists(select 1 from private.organisations o where o.slug=candidate) loop
      n:=n+1; candidate:=base||'-'||n;
    end loop;
    made:=internal.create_organisation(candidate,r.name,r.organisation_type,p_reason);
    org:=(made->>'id')::uuid;
    update private.organisations set programme_status='affiliation_only',is_public=true,website=r.website,
        public_email=r.official_email,revision=revision+1,updated_at=statement_timestamp()
      where id=org;
    insert into private.organisation_admins(organisation_id,account_id,role,added_by) values(org,r.applicant_id,'owner',actor);
    update private.organisation_registrations set status='approved',decided_by=actor,decided_at=statement_timestamp(),
      organisation_id=org where id=r.id;
    perform internal.record_organisation_event(org,actor,'registration_approved',r.id,p_reason);
  else
    update private.organisation_registrations set status='refused',decided_by=actor,decided_at=statement_timestamp(),
      decision_reason=btrim(p_reason) where id=r.id;
  end if;
  -- The letter is kept 30 days after the decision, as other evidence.
  update private.evidence_cases set status='decided' where id=r.letter_case_id and status='open';
  perform internal.queue_organisation_email('organisation_registration_decided',r.id,r.applicant_id,
    'organisation_registration_decided:'||r.id);
  return jsonb_build_object('id',r.id,'status',case p_decision when 'approve' then 'approved' else 'refused' end,
    'organisation_id',org);
end;
$function$;
alter function internal.decide_organisation_registration(uuid,text,text) owner to postgres;
revoke all on function internal.decide_organisation_registration(uuid,text,text) from public;
grant execute on function internal.decide_organisation_registration(uuid,text,text) to authenticated;
