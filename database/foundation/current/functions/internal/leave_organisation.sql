-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.leave_organisation(p_affiliation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); f private.organisation_affiliations;
begin
  select * into f from private.organisation_affiliations where id=p_affiliation and account_id=actor;
  if not found then raise exception 'affiliation not found' using errcode='PT404',detail='affiliation_unavailable'; end if;
  perform 1 from private.organisations o where o.id=f.organisation_id for update;
  select * into f from private.organisation_affiliations where id=f.id for update;
  actor:=internal.price_draft_actor();
  if f.status<>'active' then
    raise exception 'affiliation is not active' using errcode='PT409',detail='affiliation_state'; end if;
  update private.organisation_affiliations set status='ended',revoked_at=statement_timestamp(),revoked_by=actor,
    revoke_reason='The business left' where id=f.id returning * into f;
  perform internal.record_organisation_event(f.organisation_id,actor,'affiliation_left',f.id,null);
  return jsonb_build_object('id',f.id,'status',f.status);
end;
$function$;
alter function internal.leave_organisation(uuid) owner to postgres;
revoke all on function internal.leave_organisation(uuid) from public;
grant execute on function internal.leave_organisation(uuid) to authenticated;
