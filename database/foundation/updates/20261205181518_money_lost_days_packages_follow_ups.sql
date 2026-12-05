-- Money, lost days and packages: review follow-ups (launch checklist item 56,
-- package DB-1). Numbers are the follow-up numbers of item 56.
--
-- 1. api.add_lost_days / internal.add_lost_days gain the optional argument
--    p_expected_ids (the 4-argument versions are replaced; callers naming four
--    arguments are answered as before), and:
--    - 87: lock the member's running grants without waiting (FOR UPDATE
--      NOWAIT): a busy grant is PT409 lost_days_busy ("try again"), so a post
--      activation or a refund locking the same grants in another order cannot
--      deadlock with it;
--    - 88: with p_expected_ids (the preview's item ids: package, or a slot's
--      first grant), the moved slots and packages must be exactly those, else
--      PT409 lost_days_changed;
--    - 90: the staff rules (accepted ID review, not the same person) run again
--      after the lock waits;
--    - 93: one request id at a time (an advisory lock on the request id before
--      the member's), so one id sent for two members at once is refused for
--      the second (lost_days_request_reused);
--    - 94: never for a member the staff member referred as a partner
--      (42501 staff_referred_customer, internal.assert_staff_not_referrer);
--    - 143: one remedy per failure (owner, 28 November): refused (PT409
--      remedy_already_given) when a running term already got money back by a
--      part refund that kept it running (recorded, waiting or on its way).
-- 2. internal.record_staff_refund (143): a part refund that keeps the term
--    running is refused (PT409 remedy_already_given) when free lost days were
--    added while that term ran; a refund that ends the paid days stays
--    possible.
-- 3. 195: internal.record_staff_payment_refund, internal.record_staff_slot_refund
--    and internal.record_staff_ozow_refund (used by api.request_staff_ozow_refund
--    and api.record_staff_dashboard_refund) refund the whole payment or slot;
--    after a part refund they refuse (PT409 refund_more_than_left) instead of
--    returning more than is left. A chargeback is recorded as before.
-- 4. 321: private.payment_refund_requests gains send_http_status (null or
--    100-599); internal.record_ozow_refund_send stores the optional numeric
--    http_status of a refused call (anything else is ignored, never refused).
-- 5. 91: internal.term_ending_notice_due skips slots added to a package (the
--    package's own term carries its one notice); internal.queue_term_ending_notices
--    queues one more notice, keyed by the new end, when lost days were added
--    after a term's notice was queued.
-- 6. 290: internal.start_package_renewal_checkout no longer answers with
--    another package order that is open at Ozow (a new package or added
--    slots): PT409 package_order_open.
-- 7. 291: internal.get_staff_packages shows the packages with a problem first
--    among its 200, so an older package with a problem is never left out.
-- 8. 292: internal.manage_plan_member moves the removed member's enquiries
--    with the posts that move to the package owner (except one the owner sent);
--    internal.enquiry_guard allows exactly that owner change. 293: its comment
--    says a file shared with a post that stays keeps its owner (unchanged).
-- 9. 318: internal.mark_organisation_invoice_paid, when a sponsor invoice
--    starts a new programme run, marks the earlier paid invoices'
--    places ended (organisation_events invoice_places_ended), so the sweep
--    never takes them off the new run after a hand edit of the dates.
-- 10. 321 (support): internal.payment_refund_request_guard lets the send
--    bookkeeping record send_http_status with a refused or stuck send.
--
-- One new column and constraint; 14 replaced bodies; one API command gains an
-- optional argument. Nothing is removed or renamed (expand only).
-- ORDER: apply-first (no result gains a field; the live website shows the new
-- refusals as its generic error until the matching website deploys).
-- It refuses with 55000 unless the 14 functions have their reviewed bodies;
-- once applied, running it again changes nothing.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare want jsonb:='{
  "internal.add_lost_days(text,integer,text,uuid)":"29dd6271b9e19bdaf5c9c7ccc6d42877",
  "internal.record_staff_refund(uuid,uuid,text,bigint,text,text,text,jsonb,text,uuid)":"b19dc0eb2d6059d45a2d4dc1e41509c3",
  "internal.record_staff_payment_refund(uuid,text,text,text,text)":"c71a8c2d3db386d46c39aa1fbe9f1729",
  "internal.record_staff_slot_refund(uuid,text,text,text,text)":"127eb069abea6bc0159a8206e17f0863",
  "internal.record_staff_ozow_refund(text,uuid,uuid,text,text,uuid,jsonb)":"f5bc560c0a12f637532ebf6492843ee6",
  "internal.record_ozow_refund_send(uuid,jsonb)":"f59b72e6c3b8c30bcdf4bec429dd4988",
  "internal.term_ending_notice_due(uuid,uuid)":"ded26ab2db3448a183eeeddd7c8cd467",
  "internal.queue_term_ending_notices(integer)":"70a197a68c46e8cb4a1fbc53056e0d86",
  "internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean)":"1770e2124b406d1216e4339d2f71b252",
  "internal.get_staff_packages()":"b021da712ed047da79d33f2ff277559f",
  "internal.enquiry_guard()":"2bbe2cc469fe8b45459b65572102ffaf",
  "internal.manage_plan_member(uuid,text,text)":"002d7515706dfbbf6580db4a99491cd6",
  "internal.mark_organisation_invoice_paid(uuid,text,text,text)":"0c69cbd5df8f15b2c9e902ef001e67cb",
  "internal.payment_refund_request_guard()":"88275008dfa41413af55cefbc6341e9d"
}'; f text; body text;
  applied boolean:=to_regprocedure('internal.add_lost_days(text,integer,text,uuid,uuid[])') is not null;
begin
  -- Once applied, a repeated run replaces the same bodies again.
  if applied then return; end if;
  for f in select jsonb_object_keys(want) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(f);
    if body is distinct from want->>f then
      raise exception 'money follow-ups precondition: % is not the reviewed body (%)',f,coalesce(body,'absent')
        using errcode='55000';
    end if;
  end loop;
end$$;

-- 321: the HTTP status of Ozow's answer when it refused a refund call.
alter table private.payment_refund_requests add column if not exists send_http_status integer;
alter table private.payment_refund_requests drop constraint if exists payment_refund_requests_send_http_status;
alter table private.payment_refund_requests add constraint payment_refund_requests_send_http_status
  check (send_http_status is null or send_http_status between 100 and 599);

-- 88: the optional p_expected_ids replaces the 4-argument versions (callers
-- naming the four arguments are answered as before).
drop function if exists api.add_lost_days(text,integer,text,uuid);
drop function if exists internal.add_lost_days(text,integer,text,uuid);

CREATE OR REPLACE FUNCTION internal.add_lost_days(p_email text, p_days integer, p_reason text, p_request_id uuid,
    p_expected_ids uuid[] default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid := internal.staff_actor('payments:refund');
  v_member uuid;
  v_prior record;
  v_locked uuid[];
  v_current uuid[];
  v_target uuid;
  v_now timestamptz := statement_timestamp();
begin
  if p_request_id is null then
    raise exception 'lost days: a request id is required' using errcode='22023', detail='lost_days_request_invalid';
  end if;
  if p_expected_ids is not null and (coalesce(array_ndims(p_expected_ids), 1) <> 1
      or cardinality(p_expected_ids) > 250 or array_position(p_expected_ids, null) is not null) then
    raise exception 'lost days: the slots shown are invalid' using errcode='22023', detail='lost_days_request_invalid';
  end if;
  if p_days is null or p_days not between 1 and 30 then
    raise exception 'lost days: choose 1 to 30 days' using errcode='22023', detail='lost_days_days_invalid';
  end if;
  if not coalesce(internal.plain_text_valid(p_reason, 5, 500, false), false) then
    raise exception 'lost days: a reason of 5 to 500 characters is required' using errcode='22023',
      detail='lost_days_reason_required';
  end if;
  select u.id into v_member from auth.users u
    where lower(u.email)=lower(btrim(p_email)) and u.deleted_at is null and u.is_anonymous is false;
  if v_member is null or not exists(select 1 from private.current_account_access a where a.id=v_member) then
    raise exception 'lost days: no active member account has this email' using errcode='PT409',
      detail='lost_days_member_not_found';
  end if;
  perform internal.assert_staff_payment_actor(actor, v_member);
  -- 94: never for a member the staff member referred as a partner.
  perform internal.assert_staff_not_referrer(actor, v_member);
  -- 93: one request id at a time (the same id sent for two members at once
  -- would otherwise pass the repeat check below twice), then one change at a
  -- time per member, and never beside a package delivery.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lost-days-request:'||p_request_id::text, 707));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||v_member::text, 707));
  -- 90: the staff rules again after the waits.
  actor := internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, v_member);
  perform internal.assert_staff_not_referrer(actor, v_member);
  -- A repeated request answers as the first did and adds nothing.
  select count(*) as n, bool_and(e.owner_id is not distinct from v_member) as same_member,
      bool_and(r.days=p_days and r.reason=p_reason) as same_input
    into v_prior
    from private.lost_day_additions r left join private.entitlements e on e.id=r.entitlement_id
    where r.request_id=p_request_id;
  if v_prior.n>0 and not (v_prior.same_member and v_prior.same_input) then
    raise exception 'lost days: this request id was already used for another change' using errcode='PT409',
      detail='lost_days_request_reused';
  end if;
  if v_prior.n=0 then
    -- The running paid grants, locked in id order. 87: without waiting: a
    -- post activation or a refund locks the same grants in its own order, so
    -- a busy grant answers "try again" instead of risking a deadlock.
    begin
      select array_agg(l.id order by l.id) into v_locked from (
        select e.id from private.entitlements e
          join private.payments pay on pay.id=e.payment_id and pay.status='complete'
        where e.owner_id=v_member and e.source='retail_paid' and e.status='active' and e.ends_at>v_now
        order by e.id for update of e nowait) l;
    exception when lock_not_available then
      raise exception 'lost days: the member''s slots are busy just now; try again' using errcode='PT409',
        detail='lost_days_busy';
    end;
    select array_agg(e.id order by e.id) into v_current from private.entitlements e
      join private.payments pay on pay.id=e.payment_id and pay.status='complete'
    where e.owner_id=v_member and e.source='retail_paid' and e.status='active' and e.ends_at>v_now;
    if v_current is distinct from v_locked then
      raise exception 'lost days: the member''s slots changed just now; try again' using errcode='PT409',
        detail='lost_days_busy';
    end if;
    if v_locked is null then
      raise exception 'lost days: this member has no running paid slot or package' using errcode='PT409',
        detail='lost_days_nothing_running';
    end if;
    -- 88: exactly the slots and packages the staff member was shown
    -- (api.get_lost_days_preview item ids), when the website sends them.
    if p_expected_ids is not null and (select array_agg(distinct x order by x) from unnest(p_expected_ids) x)
        is distinct from (select array_agg(distinct coalesce(e.package_id, e.slot_id, e.id)
          order by coalesce(e.package_id, e.slot_id, e.id)) from private.entitlements e where e.id=any(v_locked)) then
      raise exception 'lost days: the member''s slots changed since you looked; check them again' using errcode='PT409',
        detail='lost_days_changed';
    end if;
    -- 143: one remedy per failure. A term that got money back for days we
    -- failed to provide (a part refund that kept it running, recorded or on
    -- its way) gets no lost days as well.
    if exists(select 1 from private.payment_refund_requests r join private.entitlements x on x.payment_id=r.payment_id
        where x.id=any(v_locked) and r.kind='refunded' and not r.ends_paid_days
          and r.status in ('applied', 'awaiting_approval', 'approved', 'sent')
          and (r.payment_line_id=x.payment_line_id or (r.payment_line_id is null and not exists(
            select 1 from private.payment_lines o where o.payment_id=r.payment_id and o.line_number>1)))) then
      raise exception 'lost days: money was already returned for a running term of this member; give one remedy only'
        using errcode='PT409', detail='remedy_already_given';
    end if;
    -- At most 30 days in all per grant; beyond that, staff refund instead.
    if exists(select 1 from private.lost_day_additions r where r.entitlement_id=any(v_locked)
        group by r.entitlement_id having sum(r.days)+p_days>30) then
      raise exception 'lost days: at most 30 days in all can be added to a slot; refund instead' using errcode='PT409',
        detail='lost_days_limit';
    end if;
    insert into private.lost_day_additions(request_id, entitlement_id, actor_id, days, starts_before, starts_after,
        ends_before, ends_after, reason)
      select p_request_id, e.id, actor, p_days, e.starts_at,
        case when e.starts_at>v_now then e.starts_at+make_interval(days=>p_days) else e.starts_at end,
        e.ends_at, e.ends_at+make_interval(days=>p_days), p_reason
      from private.entitlements e where e.id=any(v_locked);
    update private.entitlements e set starts_at=r.starts_after, ends_at=r.ends_after
      from private.lost_day_additions r where r.request_id=p_request_id and r.entitlement_id=e.id;
    -- The search end of the posts in these slots follows now.
    for v_target in select distinct coalesce(e.slot_id, e.id) from private.entitlements e where e.id=any(v_locked) loop
      perform internal.refresh_slot_chain_documents(v_target);
    end loop;
    for v_target in select distinct e.package_id from private.entitlements e
        where e.id=any(v_locked) and e.package_id is not null loop
      perform internal.refresh_package_documents(v_target);
    end loop;
  end if;
  return jsonb_build_object('request_id', p_request_id, 'days', p_days, 'repeated', v_prior.n>0,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('kind', g.kind, 'id', g.id, 'slots', g.slots, 'renewals', g.renewals,
          'ends_before', g.ends_before, 'ends_after', g.ends_after) order by g.ends_before, g.id)
      from (
        select case when bool_and(e.package_id is null) then 'individual' else 'package' end as kind,
          coalesce(e.package_id, e.slot_id, e.id) as id,
          case when bool_and(e.package_id is null) then max(e.slot_capacity) else sum(e.slot_capacity) end::integer as slots,
          (count(*) filter (where r.starts_after>r.starts_before))::integer as renewals,
          max(r.ends_before) as ends_before, max(r.ends_after) as ends_after
        from private.lost_day_additions r join private.entitlements e on e.id=r.entitlement_id
        where r.request_id=p_request_id
        group by 2
      ) g), '[]'::jsonb));
