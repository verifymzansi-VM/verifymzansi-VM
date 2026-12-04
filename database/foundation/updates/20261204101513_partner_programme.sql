-- Partner programme (launch checklist items 48 and 50, plan B7).
-- Expand only: no command, argument or table is removed or renamed.
--
-- 1. The partner agreement. private.partners gains agreement_version,
--    agreement_accepted_at and agreement_signed_name (all three or none). The
--    partner accepts partner-agreement-v1 on their own page by typing their
--    full name (api.accept_partner_agreement). Staff can switch a partner on
--    only after that (internal.staff_save_partner 'activate' refuses with
--    PT409 partner_agreement_required), and a check keeps every active
--    partner's agreement on record.
-- 2. One commission rule, internal.payment_delivery_commission, used by the
--    payment trigger (internal.payment_partner_commission) and by staff
--    activation and bank transfer confirmation. A delivered payment of a
--    member earns 20% (everyone; the stored rate is no longer read) of its
--    amount excluding VAT, per slot for a payment with slots, when: the
--    member's partner is active (so has accepted the agreement), is not the
--    member and shares no accepted ID review with the member, the payment is
--    not a sponsor invoice payment (no member account), and it was completed
--    within 12 months of the member's first completed payment (refunded ones
--    count, so a refund never restarts the window).
-- 3. Monthly payouts. New private.partner_payouts, one row per bank transfer.
--    Staff record the payout first (api.staff_record_partner_payout), which
--    freezes the set and the amount, then transfer exactly that amount by
--    EFT. It pays every approved commission whose payment has no refund
--    waiting (awaiting approval, approved or sent: those wait for the next
--    payout) and takes off every paid commission reversed since (a
--    clawback), once. Refused below R100, when the amount changed since the
--    page loaded, for a partner who is not active or whose ID review is not
--    current, and for the partner, an account they referred or anyone
--    sharing an ID review with them. The same request id returns the same
--    payout. staff_decide_commission no longer marks single commissions paid
--    (PT409 use_partner_payout); approve and reverse stay.
-- 4. The code box. A member types a partner's code on their dashboard within
--    7 days of sign-up, before their first payment, when no partner is
--    linked yet (api.my_partner_code_box says whether the box is open;
--    api.enter_partner_code links). It may replace a "how you found us"
--    record that names no partner. Codes are public; once linked, the box
--    closes for good.
-- 5. Reads. my_partner_dashboard adds the agreement, the amount due, the
--    clawback and the last 12 payouts; get_frontend_partner_admin adds to
--    each partner row the agreement and the amount due now. The privacy
--    export adds the agreement and the partner's payouts; retention deletes
--    a payout on the same tax-year rule as commissions, once no commission
--    names it.
--
-- ORDER: apply-first (it adds API commands). Before applying, confirm that
-- production holds no partner (private.partners empty): the live website's
-- strict readers of the partner page and the staff partner list would
-- otherwise see new fields.
-- It refuses with 55000 unless every replaced function has its reviewed body,
-- or the update is already fully in place.
begin;
set local lock_timeout='5s';

