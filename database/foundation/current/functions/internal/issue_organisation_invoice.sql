-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.issue_organisation_invoice(p_org uuid, p_places integer, p_term_days integer, p_purchase_order text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; o private.organisations; plan private.plan_versions; prior private.customer_invoices;
  made private.customer_invoices; issued timestamptz; issued_on date; year_number integer; next_number integer;
  unit bigint; po text:=btrim(coalesce(p_purchase_order,''));
begin
  actor := internal.staff_actor('payments:refund');
  if p_places is null or p_places not in (10, 25, 50, 100, 250) or p_term_days is null or p_term_days not in (90, 180)
      or p_request_id is null or not internal.plain_text_valid(po, 2, 60, false) then
    raise exception 'places, term and purchase order required' using errcode='22023', detail='invoice_issue_invalid';
  end if;
  if not coalesce(internal.plain_text_valid(p_reason, 5, 500, true), false) then
    raise exception 'audit reason required' using errcode='22023';
  end if;
  select * into o from private.organisations where id=p_org for update;
  if not found then raise exception 'organisation not found' using errcode='PT404', detail='organisation_unavailable'; end if;
  actor := internal.staff_actor('payments:refund');
  select * into prior from private.customer_invoices i where i.issued_by = actor and i.request_id = p_request_id;
  if found then
    if prior.organisation_id = o.id and prior.slots = p_places and prior.purchase_order = po then
      return internal.customer_invoice_dto(prior, actor) || jsonb_build_object('repeated', true);
    end if;
    raise exception 'that request already issued another invoice' using errcode='PT409', detail='invoice_request_conflict';
  end if;
  if o.programme_status in ('suspended', 'ended') then
    raise exception 'this programme is not active' using errcode='PT409', detail='organisation_inactive'; end if;
  select * into plan from private.plan_versions v where v.plan_code = 'sponsor_place' and v.retired_at is null
    order by v.version desc limit 1;
  if not found then raise exception 'no sponsor place price' using errcode='PT409', detail='invoice_plan_unavailable'; end if;
  if not exists(select 1 from private.invoice_merchant_config c where c.singleton
      and c.registration_status = 'not_registered' and c.confirmed_at is not null) then
    raise exception 'the VAT registration setting changed; invoices need updating first'
      using errcode='PT409', detail='invoice_vat_status_changed';
  end if;
  unit := plan.price_cents * p_term_days / plan.duration_days;
  issued := clock_timestamp();
  issued_on := internal.customer_invoice_day(issued);
  year_number := extract(year from issued_on)::integer;
  insert into private.customer_invoice_numbers as n (invoice_year, last_number) values (year_number, 1)
    on conflict (invoice_year) do update set last_number = n.last_number + 1
    returning n.last_number into next_number;
  insert into private.customer_invoices (invoice_number, invoice_year, sequence_number, account_id, organisation_id,
      purchase_order, plan_version_id, slots, unit_price_cents, total_cents, description, due_on, issued_by, issue_reason,
      request_id, seller, issued_at)
    values ('VM-' || year_number::text || '-' || lpad(next_number::text, 6, '0'), year_number, next_number, null, o.id,
      po, plan.id, p_places, unit, unit * p_places,
      p_places::text || ' sponsored places for ' || p_term_days::text || ' days',
      issued_on + 30, actor, btrim(p_reason), p_request_id,
      jsonb_build_object('legal_name', 'Verifymzansi (Pty) Ltd', 'registration_number', '2026/155305/07',
        'vat_registered', false), issued)
    returning * into made;
  perform internal.record_organisation_event(o.id, actor, 'invoice_issued', made.id, btrim(p_reason));
  perform internal.staff_actor('payments:refund');
  return internal.customer_invoice_dto(made, actor) || jsonb_build_object('repeated', false);
end;
$function$;
alter function internal.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) owner to postgres;
revoke all on function internal.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) from public;
grant execute on function internal.issue_organisation_invoice(uuid,integer,integer,text,text,uuid) to authenticated;
