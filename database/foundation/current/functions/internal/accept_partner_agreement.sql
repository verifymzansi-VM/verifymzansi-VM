-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.accept_partner_agreement(p_version text, p_signed_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); p private.partners; signed text:=btrim(p_signed_name);
begin
  if p_version is distinct from 'partner-agreement-v1' or not internal.plain_text_valid(signed,2,160,false) then
    raise exception 'invalid agreement' using errcode='22023',detail='agreement_invalid'; end if;
  select * into p from private.partners x where x.account_id=actor for update;
  if not found then raise exception 'partner not found' using errcode='PT404',detail='partner_unavailable'; end if;
  -- Accepting the same version again changes nothing.
  if p.agreement_version is distinct from p_version then
    update private.partners set agreement_version=p_version,agreement_accepted_at=statement_timestamp(),
        agreement_signed_name=signed,revision=revision+1,updated_at=statement_timestamp()
      where id=p.id returning * into p;
    insert into private.partner_events(partner_id,actor_id,action,reason)
      values(p.id,actor,'agreement_accepted','Accepted '||p_version);
  end if;
  return jsonb_build_object('agreement_version',p.agreement_version,'agreement_accepted_at',p.agreement_accepted_at);
end;
$function$;
alter function internal.accept_partner_agreement(text,text) owner to postgres;
revoke all on function internal.accept_partner_agreement(text,text) from public;
grant execute on function internal.accept_partner_agreement(text,text) to authenticated;
