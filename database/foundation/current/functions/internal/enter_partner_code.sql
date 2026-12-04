-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.enter_partner_code(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); p private.partners; linked uuid;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{4,16}$' then
    raise exception 'invalid code' using errcode='22023',detail='partner_code_invalid'; end if;
  if not (internal.my_partner_code_box()->>'open')::boolean then
    raise exception 'a partner code can no longer be entered' using errcode='PT409',detail='partner_code_closed'; end if;
  select * into p from private.partners x where x.code=upper(p_code) and x.status='active';
  if not found then raise exception 'partner code not found' using errcode='PT404',detail='partner_code_unknown'; end if;
  if internal.same_identity(p.account_id,actor) then
    raise exception 'your own partner code does not count' using errcode='PT409',detail='partner_code_own'; end if;
  -- It may replace a record that names no partner; one partner, for good.
  insert into private.account_acquisitions(account_id,source,partner_id)
    values(actor,'partner',p.id)
    on conflict(account_id) do update set source='partner',partner_id=excluded.partner_id
      where account_acquisitions.partner_id is null
    returning account_id into linked;
  if linked is null then
    raise exception 'a partner code can no longer be entered' using errcode='PT409',detail='partner_code_closed'; end if;
  return jsonb_build_object('partner_code',p.code,'linked',true);
end;
$function$;
alter function internal.enter_partner_code(text) owner to postgres;
revoke all on function internal.enter_partner_code(text) from public;
grant execute on function internal.enter_partner_code(text) to authenticated;