do $$
declare body record; reviewed integer:=0; applied integer:=0;
begin
  for body in select * from (values
      ('internal.frontend_privacy_export_data(uuid)', '6f3ddf9c21b43378c4026790522dee7d', '4da498a9fcd5112b164f1f1b2f0f59a0'),
      ('internal.get_frontend_partner_admin()', '0cb0d98d06162be7a9d34fe902127f4f', 'c0bb98a27742f30a00f9d4975544e5d2'),
      ('internal.my_partner_dashboard()', '5b8673477522e4e9360bf3f7de7e43ff', '5fc6096e202cc6dc55f831e1de68f8b2'),
      ('internal.partner_commission_guard()', 'a856ad39d36572068cf94647e3611eb1', '1e7fe035c70b2e324d0a9bcd31d386d4'),
      ('internal.payment_delivery_commission(uuid)', '173b97b47147f69d097daba72def56d9', '3703e545a484a08b9f5565938c84dc43'),
      ('internal.payment_partner_commission()', 'e99f071fae090328566a61186843c6e2', '1f900ae402e64b02ee4975bb13bf430f'),
      ('internal.retention_commerce(integer)', '755823787c716f14012a64aad254134d', '271dd861aa8041d505ce9e5ebc55c6f0'),
      ('internal.staff_decide_commission(uuid,text,text,text)', '32779667cba3e8278505ab58acd19522', 'd028148a971cf61e525cb1b95254ddee'),
      ('internal.staff_save_partner(uuid,text,text,integer,text)', '84211230f68fc91ae0bc3e5545b64ede', 'a98783433580f31a5d2b51c918317a4b')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'Partner programme precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 9) then
    raise exception 'Partner programme precondition: % of 9 functions are in place', applied using errcode='55000';
  end if;
  if exists(select 1 from private.partners p where p.status='active') and to_regclass('private.partner_payouts') is null then
    raise exception 'Partner programme precondition: an active partner has no accepted agreement; suspend it first'
      using errcode='55000';
  end if;
end$$;

-- ------------------------------------------------------------------ tables

alter table private.partners add column if not exists agreement_version text;
alter table private.partners add column if not exists agreement_accepted_at timestamp with time zone;
alter table private.partners add column if not exists agreement_signed_name text;
alter table private.partners drop constraint if exists partners_agreement_check;
alter table private.partners add constraint partners_agreement_check check (
  (agreement_version is null and agreement_accepted_at is null and agreement_signed_name is null)
  or (agreement_version = 'partner-agreement-v1' and agreement_accepted_at is not null
    and internal.plain_text_valid(agreement_signed_name, 2, 160, false)));
alter table private.partners drop constraint if exists partners_active_agreement_check;
alter table private.partners add constraint partners_active_agreement_check
  check (status <> 'active' or agreement_accepted_at is not null);

-- One row per bank transfer to a partner: what it paid, what it took off and
-- who recorded it. Never changed; deleted only by retention.
create table if not exists private.partner_payouts (
  id uuid default gen_random_uuid() not null,
  partner_id uuid not null,
  amount_cents bigint not null,
  commission_cents bigint not null,
  clawback_cents bigint not null,
  reference text not null,
  reason text not null,
  paid_by uuid not null,
  request_id uuid not null,
  created_at timestamp with time zone default statement_timestamp() not null,
  constraint partner_payouts_pkey primary key (id),
  constraint partner_payouts_partner_id_fkey foreign key (partner_id) references private.partners(id) on delete restrict,
  constraint partner_payouts_amount_check check (amount_cents >= 10000 and clawback_cents >= 0
    and amount_cents = commission_cents - clawback_cents),
  constraint partner_payouts_reference_check check (internal.plain_text_valid(reference, 3, 120, false)),
  constraint partner_payouts_reason_check check (internal.plain_text_valid(reason, 5, 500, true)),
  constraint partner_payouts_request_key unique (paid_by, request_id)
);
alter table private.partner_payouts owner to postgres;
alter table private.partner_payouts enable row level security;
revoke all on private.partner_payouts from public;
create index if not exists partner_payouts_partner_idx on private.partner_payouts (partner_id, created_at desc, id desc);
create index if not exists partner_payouts_created_idx on private.partner_payouts (created_at);
drop trigger if exists partner_payouts_append_only on private.partner_payouts;
create trigger partner_payouts_append_only before update on private.partner_payouts
  for each row execute function internal.organisation_events_append_only();

-- The payout that paid a commission, and the payout that took a paid,
-- later reversed commission off (a clawback).
alter table private.partner_commissions add column if not exists payout_id uuid;
alter table private.partner_commissions add column if not exists recovered_payout_id uuid;
alter table private.partner_commissions drop constraint if exists partner_commissions_payout_id_fkey;
alter table private.partner_commissions add constraint partner_commissions_payout_id_fkey
  foreign key (payout_id) references private.partner_payouts(id) on delete restrict;
alter table private.partner_commissions drop constraint if exists partner_commissions_recovered_payout_id_fkey;
alter table private.partner_commissions add constraint partner_commissions_recovered_payout_id_fkey
  foreign key (recovered_payout_id) references private.partner_payouts(id) on delete restrict;
alter table private.partner_commissions drop constraint if exists partner_commissions_payout_check;
alter table private.partner_commissions add constraint partner_commissions_payout_check check (
  (payout_id is null or (paid_at is not null and status in ('paid', 'reversed')))
  and (recovered_payout_id is null or (paid_at is not null and status = 'reversed')));
create index if not exists partner_commissions_payout_idx on private.partner_commissions (payout_id)
  where payout_id is not null;
create index if not exists partner_commissions_recovered_idx on private.partner_commissions (recovered_payout_id)
  where recovered_payout_id is not null;
create index if not exists partner_commissions_clawback_idx on private.partner_commissions (partner_id)
  where status = 'reversed' and paid_at is not null and recovered_payout_id is null;

-- ------------------------------------------------------- commission rule

create or replace function internal.payment_delivery_commission(p_payment_id uuid)
 returns integer
 language plpgsql
 set search_path to 'pg_catalog'
as $function$
declare pay private.payments; partner private.partners; first_paid timestamptz; vat integer; made integer := 0;
begin
  -- The one commission rule (20261204101513_partner_programme.sql): a
  -- delivered payment of a member account (never a sponsor invoice payment).
  select * into pay from private.payments p where p.id = p_payment_id;
  if not found or pay.status <> 'complete' or pay.fulfillment_status <> 'fulfilled' or pay.owner_id is null
    or pay.snapshot ? 'organisation_id' then
    return 0;
  end if;
  -- The member's partner: active (which needs the accepted agreement), not
  -- the member and sharing no accepted ID review with them.
  select p.* into partner from private.account_acquisitions a join private.partners p on p.id = a.partner_id
    where a.account_id = pay.owner_id;
  if not found or partner.status <> 'active' or internal.same_identity(partner.account_id, pay.owner_id) then
    return 0;
  end if;
  -- Only payments in the 12 months after the member's first payment; a
  -- refunded first payment still starts the window.
  select min(p.completed_at) into first_paid from private.payments p
    where p.owner_id = pay.owner_id and p.completed_at is not null;
  if pay.completed_at >= first_paid + interval '12 months' then return 0; end if;
  -- 20% of each amount excluding VAT (the payment's own VAT rate).
  vat := (coalesce(pay.snapshot->'merchant_invoice', internal.payment_invoice_config())->>'vat_rate_bps')::integer;
  if exists(select 1 from private.payment_lines l where l.payment_id = pay.id) then
    insert into private.partner_commissions(partner_id, payment_id, payment_line_id, referred_account_id, base_cents, rate_bps,
        amount_cents, eligible_at)
      select partner.id, pay.id, l.id, pay.owner_id, b.base, 2000, floor(b.base::numeric*2000/10000),
        statement_timestamp()+interval '30 days'
      from private.payment_lines l
      cross join lateral (select l.amount_cents - round(l.amount_cents::numeric*vat/(10000+vat))::bigint as base) b
      where l.payment_id = pay.id and l.status = 'open' order by l.line_number
      on conflict (payment_line_id) where payment_line_id is not null do nothing;
  else
    insert into private.partner_commissions(partner_id, payment_id, referred_account_id, base_cents, rate_bps, amount_cents,
        eligible_at)
      select partner.id, pay.id, pay.owner_id, b.base, 2000, floor(b.base::numeric*2000/10000),
        statement_timestamp()+interval '30 days'
      from (select pay.amount_cents - round(pay.amount_cents::numeric*vat/(10000+vat))::bigint as base) b
      on conflict (payment_id) where payment_line_id is null do nothing;
  end if;
  get diagnostics made = row_count;
  return made;
end;
$function$;
alter function internal.payment_delivery_commission(uuid) owner to postgres;
revoke all on function internal.payment_delivery_commission(uuid) from public;

create or replace function internal.payment_partner_commission()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog'
as $function$
declare c record;
begin
  if new.status in('refunded','chargeback') then
    for c in select x.id,p.account_id from private.partner_commissions x join private.partners p on p.id=x.partner_id
        where x.payment_id=new.id and x.status<>'reversed' order by x.id for update of x loop
      update private.partner_commissions set status='reversed',reversed_at=statement_timestamp(),
        reversal_reason='Payment '||new.status where id=c.id;
      perform internal.notify_account(c.account_id,'partner_commission_reversed',c.id,null,null);
    end loop;
    return null;
  end if;
  -- One rule for every way a payment is delivered.
  perform internal.payment_delivery_commission(new.id);
  return null;
end;
$function$;
alter function internal.payment_partner_commission() owner to postgres;
revoke all on function internal.payment_partner_commission() from public;

create or replace function internal.partner_commission_guard()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog'
as $function$
begin
  -- An erasure unlinks the erased account from this kept record (20261116175757_close_and_erase_account.sql);
  -- nothing else may change with it.
  if tg_op = 'UPDATE' and coalesce(pg_catalog.current_setting('vm.erasure', true), '') <> '' then
    if internal.erasure_unlinks(to_jsonb(old), to_jsonb(new), array['referred_account_id']) then
      return new;
    end if;
  end if;
  -- A paid commission reversed later is taken off one payout, once
  -- (20261204101513_partner_programme.sql); nothing else changes with it.
  if old.status='reversed' then
    if old.paid_at is not null and old.recovered_payout_id is null and new.recovered_payout_id is not null
      and to_jsonb(new)-'recovered_payout_id' = to_jsonb(old)-'recovered_payout_id' then
      return new;
    end if;
    raise exception 'commission history is immutable' using errcode='23514';
  end if;
  if (new.id,new.partner_id,new.payment_id,new.payment_line_id,new.referred_account_id,new.base_cents,new.rate_bps,
      new.amount_cents,new.eligible_at,new.created_at) is distinct from (old.id,old.partner_id,old.payment_id,
      old.payment_line_id,old.referred_account_id,old.base_cents,old.rate_bps,old.amount_cents,old.eligible_at,
      old.created_at)
    or (old.status,new.status) not in(('pending','pending'),('pending','approved'),('pending','reversed'),
      ('approved','approved'),('approved','paid'),('approved','reversed'),('paid','paid'),('paid','reversed'))
    -- Only a payout pays a commission, and what it recorded never changes.
    or (old.status<>'paid' and new.status='paid' and new.payout_id is null)
    or (old.paid_at is not null and (new.paid_at,new.paid_by,new.paid_reference,new.payout_id)
      is distinct from (old.paid_at,old.paid_by,old.paid_reference,old.payout_id))
    or (old.paid_at is null and new.payout_id is not null and new.status<>'paid')
    or (old.paid_at is null and new.paid_at is not null and new.status<>'paid')
    or new.recovered_payout_id is not null then
    raise exception 'commission history is immutable' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.partner_commission_guard() owner to postgres;
revoke all on function internal.partner_commission_guard() from public;

-- ------------------------------------------------------------ staff side

create or replace function internal.staff_decide_commission(p_commission uuid, p_action text, p_reference text, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.staff_actor('partner:manage'); c private.partner_commissions; owner uuid;
begin
  perform internal.organisation_reason(p_reason);
  -- Commissions are paid only by a payout (api.staff_record_partner_payout),
  -- which takes the bank reference.
  if p_action='mark_paid' or p_reference is not null then
    raise exception 'record a partner payout instead' using errcode='PT409',detail='use_partner_payout'; end if;
  select * into c from private.partner_commissions x where x.id=p_commission for update;
  if not found then raise exception 'commission not found' using errcode='PT404',detail='commission_unavailable'; end if;
  actor:=internal.staff_actor('partner:manage');
  select p.account_id into owner from private.partners p where p.id=c.partner_id;
  if owner=actor or c.referred_account_id=actor then
    raise exception 'staff cannot decide their own commission' using errcode='42501',detail='self_partner'; end if;
  if p_action='approve' then
    if c.status<>'pending' or c.eligible_at>statement_timestamp()
      or not exists(select 1 from private.payments pay where pay.id=c.payment_id and pay.status='complete') then
      raise exception 'commission is not due' using errcode='PT409',detail='commission_state'; end if;
    update private.partner_commissions set status='approved',approved_at=statement_timestamp(),approved_by=actor
      where id=c.id returning * into c;
    perform internal.notify_account(owner,'partner_commission_approved',c.id,null,null);
  elsif p_action='reverse' then
    if c.status='reversed' then
      raise exception 'commission already reversed' using errcode='PT409',detail='commission_state'; end if;
    update private.partner_commissions set status='reversed',reversed_at=statement_timestamp(),reversed_by=actor,
      reversal_reason=p_reason where id=c.id returning * into c;
    perform internal.notify_account(owner,'partner_commission_reversed',c.id,null,null);
  else
    raise exception 'unknown action' using errcode='22023',detail='commission_invalid';
  end if;
  insert into private.partner_events(partner_id,commission_id,actor_id,action,reason)
    values(c.partner_id,c.id,actor,'commission_'||p_action,p_reason);
  return jsonb_build_object('id',c.id,'status',c.status);
end;
$function$;
alter function internal.staff_decide_commission(uuid,text,text,text) owner to postgres;
revoke all on function internal.staff_decide_commission(uuid,text,text,text) from public;
grant execute on function internal.staff_decide_commission(uuid,text,text,text) to authenticated;

create or replace function internal.staff_save_partner(p_account uuid, p_action text, p_code text, p_commission_bps integer, p_reason text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.staff_actor('partner:manage'); p private.partners;
begin
  perform internal.organisation_reason(p_reason);
  if p_account is null or p_account=actor then
    raise exception 'staff cannot manage their own partner record' using errcode='42501',detail='self_partner'; end if;
  perform internal.lock_verification_subject(p_account);
  select * into p from private.partners x where x.account_id=p_account for update;
  actor:=internal.staff_actor('partner:manage');
  if p_commission_bps is not null and p_commission_bps not between 0 and 2000 then
    raise exception 'invalid rate' using errcode='22023',detail='partner_invalid'; end if;
  if p_action='create' then
    if p.id is not null then raise exception 'already a partner' using errcode='PT409',detail='partner_exists'; end if;
    if p_code is null or p_code !~ '^[A-Z0-9]{4,16}$' then
      raise exception 'invalid code' using errcode='22023',detail='partner_invalid'; end if;
    if not exists(select 1 from private.current_account_access u where u.id=p_account) then
      raise exception 'account unavailable' using errcode='PT409',detail='partner_account_unavailable'; end if;
    if exists(select 1 from private.partners x where x.code=p_code) then
      raise exception 'code taken' using errcode='PT409',detail='partner_code_taken'; end if;
    insert into private.partners(account_id,code,commission_bps,created_by) values(p_account,p_code,p_commission_bps,actor)
      returning * into p;
  elsif p.id is null then
    raise exception 'partner not found' using errcode='PT404',detail='partner_unavailable';
  elsif p_action='activate' then
    if internal.current_verified_identity(p_account) is null then
      raise exception 'verified identity required' using errcode='PT409',detail='verification_required'; end if;
    -- The partner accepts the partner agreement on their own page first
    -- (20261204101513_partner_programme.sql).
    if p.agreement_accepted_at is null then
      raise exception 'the partner has not accepted the partner agreement' using errcode='PT409',
        detail='partner_agreement_required'; end if;
    update private.partners set status='active',revision=revision+1,updated_at=statement_timestamp()
      where id=p.id returning * into p;
  elsif p_action='suspend' then
    update private.partners set status='suspended',revision=revision+1,updated_at=statement_timestamp()
      where id=p.id returning * into p;
  elsif p_action='set_rate' then
    update private.partners set commission_bps=p_commission_bps,revision=revision+1,updated_at=statement_timestamp()
      where id=p.id returning * into p;
  else
    raise exception 'unknown action' using errcode='22023',detail='partner_invalid';
  end if;
  insert into private.partner_events(partner_id,actor_id,action,reason) values(p.id,actor,'partner_'||p_action,p_reason);
  return jsonb_build_object('id',p.id,'code',p.code,'status',p.status,'commission_bps',p.commission_bps,
    'revision',p.revision);
end;
$function$;
alter function internal.staff_save_partner(uuid,text,text,integer,text) owner to postgres;
revoke all on function internal.staff_save_partner(uuid,text,text,integer,text) from public;
grant execute on function internal.staff_save_partner(uuid,text,text,integer,text) to authenticated;

-- What the next payout of a partner holds now: approved commission whose
-- payment has no refund waiting, and paid commission reversed since and not
-- yet taken off. Read by the partner's page and the staff list; the payout
-- itself sums the rows it locks, with the same rule.
create or replace function internal.partner_due(p_partner uuid)
 returns jsonb
 language sql
 stable
 set search_path to 'pg_catalog'
as $function$
  select jsonb_build_object(
    'payable_cents',coalesce((select sum(c.amount_cents) from private.partner_commissions c
      where c.partner_id=p_partner and c.status='approved'
        and not exists(select 1 from private.payment_refund_requests r where r.payment_id=c.payment_id
          and r.status in('awaiting_approval','approved','sent'))),0),
    'clawback_cents',coalesce((select sum(c.amount_cents) from private.partner_commissions c
      where c.partner_id=p_partner and c.status='reversed' and c.paid_at is not null
        and c.recovered_payout_id is null),0));
$function$;
alter function internal.partner_due(uuid) owner to postgres;
revoke all on function internal.partner_due(uuid) from public;

create or replace function internal.staff_record_partner_payout(p_partner uuid, p_expected_cents bigint, p_reference text,
  p_reason text, p_request_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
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

create or replace function internal.get_frontend_partner_admin()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.staff_actor('partner:manage');result jsonb;
begin
  select jsonb_build_object('actor_id',actor,'default_rate_bps',2000,
    'partners',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc) from (
      select p.id,p.account_id,p.code,p.status,p.commission_bps,p.created_at,
        internal.profile_public_name(pr.display_name) as display_name,
        (select count(*) from private.account_acquisitions a where a.partner_id=p.id) referrals,
        p.agreement_accepted_at,p.agreement_signed_name,
        ((d.due->>'payable_cents')::bigint-(d.due->>'clawback_cents')::bigint)::text due_cents
      from private.partners p left join private.profiles pr on pr.account_id=p.account_id
      cross join lateral (select internal.partner_due(p.id) due) d order by p.created_at desc,p.id desc limit 500)x),'[]'::jsonb),
    'commissions',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id desc) from (
      select c.id,c.partner_id,p.code partner_code,c.base_cents::text,c.amount_cents::text,c.rate_bps,c.status,c.eligible_at,c.created_at,pay.status payment_status
      from private.partner_commissions c join private.partners p on p.id=c.partner_id
      join private.payments pay on pay.id=c.payment_id order by c.created_at desc,c.id desc limit 200)x),'[]'::jsonb)
  ) into result;
  perform internal.staff_actor('partner:manage');return result;