end;
$function$;
alter function internal.add_lost_days(text,integer,text,uuid,uuid[]) owner to postgres;
revoke all on function internal.add_lost_days(text,integer,text,uuid,uuid[]) from public;
grant execute on function internal.add_lost_days(text,integer,text,uuid,uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION api.add_lost_days(p_email text, p_days integer, p_reason text, p_request_id uuid,
    p_expected_ids uuid[] default null)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.add_lost_days(p_email, p_days, p_reason, p_request_id, p_expected_ids);
$function$;
alter function api.add_lost_days(text,integer,text,uuid,uuid[]) owner to postgres;
revoke all on function api.add_lost_days(text,integer,text,uuid,uuid[]) from public;
grant execute on function api.add_lost_days(text,integer,text,uuid,uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION internal.record_staff_refund(p_payment_id uuid, p_line_id uuid, p_channel text, p_amount_cents bigint, p_reason_code text, p_reason text, p_reference text, p_ozow_fact jsonb, p_asked_on text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; buyer uuid; payment uuid; pay private.payments; line private.payment_lines;
  prior private.payment_refund_requests; request private.payment_refund_requests; channel text;
  transaction uuid; refund_id uuid; reference text; left_cents bigint; amount bigint; refunded_before bigint;
  approval boolean; ends boolean; asked date; new_id uuid := pg_catalog.gen_random_uuid();
begin
  actor := internal.staff_actor('payments:refund');
  -- The day the customer asked (YYYY-MM-DD), for a first purchase.
  if p_asked_on is not null then
    if p_asked_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'the date the customer asked must be a date (YYYY-MM-DD)' using errcode='22023',
        detail='first_purchase_asked_on_invalid';
    end if;
    begin
      asked := p_asked_on::date;
    exception when others then
      raise exception 'the date the customer asked must be a date (YYYY-MM-DD)' using errcode='22023',
        detail='first_purchase_asked_on_invalid';
    end;
  end if;
  channel := case p_channel when 'ozow' then 'api' when 'dashboard' then 'dashboard' when 'reference' then 'manual' end;
  if channel is null then raise exception 'refund channel required' using errcode='22023'; end if;
  -- The one list of reasons, and the first-purchase reason (only here).
  if p_reason_code = 'first_purchase_cancelled' then
    if not coalesce(internal.plain_text_valid(p_reason, 5, 500, true), false) then
      raise exception 'audit reason required' using errcode='22023';
    end if;
  else
    perform internal.assert_staff_refund_reason('refunded', p_reason_code, p_reason);
    if asked is not null then
      raise exception 'the date the customer asked is only for a first purchase' using errcode='22023',
        detail='refund_asked_on_unexpected';
    end if;
  end if;
  if p_request_id is null then
    raise exception 'refund request id required' using errcode='22023', detail='refund_request_id_required';
  end if;
  if p_amount_cents is not null and p_amount_cents < 1 then
    raise exception 'a refund is at least 1 cent' using errcode='22023', detail='refund_amount_invalid';
  end if;
  if p_payment_id is null then raise exception 'payment required' using errcode='22023'; end if;
  select p.owner_id, p.id into buyer, payment from private.payments p where p.id = p_payment_id;
  if payment is null then raise exception 'payment not found' using errcode='22023'; end if;
  if p_line_id is not null and not exists(select 1 from private.payment_lines l
      where l.id = p_line_id and l.payment_id = payment) then
    raise exception 'slot payment line not found' using errcode='22023';
  end if;
  if channel = 'dashboard' then
    if p_reference is null or btrim(p_reference) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Ozow refund id required' using errcode='22023', detail='ozow_refund_id_required';
    end if;
    refund_id := lower(btrim(p_reference))::uuid;
    -- The refund as the website read it from Ozow, when it could: it only refuses.
    if p_ozow_fact is not null and (not internal.valid_ozow_refund_fact(p_ozow_fact)
        or p_ozow_fact->>'refund_id' is distinct from refund_id::text) then
      raise exception 'valid Ozow refund required' using errcode='22023';
    end if;
  elsif p_ozow_fact is not null or (channel = 'api' and p_reference is not null) then
    raise exception 'refund channel required' using errcode='22023';
  elsif channel = 'manual' then
    reference := internal.staff_refund_reference(payment, p_reference, 'refunded');
  end if;
  perform internal.assert_staff_payment_actor(actor, buyer);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('frontend-payment-reversal:'||payment::text, 0));
  perform internal.lock_kept_record_subject(buyer, payment);
  select * into pay from private.payments p where p.id = payment for update;
  if p_line_id is not null then
    select * into line from private.payment_lines l where l.id = p_line_id for update;
  end if;
  -- The refunded period's grants: a renewal bought at the same moment waits for
  -- this, so the renewal rules below see it.
  perform 1 from private.entitlements e where e.payment_id = pay.id order by e.id for update;
  perform internal.staff_actor('payments:refund'); -- authority after any lock wait
  perform internal.assert_staff_payment_actor(actor, buyer);
  -- The same request id again: the first record, whatever its state, when the
  -- input is the same; otherwise refused.
  select * into prior from private.payment_refund_requests r where r.request_id = p_request_id;
  if found then
    if prior.channel = channel and prior.payment_id = pay.id and prior.payment_line_id is not distinct from line.id
        and prior.reason_code = p_reason_code and prior.reason = btrim(p_reason) and prior.requested_by = actor
        and (p_amount_cents is null or prior.amount_cents = p_amount_cents)
        and (p_amount_cents is not null or prior.ends_paid_days)
        and prior.customer_asked_on is not distinct from asked
        -- The bank reference, or Ozow's refund id, is the one recorded: a
        -- corrected one is another refund (20261125194727_part_refund_follow_ups.sql).
        and (channel <> 'manual' or lower(prior.ozow_reference) = lower(reference))
        and (channel <> 'dashboard' or prior.ozow_refund_id = refund_id) then
      return internal.staff_refund_result(prior, true);
    end if;
    raise exception 'this refund request id was already used for another refund' using errcode='PT409',
      detail='refund_request_reused';
  end if;
  prior := null;
  -- A repeat of the same request by the same staff member returns its state.
  if channel = 'dashboard' then
    -- A declined record took no effect, so its refund id may be recorded again.
    select * into prior from private.payment_refund_requests r
      where r.ozow_refund_id = refund_id and r.status <> 'declined';
    if not found then
      select * into prior from private.payment_refund_requests r
        where r.channel = 'manual' and r.status <> 'declined' and lower(r.ozow_reference) = refund_id::text;
    end if;
  elsif channel = 'api' then
    select * into prior from private.payment_refund_requests r
      where r.payment_id = pay.id and r.channel = 'api' and r.status in ('awaiting_approval', 'approved', 'sent')
        and r.payment_line_id is not distinct from line.id and r.reason_code = p_reason_code
        and r.reason = btrim(p_reason) and r.requested_by = actor;
  else
    select * into prior from private.payment_refund_requests r
      where lower(r.ozow_reference) = lower(reference) and r.status <> 'declined';
  end if;
  if prior.id is not null then
    if prior.channel = channel and prior.payment_id = pay.id and prior.payment_line_id is not distinct from line.id
        and prior.kind = 'refunded' and prior.reason_code = p_reason_code and prior.reason = btrim(p_reason)
        and prior.requested_by = actor and (p_amount_cents is null or prior.amount_cents = p_amount_cents)
        -- "Everything left" never repeats a part refund that kept the slot
        -- running (20261125194727_part_refund_follow_ups.sql).
        and (p_amount_cents is not null or prior.ends_paid_days)
        and prior.customer_asked_on is not distinct from asked then
      return internal.staff_refund_result(prior, true);
    end if;
    if channel = 'dashboard' then
      raise exception 'this Ozow refund was already recorded' using errcode='PT409', detail='ozow_refund_id_used';
    elsif channel = 'manual' then
      if internal.refund_by_bank_transfer(pay.id, 'refunded') then
        raise exception 'this refund reference was already recorded' using errcode='PT409', detail='refund_reference_used';
      end if;
      raise exception 'this Ozow reference was already recorded' using errcode='PT409', detail='ozow_reference_used';
    end if;
  end if;
  if pay.status <> 'complete' or exists(select 1 from private.frontend_payment_reversals v where v.payment_id = pay.id)
      or (p_line_id is not null and line.status <> 'open') then
    raise exception 'only a completed payment or open slot that was not reversed can be refunded' using errcode='PT409', detail='payment_not_refundable';
  end if;
  if p_line_id is null and exists(select 1 from private.payment_lines l where l.payment_id = pay.id and l.status = 'reversed') then
    raise exception 'a slot of this payment was already reversed; refund its other slots one by one' using errcode='PT409', detail='payment_slot_reversed';
  end if;
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.status = 'awaiting_approval') then
    raise exception 'a refund of this payment is waiting for approval' using errcode='PT409', detail='refund_awaiting_approval';
  end if;
  -- Not while a refund through Ozow is on its way: Ozow may still pay it.
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.channel = 'api'
      and r.status in ('approved', 'sent')) then
    raise exception 'a refund of this payment is on its way through Ozow' using errcode='PT409', detail='refund_in_flight';
  end if;
  -- The amount: everything left, or a part of it.
  left_cents := internal.refund_left_cents(pay.id, line.id);
  if left_cents < 1 then
    raise exception 'nothing is left to refund on this payment' using errcode='PT409', detail='refund_more_than_left';
  end if;
  amount := coalesce(p_amount_cents, left_cents);
  if amount > left_cents then
    raise exception 'at most % cents are left to refund', left_cents using errcode='PT409', detail='refund_more_than_left';
  end if;
  -- The slot keeps running only for a part refund of our failure or a billing error.
  ends := amount = left_cents or p_reason_code not in ('our_failure_after_fix_offered', 'billing_error');
  -- Money back for days we failed to provide is for a slot that was delivered:
  -- a payment waiting for "Activate what was paid for" is activated first, so
  -- its partner commission is not created after the refund
  -- (20261125194727_part_refund_follow_ups.sql).
  if not ends and pay.fulfillment_status <> 'fulfilled' then
    raise exception 'activate what was paid for first, then refund part of it; if it cannot be activated, record a refund that ends the slot'
      using errcode='PT409', detail='refund_activate_first';
  end if;
  -- 143: one remedy per failure. A term that was given free lost days while
  -- it ran (not a waiting renewal that was only moved) gets no part refund
  -- that keeps it running as well; a refund that ends the paid days stays
  -- possible.
  if not ends and exists(select 1 from private.lost_day_additions a join private.entitlements e on e.id=a.entitlement_id
      where e.payment_id=pay.id and (line.id is null or e.payment_line_id=line.id)
        and a.starts_after=a.starts_before) then
    raise exception 'lost days were already added to this term; give one remedy only, or record a refund that ends the slot'
      using errcode='PT409', detail='remedy_already_given';
  end if;
  if p_reason_code = 'first_purchase_cancelled' then
    if p_line_id is not null or amount <> pay.amount_cents then
      raise exception 'a first purchase is refunded in full: the whole payment, with nothing refunded before'
        using errcode='PT409', detail='first_purchase_whole_payment';
    end if;
    perform internal.assert_first_purchase_refund(pay.id, asked);
  end if;
  if p_reason_code in ('duplicate', 'renewal_cancelled_before_start') and amount <> left_cents then
    raise exception 'this reason refunds everything left' using errcode='PT409', detail='refund_whole_only';
  end if;
  if p_reason_code = 'renewal_cancelled_before_start' and not internal.refund_renewal_not_started(pay.id, line.id) then
    raise exception 'this reason is only for a renewal whose days have not started' using errcode='PT409', detail='renewal_already_started';
  end if;
  if ends and internal.refund_renewal_waiting(pay.id, line.id) then
    raise exception 'a renewal of this slot is waiting; refund the renewal first, then this period' using errcode='PT409', detail='renewal_queued';
  end if;
  if channel in ('api', 'dashboard') then
    transaction := internal.ozow_refund_transaction(pay.id);
    if transaction is null then
      raise exception 'this payment was not paid through Ozow; record its refund with its reference' using errcode='PT409', detail='payment_not_ozow';
    end if;
  end if;
  -- Ozow refunds a payment only within its window (internal.ozow_refund_window);
  -- after that staff pay it back by bank transfer and record the bank reference.
  -- A refund already made in the Ozow dashboard is recorded whenever it was made.
  if channel = 'api' and not internal.ozow_refund_window_open(pay.id) then
    raise exception 'Ozow refunds only within 13 days of the payment; pay it back by bank transfer and record the bank reference'
      using errcode='PT409', detail='outside_refund_window';
  end if;
  if p_ozow_fact is not null then
    if (p_ozow_fact->>'transaction_id')::uuid is distinct from transaction
        or (p_ozow_fact->>'amount_cents')::bigint is distinct from amount then
      raise exception 'this Ozow refund is for another payment or amount' using errcode='PT409', detail='ozow_refund_mismatch';
    end if;
    if p_ozow_fact->>'status' in ('Failed', 'Cancelled', 'Returned', 'Invalid', 'Error') then
      raise exception 'Ozow has no paid refund with this id' using errcode='PT409', detail='refund_ozow_failed';
    end if;
  end if;
  refunded_before := internal.payment_refunded_before_cents(pay.id);
  -- A payment of an erased account: always a second staff member.
  approval := internal.refund_needs_approval('refunded', refunded_before, amount) or pay.owner_id is null;
  perform internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, buyer);
  -- The same reference recorded at the same moment for another payment: the
  -- unique index decides; say so in the reference's words.
  declare violated text;
  begin
    insert into private.payment_refund_requests (id, payment_id, payment_line_id, account_id, kind, reason_code, reason,
        ozow_reference, amount_cents, recorded_before_cents, needs_approval, status, requested_by, applied_at,
        channel, approved_at, ozow_transaction_id, ozow_refund_id, ends_paid_days, customer_asked_on, request_id)
      values (new_id, pay.id, line.id, pay.owner_id, 'refunded', p_reason_code, btrim(p_reason),
        case channel when 'api' then 'vm-refund-' || new_id::text when 'dashboard' then refund_id::text || ':' || new_id::text
          else reference end,
        amount, refunded_before, approval,
        case when approval then 'awaiting_approval' when channel = 'api' then 'approved' else 'applied' end, actor,
        case when not approval and channel <> 'api' then statement_timestamp() end,
        channel, case when channel = 'api' and not approval then statement_timestamp() end,
        transaction, refund_id, ends, asked, p_request_id)
      returning * into request;
  exception when unique_violation then
    get stacked diagnostics violated = constraint_name;
    if violated = 'payment_refund_requests_request_idx' then
      raise exception 'this refund request id was already used for another refund' using errcode='PT409',
        detail='refund_request_reused';
    end if;
    if violated in ('payment_refund_requests_reference_idx', 'payment_refund_requests_ozow_key_idx',
        'payment_refund_requests_ozow_refund_idx') then
      if channel = 'dashboard' then
        raise exception 'this Ozow refund was already recorded' using errcode='PT409', detail='ozow_refund_id_used';
      end if;
      if internal.refund_by_bank_transfer(pay.id, 'refunded') then
        raise exception 'this refund reference was already recorded' using errcode='PT409', detail='refund_reference_used';
      end if;
      raise exception 'this Ozow reference was already recorded' using errcode='PT409', detail='ozow_reference_used';
    end if;
    raise;
  end;
  -- Recorded and not waiting (a reference or the dashboard): it takes effect now.
  if request.status = 'applied' then
    perform internal.apply_staff_refund(request.id, actor);
  end if;
  perform internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, buyer);
  select * into request from private.payment_refund_requests r where r.id = new_id;
  return internal.staff_refund_result(request, false);
