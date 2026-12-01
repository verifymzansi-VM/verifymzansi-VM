-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_account_closure_credit(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('dsar:manage'); subject uuid; er private.account_erasures;
  notice_from timestamptz; credit jsonb; refunds jsonb;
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
  -- The notice ends at the end of its last day in South Africa.
  notice_from := internal.closure_notice_ends_at(subject, er.closed_at);
  credit := internal.account_closure_credit_lines(subject, er.closed_at, notice_from);
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'payment_id', r.payment_id, 'amount_cents', r.amount_cents,
      'status', r.status, 'requested_at', r.requested_at) order by r.requested_at, r.id), '[]'::jsonb)
    into refunds from private.payment_refund_requests r
    where r.account_id = subject and r.reason_code = 's14_cancellation' and r.requested_at >= er.closed_at;
  perform internal.staff_actor('payments:view');
  if internal.staff_actor('dsar:manage') is distinct from actor then
    raise exception 'staff actor changed' using errcode = '42501';
  end if;
  return jsonb_build_object('request_id', p_request, 'closed', true, 'closed_at', er.closed_at,
    'erase_after', er.erase_after, 'erased_at', er.erased_at,
    'notice_ends_on', (notice_from at time zone 'Africa/Johannesburg')::date - 1,
    'paid_until', er.paid_until,
    'credit_required', er.paid_until is not null and er.paid_until > notice_from,
    'lines', credit->'lines', 'suggested_cents', (credit->>'suggested_cents')::bigint, 'refunds', refunds,
    'decision', case when er.credit_decision is not null then jsonb_build_object('decision', er.credit_decision,
      'refund_id', er.credit_refund_id, 'reason', er.credit_reason, 'decided_at', er.credit_decided_at) end);
end;
$function$;
alter function internal.get_account_closure_credit(uuid) owner to postgres;
revoke all on function internal.get_account_closure_credit(uuid) from public;
grant execute on function internal.get_account_closure_credit(uuid) to authenticated;