end$function$;
alter function internal.get_frontend_partner_admin() owner to postgres;
revoke all on function internal.get_frontend_partner_admin() from public;
grant execute on function internal.get_frontend_partner_admin() to authenticated;

-- ---------------------------------------------------------- partner side

create or replace function internal.my_partner_dashboard()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.price_draft_actor(); p private.partners; due jsonb;
begin
  select * into p from private.partners x where x.account_id=actor;
  if not found then return null; end if;
  due:=internal.partner_due(p.id);
  return jsonb_build_object('code',p.code,'status',p.status,'rate_bps',2000,
    'referrals',(select count(*) from private.account_acquisitions a where a.partner_id=p.id),
    'paying_referrals',(select count(distinct c.referred_account_id) from private.partner_commissions c
      where c.partner_id=p.id and c.status<>'reversed'),
    'totals',(select coalesce(jsonb_object_agg(t.status,t.total::text),'{}') from (select c.status,sum(c.amount_cents) total
      from private.partner_commissions c where c.partner_id=p.id group by c.status) t),
    'recent',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'amount_cents',c.amount_cents::text,
        'base_cents',c.base_cents::text,'status',c.status,'created_at',c.created_at,'eligible_at',c.eligible_at,
        'paid_at',c.paid_at) order by c.created_at desc,c.id desc),'[]')
      from (select * from private.partner_commissions x where x.partner_id=p.id
        order by x.created_at desc,x.id desc limit 50) c),
    'agreement_version',p.agreement_version,'agreement_accepted_at',p.agreement_accepted_at,
    'due_cents',((due->>'payable_cents')::bigint-(due->>'clawback_cents')::bigint)::text,
    'clawback_cents',due->>'clawback_cents',
    'payouts',(select coalesce(jsonb_agg(jsonb_build_object('id',y.id,'created_at',y.created_at,'reference',y.reference,
        'amount_cents',y.amount_cents::text) order by y.created_at desc,y.id desc),'[]')
      from (select * from private.partner_payouts z where z.partner_id=p.id
        order by z.created_at desc,z.id desc limit 12) y));