end;
$function$;
alter function internal.record_staff_refund(uuid,uuid,text,bigint,text,text,text,jsonb,text,uuid) owner to postgres;
revoke all on function internal.record_staff_refund(uuid,uuid,text,bigint,text,text,text,jsonb,text,uuid) from public;
grant execute on function internal.record_staff_refund(uuid,uuid,text,bigint,text,text,text,jsonb,text,uuid) to authenticated;

CREATE OR REPLACE FUNCTION internal.record_staff_payment_refund(p_payment_id uuid, p_kind text, p_reason_code text, p_reason text, p_ozow_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; buyer uuid; pay private.payments; repeat jsonb; request private.payment_refund_requests;
  result jsonb; approval boolean; refunded_before bigint; reference text;
begin
  actor := internal.staff_actor('payments:refund');
  reference := internal.staff_refund_reference(p_payment_id, p_ozow_reference, p_kind);
  perform internal.assert_staff_refund_reason(p_kind, p_reason_code, p_reason);
  if p_payment_id is null then raise exception 'payment required' using errcode='22023'; end if;
  select p.owner_id into buyer from private.payments p where p.id = p_payment_id;
  if not found then raise exception 'payment not found' using errcode='22023'; end if;
  perform internal.assert_staff_payment_actor(actor, buyer);
  perform pg_advisory_xact_lock(hashtextextended('frontend-payment-reversal:'||p_payment_id::text, 0));
  perform internal.lock_kept_record_subject(buyer, p_payment_id);
  select * into pay from private.payments p where p.id = p_payment_id for update;
  -- The refunded period's grants: a renewal bought at the same moment waits for
  -- this, so the renewal rules below see it.
  perform 1 from private.entitlements e where e.payment_id = pay.id order by e.id for update;
  perform internal.staff_actor('payments:refund'); -- authority after any lock wait
  perform internal.assert_staff_payment_actor(actor, buyer);
  repeat := internal.staff_refund_repeat(actor, pay.id, null, p_kind, p_reason_code, p_reason, reference);
  if repeat is not null then return repeat; end if;
  if exists(select 1 from private.frontend_payment_reversals v where v.payment_id = pay.id) or pay.status <> 'complete' then
    raise exception 'only a completed payment that was not reversed can be refunded' using errcode='PT409', detail='payment_not_refundable';
  end if;
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.status = 'awaiting_approval') then
    raise exception 'a refund of this payment is waiting for approval' using errcode='PT409', detail='refund_awaiting_approval';
  end if;
  if exists(select 1 from private.payment_lines l where l.payment_id = pay.id and l.status = 'reversed') then
    raise exception 'a slot of this payment was already reversed; refund its other slots one by one' using errcode='PT409', detail='payment_slot_reversed';
  end if;
  -- Not while a refund through Ozow is on its way: Ozow may still pay it.
  if p_kind = 'refunded' and exists(select 1 from private.payment_refund_requests r
      where r.payment_id = pay.id and r.channel = 'api' and r.status in ('approved', 'sent')) then
    raise exception 'a refund of this payment is on its way through Ozow' using errcode='PT409', detail='refund_in_flight';
  end if;
  if p_reason_code = 'renewal_cancelled_before_start' and not internal.refund_renewal_not_started(pay.id, null) then
    raise exception 'this reason is only for a renewal whose days have not started' using errcode='PT409', detail='renewal_already_started';
  end if;
  if p_kind = 'refunded' and internal.refund_renewal_waiting(pay.id, null) then
    raise exception 'a renewal of this slot is waiting; refund the renewal first, then this period' using errcode='PT409', detail='renewal_queued';
  end if;
  -- 195: this path refunds the whole amount; after a part refund only what is
  -- left may go back (the Refund form's path).
  if p_kind = 'refunded' and internal.refund_left_cents(pay.id, null) < pay.amount_cents then
    raise exception 'part of this payment was already refunded; refund only what is left' using errcode='PT409',
      detail='refund_more_than_left';
  end if;
  refunded_before := internal.payment_refunded_before_cents(pay.id);
  -- A payment of an erased account: always a second staff member.
  approval := internal.refund_needs_approval(p_kind, refunded_before, pay.amount_cents) or pay.owner_id is null;
  if not approval then
    result := internal.reverse_payment(pay.id, p_kind, btrim(p_reason));
    insert into private.frontend_payment_reversals(payment_id, actor_id, kind, reason, released_activations)
      values (pay.id, actor, p_kind, btrim(p_reason), (result->>'released_activations')::integer);
  end if;
  perform internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, buyer);
  -- The same reference recorded at the same moment for another payment: the
  -- unique index decides; say so in the reference's words.
  declare violated text;
  begin
    insert into private.payment_refund_requests (payment_id, account_id, kind, reason_code, reason, ozow_reference,
        amount_cents, recorded_before_cents, needs_approval, status, requested_by, applied_at, released_activations)
      values (pay.id, pay.owner_id, p_kind, p_reason_code, btrim(p_reason), reference, pay.amount_cents, refunded_before,
        approval, case when approval then 'awaiting_approval' else 'applied' end, actor,
        case when approval then null else statement_timestamp() end,
        case when approval then null else (result->>'released_activations')::integer end)
      returning * into request;
  exception when unique_violation then
    get stacked diagnostics violated = constraint_name;
    if violated in ('payment_refund_requests_reference_idx', 'payment_refund_requests_ozow_key_idx') then
      if internal.refund_by_bank_transfer(pay.id, p_kind) then
        raise exception 'this refund reference was already recorded' using errcode='PT409', detail='refund_reference_used';
      end if;
      raise exception 'this Ozow reference was already recorded' using errcode='PT409', detail='ozow_reference_used';
    end if;
    raise;
  end;
  return jsonb_build_object('request_id', request.id, 'status', request.status, 'kind', p_kind,
    'released_activations', request.released_activations,
    'payment_status', case when approval then pay.status else p_kind end, 'repeated', false);
