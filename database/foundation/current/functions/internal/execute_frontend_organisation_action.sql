-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.execute_frontend_organisation_action(p_org uuid, p_item uuid, p_action text, p_value text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.organisation_actor(p_org);result jsonb;o private.organisations;inv private.organisation_invites;
begin
  if p_action='decide' then
    if not exists(select 1 from private.organisation_applications a where a.id=p_item and a.organisation_id=p_org)
      then raise exception 'represented organisation application unavailable' using errcode='PT404',detail='application_unavailable';end if;
    result:=internal.org_decide_application(p_item,p_value,p_note);
  elsif p_action in('revoke','set_type','sponsor','set_member_until') then
    if not exists(select 1 from private.organisation_affiliations a where a.id=p_item and a.organisation_id=p_org)
      then raise exception 'represented affiliation unavailable' using errcode='PT404',detail='affiliation_unavailable';end if;
    if p_action='sponsor' then
      if p_value is null or p_value not in('founding','organisation') then raise exception 'valid funding source required' using errcode='22023',detail='sponsorship_invalid';end if;
      result:=internal.sponsor_business(p_item,p_note);
      if result->>'sponsor_type' is distinct from p_value
        then raise exception 'the current programme funding changed' using errcode='PT409',detail='programme_inactive';end if;
    elsif p_action='revoke' then
      -- The reason (5 to 500 characters) is what the business sees.
      result:=internal.org_update_affiliation(p_item,'revoke',coalesce(p_note,p_value));
    else result:=internal.org_update_affiliation(p_item,p_action,p_value);end if;
  elsif p_action='end_sponsorship' then
    if not exists(select 1 from private.organisation_sponsorships s where s.id=p_item and s.organisation_id=p_org)
      then raise exception 'represented sponsorship unavailable' using errcode='PT404',detail='sponsorship_unavailable';end if;
    result:=internal.end_sponsorship(p_item,p_note);
  elsif p_action='invite_business' then
    -- A single-use business invitation link for 14 days; the website keeps
    -- the token and sends only its hash. Accepting it is the organisation's
    -- approval (api.join_organisation_by_invite).
    if p_item is not null or p_value is null or p_value !~ '^[a-f0-9]{64}$'
      then raise exception 'invitation details are invalid' using errcode='22023',detail='invite_invalid';end if;
    select * into o from private.organisations where id=p_org for update;
    actor:=internal.organisation_actor(p_org);
    if o.programme_status in('suspended','ended') or o.agreement_accepted_at is null then
      raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
    if (select count(*) from private.organisation_invites i where i.organisation_id=p_org and i.purpose='business'
        and i.accepted_at is null and i.revoked_at is null and i.expires_at>statement_timestamp())>=200 then
      raise exception 'too many open invitations' using errcode='PT429',detail='invite_limit'; end if;
    begin
      insert into private.organisation_invites(organisation_id,purpose,email,token_hash,invited_by,expires_at)
        values(p_org,'business',null,p_value,actor,statement_timestamp()+interval '14 days') returning * into inv;
    exception when unique_violation then
      raise exception 'invitation details are invalid' using errcode='22023',detail='invite_invalid';
    end;
    perform internal.record_organisation_event(p_org,actor,'business_invited',inv.id,null);
    result:=jsonb_build_object('invite_id',inv.id,'expires_at',inv.expires_at);
  elsif p_action='accept_agreement' then
    -- One click (or a typed name, p_note) accepts the current agreement; the
    -- organisation is not listed before this.
    if p_item is not null or p_value is null or p_value not in('sponsor-agreement-v1','institution-agreement-v1')
      or (p_note is not null and not internal.plain_text_valid(p_note,2,160,false))
      then raise exception 'valid agreement required' using errcode='22023',detail='agreement_invalid';end if;
    select * into o from private.organisations where id=p_org for update;
    actor:=internal.organisation_actor(p_org);
    if o.agreement_version is distinct from p_value then
      update private.organisations set agreement_version=p_value,agreement_accepted_at=statement_timestamp(),
        agreement_accepted_by=actor,revision=revision+1,updated_at=statement_timestamp() where id=p_org returning * into o;
      perform internal.record_organisation_event(p_org,actor,'agreement_accepted',p_org,
        p_value||coalesce(' signed '||p_note,''));
    end if;
    result:=jsonb_build_object('agreement_version',o.agreement_version,'accepted_at',o.agreement_accepted_at);
  else raise exception 'valid organisation action required' using errcode='22023',detail='organisation_invalid';end if;
  perform internal.organisation_actor(p_org);return result;
end$function$;
alter function internal.execute_frontend_organisation_action(uuid,uuid,text,text,text) owner to postgres;
revoke all on function internal.execute_frontend_organisation_action(uuid,uuid,text,text,text) from public;
grant execute on function internal.execute_frontend_organisation_action(uuid,uuid,text,text,text) to authenticated;