end;
$function$;
alter function internal.my_partner_dashboard() owner to postgres;
revoke all on function internal.my_partner_dashboard() from public;
grant execute on function internal.my_partner_dashboard() to authenticated;

create or replace function internal.accept_partner_agreement(p_version text, p_signed_name text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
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

-- ---------------------------------------------------------- the code box

-- Open within 7 days of sign-up, before the first completed payment, while
-- no partner is linked.
create or replace function internal.my_partner_code_box()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.price_draft_actor();
begin
  return jsonb_build_object('open',
    exists(select 1 from auth.users u where u.id=actor and u.created_at>statement_timestamp()-interval '7 days')
    and not exists(select 1 from private.payments x where x.owner_id=actor and x.completed_at is not null)
    and not exists(select 1 from private.account_acquisitions a where a.account_id=actor and a.partner_id is not null));
end;
$function$;
alter function internal.my_partner_code_box() owner to postgres;
revoke all on function internal.my_partner_code_box() from public;
grant execute on function internal.my_partner_code_box() to authenticated;

create or replace function internal.enter_partner_code(p_code text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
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

-- -------------------------------------------------- privacy and retention
create or replace function internal.frontend_privacy_export_data(p_subject uuid)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'pg_catalog'
as $function$
declare entry record;items jsonb;row_count integer;result jsonb:='{}';size_so_far bigint:=0;
begin
  for entry in select * from (values
    ('profile',$q$select account_id,display_name,bio,legal_first_name,legal_last_name,legal_name_locked_at,created_at,updated_at from private.profiles where account_id=$1$q$),
    ('account',$q$select id,email,email_confirmed_at,phone,phone_confirmed_at,created_at,last_sign_in_at from auth.users where id=$1 and deleted_at is null$q$),
    ('listing_drafts',$q$select category_key,price_mode,price_cents,price_negotiable,revision,expires_at from private.listing_price_drafts where owner_id=$1$q$),
    ('post_templates',$q$select id,kind,name,data,created_at,updated_at from private.post_templates where owner_id=$1 order by created_at,id$q$),
    ('posts',$q$select p.id,p.kind,p.area,p.category_key,p.activity_key,p.title,p.description,p.province_id,p.city_id,p.locality_label,
      p.status,p.status_reason,p.created_at,p.submitted_at,p.published_at,p.visible_until,p.edit_of,
      l.price_mode,l.price_cents,l.price_negotiable,l.attributes,b.business_type,e.starts_at,e.ends_at,e.timezone,
      s.slug,d.data presentation,d.contacts contact_details,c.channels,cp.source_post_id copied_from
      from private.posts p left join private.listing_details l on l.post_id=p.id left join private.business_details b on b.post_id=p.id
      left join private.event_details e on e.post_id=p.id left join private.post_slugs s on s.post_id=p.id
      left join private.post_presentations d on d.post_id=p.id left join private.post_contacts c on c.post_id=p.id
      left join private.post_copies cp on cp.post_id=p.id
      where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('post_reviews',$q$select m.post_id,m.edit_id,m.decision,m.reason,m.decided_at,m.price_only
      from private.moderation_log m join private.posts p on p.id=m.post_id where p.owner_id=$1 order by m.decided_at,m.id$q$),
    ('media_metadata',$q$select id,kind,size_bytes,mime,width,height,state,created_at,deleted_at from private.media_objects where owner_id=$1 order by created_at,id$q$),
    ('payments',$q$select p.id,p.product_kind,p.target_post_id,p.amount_cents,p.currency,p.status,p.fulfillment_status,p.merchant_reference,
      p.provider,p.created_at,p.completed_at,coalesce((p.snapshot->>'renewal')::boolean,false) renewal,
      p.snapshot->'cooling_off_consent' cooling_off_consent,p.snapshot->'renewal_starts' renewal_starts,
      (select jsonb_agg(jsonb_build_object('line_number',l.line_number,'amount_cents',l.amount_cents,'status',l.status,
          'renews_entitlement_id',l.renews_entitlement_id,'slot_count',l.slot_count,'reversal_kind',l.reversal_kind,
          'reversed_at',l.reversed_at)
        order by l.line_number) from private.payment_lines l where l.payment_id=p.id) lines
      from private.payments p where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('invoices',$q$select i.id,i.payment_id,i.invoice_number,i.amount_ex_vat_cents,i.vat_cents,i.total_cents,i.description,i.issued_at
      from private.invoices i join private.payments p on p.id=i.payment_id where p.owner_id=$1 order by i.issued_at,i.id$q$),
    ('customer_invoices',$q$select i.invoice_number,i.status,i.description,i.slots,i.unit_price_cents,i.total_cents,i.issued_at,i.due_on,
      i.buyer_name,i.buyer_address,i.buyer_registration_number,i.buyer_saved_at,i.cooling_off_consent_at,i.cooling_off_consent_version,
      i.payment_id,i.paid_at,i.voided_at,(select array_agg(l.payment_id order by l.attempt) from private.customer_invoice_payments l
        where l.invoice_id=i.id) payment_attempts
      from private.customer_invoices i where i.account_id=$1 order by i.issued_at,i.id$q$),
    ('bank_transfers',$q$select t.id,t.payment_id,v.duration_days term_days,t.slots,t.amount_received_cents,t.bank_reference,t.cleared_on,
      t.cooling_off_waiver_confirmed,t.status,t.recorded_at,t.confirmed_at,t.declined_at,t.expired_at
      from private.invoice_transfers t join private.plan_versions v on v.id=t.plan_version_id where t.account_id=$1 order by t.recorded_at,t.id$q$),
    ('entitlements',$q$select id,source,area,slot_capacity,activations_per_period,activation_period_days,max_photos,max_videos,starts_at,ends_at,status,revoked_reason,
      renews_entitlement_id,slot_id,package_id
      from private.entitlements where owner_id=$1 order by created_at,id$q$),
    ('house_slot_events',$q$select h.entitlement_id,h.action,h.ends_at,h.recorded_at from private.house_slot_events h
      join private.entitlements e on e.id=h.entitlement_id where e.owner_id=$1 order by h.recorded_at,h.id$q$),
    ('lost_day_additions',$q$select r.entitlement_id,r.days,r.starts_before,r.starts_after,r.ends_before,r.ends_after,r.reason,r.created_at
      from private.lost_day_additions r join private.entitlements e on e.id=r.entitlement_id where e.owner_id=$1 order by r.created_at,r.id$q$),
    ('slot_packages',$q$select id,term_days,slot_count,created_at from private.slot_packages where owner_id=$1
      order by created_at,id$q$),
    ('package_invoice_requests',$q$select r.id,r.term_days,r.slots,r.unit_price_cents,r.total_cents,r.requested_at,r.consent_at,
      r.consent_version,r.status,r.closed_at,(select i.invoice_number from private.customer_invoices i where i.id=r.invoice_id) invoice_number,
      r.kind,r.package_id,r.days_left,r.invoiced_days
      from private.package_invoice_requests r where r.account_id=$1 order by r.requested_at,r.id$q$),
    ('post_activations',$q$select post_id,entitlement_id,activated_at,released_at,release_reason,continued
      from private.post_activations where owner_id=$1 order by activated_at,id$q$),
    ('event_submissions',$q$select post_id,submitted_at,released_at,release_reason
      from private.event_submissions where owner_id=$1 order by submitted_at,id$q$),
    ('introductory_trials',$q$select post_id,trial_entitlement_id,claimed_at,converted_at
      from private.post_trial_claims where owner_id=$1 order by claimed_at,post_id$q$),
    ('posting_terms',$q$select version,document_hash,accepted_at from private.posting_terms_acceptances where owner_id=$1 order by accepted_at,version$q$),
    ('signup_terms',$q$select version,document_hash,method,accepted_at from private.signup_terms_acceptances where account_id=$1$q$),
    ('communication_choices',$q$select purpose,granted,wording_version,recorded_at from private.communication_choice_events
      where account_id=$1 order by recorded_at,id$q$),
    ('verification_cases',$q$select id,kind,status,created_at from private.evidence_cases where subject_id=$1 order by created_at,id$q$),
    ('verification_reviews',$q$select r.case_id,r.reason,r.decision,r.created_at from private.verification_return_requests r join private.evidence_cases c on c.id=r.case_id
      where c.subject_id=$1 order by r.created_at,r.id$q$),
    ('evidence_metadata',$q$select id,case_id,purpose,state,size_bytes,created_at,retain_until,deleted_at
      from private.evidence_artifacts where owner_id=$1 order by created_at,id$q$),
    ('phone_verification',$q$select phone,verified_at,contact_changed_at,revoked_at from private.verification_phone_proofs where owner_id=$1 order by verified_at,id$q$),
    ('locality_verification',$q$select province_id,city_id,assurance,confirmed_at from private.verification_localities where owner_id=$1$q$),
    ('locality_changes',$q$select from_province_id,from_city_id,to_province_id,to_city_id,changed_at
      from private.verification_locality_changes where owner_id=$1 order by changed_at,id$q$),
    ('enquiries_sent',$q$select id,post_id,message,created_at from private.enquiries where sender_account_id=$1 order by created_at,id$q$),
    ('enquiries_received',$q$select id,post_id,message,status,created_at from private.enquiries where owner_id=$1 order by created_at,id$q$),
    ('post_likes',$q$select l.post_id,l.created_at from (select post_id,created_at,id from private.post_likes
      where account_id=$1 order by created_at desc,id limit 2000) l$q$),
    ('post_likes_summary',$q$select count(*) total,min(created_at) first_at,max(created_at) last_at
      from private.post_likes where account_id=$1$q$),
    ('notifications',$q$select id,kind,post_id,created_at,read_at from private.notifications where account_id=$1 order by created_at,id$q$),
    ('reports_submitted',$q$select id,post_id,coalesce(frontend_reason,category) category,description,status,created_at,resolved_at
      from private.reports where reporter_id=$1 order by created_at,id$q$),
    ('moderation_decisions',$q$select id,kind,reason,starts_at,ends_at,active from private.frontend_appealable_actions
      where account_id=$1 order by starts_at,id$q$),
    ('appeals',$q$select id,action_id,kind,reason,status,reviewer_rationale,created_at,resolved_at from private.frontend_appeals
      where appellant_id=$1 order by created_at,id$q$),
    ('organisation_applications',$q$select id,organisation_id,programme_id,post_id,reason,member_reference,share_representative_name,consented_at,
      status,info_request,info_response,decision_at,decision_note,created_at from private.organisation_applications where applicant_id=$1 order by created_at,id$q$),
    ('organisation_affiliations',$q$select a.id,a.organisation_id,a.programme_id,a.post_id,a.affiliation_type,a.status,a.confirmed_at,a.revoked_at,a.revoke_reason
      from private.organisation_affiliations a where a.account_id=$1 order by a.created_at,a.id$q$),
    ('organisation_roles',$q$select organisation_id,role,created_at from private.organisation_admins where account_id=$1 order by created_at,organisation_id$q$),
    ('institution_registrations',$q$select id,name,organisation_type,website,official_email,status,created_at,decided_at,decision_reason,organisation_id
      from private.organisation_registrations where applicant_id=$1 order by created_at,id$q$),
    ('sponsorships',$q$select id,organisation_id,post_id,sponsor_type,status,starts_at,ends_at,ended_at,end_reason
      from private.organisation_sponsorships where owner_id=$1 order by created_at,id$q$),
    ('partner_account',$q$select id,code,status,commission_bps,created_at,updated_at,agreement_version,agreement_accepted_at,
      agreement_signed_name from private.partners where account_id=$1 order by created_at,id$q$),
    ('partner_commissions',$q$select c.id,c.base_cents,c.rate_bps,c.amount_cents,c.status,c.eligible_at,c.approved_at,c.paid_at,c.reversed_at
      from private.partner_commissions c join private.partners p on p.id=c.partner_id where p.account_id=$1 order by c.created_at,c.id$q$),
    ('partner_payouts',$q$select y.id,y.amount_cents,y.commission_cents,y.clawback_cents,y.reference,y.created_at
      from private.partner_payouts y join private.partners p on p.id=y.partner_id where p.account_id=$1 order by y.created_at,y.id$q$),
    ('acquisition',$q$select source,campaign,landing_path,referrer_host,first_touch_at,recorded_at from private.account_acquisitions where account_id=$1$q$),
    ('account_closure',$q$select closed_at,evidence_delete_after from private.account_closures where user_id=$1$q$),
    ('data_requests',$q$select id,type,description,status,received_at,due_by,extended_due_at,extension_reason,response_summary,completed_at
      from private.privacy_requests where subject_user_id=$1 order by received_at,id$q$)
  ) as registry(dataset,statement) loop
    execute 'select coalesce(jsonb_agg(to_jsonb(x)),''[]''::jsonb),count(*) from ('||entry.statement||' limit 2501)x'
      into items,row_count using p_subject;
    size_so_far:=size_so_far+octet_length(items::text);
    if row_count>2500 or size_so_far>4194304 then raise exception 'privacy export exceeds the direct delivery limit' using errcode='PT413';end if;
    result:=result||jsonb_build_object(entry.dataset,items);
  end loop;
  return result;
end$function$;
alter function internal.frontend_privacy_export_data(uuid) owner to postgres;
revoke all on function internal.frontend_privacy_export_data(uuid) from public;

create or replace function internal.retention_commerce(p_limit integer)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare provider_events integer; invoices integer; addon_windows integer; partner_events integer;
  commissions integer; acquisitions integer; sponsorships integer; trial_claims integer; activations integer;
  entitlements integer; payments integer; customer_invoices integer; bank_transfers integer; slot_packages integer;
  package_invoice_requests integer; payouts integer;
begin
  -- Package invoice requests (20261119025106) declined or withdrawn: five tax
  -- years after they closed, as declined bank transfers. An issued one goes
  -- with its invoice (below).
  delete from private.package_invoice_requests where id in(select r.id from private.package_invoice_requests r
    where r.status in('declined','withdrawn') and internal.retention_tax_year_due(r.closed_at)
    order by r.closed_at limit p_limit);
  get diagnostics package_invoice_requests=row_count;
  delete from private.provider_events where id in(select e.id from private.provider_events e
    where internal.retention_tax_year_due(e.received_at) order by e.received_at limit p_limit);
  get diagnostics provider_events=row_count;
  delete from private.invoices where id in(select i.id from private.invoices i
    where internal.retention_tax_year_due(i.issued_at) order by i.issued_at limit p_limit);
  get diagnostics invoices=row_count;
  -- Recorded bank transfers: five tax years after they were confirmed,
  -- declined, expired or recorded, and always with the invoice they name.
  delete from private.invoice_transfers where id in(select t.id from private.invoice_transfers t
    where internal.retention_tax_year_due(coalesce(t.confirmed_at,t.declined_at,t.expired_at,t.recorded_at))
      or t.customer_invoice_id in(select i.id from private.customer_invoices i
        where internal.retention_tax_year_due(coalesce(i.paid_at,i.voided_at,i.issued_at)))
    order by t.recorded_at limit p_limit);
  get diagnostics bank_transfers=row_count;
  delete from private.customer_invoice_payments where invoice_id in(select i.id from private.customer_invoices i
    where internal.retention_tax_year_due(coalesce(i.paid_at,i.voided_at,i.issued_at))
      and not exists(select 1 from private.invoice_transfers t where t.customer_invoice_id=i.id)
    order by i.issued_at limit p_limit);
  delete from private.customer_invoices where id in(select i.id from private.customer_invoices i
    where internal.retention_tax_year_due(coalesce(i.paid_at,i.voided_at,i.issued_at))
      and not exists(select 1 from private.customer_invoice_payments l where l.invoice_id=i.id)
      and not exists(select 1 from private.invoice_transfers t where t.customer_invoice_id=i.id)
    order by i.issued_at limit p_limit);
  get diagnostics customer_invoices=row_count;
  delete from private.post_addon_windows where id in(select w.id from private.post_addon_windows w
    where coalesce(w.revoked_at,w.ends_at)<=statement_timestamp()
      and internal.retention_tax_year_due(coalesce(w.revoked_at,w.ends_at)) order by w.ends_at limit p_limit);
  get diagnostics addon_windows=row_count;
  delete from private.partner_events where id in(select e.id from private.partner_events e
    where internal.retention_tax_year_due(e.created_at) order by e.created_at limit p_limit);
  get diagnostics partner_events=row_count;
  delete from private.partner_commissions where id in(select c.id from private.partner_commissions c
    where c.status in('paid','reversed') and internal.retention_tax_year_due(coalesce(c.reversed_at,c.paid_at))
      and not exists(select 1 from private.partner_events e where e.commission_id=c.id)
    order by c.created_at limit p_limit for update skip locked);
  get diagnostics commissions=row_count;
  -- Partner payouts (20261204101513_partner_programme.sql): on the same
  -- tax-year rule, once no kept commission names them.
  delete from private.partner_payouts where id in(select y.id from private.partner_payouts y
    where internal.retention_tax_year_due(y.created_at)
      and not exists(select 1 from private.partner_commissions c where c.payout_id=y.id or c.recovered_payout_id=y.id)
    order by y.created_at limit p_limit for update skip locked);
  get diagnostics payouts=row_count;
  delete from private.account_acquisitions where account_id in(select a.account_id from private.account_acquisitions a
    where internal.retention_tax_year_due(a.recorded_at) order by a.recorded_at limit p_limit);
  get diagnostics acquisitions=row_count;
  delete from private.organisation_sponsorships where id in(select s.id from private.organisation_sponsorships s
    where s.status in('ended','revoked') and internal.retention_tax_year_due(s.ended_at)
    order by s.ended_at limit p_limit for update skip locked);
  get diagnostics sponsorships=row_count;
  delete from private.post_trial_claims where post_id in(select c.post_id from private.post_trial_claims c
    where internal.retention_tax_year_due(coalesce(c.converted_at,c.claimed_at)) order by c.claimed_at limit p_limit);
  get diagnostics trial_claims=row_count;
  delete from private.post_activations where id in(select a.id from private.post_activations a
    where a.released_at is not null and internal.retention_tax_year_due(a.released_at)
      and not exists(select 1 from private.post_trial_claims c where c.converted_by_activation_id=a.id)
    order by a.released_at limit p_limit for update skip locked);
  get diagnostics activations=row_count;
  -- A slot's periods go newest first: a grant stays while a later renewal (or
  -- a payment line) still names it.
  delete from private.entitlements where id in(select e.id from private.entitlements e
    where (e.status='revoked' or e.ends_at<=statement_timestamp())
      and internal.retention_tax_year_due(coalesce(e.ends_at,e.created_at))
      and not exists(select 1 from private.organisation_sponsorships s where s.entitlement_id=e.id)
      and not exists(select 1 from private.post_activations a where a.entitlement_id=e.id)
      and not exists(select 1 from private.post_trial_claims c where c.trial_entitlement_id=e.id)
      and not exists(select 1 from private.trial_identities t where t.entitlement_id=e.id)
      and not exists(select 1 from private.entitlements r where r.renews_entitlement_id=e.id or r.slot_id=e.id)
      and not exists(select 1 from private.payment_lines l where l.renews_entitlement_id=e.id)
    order by e.created_at limit p_limit for update skip locked);
  get diagnostics entitlements=row_count;
  -- A Multi-listing package (20261114154823) goes with the last of its grants,
  -- which follow their payments' five tax years.
  delete from private.slot_packages where id in(select k.id from private.slot_packages k
    where internal.retention_tax_year_due(k.created_at)
      and not exists(select 1 from private.entitlements e where e.package_id=k.id)
    order by k.created_at limit p_limit for update skip locked);
  get diagnostics slot_packages=row_count;
  delete from private.payments where id in(select p.id from private.payments p
    where p.status<>'pending' and internal.retention_tax_year_due(coalesce(p.completed_at,p.status_changed_at,p.created_at))
      and not exists(select 1 from private.entitlements e where e.payment_id=p.id)
      and not exists(select 1 from private.invoices i where i.payment_id=p.id)
      and not exists(select 1 from private.partner_commissions c where c.payment_id=p.id)
      and not exists(select 1 from private.post_addon_windows w where w.payment_id=p.id)
      and not exists(select 1 from private.provider_events e where e.payment_id=p.id)
      and not exists(select 1 from private.customer_invoice_payments l where l.payment_id=p.id)
      and not exists(select 1 from private.customer_invoices ci where ci.payment_id=p.id)
      and not exists(select 1 from private.invoice_transfers t where t.payment_id=p.id)
    order by p.created_at limit p_limit for update skip locked);
  get diagnostics payments=row_count;
  return jsonb_build_object('provider_events',provider_events,'invoices',invoices,'addon_windows',addon_windows,
    'partner_events',partner_events,'partner_commissions',commissions,'account_acquisitions',acquisitions,
    'sponsorships',sponsorships,'post_trial_claims',trial_claims,'post_activations',activations,
    'entitlements',entitlements,'payments',payments,'customer_invoices',customer_invoices,
    'bank_transfers',bank_transfers,'slot_packages',slot_packages,
    'package_invoice_requests',package_invoice_requests,'partner_payouts',payouts);
end;
$function$;
alter function internal.retention_commerce(integer) owner to postgres;
revoke all on function internal.retention_commerce(integer) from public;

-- -------------------------------------------------------------- commands

create or replace function api.accept_partner_agreement(p_version text, p_signed_name text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.accept_partner_agreement(p_version,p_signed_name);
$function$;
alter function api.accept_partner_agreement(text,text) owner to postgres;
revoke all on function api.accept_partner_agreement(text,text) from public;
grant execute on function api.accept_partner_agreement(text,text) to authenticated;

create or replace function api.my_partner_code_box()
 returns jsonb
 language sql
 stable
 set search_path to 'pg_catalog'
as $function$
  select internal.my_partner_code_box();
$function$;
alter function api.my_partner_code_box() owner to postgres;
revoke all on function api.my_partner_code_box() from public;
grant execute on function api.my_partner_code_box() to authenticated;

create or replace function api.enter_partner_code(p_code text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.enter_partner_code(p_code);
$function$;
alter function api.enter_partner_code(text) owner to postgres;
revoke all on function api.enter_partner_code(text) from public;
grant execute on function api.enter_partner_code(text) to authenticated;

create or replace function api.staff_record_partner_payout(p_partner uuid, p_expected_cents bigint, p_reference text,
  p_reason text, p_request_id uuid)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.staff_record_partner_payout(p_partner,p_expected_cents,p_reference,p_reason,p_request_id);
$function$;
alter function api.staff_record_partner_payout(uuid,bigint,text,text,uuid) owner to postgres;
revoke all on function api.staff_record_partner_payout(uuid,bigint,text,text,uuid) from public;
grant execute on function api.staff_record_partner_payout(uuid,bigint,text,text,uuid) to authenticated;

commit;