end;
$function$;
alter function internal.record_staff_payment_refund(uuid,text,text,text,text) owner to postgres;
revoke all on function internal.record_staff_payment_refund(uuid,text,text,text,text) from public;
grant execute on function internal.record_staff_payment_refund(uuid,text,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.record_staff_slot_refund(p_line_id uuid, p_kind text, p_reason_code text, p_reason text, p_ozow_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; buyer uuid; payment uuid; pay private.payments; line private.payment_lines; repeat jsonb;
  request private.payment_refund_requests; result jsonb; approval boolean; refunded_before bigint; reference text;
begin
  actor := internal.staff_actor('payments:refund');
  reference := internal.staff_refund_reference((select l.payment_id from private.payment_lines l where l.id = p_line_id),
    p_ozow_reference, p_kind);
  perform internal.assert_staff_refund_reason(p_kind, p_reason_code, p_reason);
  if p_line_id is null then raise exception 'slot required' using errcode='22023'; end if;
  select p.owner_id, p.id into buyer, payment from private.payment_lines l join private.payments p on p.id = l.payment_id
    where l.id = p_line_id;
  if payment is null then raise exception 'slot payment line not found' using errcode='22023'; end if;
  perform internal.assert_staff_payment_actor(actor, buyer);
  perform pg_advisory_xact_lock(hashtextextended('frontend-payment-reversal:'||payment::text, 0));
  perform internal.lock_kept_record_subject(buyer, payment);
  select * into pay from private.payments p where p.id = payment for update;
  select * into line from private.payment_lines l where l.id = p_line_id for update;
  -- The refunded period's grants: a renewal bought at the same moment waits for
  -- this, so the renewal rules below see it.
  perform 1 from private.entitlements e where e.payment_id = pay.id order by e.id for update;
  perform internal.staff_actor('payments:refund'); -- authority after any lock wait
  perform internal.assert_staff_payment_actor(actor, buyer);
  repeat := internal.staff_refund_repeat(actor, pay.id, line.id, p_kind, p_reason_code, p_reason, reference);
  if repeat is not null then return repeat; end if;
  if pay.status <> 'complete' or line.status <> 'open' then
    raise exception 'only an open slot of a completed payment can be refunded' using errcode='PT409', detail='payment_not_refundable';
  end if;
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.status = 'awaiting_approval') then
    raise exception 'a refund of this payment is waiting for approval' using errcode='PT409', detail='refund_awaiting_approval';
  end if;
  -- Not while a refund through Ozow is on its way: Ozow may still pay it.
  if p_kind = 'refunded' and exists(select 1 from private.payment_refund_requests r
      where r.payment_id = pay.id and r.channel = 'api' and r.status in ('approved', 'sent')) then
    raise exception 'a refund of this payment is on its way through Ozow' using errcode='PT409', detail='refund_in_flight';
  end if;
  if p_reason_code = 'renewal_cancelled_before_start' and not internal.refund_renewal_not_started(pay.id, line.id) then
    raise exception 'this reason is only for a renewal whose days have not started' using errcode='PT409', detail='renewal_already_started';
  end if;
  if p_kind = 'refunded' and internal.refund_renewal_waiting(pay.id, line.id) then
    raise exception 'a renewal of this slot is waiting; refund the renewal first, then this period' using errcode='PT409', detail='renewal_queued';
  end if;
  -- 195: this path refunds the slot's whole amount; after a part refund only
  -- what is left may go back (the Refund form's path).
  if p_kind = 'refunded' and internal.refund_left_cents(pay.id, line.id) < line.amount_cents then
    raise exception 'part of this slot was already refunded; refund only what is left' using errcode='PT409',
      detail='refund_more_than_left';
  end if;
  refunded_before := internal.payment_refunded_before_cents(pay.id);
  -- A payment of an erased account: always a second staff member.
  approval := internal.refund_needs_approval(p_kind, refunded_before, line.amount_cents) or pay.owner_id is null;
  if not approval then
    result := internal.record_staff_slot_reversal(line.id, p_kind, btrim(p_reason));
  end if;
  perform internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, buyer);
  -- The same reference recorded at the same moment for another payment: the
  -- unique index decides; say so in the reference's words.
  declare violated text;
  begin
    insert into private.payment_refund_requests (payment_id, payment_line_id, account_id, kind, reason_code, reason,
        ozow_reference, amount_cents, recorded_before_cents, needs_approval, status, requested_by, applied_at, released_activations)
      values (pay.id, line.id, pay.owner_id, p_kind, p_reason_code, btrim(p_reason), reference,
        line.amount_cents, refunded_before, approval, case when approval then 'awaiting_approval' else 'applied' end, actor,
        case when approval then null else statement_timestamp() end,
        case when approval then null else (result->>'released_activations')::integer end)
      returning * into request;
  exception when unique_violation then
    get stacked diagnostics violated = constraint_name;
    if violated in ('payment_refund_requests_reference_idx', 'payment_refund_requests_ozow_key_idx') then
      if internal.refund_by_bank_transfer(pay.id, p_kind) then
        raise exception 'this refund reference was already recorded' using errcode='PT409', detail='refund_reference_used';
      end if;
      raise exception 'this Ozow reference was already recorded' using errcode='PT409', detail='ozow_reference_used';
    end if;
    raise;
  end;
  return jsonb_build_object('request_id', request.id, 'status', request.status, 'kind', p_kind, 'line_id', line.id,
    'released_activations', request.released_activations,
    'payment_status', coalesce(result->>'payment_status', pay.status), 'repeated', false);
end;
$function$;
alter function internal.record_staff_slot_refund(uuid,text,text,text,text) owner to postgres;
revoke all on function internal.record_staff_slot_refund(uuid,text,text,text,text) from public;
grant execute on function internal.record_staff_slot_refund(uuid,text,text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.record_staff_ozow_refund(p_channel text, p_payment_id uuid, p_line_id uuid, p_reason_code text, p_reason text, p_ozow_refund_id uuid, p_ozow_fact jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; buyer uuid; payment uuid; pay private.payments; line private.payment_lines;
  prior private.payment_refund_requests; request private.payment_refund_requests; transaction uuid;
  amount bigint; refunded_before bigint; approval boolean; result jsonb; new_id uuid := pg_catalog.gen_random_uuid();
begin
  actor := internal.staff_actor('payments:refund');
  if p_channel is null or p_channel not in ('api', 'dashboard')
    or (p_channel = 'api' and p_ozow_refund_id is not null) then
    raise exception 'refund channel required' using errcode='22023';
  end if;
  if p_channel = 'dashboard' and p_ozow_refund_id is null then
    raise exception 'Ozow refund id required' using errcode='22023', detail='ozow_refund_id_required';
  end if;
  -- The refund as the website read it from Ozow (transaction, amount and
  -- status), when it could: it must be this payment's and this amount. It
  -- only refuses: Ozow's status is stored only when the server's own
  -- follow-up reads the refund back (internal.apply_ozow_refund_status).
  if p_ozow_fact is not null and (p_channel <> 'dashboard' or not internal.valid_ozow_refund_fact(p_ozow_fact)
      or p_ozow_fact->>'refund_id' is distinct from p_ozow_refund_id::text) then
    raise exception 'valid Ozow refund required' using errcode='22023';
  end if;
  -- The one list of reasons (an Ozow refund is always a refund).
  perform internal.assert_staff_refund_reason('refunded', p_reason_code, p_reason);
  if p_payment_id is null then raise exception 'payment required' using errcode='22023'; end if;
  select p.owner_id, p.id into buyer, payment from private.payments p where p.id = p_payment_id;
  if payment is null then raise exception 'payment not found' using errcode='22023'; end if;
  if p_line_id is not null and not exists(select 1 from private.payment_lines l
      where l.id = p_line_id and l.payment_id = payment) then
    raise exception 'slot payment line not found' using errcode='22023';
  end if;
  perform internal.assert_staff_payment_actor(actor, buyer);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('frontend-payment-reversal:'||payment::text, 0));
  perform internal.lock_kept_record_subject(buyer, payment);
  select * into pay from private.payments p where p.id = payment for update;
  if p_line_id is not null then
    select * into line from private.payment_lines l where l.id = p_line_id for update;
  end if;
  -- The refunded period's grants: a renewal bought at the same moment waits for
  -- this, so the renewal rules below see it.
  perform 1 from private.entitlements e where e.payment_id = pay.id order by e.id for update;
  perform internal.staff_actor('payments:refund'); -- authority after any lock wait
  perform internal.assert_staff_payment_actor(actor, buyer);
  -- A repeat of the same request by the same staff member returns its state.
  if p_channel = 'dashboard' then
    -- A declined record took no effect, so its refund id may be recorded again.
    select * into prior from private.payment_refund_requests r
      where r.ozow_refund_id = p_ozow_refund_id and r.status <> 'declined';
    if not found then
      select * into prior from private.payment_refund_requests r
        where r.channel = 'manual' and r.status <> 'declined' and lower(r.ozow_reference) = p_ozow_refund_id::text;
    end if;
    if found then
      if prior.channel = 'dashboard' and prior.payment_id = pay.id and prior.payment_line_id is not distinct from line.id
          and prior.reason_code = p_reason_code and prior.reason = btrim(p_reason) and prior.requested_by = actor then
        return jsonb_build_object('request_id', prior.id, 'status', prior.status, 'channel', prior.channel,
          'kind', prior.kind, 'line_id', prior.payment_line_id, 'amount_cents', prior.amount_cents,
          'needs_approval', prior.needs_approval, 'released_activations', prior.released_activations,
          'payment_status', pay.status, 'repeated', true);
      end if;
      raise exception 'this Ozow refund was already recorded' using errcode='PT409', detail='ozow_refund_id_used';
    end if;
  else
    select * into prior from private.payment_refund_requests r
      where r.payment_id = pay.id and r.channel = 'api' and r.status in ('awaiting_approval', 'approved', 'sent')
        and r.payment_line_id is not distinct from line.id and r.reason_code = p_reason_code
        and r.reason = btrim(p_reason) and r.requested_by = actor;
    if found then
      return jsonb_build_object('request_id', prior.id, 'status', prior.status, 'channel', prior.channel,
        'kind', prior.kind, 'line_id', prior.payment_line_id, 'amount_cents', prior.amount_cents,
        'needs_approval', prior.needs_approval, 'released_activations', prior.released_activations,
        'payment_status', pay.status, 'repeated', true);
    end if;
  end if;
  if pay.status <> 'complete' or exists(select 1 from private.frontend_payment_reversals v where v.payment_id = pay.id)
      or (p_line_id is not null and line.status <> 'open') then
    raise exception 'only a completed payment or open slot that was not reversed can be refunded' using errcode='PT409', detail='payment_not_refundable';
  end if;
  if p_line_id is null and exists(select 1 from private.payment_lines l where l.payment_id = pay.id and l.status = 'reversed') then
    raise exception 'a slot of this payment was already reversed; refund its other slots one by one' using errcode='PT409', detail='payment_slot_reversed';
  end if;
  transaction := internal.ozow_refund_transaction(pay.id);
  if transaction is null then
    raise exception 'this payment was not paid through Ozow; record its refund with its reference' using errcode='PT409', detail='payment_not_ozow';
  end if;
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.status = 'awaiting_approval') then
    raise exception 'a refund of this payment is waiting for approval' using errcode='PT409', detail='refund_awaiting_approval';
  end if;
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.status in ('approved', 'sent')) then
    raise exception 'a refund of this payment is on its way through Ozow' using errcode='PT409', detail='refund_in_flight';
  end if;
  if p_reason_code = 'renewal_cancelled_before_start' and not internal.refund_renewal_not_started(pay.id, line.id) then
    raise exception 'this reason is only for a renewal whose days have not started' using errcode='PT409', detail='renewal_already_started';
  end if;
  if internal.refund_renewal_waiting(pay.id, line.id) then
    raise exception 'a renewal of this slot is waiting; refund the renewal first, then this period' using errcode='PT409', detail='renewal_queued';
  end if;
  -- Ozow refunds a payment only within its window (internal.ozow_refund_window);
  -- after that staff pay it back by bank transfer and record the bank reference.
  -- A refund already made in the Ozow dashboard is recorded whenever it was made.
  if p_channel = 'api' and not internal.ozow_refund_window_open(pay.id) then
    raise exception 'Ozow refunds only within 13 days of the payment; pay it back by bank transfer and record the bank reference'
      using errcode='PT409', detail='outside_refund_window';
  end if;
  amount := coalesce(line.amount_cents, pay.amount_cents);
  -- 195: this path refunds the whole amount; after a part refund only what is
  -- left may go back (the Refund form's path).
  if internal.refund_left_cents(pay.id, line.id) < amount then
    raise exception 'part of this payment was already refunded; refund only what is left' using errcode='PT409',
      detail='refund_more_than_left';
  end if;
  if p_ozow_fact is not null then
    if (p_ozow_fact->>'transaction_id')::uuid is distinct from transaction
        or (p_ozow_fact->>'amount_cents')::bigint is distinct from amount then
      raise exception 'this Ozow refund is for another payment or amount' using errcode='PT409', detail='ozow_refund_mismatch';
    end if;
    if p_ozow_fact->>'status' in ('Failed', 'Cancelled', 'Returned', 'Invalid', 'Error') then
      raise exception 'Ozow has no paid refund with this id' using errcode='PT409', detail='refund_ozow_failed';
    end if;
  end if;
  refunded_before := internal.payment_refunded_before_cents(pay.id);
  -- A payment of an erased account: always a second staff member.
  approval := internal.refund_needs_approval('refunded', refunded_before, amount) or pay.owner_id is null;
  if p_channel = 'dashboard' and not approval then
    -- The money already went back in the Ozow dashboard: it takes effect now,
    -- as today's recorded refunds do.
    if p_line_id is null then
      result := internal.reverse_payment(pay.id, 'refunded', btrim(p_reason));
      insert into private.frontend_payment_reversals(payment_id, actor_id, kind, reason, released_activations)
        values (pay.id, actor, 'refunded', btrim(p_reason), (result->>'released_activations')::integer);
    else
      result := internal.record_staff_slot_reversal(line.id, 'refunded', btrim(p_reason));
    end if;
  end if;
  perform internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, buyer);
  insert into private.payment_refund_requests (id, payment_id, payment_line_id, account_id, kind, reason_code, reason,
      ozow_reference, amount_cents, recorded_before_cents, needs_approval, status, requested_by, applied_at,
      released_activations, channel, approved_at, ozow_transaction_id, ozow_refund_id)
    values (new_id, pay.id, line.id, pay.owner_id, 'refunded', p_reason_code, btrim(p_reason),
      case when p_channel = 'api' then 'vm-refund-' || new_id::text else p_ozow_refund_id::text || ':' || new_id::text end,
      amount, refunded_before, approval,
      case when approval then 'awaiting_approval' when p_channel = 'api' then 'approved' else 'applied' end, actor,
      case when p_channel = 'dashboard' and not approval then statement_timestamp() end,
      case when p_channel = 'dashboard' and not approval then (result->>'released_activations')::integer end,
      p_channel, case when p_channel = 'api' and not approval then statement_timestamp() end, transaction,
      p_ozow_refund_id)
    returning * into request;
  return jsonb_build_object('request_id', request.id, 'status', request.status, 'channel', request.channel,
    'kind', request.kind, 'line_id', request.payment_line_id, 'amount_cents', request.amount_cents,
    'needs_approval', request.needs_approval, 'released_activations', request.released_activations,
    'payment_status', (select p.status from private.payments p where p.id = pay.id), 'repeated', false);
