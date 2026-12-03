-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.join_organisation_by_invite(p_token_hash text, p_consent boolean, p_member_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); inv private.organisation_invites; o private.organisations;
  aff private.organisation_affiliations; actor_identity text;
begin
  if p_consent is distinct from true then
    raise exception 'consent to share the listed details is required' using errcode='22023',detail='consent_required'; end if;
  if p_member_reference is not null and not internal.plain_text_valid(p_member_reference,1,120,false) then
    raise exception 'member number is invalid' using errcode='22023',detail='application_invalid'; end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  select * into inv from private.organisation_invites where token_hash=p_token_hash;
  if not found or inv.purpose<>'business' then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  select * into o from private.organisations where id=inv.organisation_id for update;
  select * into inv from private.organisation_invites where id=inv.id for update;
  actor:=internal.price_draft_actor();
  if inv.revoked_at is not null or inv.accepted_at is not null or inv.expires_at<=statement_timestamp() then
    raise exception 'this invitation link is no longer valid' using errcode='PT409',detail='invite_invalid'; end if;
  actor_identity:=internal.current_verified_identity(actor);
  if actor_identity is null then
    raise exception 'finish your ID review first' using errcode='PT412',detail='verification_required'; end if;
  if not internal.organisation_listed(o) or o.programme_status in('suspended','ended') then
    raise exception 'this programme is not active' using errcode='PT409',detail='organisation_inactive'; end if;
  -- An administrator cannot approve their own business this way either.
  if exists(select 1 from private.organisation_admins a where a.organisation_id=o.id
      and (a.account_id=actor or internal.current_verified_identity(a.account_id) is not distinct from actor_identity)) then
    raise exception 'another administrator must decide on your own business' using errcode='PT403',detail='self_approval'; end if;
  if exists(select 1 from private.organisation_affiliations f where f.organisation_id=o.id and f.account_id=actor
      and f.status='active') then
    raise exception 'this business is already affiliated' using errcode='PT409',detail='already_affiliated'; end if;
  insert into private.organisation_affiliations(organisation_id,account_id,affiliation_type,confirmed_by)
    values(o.id,actor,case when o.programme_status='affiliation_only' then 'member' else 'participant' end,inv.invited_by)
    returning * into aff;
  update private.organisation_invites set accepted_at=statement_timestamp(),accepted_by=actor where id=inv.id;
  perform internal.record_organisation_event(o.id,actor,'business_invite_accepted',aff.id,
    case when p_member_reference is not null then 'Member number '||p_member_reference end);
  return jsonb_build_object('organisation_slug',o.slug,'affiliation_id',aff.id);
end;
$function$;
alter function internal.join_organisation_by_invite(text,boolean,text) owner to postgres;
revoke all on function internal.join_organisation_by_invite(text,boolean,text) from public;
grant execute on function internal.join_organisation_by_invite(text,boolean,text) to authenticated;
