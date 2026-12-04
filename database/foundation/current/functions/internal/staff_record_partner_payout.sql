-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.staff_record_partner_payout(p_partner uuid, p_expected_cents bigint, p_reference text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('partner:manage'); p private.partners; x private.partner_payouts;
  repeated boolean; paid_ids uuid[]; paid_cents bigint; claw_ids uuid[]; claw_cents bigint;
begin
  perform internal.organisation_reason(p_reason);
  if p_partner is null or p_request_id is null or p_expected_cents is null
    or p_reference is null or not internal.plain_text_valid(p_reference,3,120,false) then
    raise exception 'payout reference required' using errcode='22023',detail='commission_invalid'; end if;
  -- One payout of a partner at a time: the partner row, then its commissions.
  select * into p from private.partners y where y.id=p_partner for update;
  if not found then raise exception 'partner not found' using errcode='PT404',detail='partner_unavailable'; end if;
  actor:=internal.staff_actor('partner:manage');
  select * into x from private.partner_payouts y where y.paid_by=actor and y.request_id=p_request_id;
  repeated:=found;
  if repeated and (x.partner_id<>p.id or x.amount_cents<>p_expected_cents) then
    raise exception 'this payout request was used for another payout' using errcode='PT409',detail='payout_changed'; end if;
  if not repeated then
    perform internal.assert_staff_payment_actor(actor,p.account_id);
    if exists(select 1 from private.account_acquisitions a where a.partner_id=p.id
        and internal.same_identity(actor,a.account_id)) then
      raise exception 'a different staff member must pay the partner who referred you'
        using errcode='42501',detail='staff_referred_customer'; end if;
    if p.status<>'active' or internal.current_verified_identity(p.account_id) is null then
      raise exception 'this partner cannot be paid now' using errcode='PT409',detail='partner_not_payable'; end if;
    select coalesce(array_agg(c.id),'{}'),coalesce(sum(c.amount_cents),0) into paid_ids,paid_cents from (
      select y.id,y.amount_cents from private.partner_commissions y where y.partner_id=p.id and y.status='approved'
        and not exists(select 1 from private.payment_refund_requests r where r.payment_id=y.payment_id
          and r.status in('awaiting_approval','approved','sent'))
      order by y.id for update of y) c;
    select coalesce(array_agg(c.id),'{}'),coalesce(sum(c.amount_cents),0) into claw_ids,claw_cents from (
      select y.id,y.amount_cents from private.partner_commissions y where y.partner_id=p.id and y.status='reversed'
        and y.paid_at is not null and y.recovered_payout_id is null
      order by y.id for update of y) c;
    if paid_cents-claw_cents<>p_expected_cents then
      raise exception 'the amount due changed; reload and check it' using errcode='PT409',detail='payout_changed'; end if;
    if paid_cents-claw_cents<10000 then
      raise exception 'a payout is at least R100' using errcode='PT409',detail='payout_below_minimum'; end if;
    insert into private.partner_payouts(partner_id,amount_cents,commission_cents,clawback_cents,reference,reason,paid_by,
        request_id)
      values(p.id,paid_cents-claw_cents,paid_cents,claw_cents,p_reference,p_reason,actor,p_request_id)
      returning * into x;
    update private.partner_commissions set status='paid',paid_at=x.created_at,paid_by=actor,paid_reference=p_reference,
      payout_id=x.id where id=any(paid_ids);
    update private.partner_commissions set recovered_payout_id=x.id where id=any(claw_ids);
    insert into private.partner_events(partner_id,actor_id,action,reason) values(p.id,actor,'payout_recorded',p_reason);
  end if;
  return jsonb_build_object('id',x.id,'partner_id',x.partner_id,'amount_cents',x.amount_cents::text,
    'commission_cents',x.commission_cents::text,'clawback_cents',x.clawback_cents::text,'reference',x.reference,
    'created_at',x.created_at,'repeated',repeated);
end;
$function$;
alter function internal.staff_record_partner_payout(uuid,bigint,text,text,uuid) owner to postgres;
revoke all on function internal.staff_record_partner_payout(uuid,bigint,text,text,uuid) from public;
grant execute on function internal.staff_record_partner_payout(uuid,bigint,text,text,uuid) to authenticated;