end;
$function$;
alter function internal.record_staff_ozow_refund(text,uuid,uuid,text,text,uuid,jsonb) owner to postgres;
revoke all on function internal.record_staff_ozow_refund(text,uuid,uuid,text,text,uuid,jsonb) from public;

CREATE OR REPLACE FUNCTION internal.record_ozow_refund_send(p_request_id uuid, p_result jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare request private.payment_refund_requests; payment uuid; kind text; outcome text; http_status integer;
begin
  if p_request_id is null or jsonb_typeof(p_result) is distinct from 'object' then
    raise exception 'refund send result required' using errcode='22023';
  end if;
  kind := p_result->>'outcome';
  -- 321: the HTTP status of a refused call, kept with the refund when the
  -- worker sends one (an optional field; anything else is ignored).
  if kind = 'refused' and jsonb_typeof(p_result->'http_status') = 'number'
      and p_result->>'http_status' ~ '^[1-5][0-9][0-9]$' then
    http_status := (p_result->>'http_status')::integer;
  end if;
  if kind is null or kind not in ('accepted', 'refused', 'unknown')
      or (kind = 'accepted' and not internal.valid_ozow_refund_fact(p_result))
      or (kind = 'refused' and coalesce(p_result->>'failure_reason', '') not in ('ozow_refused', 'ozow_auth')) then
    raise exception 'valid refund send result required' using errcode='22023';
  end if;
  select r.payment_id into payment from private.payment_refund_requests r where r.id = p_request_id and r.channel = 'api';
  if payment is null then raise exception 'refund request not found' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('frontend-payment-reversal:'||payment::text, 0));
  perform internal.lock_kept_record_subject(r.account_id, r.payment_id) from private.payment_refund_requests r where r.id = p_request_id;
  select * into request from private.payment_refund_requests r where r.id = p_request_id for update;
  if request.send_attempts = 0 then
    raise exception 'this refund was not sent' using errcode='PT409', detail='refund_not_sent';
  end if;
  if kind = 'accepted' then
    if (p_result->>'transaction_id')::uuid is distinct from request.ozow_transaction_id
        or (p_result->>'amount_cents')::bigint is distinct from request.amount_cents
        or (request.ozow_refund_id is not null and request.ozow_refund_id <> (p_result->>'refund_id')::uuid)
        or exists(select 1 from private.payment_refund_requests r where r.id <> request.id and r.status <> 'declined'
          and (r.ozow_refund_id = (p_result->>'refund_id')::uuid or lower(r.ozow_reference) = p_result->>'refund_id')) then
      perform internal.ozow_refund_problem(request.payment_id, 'refund_mismatch', 'refund_send', request.id::text);
      return jsonb_build_object('request_id', request.id, 'outcome', 'mismatch', 'status', request.status,
        'ozow_refund_id', request.ozow_refund_id, 'ozow_status', request.ozow_status);
    end if;
    if request.ozow_refund_id is null then
      update private.payment_refund_requests set ozow_refund_id = (p_result->>'refund_id')::uuid,
        send_outcome = 'accepted' where id = request.id returning * into request;
    end if;
    outcome := internal.apply_ozow_refund_state(request.id, p_result->>'status',
      (p_result->>'requested_at')::timestamptz, (p_result->>'completed_at')::timestamptz, 'refund_send');
  elsif kind = 'refused' and request.status = 'sent' and request.ozow_refund_id is null
      and request.send_outcome = 'unknown' and request.send_attempts = 1 then
    update private.payment_refund_requests set status = 'failed', failed_at = statement_timestamp(),
      failure_reason = p_result->>'failure_reason', send_outcome = 'refused', send_http_status = http_status
      where id = request.id;
    perform internal.ozow_refund_problem(request.payment_id, 'refund_failed', 'refund_send', request.id::text);
    outcome := 'failed';
  elsif request.status = 'sent' and request.ozow_refund_id is null and request.send_outcome = 'unknown'
      and (kind = 'refused' or request.send_attempts >= 3) then
    if kind = 'refused' then
      update private.payment_refund_requests set send_attempts = 3, send_http_status = http_status
        where id = request.id;
    end if;
    perform internal.ozow_refund_problem(request.payment_id, 'refund_stuck', 'refund_send', request.id::text);
    outcome := 'stuck';
  else
    outcome := 'unchanged';
  end if;
  select * into request from private.payment_refund_requests r where r.id = p_request_id;
  return jsonb_build_object('request_id', request.id, 'outcome', outcome, 'status', request.status,
    'ozow_refund_id', request.ozow_refund_id, 'ozow_status', request.ozow_status);
