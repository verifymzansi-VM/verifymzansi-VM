-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.mark_organisation_invoice_paid(p_invoice uuid, p_bank_reference text, p_cleared_on text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; inv private.customer_invoices; o private.organisations; reference text; cleared date;
  pay uuid; plan private.plan_versions; term integer; starts timestamptz; running boolean;
begin
  actor := internal.staff_actor('payments:confirm_transfer');
  reference := regexp_replace(btrim(coalesce(p_bank_reference, '')), '\s+', ' ', 'g');
  if reference !~ '^[A-Za-z0-9][A-Za-z0-9 ._:/-]{3,59}$'
      or length(regexp_replace(reference, '[^A-Za-z0-9]', '', 'g')) < 4 then
    raise exception 'bank reference must be 4 to 60 letters, digits, spaces or . _ : / -'
      using errcode='22023', detail='bank_reference_invalid';
  end if;
  if p_cleared_on is null or p_cleared_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'date the money cleared required' using errcode='22023', detail='cleared_date_invalid'; end if;
  begin
    cleared := p_cleared_on::date;
  exception when others then
    raise exception 'date the money cleared required' using errcode='22023', detail='cleared_date_invalid';
  end;
  if cleared > internal.customer_invoice_day(statement_timestamp())
      or cleared < internal.customer_invoice_day(statement_timestamp()) - 90 then
    raise exception 'the money must have cleared today or in the last 90 days' using errcode='22023', detail='cleared_date_invalid';
  end if;
  if not coalesce(internal.plain_text_valid(p_reason, 5, 500, true), false) then
    raise exception 'audit reason required' using errcode='22023';
  end if;
  select * into inv from private.customer_invoices where id=p_invoice and organisation_id is not null;
  if not found then raise exception 'invoice not found' using errcode='PT404', detail='invoice_unavailable'; end if;
  select * into o from private.organisations where id=inv.organisation_id for update;
  select * into inv from private.customer_invoices where id=inv.id for update;
  actor := internal.staff_actor('payments:confirm_transfer');
  if inv.status <> 'issued' then
    raise exception 'this invoice is not waiting for payment' using errcode='PT409', detail='invoice_not_issued'; end if;
  -- Four eyes, as for an account's payment: the staff member marking it paid
  -- has their own accepted ID review and is not the one who issued it.
  perform internal.assert_staff_payment_actor(actor, inv.issued_by);
  if o.programme_status in ('suspended', 'ended') then
    raise exception 'this programme is not active; return the money' using errcode='PT409', detail='organisation_inactive';
  end if;
  select * into plan from private.plan_versions where id=inv.plan_version_id;
  -- The invoice's places run on their own dates: from now for its term.
  term := inv.unit_price_cents::integer * plan.duration_days / plan.price_cents::integer;
  insert into private.payments(owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,status,
      fulfillment_status,provider,completed_at)
    values(null,'plan',plan.id,inv.total_cents,'ZAR',jsonb_build_object('customer_invoice_id',inv.id,
        'organisation_id',o.id,'purchase_order',inv.purchase_order,'bank_reference',reference,
        'cleared_on',cleared,'marked_by',actor,'reason',btrim(p_reason),
        'places_until',statement_timestamp()+make_interval(days=>term)),
      'complete','fulfilled','invoice',statement_timestamp())
    returning id into pay;
  update private.customer_invoices set status='paid', payment_id=pay, paid_at=statement_timestamp() where id=inv.id;
  -- Add on (owner, 3 Dec 2026): while a paid programme runs, these places
  -- are added to the running ones and the programme lasts to the later end;
  -- nothing is replaced. The sweep takes each invoice's places off on its
  -- own end date.
  running := o.programme_status='active_paid' and o.programme_ends_at>statement_timestamp();
  starts := case when running then o.programme_starts_at else statement_timestamp() end;
  -- 318: a new run starts from no places, so the earlier paid invoices hold
  -- none of them: they are marked ended now, and the sweep never takes their
  -- places off this run, even when staff later edit the programme dates by hand.
  if not running then
    insert into private.organisation_events(organisation_id,actor_id,action,subject_id,reason)
      select o.id, actor, 'invoice_places_ended', i.id, 'A new programme run started'
      from private.customer_invoices i
      where i.organisation_id=o.id and i.status='paid' and i.id<>inv.id
        and not exists(select 1 from private.organisation_events v where v.organisation_id=o.id
          and v.subject_id=i.id and v.action='invoice_places_ended');
  end if;
  update private.organisations set programme_status='active_paid',
      sponsored_capacity=case when running then o.sponsored_capacity else 0 end+inv.slots,
      programme_starts_at=starts,
      programme_ends_at=greatest(case when running then o.programme_ends_at end,
        statement_timestamp()+make_interval(days=>term)),
      revision=revision+1, updated_at=statement_timestamp()
    where id=o.id;
  perform internal.record_organisation_event(o.id, actor, 'invoice_paid', inv.id, btrim(p_reason));
  perform internal.staff_actor('payments:confirm_transfer');
  select * into inv from private.customer_invoices where id=inv.id;
  return internal.customer_invoice_dto(inv, actor);
end;
$function$;
alter function internal.mark_organisation_invoice_paid(uuid,text,text,text) owner to postgres;
revoke all on function internal.mark_organisation_invoice_paid(uuid,text,text,text) from public;
grant execute on function internal.mark_organisation_invoice_paid(uuid,text,text,text) to authenticated;
