-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_account_closure_credit(p_request uuid, p_decision text, p_refund_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('payments:refund'); subject uuid; er private.account_erasures;
  r private.privacy_requests; reason text := nullif(btrim(p_reason), ''); paid bigint;
begin
  if p_request is null or p_decision is null or p_decision not in ('credited', 'none_due') then
    raise exception 'credit decision required' using errcode = '22023', detail = 'credit_decision_required';
  end if;
  if p_decision = 'none_due' and (p_refund_id is not null or reason is null
      or not internal.plain_text_valid(reason, 5, 500, true)) then
    raise exception 'a reason of 5 to 500 characters is required' using errcode = '22023',
      detail = 'credit_reason_required';
  end if;
  if p_decision = 'credited' and p_refund_id is null then
    raise exception 'the refund that pays the credit is required' using errcode = '22023',
      detail = 'credit_refund_invalid';
  end if;
  select l.user_id into subject from private.account_erasure_requests l where l.request_id = p_request;
  if subject is null then
    raise exception 'this request has no closed account' using errcode = 'PT404', detail = 'account_not_found';
  end if;
  perform internal.lock_evidence_subject(subject);
  select * into r from private.privacy_requests x where x.id = p_request;
  select * into strict er from private.account_erasures e where e.user_id = subject for update;
  if er.erased_at is not null then
    raise exception 'the account was already erased' using errcode = 'PT409', detail = 'account_erased';
  end if;
  perform internal.assert_staff_payment_actor(actor, subject);
  if p_decision = 'credited' then
    select q.amount_cents into paid from private.payment_refund_requests q
      where q.id = p_refund_id and q.account_id = subject and q.reason_code = 's14_cancellation'
        and q.requested_at >= er.closed_at and q.status in ('awaiting_approval', 'approved', 'sent', 'applied');
    if not found then
      raise exception 'the refund must be a section 14 refund of this account recorded after the closure'
        using errcode = '22023', detail = 'credit_refund_invalid';
    end if;
    -- A credit below the suggested one says why (5 to 500 characters).
    if (reason is not null and not internal.plain_text_valid(reason, 5, 500, true))
        or (reason is null and paid < (internal.account_closure_credit_lines(subject, er.closed_at,
          internal.closure_notice_ends_at(subject, er.closed_at))->>'suggested_cents')::bigint) then
      raise exception 'a reason of 5 to 500 characters is required for a credit below the suggested one'
        using errcode = '22023', detail = 'credit_reason_required';
    end if;
  end if;
  if er.credit_decision is distinct from p_decision or er.credit_refund_id is distinct from p_refund_id
      or er.credit_reason is distinct from reason then
    update private.account_erasures set credit_decision = p_decision, credit_refund_id = p_refund_id,
        credit_reason = reason, credit_decided_by = actor, credit_decided_at = statement_timestamp()
      where user_id = subject;
    insert into private.privacy_request_events (request_id, actor_id, action, represented_revision)
      values (p_request, actor, case p_decision when 'credited' then 'credit_recorded' else 'no_credit_due' end,
        r.revision);
  end if;
  perform internal.staff_actor('payments:refund'); -- authority after any lock wait
  return (select jsonb_build_object('request_id', p_request, 'decision', e.credit_decision,
      'refund_id', e.credit_refund_id, 'decided_at', e.credit_decided_at)
    from private.account_erasures e where e.user_id = subject);
end;
$function$;
alter function internal.record_account_closure_credit(uuid,text,uuid,text) owner to postgres;
revoke all on function internal.record_account_closure_credit(uuid,text,uuid,text) from public;
grant execute on function internal.record_account_closure_credit(uuid,text,uuid,text) to authenticated;