end;
$function$;
alter function internal.record_ozow_refund_send(uuid,jsonb) owner to postgres;
revoke all on function internal.record_ozow_refund_send(uuid,jsonb) from public;
grant execute on function internal.record_ozow_refund_send(uuid,jsonb) to service_role;

CREATE OR REPLACE FUNCTION internal.term_ending_notice_due(p_entitlement uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select exists(select 1 from private.entitlements g
      join private.payments pay on pay.id=g.payment_id
    where g.id=p_entitlement and g.owner_id=p_owner and g.source='retail_paid' and g.status='active'
      and g.ends_at-g.starts_at>=interval '180 days' and g.ends_at>clock_timestamp()
      and pay.status='complete' and pay.owner_id=g.owner_id
      -- 91: slots added to a package end with it: the package's own term
      -- carries its one notice.
      and pay.snapshot->>'category' is distinct from 'slot_package_add'
      and (g.payment_line_id is null or exists(select 1 from private.payment_lines l
        where l.id=g.payment_line_id and l.payment_id=g.payment_id and l.status='open'))
      and not exists(select 1 from private.account_closures c where c.user_id=g.owner_id));
$function$;
alter function internal.term_ending_notice_due(uuid,uuid) owner to postgres;
revoke all on function internal.term_ending_notice_due(uuid,uuid) from public;

CREATE OR REPLACE FUNCTION internal.queue_term_ending_notices(p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare queued integer;
begin
  if p_limit is null or p_limit < 1 then
    return 0;
  end if;
  with due as (
    select g.id, g.owner_id from private.entitlements g
    where g.status='active' and g.source='retail_paid'
      and g.ends_at>statement_timestamp()+interval '63 days'
      and g.ends_at<=statement_timestamp()+interval '84 days'
      and internal.term_ending_notice_due(g.id, g.owner_id)
      -- 91: one notice per end date. Lost days added after the notice was
      -- queued move the end, so the term gets one more notice with the new
      -- date (its key names that end).
      and not exists(select 1 from private.outbox_events o
        where o.dedupe_key in ('term_ending_notice:'||g.id,
            'term_ending_notice:'||g.id||':'||floor(extract(epoch from g.ends_at))::bigint)
          and not exists(select 1 from private.lost_day_additions a
            where a.entitlement_id=g.id and a.created_at>o.created_at))
    order by g.ends_at, g.id limit p_limit
  )
  insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    select 'term_ending_notice', d.id, d.owner_id,
      case when exists(select 1 from private.outbox_events o where o.dedupe_key='term_ending_notice:'||d.id)
        then 'term_ending_notice:'||d.id||':'||floor(extract(epoch from g.ends_at))::bigint
        else 'term_ending_notice:'||d.id end
    from due d join private.entitlements g on g.id=d.id
    on conflict (dedupe_key) do nothing;
  get diagnostics queued = row_count;
  return queued;
end;
$function$;
alter function internal.queue_term_ending_notices(integer) owner to postgres;
revoke all on function internal.queue_term_ending_notices(integer) from public;
grant execute on function internal.queue_term_ending_notices(integer) to service_role;

CREATE OR REPLACE FUNCTION internal.start_package_renewal_checkout(p_package_id uuid, p_slots integer, p_keep_post_ids uuid[], p_expected_total_cents bigint, p_cooling_off_consent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); pkg private.slot_packages; plan private.plan_versions;
  pay private.payments; renews_at timestamptz; total bigint; open_slots integer; keep uuid[];
begin
  if p_package_id is null or p_slots is null or p_expected_total_cents is null then
    raise exception 'package, number of slots and total required' using errcode='22023';
  end if;
  if p_cooling_off_consent is distinct from true then
    raise exception 'renewal consent required before payment' using errcode='22023';
  end if;
  keep := coalesce(p_keep_post_ids, '{}'::uuid[]);
  if coalesce(array_ndims(keep), 1) <> 1 or cardinality(keep) > 250 or array_position(keep, null) is not null
      or (select count(distinct k) from unnest(keep) k) <> cardinality(keep) then
    raise exception 'posts to keep invalid' using errcode='22023';
  end if;
  perform internal.lock_evidence_subject(actor);
  if not internal.slot_packages_on_sale() then
    raise exception 'Multi-listing packages are not on sale' using errcode='PT403', detail='packages_not_on_sale';
  end if;
  if internal.current_verified_identity(actor) is null then
    raise exception 'your ID review must be accepted before you renew' using errcode='PT412';
  end if;
  -- This account, then its package, as the other package checkouts lock them.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 707));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||actor::text, 707));
  select k.* into pkg from private.slot_packages k where k.id = p_package_id and k.owner_id = actor;
  renews_at := internal.slot_package_renewal_end(actor, pkg.id);
  if pkg.id is null or renews_at is null then
    raise exception 'a package can be renewed from 14 days before it ends, once'
      using errcode='PT409', detail='package_renewal_closed';
  end if;
  select x.* into plan from internal.slot_package_term_plan(pkg.term_days) x;
  if plan.id is null then
    raise exception 'this package term is not on sale' using errcode='PT409', detail='invoice_plan_unavailable';
  end if;
  if p_slots < 5 or p_slots > 250 then
    raise exception 'a package has 5 to 250 slots' using errcode='22023', detail='package_slots_invalid';
  end if;
  total := plan.price_cents * p_slots;
  if p_slots > 100 or total > internal.online_payment_max_cents() then
    raise exception 'renewals above 100 slots or the online payment limit of % cents are paid by invoice',
      internal.online_payment_max_cents() using errcode='PT413', detail='package_invoice_required';
  end if;
  if total <> p_expected_total_cents then
    raise exception 'the price changed; check the total again' using errcode='PT428';
  end if;
  if internal.package_invoice_blocking(actor, null) is not null then
    raise exception 'your package invoice is not paid yet; pay it, or ask us to cancel it first'
      using errcode='PT409', detail='package_invoice_unpaid';
  end if;
  if cardinality(keep) > p_slots or exists(select 1 from unnest(keep) k where not exists(
      select 1 from private.post_activations a join private.entitlements e on e.id = a.entitlement_id
      where a.post_id = k and a.released_at is null and e.package_id = pkg.id)) then
    raise exception 'keep only posts in this package, at most one per slot' using errcode='22023',
      detail='package_keep_invalid';
  end if;
  -- One package order open at a time (a new package, an add or a renewal; an
  -- invoice's own Pay now attempts are the invoice's).
  select p.* into pay from private.payments p join private.plan_versions v on v.id = p.plan_version_id
    where p.owner_id = actor and p.status = 'pending' and p.target_post_id is null
      and internal.slot_package_plan(v.plan_code)
      and not exists(select 1 from private.customer_invoice_payments l where l.payment_id = p.id)
    order by p.created_at desc, p.id limit 1
    for update of p;
  if found then
    select l.slot_count into open_slots from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1;
    if pay.checkout_url is not null then
      -- 290: open at Ozow for another package order (a new package or added
      -- slots): refused, so this renewal never answers with that payment; the
      -- member finishes or cancels it first.
      if pay.snapshot->>'category' is distinct from 'slot_package_renewal'
          or pay.snapshot->>'package_id' is distinct from pkg.id::text then
        raise exception 'another package order is open at Ozow; finish or cancel it first'
          using errcode='PT409', detail='package_order_open';
      end if;
      -- This renewal, open at Ozow: the member continues, checks or cancels it first.
      perform internal.price_draft_actor();
      return jsonb_build_object('payment_id', pay.id, 'merchant_reference', pay.merchant_reference,
        'amount_cents', pay.amount_cents::text, 'currency', pay.currency, 'status', pay.status,
        'slots', open_slots, 'package', true, 'reused', true);
    elsif pay.checkout_claim_until > clock_timestamp() then
      raise exception 'checkout is being created' using errcode='PT409';
    end if;
    if not (pay.snapshot->>'category' = 'slot_package_renewal' and pay.snapshot->>'package_id' = pkg.id::text
        and open_slots = p_slots and pay.amount_cents = total and pay.snapshot->'keep_post_ids' = to_jsonb(keep)
        and pay.created_at > statement_timestamp() - interval '30 minutes') then
      -- Never sent to Ozow, so it can never be paid: replaced.
      update private.payments set status = 'cancelled', status_changed_at = clock_timestamp() where id = pay.id;
      pay := null;
    end if;
  end if;
  if pay.id is null then
    insert into private.payments (owner_id, product_kind, plan_version_id, amount_cents, currency, snapshot)
    values (actor, 'plan', plan.id, total, plan.currency, jsonb_build_object('kind', 'plan',
        'category', 'slot_package_renewal', 'package_id', pkg.id, 'renews_at', renews_at,
        'keep_post_ids', to_jsonb(keep),
        'code', plan.plan_code, 'version', plan.version, 'label', plan.label, 'area', plan.area,
        'price_cents', plan.price_cents, 'slots', p_slots, 'total_cents', total,
        'duration_days', plan.duration_days, 'slot_capacity', p_slots,
        'activations_per_period', plan.activations_per_period * p_slots,
        'activation_period_days', plan.activation_period_days,
        'max_photos', plan.max_photos, 'max_videos', plan.max_videos,
        'addon_capabilities', to_jsonb(plan.addon_capabilities),
        'invoice_description', 'Multi-listing package renewal: ' || p_slots::text || ' slots × '
          || plan.duration_days::text || ' days',
        'cooling_off_consent', jsonb_build_object('accepted_at', statement_timestamp(),
          'terms_version', (select c.version from private.posting_terms_current c where c.singleton),
          'wording_version', 'package-renewal-v1',
          'wording', 'My renewed term starts when my current term ends. Nothing renews automatically. If I cancel before it starts, I get a full refund')))
    returning * into pay;
    insert into private.payment_lines (payment_id, line_number, plan_version_id, amount_cents, slot_count)
      values (pay.id, 1, plan.id, total, p_slots);
  end if;
  perform internal.price_draft_actor(); -- final live owner/session check after all waits
  return jsonb_build_object('payment_id', pay.id, 'merchant_reference', pay.merchant_reference,
    'amount_cents', pay.amount_cents::text, 'currency', pay.currency, 'status', pay.status,
    'slots', p_slots, 'package', true, 'reused', pay.created_at < statement_timestamp());
