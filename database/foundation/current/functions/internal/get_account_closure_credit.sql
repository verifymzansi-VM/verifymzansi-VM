-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_account_closure_credit(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('dsar:manage'); subject uuid; er private.account_erasures;
  notice_end date; notice_from timestamptz; ids uuid[]; room jsonb; lines jsonb; suggested bigint; refunds jsonb;
begin
  perform internal.staff_actor('payments:view');
  if p_request is null then raise exception 'privacy request required' using errcode = '22023'; end if;
  select l.user_id into subject from private.account_erasure_requests l where l.request_id = p_request;
  if subject is null then
    if not exists (select 1 from private.privacy_requests x where x.id = p_request and x.type = 'deletion') then
      raise exception 'deletion request not found' using errcode = 'PT404', detail = 'request_unavailable';
    end if;
    return jsonb_build_object('request_id', p_request, 'closed', false);
  end if;
  select * into strict er from private.account_erasures e where e.user_id = subject;
  notice_end := internal.za_notice_end(er.closed_at);
  -- The notice ends at the end of its last day in South Africa.
  notice_from := (notice_end + 1)::timestamp at time zone 'Africa/Johannesburg';
  select coalesce(array_agg(distinct l.payment_id), '{}') into ids
    from private.entitlements e join private.payment_lines l on l.id = e.payment_line_id
    join private.payments p on p.id = l.payment_id
    where e.owner_id = subject and e.source = 'retail_paid' and e.ends_at > er.closed_at and p.status = 'complete';
  room := internal.get_staff_refunds_left(ids[1:50]);
  with facts as (
    select (x->>'payment_id')::uuid as payment_id, (l->>'line_id')::uuid as line_id, pl.amount_cents,
      (l->>'left_cents')::bigint as left_cents, (l->>'starts_at')::timestamptz as starts_at,
      (l->>'ends_at')::timestamptz as ends_at, (l->>'paid_days')::integer as paid_days,
      coalesce((l->>'lost_days')::integer, 0) as lost_days, pay.snapshot->>'label' as plan,
      (select e.package_id from private.entitlements e where e.payment_line_id = pl.id and e.package_id is not null
        limit 1) as package_id
    from jsonb_array_elements(room) x cross join jsonb_array_elements(x->'lines') l
    join private.payment_lines pl on pl.id = (l->>'line_id')::uuid
    join private.payments pay on pay.id = pl.payment_id
    where (l->>'starts_at') is not null and (l->>'ends_at') is not null
  ), terms as (
    -- At most the grant's own paid days (slots added to a package are priced
    -- for the days left); free lost days come off the end first.
    select f.*, f.ends_at - make_interval(days => f.lost_days) as paid_ends,
      least(coalesce(f.paid_days, 2147483647), round(extract(epoch from
        (f.ends_at - make_interval(days => f.lost_days) - f.starts_at)) / 86400)::integer) as term_days
    from facts f
  ), days as (
    select t.*, greatest(0, least(t.term_days, floor(extract(epoch from
        (t.paid_ends - greatest(notice_from, t.starts_at))) / 86400)::integer)) as unused_days,
      coalesce(t.package_id::text, t.line_id::text) as fee_group
    from terms t where t.term_days > 0
  ), credit as (
    select d.*, least(d.left_cents, (d.amount_cents * d.unused_days) / d.term_days) as gross_cents,
      row_number() over (partition by d.fee_group order by d.starts_at, d.line_id) as in_group
    from days d
  )
  select coalesce(jsonb_agg(jsonb_build_object('payment_id', c.payment_id, 'line_id', c.line_id, 'plan', c.plan,
        'starts_at', c.starts_at, 'ends_at', c.ends_at, 'unused_days', c.unused_days,
        'daily_cents', round(c.amount_cents::numeric / c.term_days, 2), 'credit_cents', c.gross_cents,
        'fee_cents', case when c.in_group = 1 then 5000 else 0 end, 'left_cents', c.left_cents)
      order by c.starts_at, c.line_id), '[]'::jsonb),
    coalesce((select sum(greatest(0, g.gross - 5000)) from (select sum(x.gross_cents) as gross from credit x
      group by x.fee_group) g), 0)
    into lines, suggested from credit c;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'payment_id', r.payment_id, 'amount_cents', r.amount_cents,
      'status', r.status, 'requested_at', r.requested_at) order by r.requested_at, r.id), '[]'::jsonb)
    into refunds from private.payment_refund_requests r
    where r.account_id = subject and r.reason_code = 's14_cancellation' and r.requested_at >= er.closed_at;
  perform internal.staff_actor('payments:view');
  if internal.staff_actor('dsar:manage') is distinct from actor then
    raise exception 'staff actor changed' using errcode = '42501';
  end if;
  return jsonb_build_object('request_id', p_request, 'closed', true, 'closed_at', er.closed_at,
    'erase_after', er.erase_after, 'erased_at', er.erased_at, 'notice_ends_on', notice_end,
    'paid_until', er.paid_until,
    'credit_required', er.paid_until is not null and er.paid_until > notice_from,
    'lines', lines, 'suggested_cents', suggested, 'refunds', refunds,
    'decision', case when er.credit_decision is not null then jsonb_build_object('decision', er.credit_decision,
      'refund_id', er.credit_refund_id, 'reason', er.credit_reason, 'decided_at', er.credit_decided_at) end);
end;
$function$;
alter function internal.get_account_closure_credit(uuid) owner to postgres;
revoke all on function internal.get_account_closure_credit(uuid) from public;
grant execute on function internal.get_account_closure_credit(uuid) to authenticated;