end;
$function$;
alter function internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) owner to postgres;
revoke all on function internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) from public;
grant execute on function internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_staff_packages()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('payments:view'); result jsonb;
begin
  select jsonb_build_object('items', coalesce(jsonb_agg(x.item order by jsonb_array_length(x.item->'problems') > 0 desc,
      x.created_at desc, x.id), '[]'::jsonb))
    into result
  from (
    select k.id, k.created_at, jsonb_build_object(
      'id', k.id, 'owner_id', k.owner_id,
      'owner_name', internal.profile_public_name((select pr.display_name from private.profiles pr
        where pr.account_id = k.owner_id)),
      'term_days', k.term_days, 'slots_bought', k.slot_count,
      'places', coalesce(n.places, 0),
      'state', case when n.package_id is not null then 'running' else 'ended' end,
      'starts_at', (select min(e.starts_at) from private.entitlements e where e.package_id = k.id and e.status = 'active'),
      'ends_at', coalesce(n.ends_at, (select max(e.ends_at) from private.entitlements e
        where e.package_id = k.id and e.status = 'active' and e.starts_at <= statement_timestamp())),
      'posts', internal.slot_package_posts(k.id),
      'renewal', (select jsonb_build_object('slots', sum(e.slot_capacity)::integer, 'starts_at', min(e.starts_at),
          'ends_at', max(e.ends_at), 'cancel_requested_at', max(e.renewal_cancel_requested_at))
        from private.entitlements e where e.package_id = k.id and e.status = 'active'
          and e.starts_at > statement_timestamp() having count(*) > 0),
      'team', coalesce((select jsonb_agg(jsonb_build_object('member_id', t.member_id,
          'name', internal.profile_public_name(pr.display_name)) order by t.member_id)
        from (select distinct m.member_id from private.entitlement_members m
            join private.entitlements e on e.id = m.entitlement_id where e.package_id = k.id) t
          left join private.profiles pr on pr.account_id = t.member_id), '[]'::jsonb),
      'lines', coalesce((select jsonb_agg(jsonb_build_object('payment_id', pay.id,
          'merchant_reference', pay.merchant_reference, 'payment_line_id', l.id,
          'category', coalesce(pay.snapshot->>'category', 'slot_package'), 'slots', l.slot_count,
          'amount_cents', l.amount_cents::text, 'payment_status', pay.status, 'line_status', l.status,
          'grant_status', e.status, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'paid_at', pay.completed_at,
          'cancel_requested_at', e.renewal_cancel_requested_at)
          order by e.starts_at, e.id)
        from private.entitlements e join private.payments pay on pay.id = e.payment_id
          join private.payment_lines l on l.id = e.payment_line_id
        where e.package_id = k.id), '[]'::jsonb),
      'problems', to_jsonb(k.problems)) as item
    -- 291: the 200 shown are the packages with a problem first, then the
    -- newest, so a problem on an older package is never left out.
    from (select q.* from (select p.*, array_remove(array[
          case when internal.package_invoice_blocking(p.owner_id, null) is not null then 'invoice_unpaid' end,
          case when exists(select 1 from private.slot_package_move_failures f where f.package_id = p.id
            and f.last_failed_at >= statement_timestamp() - interval '15 minutes') then 'post_move_failing' end,
          case when exists(select 1 from private.entitlements e where e.package_id = p.id and e.status = 'active'
            and e.renewal_cancel_requested_at is not null) then 'renewal_refund_waiting' end], null) as problems
        from private.slot_packages p) q
      order by cardinality(q.problems) > 0 desc, q.created_at desc, q.id limit 200) k
      left join lateral (select s.* from internal.slot_package_now(k.owner_id) s where s.package_id = k.id) n on true
  ) x;
  if internal.staff_actor('payments:view') is distinct from actor then
    raise exception 'staff actor changed' using errcode='42501';
  end if;
  return result;
end;
$function$;
alter function internal.get_staff_packages() owner to postgres;
revoke all on function internal.get_staff_packages() from public;
grant execute on function internal.get_staff_packages() to authenticated;

CREATE OR REPLACE FUNCTION internal.enquiry_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- 292: a post moving to the package owner (internal.manage_plan_member
  -- sets vm.post_owner_move to "<from>:<to>") takes its enquiries along.
  if (new.id,new.request_id,new.post_id,
      case when current_setting('vm.post_owner_move', true) = old.owner_id::text||':'||new.owner_id::text
        then old.owner_id else new.owner_id end,new.buyer_name,new.buyer_email,new.email_confirmed,
      new.buyer_phone,new.message,new.created_at,new.retain_until)
    is distinct from (old.id,old.request_id,old.post_id,old.owner_id,old.buyer_name,old.buyer_email,old.email_confirmed,
      old.buyer_phone,old.message,old.created_at,old.retain_until)
    or (new.sender_account_id is distinct from old.sender_account_id and new.sender_account_id is not null) then
    raise exception 'enquiries are immutable except their status' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.enquiry_guard() owner to postgres;
revoke all on function internal.enquiry_guard() from public;

CREATE OR REPLACE FUNCTION internal.manage_plan_member(p_entitlement_id uuid, p_action text, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); ent private.entitlements; pkg private.slot_packages; target uuid;
  r record; moved integer:=0;
begin
  if p_action not in ('add','remove','accept','decline','leave')
      or (p_action in ('add','remove') and length(btrim(coalesce(p_email,''))) not between 3 and 254) then
    raise exception 'invalid member command' using errcode='22023'; end if;
  if p_action in ('accept','decline','leave') then
    -- B4: the invited account answers, or a member leaves; p_entitlement_id
    -- names the package (api.get_my_package_options).
    select k.* into pkg from private.slot_packages k where k.id=p_entitlement_id;
    target:=actor;
  else
    select * into ent from private.entitlements e where e.id=p_entitlement_id and e.owner_id=actor for update;
    select k.* into pkg from private.slot_packages k where k.id=ent.package_id;
  end if;
  if pkg.id is not null then
    -- B4: a Multi-listing package's team, one kind of member. The owner of the
    -- running package invites an account by its email (the member's own ID
    -- review is checked when they post); it joins only when it accepts. At
    -- most 10 members and invitations. A member sits on every grant of the
    -- package that has not ended (a later grant copies the team when it is
    -- issued), so every check that reads the team by grant sees it.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||pkg.owner_id::text, 707));
    if not exists(select 1 from internal.slot_package_now(pkg.owner_id) n where n.package_id=pkg.id)
      or (p_action in ('add','remove') and internal.current_verified_identity(actor) is null) then
      raise exception 'package team unavailable' using errcode='42501'; end if;
    if p_action='add' then
      select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
        and u.email_confirmed_at is not null and not u.is_anonymous and u.id<>actor
        and exists(select 1 from private.current_account_access a where a.id=u.id);
      if target is null then
        raise exception 'no account can join with this email' using errcode='22023', detail='package_member_unavailable'; end if;
      if not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id=m.entitlement_id
          where e.package_id=pkg.id and m.member_id=target) then
        if not exists(select 1 from private.package_team_invites i where i.package_id=pkg.id and i.member_id=target)
          and (select count(distinct m.member_id) from private.entitlement_members m
            join private.entitlements e on e.id=m.entitlement_id where e.package_id=pkg.id)
          + (select count(*) from private.package_team_invites i where i.package_id=pkg.id)>=10 then
          raise exception 'a package team has at most 10 members' using errcode='PT409', detail='package_team_full'; end if;
        insert into private.package_team_invites(package_id,member_id) values(pkg.id,target) on conflict do nothing;
        if found then
          insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
            values('package_team_invite',pkg.id,target,'package_team_invite:'||pkg.id||':'||target||':'
              ||floor(extract(epoch from statement_timestamp()))::bigint)
            on conflict (dedupe_key) do nothing;
        end if;
      end if;
    elsif p_action in ('accept','decline') then
      delete from private.package_team_invites i where i.package_id=pkg.id and i.member_id=actor;
      if not found then
        raise exception 'no invitation to this package team is waiting' using errcode='PT409',
          detail='package_invite_unavailable'; end if;
      if p_action='accept' then
        insert into private.entitlement_members(entitlement_id,member_id,added_by)
          select e.id,actor,pkg.owner_id from private.entitlements e
          where e.package_id=pkg.id and e.status='active' and e.ends_at>statement_timestamp()
          on conflict do nothing;
      end if;
    else
      if p_action='remove' then
        -- An invitation not answered yet is withdrawn.
        delete from private.package_team_invites i using auth.users u
          where i.package_id=pkg.id and u.id=i.member_id and lower(u.email)=lower(btrim(p_email));
        if found then
          perform internal.price_draft_actor();
          return jsonb_build_object('success',true,'posts_moved',0);
        end if;
        select m.member_id into target from private.entitlement_members m
          join private.entitlements e on e.id=m.entitlement_id join auth.users u on u.id=m.member_id
          where e.package_id=pkg.id and lower(u.email)=lower(btrim(p_email)) limit 1;
      end if;
      if target is null or not exists(select 1 from private.entitlement_members m
          join private.entitlements e on e.id=m.entitlement_id where e.package_id=pkg.id and m.member_id=target) then
        raise exception 'not a member of this package' using errcode='22023', detail='package_member_unavailable'; end if;
      -- The posts the member holds in the package move to the owner and stay
      -- in the same place (decision 2), with their waiting edits, their
      -- enquiries (292) and files (without their upload fingerprint: the
      -- owner may hold the same file); a post under a staff hold stays with
      -- the member and ends with its funding. 293: a file the member also
      -- uses in a post that stays with them stays theirs (each post keeps
      -- showing it); deleting it later removes it from both posts.
      perform pg_catalog.set_config('vm.post_owner_move', target::text||':'||pkg.owner_id::text, true);
      for r in
        select p.id from private.posts p
        where p.owner_id=target and p.edit_of is null
          and exists(select 1 from private.post_activations a join private.entitlements e on e.id=a.entitlement_id
            where a.post_id=p.id and a.released_at is null and e.package_id=pkg.id)
          and not exists(select 1 from private.frontend_content_holds h where h.post_id=p.id and h.released_at is null)
        order by p.id for update of p
      loop
        update private.posts set owner_id=pkg.owner_id where edit_of=r.id and owner_id=target;
        update private.posts set owner_id=pkg.owner_id where id=r.id;
        update private.post_activations set owner_id=pkg.owner_id where post_id=r.id and released_at is null;
        -- (An enquiry the package owner sent about this post stays: an
        -- enquiry is never addressed to its sender.)
        update private.enquiries set owner_id=pkg.owner_id
          where post_id=r.id and owner_id=target and sender_account_id is distinct from pkg.owner_id;
        update private.media_objects m set owner_id=pkg.owner_id, upload_digest=null
          where m.owner_id=target and m.id in (select x.object_id from private.post_media x join private.posts q on q.id=x.post_id
              where q.id=r.id or q.edit_of=r.id
            union select x.object_id from private.post_presentation_media x join private.posts q on q.id=x.post_id
              where q.id=r.id or q.edit_of=r.id)
            and not exists(select 1 from private.post_media y join private.posts z on z.id=y.post_id
              where y.object_id=m.id and z.owner_id=target)
            and not exists(select 1 from private.post_presentation_media y join private.posts z on z.id=y.post_id
              where y.object_id=m.id and z.owner_id=target);
        moved:=moved+1;
      end loop;
      perform pg_catalog.set_config('vm.post_owner_move', '', true);
      delete from private.entitlement_members m using private.entitlements e
        where e.id=m.entitlement_id and e.package_id=pkg.id and m.member_id=target;
    end if;
    perform internal.price_draft_actor();
    return jsonb_build_object('success',true,'posts_moved',moved);
  end if;
  if ent.id is null or ent.slot_capacity<2 or ent.source<>'retail_paid' or ent.status<>'active' or ent.ends_at<=clock_timestamp()
    or internal.current_verified_identity(actor) is null then raise exception 'shared plan unavailable' using errcode='42501'; end if;
  if p_action='remove' then
    -- B4: an administrator is removed by the email on the plan, whatever their
    -- ID review now says.
    select m.member_id into target from private.entitlement_members m join auth.users u on u.id=m.member_id
      where m.entitlement_id=ent.id and lower(u.email)=lower(btrim(p_email));
    if target is null then raise exception 'verified member unavailable' using errcode='22023'; end if;
    delete from private.entitlement_members where entitlement_id=ent.id and member_id=target;
  else
    select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
      and u.email_confirmed_at is not null and u.id<>actor
      and exists(select 1 from private.current_account_access a where a.id=u.id)
      and internal.current_verified_identity(u.id) is not null;
    if target is null then raise exception 'verified member unavailable' using errcode='22023'; end if;
    if not exists(select 1 from private.entitlement_members where entitlement_id=ent.id and member_id=target)
      and exists(select 1 from private.entitlement_members where entitlement_id=ent.id) then
      raise exception 'shared plan member limit reached' using errcode='PT409'; end if;
    insert into private.entitlement_members(entitlement_id,member_id,added_by) values(ent.id,target,actor) on conflict do nothing;
  end if;
  perform internal.price_draft_actor();
  return jsonb_build_object('success',true);
end;
$function$;
alter function internal.manage_plan_member(uuid,text,text) owner to postgres;
revoke all on function internal.manage_plan_member(uuid,text,text) from public;
grant execute on function internal.manage_plan_member(uuid,text,text) to authenticated;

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

CREATE OR REPLACE FUNCTION internal.payment_refund_request_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare changed text[]; allowed text[];
  ozow_facts constant text[] := array['ozow_refund_id','ozow_status','ozow_status_at','ozow_requested_at',
    'ozow_completed_at','send_outcome','ozow_checked_at','ozow_missing_at'];
begin
  -- An erasure unlinks the erased account from this kept record (20261116175757_close_and_erase_account.sql);
  -- nothing else may change with it.
  if tg_op = 'UPDATE' and coalesce(pg_catalog.current_setting('vm.erasure', true), '') <> '' then
    if internal.erasure_unlinks(to_jsonb(old), to_jsonb(new), array['account_id']) then
      return new;
    end if;
  end if;
  -- The request, its reference, amount, account, channel and Ozow transaction
  -- never change. A waiting record is approved, applied or declined once; an
  -- API record is then sent once and settles once (applied, failed or
  -- returned). Only Ozow's facts and the send bookkeeping change in between
  -- (the send bookkeeping includes the HTTP status of a refused call,
  -- 20261205181518_money_lost_days_packages_follow_ups.sql).
  if tg_op = 'INSERT' then
    if new.account_id is distinct from (select p.owner_id from private.payments p where p.id = new.payment_id) then
      raise exception 'a refund is the paid amount, for the account that paid' using errcode='23514';
    end if;
    -- A chargeback is the paid amount of the payment or slot; a refund is at
    -- most what is left of it (20261125133916_staff_part_refunds.sql).
    if new.kind = 'chargeback' and new.amount_cents is distinct from coalesce(
        (select l.amount_cents from private.payment_lines l where l.id = new.payment_line_id),
        case when new.payment_line_id is null then (select p.amount_cents from private.payments p where p.id = new.payment_id) end) then
      raise exception 'a refund is the paid amount, for the account that paid' using errcode='23514';
    end if;
    -- (What the other refund records of the payment, and of the slot, leave;
    -- the commands check reversed slots themselves, and a whole-payment or
    -- slot reversal is made before its record is written.)
    if new.kind = 'refunded' and (new.amount_cents > (select p.amount_cents from private.payments p where p.id = new.payment_id)
          - coalesce((select sum(r.amount_cents) from private.payment_refund_requests r where r.payment_id = new.payment_id
            and r.status in ('applied', 'awaiting_approval', 'approved', 'sent')), 0)
        or (new.payment_line_id is not null and new.amount_cents > (select l.amount_cents from private.payment_lines l
            where l.id = new.payment_line_id)
          - coalesce((select sum(r.amount_cents) from private.payment_refund_requests r where r.payment_line_id = new.payment_line_id
            and r.status in ('applied', 'awaiting_approval', 'approved', 'sent')), 0))) then
      raise exception 'a refund is at most what is left of the payment' using errcode='PT409', detail='refund_more_than_left';
    end if;
    if new.channel in ('api', 'dashboard')
        and new.ozow_transaction_id is distinct from internal.ozow_refund_transaction(new.payment_id) then
      raise exception 'an Ozow refund names the Ozow transaction of the payment' using errcode='23514';
    end if;
    if new.channel = 'api' and (new.status not in ('awaiting_approval', 'approved') or new.send_attempts <> 0
        or new.ozow_refund_id is not null or new.ozow_status is not null or new.approved_by is not null) then
      raise exception 'an API refund starts waiting or approved, before it is sent' using errcode='23514';
    end if;
    if new.ozow_status is not null or new.ozow_checked_at is not null or new.ozow_missing_at is not null
        or new.closed_by is not null then
      raise exception 'a refund starts without an Ozow status' using errcode='23514';
    end if;
    -- An Ozow refund id is recorded once, whichever way it was recorded: a
    -- reference record may not name a refund already recorded by its id.
    if new.channel = 'manual' and exists(select 1 from private.payment_refund_requests r
        where r.status <> 'declined' and r.ozow_refund_id::text = lower(btrim(new.ozow_reference))) then
      raise exception 'this Ozow reference was already recorded' using errcode='PT409', detail='ozow_reference_used';
    end if;
    -- Once the server has sent a refund to Ozow, a refund of an Ozow payment is
    -- made through Ozow (or recorded from the dashboard with Ozow's refund id),
    -- never with a typed reference. Chargebacks, payments made outside Ozow
    -- and Ozow payments whose refund window has passed (paid back by bank
    -- transfer, internal.refund_by_bank_transfer) keep the reference.
    if new.channel = 'manual' and new.kind = 'refunded'
        and internal.ozow_refund_transaction(new.payment_id) is not null
        and not internal.refund_by_bank_transfer(new.payment_id, new.kind)
        and exists(select 1 from private.payment_refund_requests r where r.channel = 'api' and r.send_attempts > 0) then
      raise exception 'refunds of Ozow payments go through Ozow now' using errcode='PT409', detail='ozow_reference_retired';
    end if;
    return new;
  end if;
  select coalesce(array_agg(n.key order by n.key), '{}') into changed
  from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
  where n.value is distinct from o.value;
  if old.ozow_refund_id is not null and new.ozow_refund_id is distinct from old.ozow_refund_id then
    raise exception 'an Ozow refund id never changes' using errcode='23514';
  end if;
  if new.send_attempts < old.send_attempts then
    raise exception 'send attempts only rise' using errcode='23514';
  end if;
  if old.status = new.status then
    allowed := case
      when old.status = 'applied' and old.released_activations is null then array['released_activations']
      else '{}'::text[] end
      || case when old.channel = 'manual' then '{}'::text[]
        else ozow_facts || array['send_attempts','last_send_at','send_http_status'] end;
  elsif old.status = 'awaiting_approval' and new.status = 'declined' then
    allowed := array['status','declined_by','declined_at','decline_reason'];
  elsif old.status = 'awaiting_approval' and old.channel <> 'api' and new.status = 'applied' then
    allowed := array['status','approved_by','applied_at'];
  elsif old.status = 'awaiting_approval' and old.channel = 'api' and new.status = 'approved' then
    allowed := array['status','approved_by','approved_at'];
  elsif old.channel = 'api' and old.status = 'approved' and new.status in ('sent', 'failed') then
    allowed := array['status','sent_at','send_attempts','last_send_at','send_outcome','failed_at','failure_reason',
      'closed_by','close_reason','send_http_status'];
  elsif old.channel = 'api' and old.status = 'sent' and new.status = 'applied' then
    allowed := array['status','applied_at'] || ozow_facts;
  elsif old.channel = 'api' and old.status = 'sent' and new.status = 'failed' then
    allowed := array['status','failed_at','failure_reason','closed_by','close_reason','send_http_status'] || ozow_facts;
  elsif old.channel = 'api' and old.status = 'sent' and new.status = 'returned' then
    allowed := array['status','returned_at'] || ozow_facts;
  else
    raise exception 'refund records are immutable; a waiting refund is approved, applied or declined once and an Ozow refund settles once'
      using errcode='23514';
  end if;
  if not changed <@ allowed then
    raise exception 'refund records are immutable; a waiting refund is approved, applied or declined once and an Ozow refund settles once'
      using errcode='23514';
  end if;
  return new;
end;
$function$;
alter function internal.payment_refund_request_guard() owner to postgres;
revoke all on function internal.payment_refund_request_guard() from public;

commit;
