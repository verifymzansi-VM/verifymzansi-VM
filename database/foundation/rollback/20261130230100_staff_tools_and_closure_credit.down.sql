-- Reviewed rollback for updates/20261130230100_staff_tools_and_closure_credit.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the eleven replaced
-- function bodies and the audit view byte for byte (same signatures, grants
-- and owners), drops the four new API commands, their internal functions,
-- internal.za_notice_end, internal.closure_notice_ends_at,
-- internal.account_closure_credit_lines, the account search record and the credit columns,
-- and restores the earlier checks. Undo the website first: it calls the new
-- commands and reads the new fields.
-- It refuses (55000) unless every replaced function has this update's body
-- (a later update changed one: undo that update first), and once the update
-- has been used: a credit decision or credit hold recorded, an erasure_ordered
-- notice or credit event written, or an invoice voided at a closure.
begin;
set local lock_timeout='5s';

do $$
declare shape text;
begin
  for shape in
    select v.sig||' '||coalesce((select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(v.sig)),'absent')
    from (values ('internal.order_account_erasure(uuid,integer,uuid)'),
      ('internal.close_account_now(uuid,text,uuid)'),
      ('internal.account_erasure_hold(uuid)'),
      ('internal.run_account_erasures(integer)'),
      ('internal.customer_invoice_system_void_guard()'),
      ('internal.claim_frontend_privacy_notice()'),
      ('internal.get_frontend_area_activity(text,integer)'),
      ('internal.get_frontend_staff_audit_page(jsonb)'),
      ('internal.staff_dashboard_overview()'),
      ('internal.get_frontend_staff_moderation_queue(text,integer)'),
      ('internal.process_frontend_privacy_request(uuid,integer,text,text,uuid,text)')) v(sig)
  loop
    if shape not in (
        'internal.order_account_erasure(uuid,integer,uuid) b7bf8c96b8fac154f12adc3d2ec5dd5b',
        'internal.close_account_now(uuid,text,uuid) 4890b77bc4f2fbbc1c30783907277514',
        'internal.account_erasure_hold(uuid) 2f68c8282da8d17d0831394cda7226b5',
        'internal.run_account_erasures(integer) 1a8b446f7bfed523d9e2f9586c28a4f7',
        'internal.customer_invoice_system_void_guard() f36269d88c7ff8a9361efa277ebdd8f7',
        'internal.claim_frontend_privacy_notice() ae4931986929d08f9badd524ef624dd8',
        'internal.get_frontend_area_activity(text,integer) 6b99401d5791167f0c1b43fdc5005dad',
        'internal.get_frontend_staff_audit_page(jsonb) eb8432ce7dcb17510868435a35562c50',
        'internal.staff_dashboard_overview() dc6c8b614ec04dd08a3bfb0006fb4c38',
        'internal.get_frontend_staff_moderation_queue(text,integer) 282716c413455afded61d3a783bd4807',
        'internal.process_frontend_privacy_request(uuid,integer,text,text,uuid,text) 38132e7fdbf8de479ebf462a71b4c40f') then
      raise exception 'rollback precondition: % is not this update''s body', shape using errcode='55000';
    end if;
  end loop;
  if exists (select 1 from private.account_erasures e where e.credit_decision is not null or e.blocked_reason = 'credit_pending')
      or exists (select 1 from private.privacy_notice_jobs j where j.kind = 'erasure_ordered')
      or exists (select 1 from private.privacy_request_events x where x.action in ('credit_recorded', 'no_credit_due'))
      or exists (select 1 from private.customer_invoices i where i.void_reason = 'The account was closed before the invoice was paid') then
    raise exception 'rollback precondition: the update has been used; prefer a forward fix' using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.order_account_erasure(p_request uuid, p_revision integer, p_staff uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare r private.privacy_requests; er private.account_erasures; subject uuid; linked uuid;
begin
  if p_request is null or p_staff is null or (p_revision is not null and p_revision not between 1 and 2147483646) then
    raise exception 'represented privacy request required' using errcode = '22023';
  end if;
  -- The account before the request, as closure and erasure lock them.
  select x.subject_user_id into subject from private.privacy_requests x where x.id = p_request;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select * into r from private.privacy_requests x where x.id = p_request for update;
  if not found or (p_revision is not null and r.revision <> p_revision) or r.subject_user_id is distinct from subject then
    raise exception 'privacy request changed' using errcode = 'PT409';
  end if;
  if r.type <> 'deletion' or r.status <> 'in_progress' or not r.identity_verified then
    raise exception 'verified deletion request in progress required' using errcode = 'PT409',
      detail = 'deletion_request_required';
  end if;
  if not exists (select 1 from private.staff_roles s
      join private.staff_capabilities c on c.role = s.role and c.capability = 'dsar:manage'
      join private.current_account_access a on a.id = s.user_id
      where s.user_id = p_staff and s.revoked_at is null) then
    raise exception 'privacy capability required' using errcode = '42501';
  end if;
  if p_staff = r.subject_user_id or exists (select 1 from auth.users u where u.id = p_staff
      and lower(u.email) = lower(r.requester_email)) then
    raise exception 'another staff member must process your request' using errcode = '42501';
  end if;
  select l.user_id into linked from private.account_erasure_requests l where l.request_id = r.id;
  if r.subject_user_id is null then
    if linked is null then
      raise exception 'this request names no account to erase' using errcode = 'PT409', detail = 'no_account';
    end if;
    return jsonb_build_object('request_id', r.id) || internal.account_erasure_state(linked);
  end if;
  if r.verified_by is not distinct from p_staff then
    raise exception 'another staff member checked the identity; a second one orders the erasure'
      using errcode = '42501', detail = 'second_person_required';
  end if;
  if exists (select 1 from private.staff_roles s where s.user_id = r.subject_user_id and s.revoked_at is null) then
    raise exception 'end the staff roles of this account first' using errcode = 'PT409', detail = 'staff_account';
  end if;
  er := internal.close_account_now(r.subject_user_id, 'staff', p_staff);
  if linked is null then
    insert into private.account_erasure_requests (request_id, user_id, linked_how, linked_by)
      values (r.id, r.subject_user_id, 'staff_ordered', p_staff);
    -- The request is answered within 7 days after the grace period ends (or
    -- after it arrived, for an account closed long before).
    update private.privacy_requests set due_by = greatest(er.erase_after, r.received_at) + interval '7 days',
        processed_by = p_staff, revision = revision + 1
      where id = r.id;
    insert into private.privacy_request_events (request_id, actor_id, action, represented_revision)
      values (r.id, p_staff, 'erasure_ordered', r.revision);
    -- A new verified request supersedes an earlier rejection (a legal hold
    -- placed then still applies until staff release it).
    update private.account_erasures set rejected_at = null where user_id = r.subject_user_id;
  end if;
  if er.erased_at is null and er.erase_after <= statement_timestamp() then
    perform internal.erase_closed_account(r.subject_user_id, 'staff');
  end if;
  return jsonb_build_object('request_id', r.id) || internal.account_erasure_state(er.user_id);
end;
$function$;
alter function internal.order_account_erasure(uuid,integer,uuid) owner to postgres;
revoke all on function internal.order_account_erasure(uuid,integer,uuid) from public;

CREATE OR REPLACE FUNCTION internal.close_account_now(p_user uuid, p_by text, p_actor uuid)
 RETURNS private.account_erasures
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare er private.account_erasures; closed timestamptz;
begin
  if p_user is null or p_actor is null or p_by is null or p_by not in ('member', 'staff') then
    raise exception 'account and closing party required' using errcode = '22023';
  end if;
  perform internal.lock_evidence_subject(p_user);
  select * into er from private.account_erasures e where e.user_id = p_user for update;
  if found then return er; end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'account not found' using errcode = 'PT404', detail = 'account_unavailable';
  end if;
  closed := (internal.close_account_evidence(p_user)->>'closed_at')::timestamptz;
  insert into private.account_erasures (user_id, closed_at, erase_after, closed_by, paid_until)
  values (p_user, closed, closed + interval '30 days', p_by,
    (select max(e.ends_at) from private.entitlements e where e.owner_id = p_user and e.source = 'retail_paid'
      and e.status = 'active' and e.ends_at > statement_timestamp()))
  returning * into er;
  update auth.users u set banned_until = statement_timestamp() + interval '100 years' where u.id = p_user;
  if not found then raise exception 'sign-in could not be blocked' using errcode = '55000'; end if;
  perform internal.end_account_sessions(p_user);
  if exists (select 1 from auth.sessions s where s.user_id = p_user) then
    raise exception 'sessions could not be ended' using errcode = '55000';
  end if;
  -- A partner account earns nothing more; its commission records stay.
  with suspended as (
    update private.partners x set status = 'suspended', revision = least(x.revision + 1, 2147483647),
        updated_at = statement_timestamp()
      where x.account_id = p_user and x.status <> 'suspended'
    returning x.id
  )
  insert into private.partner_events (partner_id, actor_id, action, reason)
    select suspended.id, p_actor, 'suspended_account_closed', 'The partner account was closed.' from suspended;
  return er;
end;
$function$;
alter function internal.close_account_now(uuid,text,uuid) owner to postgres;
revoke all on function internal.close_account_now(uuid,text,uuid) from public;

CREATE OR REPLACE FUNCTION internal.account_erasure_hold(p_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select case
    when exists (select 1 from private.legal_holds h where h.subject_id = p_user and h.released_at is null)
      then 'legal_hold'
    when exists (select 1 from private.evidence_cases c join private.evidence_fraud_holds f on f.case_id = c.id
        where c.subject_id = p_user and f.closed_at is null)
      then 'fraud_hold'
    when exists (select 1 from private.frontend_content_holds h where h.released_at is null
        and (h.account_id = p_user or h.post_id in (select p.id from private.posts p where p.owner_id = p_user)))
      then 'content_hold'
    when exists (select 1 from private.reports r where r.status = 'open'
        and (r.subject_account_id = p_user or r.post_id in (select p.id from private.posts p where p.owner_id = p_user)))
      then 'report_open'
    when exists (select 1 from private.staff_roles r where r.user_id = p_user and r.revoked_at is null)
      then 'staff_role'
    -- Staff rejected the deletion request (recorded on the erasure itself, so
    -- it outlives the request record) and no later request was ordered.
    when exists (select 1 from private.account_erasures e where e.user_id = p_user and e.rejected_at is not null)
      then 'request_rejected'
    when exists (select 1 from private.payments p where p.owner_id = p_user and p.status = 'pending')
      then 'payment_pending'
    when exists (select 1 from private.payments p where p.owner_id = p_user and p.status = 'complete'
        and p.fulfillment_status = 'needs_reconciliation')
      then 'payment_unresolved'
    when exists (select 1 from private.payment_refund_requests r where r.account_id = p_user
        and r.status in ('awaiting_approval', 'approved', 'sent'))
      then 'refund_open'
    -- 20261118044440: also an expired transfer not yet followed up, so the
    -- erasure never leaves an expiry without its follow-up.
    when exists (select 1 from private.invoice_transfers t where t.account_id = p_user
        and (internal.invoice_transfer_waiting(t) or internal.invoice_transfer_follow_up_open(t)))
      then 'transfer_waiting'
    when exists (select 1 from private.customer_invoices i where i.account_id = p_user and i.status = 'issued')
      then 'invoice_unpaid'
    when exists (select 1 from private.partner_commissions c join private.partners x on x.id = c.partner_id
        where x.account_id = p_user and c.status in ('pending', 'approved'))
      then 'commission_unpaid'
  end;
$function$;
alter function internal.account_erasure_hold(uuid) owner to postgres;
revoke all on function internal.account_erasure_hold(uuid) from public;

CREATE OR REPLACE FUNCTION internal.run_account_erasures(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare candidate record; outcome jsonb; erased integer := 0; held integer := 0; failed integer := 0;
  removed integer := 0; kept integer := 0; purged integer := 0; stuck integer;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'limit 1 to 100' using errcode = '22023'; end if;
  -- Due erasures, each on its own: a failure is recorded and retried after an hour.
  for candidate in
    select e.user_id from private.account_erasures e
    where e.erased_at is null and e.erase_after <= statement_timestamp()
      and (e.blocked_at is null or e.blocked_at < statement_timestamp() - interval '1 hour')
    order by e.erase_after limit p_limit
    for update skip locked
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text, 2408)) then
      continue;
    end if;
    begin
      outcome := internal.erase_closed_account(candidate.user_id, 'sweep');
      if outcome->>'status' in ('erased', 'removed') then erased := erased + 1; else held := held + 1; end if;
    exception when others then
      failed := failed + 1;
      update private.account_erasures set blocked_at = statement_timestamp(), blocked_reason = 'error',
          blocked_detail = sqlstate
        where user_id = candidate.user_id;
    end;
  end loop;
  -- Erased accounts whose Auth user is still named by a kept record: checked once a day.
  for candidate in
    select e.user_id from private.account_erasures e
    where e.erased_at is not null and e.auth_removed_at is null
      and (e.auth_checked_at is null or e.auth_checked_at < statement_timestamp() - interval '1 day')
    order by e.auth_checked_at nulls first, e.erased_at limit p_limit
    for update skip locked
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text, 2408)) then
      continue;
    end if;
    begin
      if internal.remove_erased_auth_user(candidate.user_id) then
        update private.account_erasures set auth_removed_at = statement_timestamp(),
            auth_checked_at = statement_timestamp(), blocked_at = null, blocked_reason = null, blocked_detail = null
          where user_id = candidate.user_id;
        removed := removed + 1;
      else
        update private.account_erasures set auth_checked_at = statement_timestamp() where user_id = candidate.user_id;
        kept := kept + 1;
      end if;
    exception when others then
      failed := failed + 1;
      update private.account_erasures set auth_checked_at = statement_timestamp(), blocked_at = statement_timestamp(),
          blocked_reason = 'error', blocked_detail = sqlstate
        where user_id = candidate.user_id;
    end;
  end loop;
  -- The proof of an erasure: kept 5 years, once the Auth user is gone.
  begin
    delete from private.account_erasures e where e.user_id in (select x.user_id from private.account_erasures x
      where x.auth_removed_at is not null and x.erased_at < statement_timestamp() - interval '5 years'
      order by x.erased_at limit p_limit for update skip locked);
    get diagnostics purged = row_count;
  exception when others then
    failed := failed + 1;
  end;
  -- Erasures that failed: the retention job raises an alert while any remain.
  select count(*) into stuck from private.account_erasures e where e.blocked_reason = 'error';
  return jsonb_build_object('erased', erased, 'held', held, 'failed', failed, 'auth_removed', removed,
    'auth_kept', kept, 'records_purged', purged, 'stuck', stuck);
end;
$function$;
alter function internal.run_account_erasures(integer) owner to postgres;
revoke all on function internal.run_account_erasures(integer) from public;

CREATE OR REPLACE FUNCTION internal.customer_invoice_system_void_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if not exists(select 1 from private.package_invoice_requests r where r.invoice_id = new.id and r.kind = 'add') then
    raise exception 'only an added-slots invoice is voided without a staff member' using errcode='23514';
  end if;
  return new;
end;
$function$;
alter function internal.customer_invoice_system_void_guard() owner to postgres;
revoke all on function internal.customer_invoice_system_void_guard() from public;

CREATE OR REPLACE FUNCTION internal.claim_frontend_privacy_notice()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare now_at timestamptz:=clock_timestamp();result jsonb;
begin
  with due as (
    select j.id from private.privacy_notice_jobs j join private.privacy_requests r on r.id=j.request_id
    where j.delivered_at is null and j.attempts<8 and j.next_attempt_at<=now_at
      and (j.locked_until is null or j.locked_until<now_at)
      and r.minimised_at is null -- a minimised request has no address left
      -- An erased account's request goes to the address stored with it.
      and (r.identity_check='manual' or exists(select 1 from private.account_erasure_requests l where l.request_id=r.id)
        or exists(select 1 from auth.users u where u.id=r.subject_user_id and u.email_confirmed_at is not null
        and not u.is_anonymous and u.deleted_at is null and lower(u.email)=lower(r.requester_email)))
    order by j.next_attempt_at,j.id limit 1 for update of j skip locked
  ), claimed as (
    update private.privacy_notice_jobs j set claim_token=gen_random_uuid(),locked_until=now_at+interval '90 seconds',attempts=attempts+1
    from due where j.id=due.id returning j.*
  )
  select jsonb_build_object('id',j.id,'request_id',r.id,'kind',j.kind,'recipient',r.requester_email,'claim_token',j.claim_token,'locked_until',j.locked_until,
    'due',case when j.kind='extended' then r.extended_due_at when j.kind='submitted' then r.due_by end,
    'reason',case when j.kind='extended' then r.extension_reason end)
    into result from claimed j join private.privacy_requests r on r.id=j.request_id;
  return result;
end$function$;
alter function internal.claim_frontend_privacy_notice() owner to postgres;
revoke all on function internal.claim_frontend_privacy_notice() from public;
grant execute on function internal.claim_frontend_privacy_notice() to service_role;

CREATE OR REPLACE FUNCTION internal.get_frontend_area_activity(p_area text DEFAULT NULL::text, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');answer jsonb;day_start timestamptz:=date_trunc('day',statement_timestamp() at time zone 'Africa/Johannesburg') at time zone 'Africa/Johannesburg';
begin
  if p_area is not null and p_area not in('market','business','tourism_events') or p_limit is null or p_limit not between 1 and 100 then raise exception 'bounded program activity required' using errcode='22023';end if;
  with events as materialized(
    select 'moderation:'||m.id::text id,m.staff_id actor_id,p.id target_id,p.kind target_type,p.area,
      'content_'||m.decision action,m.decision action_kind,m.decided_at created_at
      from private.moderation_log m join private.posts p on p.id=m.post_id where p_area is null or p.area=p_area
    union all select 'report:'||r.id::text,r.resolved_by,r.id,'report',coalesce(r.frontend_area,p.area),
      'report_'||r.status,case r.status when 'dismissed' then 'dismiss' else 'resolve' end,r.resolved_at
      from private.reports r left join private.posts p on p.id=r.post_id where r.resolved_at is not null
      and (p_area is null or coalesce(r.frontend_area,p.area)=p_area)
  ), visible as(select * from events order by created_at desc,id desc limit p_limit), counts as(
    select action_kind,count(*) amount from events where created_at>=day_start and created_at<=statement_timestamp() group by action_kind
  )
  select jsonb_build_object('account_id',actor,'area',p_area,
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'actor_id',v.actor_id,'target_id',v.target_id,'target_type',case v.target_type when 'event' then 'promotion' else v.target_type end,'area',v.area,'action',v.action,'created_at',v.created_at) order by v.created_at desc,v.id desc) from visible v),'[]'::jsonb),
    'today',coalesce((select jsonb_object_agg(c.action_kind,c.amount) from counts c),'{}'::jsonb)) into answer;
  perform internal.staff_actor('queue:view');return answer;
end$function$;
alter function internal.get_frontend_area_activity(text,integer) owner to postgres;
revoke all on function internal.get_frontend_area_activity(text,integer) from public;
grant execute on function internal.get_frontend_area_activity(text,integer) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_frontend_staff_audit_page(p_request jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('audit:view');page_number integer:=1;amount integer:=50;
  prefix text;kind text;by_actor uuid;target uuid;from_at timestamptz;to_at timestamptz;query_text text;rows jsonb;total bigint;k text;
begin
  if p_request is null or jsonb_typeof(p_request)<>'object' or octet_length(p_request::text)>4096
    or exists(select 1 from jsonb_object_keys(p_request) x where x not in('page','action','type','actor','target','from','to','q')) then
    raise exception 'valid audit filters required' using errcode='22023';end if;
  for k in select jsonb_object_keys(p_request) loop
    if k<>'page' and jsonb_typeof(p_request->k)<>'string' then raise exception 'invalid audit filter type' using errcode='22023';end if;
  end loop;
  if p_request ? 'page' then
    if jsonb_typeof(p_request->'page')<>'number' or p_request->>'page' !~ '^[1-9][0-9]{0,5}$' then raise exception 'valid audit page required' using errcode='22023';end if;
    page_number:=(p_request->>'page')::integer;
    if page_number>100000 then raise exception 'audit page limit exceeded' using errcode='22023';end if;
  end if;
  if p_request ? 'action' then
    prefix:=lower(p_request->>'action');
    if prefix !~ '^[a-z0-9_:]{1,80}$' then raise exception 'valid action prefix required' using errcode='22023';end if;
  end if;
  if p_request ? 'type' then
    kind:=lower(p_request->>'type');
    if kind !~ '^[a-z0-9_]{1,80}$' then raise exception 'valid target type required' using errcode='22023';end if;
  end if;
  if p_request ? 'actor' then by_actor:=(p_request->>'actor')::uuid;end if;
  if p_request ? 'target' then target:=(p_request->>'target')::uuid;end if;
  if p_request ? 'from' then
    if p_request->>'from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'valid audit date required' using errcode='22023';end if;
    from_at:=(p_request->>'from')::date::timestamp at time zone 'Africa/Johannesburg';
  end if;
  if p_request ? 'to' then
    if p_request->>'to' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'valid audit date required' using errcode='22023';end if;
    to_at:=((p_request->>'to')::date+1)::timestamp at time zone 'Africa/Johannesburg';
  end if;
  if from_at is not null and to_at is not null and from_at>=to_at then raise exception 'ordered audit dates required' using errcode='22023';end if;
  if p_request ? 'q' then
    query_text:=lower(btrim(p_request->>'q'));
    if length(query_text) not between 1 and 100 then raise exception 'bounded audit search required' using errcode='22023';end if;
  end if;
  with filtered as materialized(
    select e.* from private.frontend_staff_audit_events e
    where (prefix is null or starts_with(replace(e.action,':','_'),replace(prefix,':','_'))) and (kind is null or e.target_type=kind)
      and (by_actor is null or e.actor_id=by_actor) and (target is null or e.target_id=target)
      and (from_at is null or e.occurred_at>=from_at) and (to_at is null or e.occurred_at<to_at)
      and (query_text is null or position(query_text in lower(coalesce(e.reason,'')))>0)
  ), visible as(select * from filtered order by occurred_at desc,id desc limit amount offset (page_number-1)*amount)
  select (select count(*) from filtered),coalesce((select jsonb_agg(jsonb_build_object(
    'id',e.id,'occurred_at',e.occurred_at,'actor_id',e.actor_id,'actor_name',internal.profile_public_name(p.display_name),
    'target_id',e.target_id,'target_type',e.target_type,'action',replace(e.action,':','_'),'reason',e.reason) order by e.occurred_at desc,e.id desc)
    from visible e left join private.profiles p on p.account_id=e.actor_id),'[]'::jsonb) into total,rows;
  perform internal.staff_actor('audit:view');
  return jsonb_build_object('account_id',actor,'page',page_number,'limit',amount,'total',total,'items',rows);
end$function$;
alter function internal.get_frontend_staff_audit_page(jsonb) owner to postgres;
revoke all on function internal.get_frontend_staff_audit_page(jsonb) from public;
grant execute on function internal.get_frontend_staff_audit_page(jsonb) to authenticated;

CREATE OR REPLACE FUNCTION internal.staff_dashboard_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view'); staff_role text; claims jsonb;
begin
  select r.role into strict staff_role from private.staff_roles r
    where r.user_id=actor and r.revoked_at is null;
  select coalesce(jsonb_agg(jsonb_build_object(
    'subject_id',c.subject_id,'kind',c.kind,'expires_at',c.expires_at)
    order by c.expires_at,c.subject_id),'[]'::jsonb) into claims
  from (
    select coalesce(q.post_id,q.report_id) as subject_id,
      case when q.post_id is not null then 'content' else 'report' end as kind,
      q.claim_expires_at as expires_at
    from private.queue_claims q where q.claimed_by=actor and q.claim_expires_at>statement_timestamp()
    union all
    select e.id,'identity',e.claim_expires_at from private.evidence_cases e
      where e.claimed_by=actor and e.claim_expires_at>statement_timestamp()
    order by expires_at,subject_id limit 40
  ) c;
  -- Selected frontend queue presentation, from canonical private records.
  return internal.restored_staff_queues() || jsonb_build_object(
    'version',1,'role',staff_role,'generated_at',statement_timestamp(),
    'counts',jsonb_build_object(
      'reports',(select count(*) from private.reports r where r.status='open'),
      'content',(select count(*) from private.posts p where p.status='pending_moderation'),
      -- The ID check queue's own rule (internal.get_frontend_staff_verification_queue):
      -- open, a current submission at the case's version, an active account.
      'kyc',(select count(*) from private.evidence_cases e
      join private.verification_current_submissions v on v.case_id=e.id
      join private.verification_identity_submissions s on s.id=v.submission_id and s.case_version=e.version
      where e.kind='kyc' and e.status='open' and e.subject_id<>actor
        and exists(select 1 from private.profiles p where p.account_id=e.subject_id)
        and exists(select 1 from private.current_account_access u where u.id=e.subject_id)),
      'business_kyc',(select count(*) from private.evidence_cases e where e.status='open' and e.kind='business'),
      'decisions',(select count(*) from private.decisions d where d.status='proposed')),
    'claims',claims,
    'platform',case when staff_role='admin' then jsonb_build_object(
      'jobs_waiting',(select count(*) from private.outbox_events o where o.processed_at is null),
      'cost_alarms',(select count(*) from private.cost_alarms a where a.acknowledged_at is null),
      'active_staff',(select count(*) from private.staff_roles r where r.revoked_at is null)) else null end
  );
end;
$function$;
alter function internal.staff_dashboard_overview() owner to postgres;
revoke all on function internal.staff_dashboard_overview() from public;
grant execute on function internal.staff_dashboard_overview() to authenticated;

CREATE OR REPLACE FUNCTION internal.get_frontend_staff_moderation_queue(p_area text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');r record;rows jsonb:='[]'::jsonb;review jsonb;live jsonb;claim jsonb;total bigint;held bigint;
begin
  if p_limit is null or p_limit not between 1 and 50 or (p_area is not null and p_area not in('market','business','tourism_events')) then
    raise exception 'bounded moderation queue required' using errcode='22023';end if;
  select count(*) into total from private.posts p where p.status='pending_moderation'
    and (p_area is null or p.area=p_area) and not internal.queue_conflict(actor,p.id,null);
  select count(*) into held from private.queue_claims q where q.post_id is not null and q.claimed_by=actor and q.claim_expires_at>clock_timestamp();
  for r in
    with ranked as(select p.id,row_number() over(partition by case when p.edit_of is not null then 'edit' else p.kind end order by p.submitted_at,p.id) as n
      from private.posts p where p.status='pending_moderation' and (p_area is null or p.area=p_area) and not internal.queue_conflict(actor,p.id,null))
    select p.*,q.claimed_by,q.claim_generation,q.claim_nonce,q.claim_expires_at from ranked x join private.posts p on p.id=x.id
      left join private.queue_claims q on q.post_id=p.id and q.claim_expires_at>clock_timestamp()
      where x.n<=p_limit or q.claimed_by=actor order by p.submitted_at,p.id
  loop
    review:=null;live:=null;claim:=null;
    if r.claimed_by is not null then
      claim:=jsonb_build_object('mine',r.claimed_by=actor,'holderName',case when r.claimed_by=actor then 'you' else 'another moderator' end,
        'expiresAt',r.claim_expires_at,'generation',case when r.claimed_by=actor then r.claim_generation::text end,
        'nonce',case when r.claimed_by=actor then r.claim_nonce end);
      if r.claimed_by=actor then
        -- This checks capability, fresh TOTP, independence and the exact live
        -- lease before any submitted body, private fields or media are read.
        perform internal.staff_review_post(r.id,r.claim_generation::text,r.claim_nonce);
        review:=internal.frontend_owner_post(r.id,r.owner_id);
        if r.edit_of is not null then live:=internal.frontend_owner_post(r.edit_of,r.owner_id);end if;
      end if;
    end if;
    rows:=rows||jsonb_build_array(jsonb_build_object('id',r.id,'kind',r.kind,'area',r.area,'category',r.category_key,
      'title',r.title,'created_at',r.created_at,'updated_at',r.content_updated_at,'revision',r.revision,'edit_of',r.edit_of,
      'owner_id',case when review is not null then r.owner_id end,'claim',claim,'review',review,'live',live));
  end loop;
  perform internal.staff_actor('queue:view');
  return jsonb_build_object('account_id',actor,'total',total,'my_claims',held,'items',rows);
end$function$;
alter function internal.get_frontend_staff_moderation_queue(text,integer) owner to postgres;
revoke all on function internal.get_frontend_staff_moderation_queue(text,integer) from public;
grant execute on function internal.get_frontend_staff_moderation_queue(text,integer) to authenticated;

create or replace view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as
 SELECT 'moderation:'::text || m.id::text AS id,
    m.decided_at AS occurred_at,
    m.staff_id AS actor_id,
    m.post_id AS target_id,
    'post'::text AS target_type,
        CASE
            WHEN m.self_approved THEN 'post:self_approved'::text
            ELSE 'post:'::text || m.decision
        END AS action,
    m.reason
   FROM private.moderation_log m
UNION ALL
 SELECT 'evidence_access:'::text || e.id::text AS id,
    e.accessed_at AS occurred_at,
    e.staff_id AS actor_id,
    e.case_id AS target_id,
    'case'::text AS target_type,
    'evidence:read'::text AS action,
    e.purpose AS reason
   FROM private.evidence_access_log e
UNION ALL
 SELECT 'decision_proposed:'::text || d.id::text AS id,
    d.proposed_at AS occurred_at,
    d.proposed_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:proposed'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
UNION ALL
 SELECT 'decision_approved:'::text || d.id::text AS id,
    d.approved_at AS occurred_at,
    d.approved_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:approved'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
  WHERE d.approved_at IS NOT NULL
UNION ALL
 SELECT 'decision_withdrawn:'::text || d.id::text AS id,
    d.withdrawn_at AS occurred_at,
    d.withdrawn_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:withdrawn'::text AS action,
    d.withdrawal_reason AS reason
   FROM private.decisions d
  WHERE d.withdrawn_at IS NOT NULL
UNION ALL
 SELECT 'organisation:'::text || o.id::text AS id,
    o.created_at AS occurred_at,
    o.actor_id,
    o.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:'::text || o.action AS action,
    o.reason
   FROM private.organisation_events o
UNION ALL
 SELECT 'partner:'::text || p.id::text AS id,
    p.created_at AS occurred_at,
    p.actor_id,
    p.partner_id AS target_id,
    'partner'::text AS target_type,
    'partner:'::text || p.action AS action,
    p.reason
   FROM private.partner_events p
UNION ALL
 SELECT 'queue:'::text || q.id::text AS id,
    q.created_at AS occurred_at,
    q.actor_id,
    COALESCE(q.post_id, q.report_id) AS target_id,
        CASE
            WHEN q.post_id IS NULL THEN 'report'::text
            ELSE 'post'::text
        END AS target_type,
    'queue:'::text || q.event AS action,
    q.reason
   FROM private.queue_claim_events q
UNION ALL
 SELECT 'staff_granted:'::text || r.id::text AS id,
    r.granted_at AS occurred_at,
    r.granted_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:granted'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
UNION ALL
 SELECT 'staff_revoked:'::text || r.id::text AS id,
    r.revoked_at AS occurred_at,
    r.revoked_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:revoked'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
  WHERE r.revoked_at IS NOT NULL
UNION ALL
 SELECT 'governance_note:'::text || g.id::text AS id,
    g.created_at AS occurred_at,
    g.actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'governance:'::text || g.action AS action,
    g.reason
   FROM private.frontend_governance_events g
     JOIN private.decisions d ON d.id = g.decision_id
UNION ALL
 SELECT 'feature_flag:'::text || f.id::text AS id,
    f.created_at AS occurred_at,
    f.actor_id,
    f.flag_id AS target_id,
    'feature_flag'::text AS target_type,
    'feature_flag:updated'::text AS action,
    f.reason
   FROM private.frontend_feature_flag_events f
UNION ALL
 SELECT 'evidence_claim:'::text || h.id::text AS id,
    h.created_at AS occurred_at,
    h.actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'queue:'::text || h.event AS action,
    h.reason
   FROM private.frontend_evidence_claim_events h
UNION ALL
 SELECT 'report_action:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.actor_id,
    r.report_id AS target_id,
    'report'::text AS target_type,
    ('report:'::text || r.action) ||
        CASE r.status
            WHEN 'proposed'::text THEN '_proposed'::text
            WHEN 'emergency_applied'::text THEN '_emergency'::text
            ELSE ''::text
        END AS action,
    r.reason
   FROM private.frontend_report_action_receipts r
UNION ALL
 SELECT 'appeal_submit:'::text || a.id AS id,
    a.created_at AS occurred_at,
    a.appellant_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:submitted'::text AS action,
    NULL::text AS reason
   FROM private.frontend_appeals a
UNION ALL
 SELECT 'appeal_review:'::text || a.id AS id,
    a.resolved_at AS occurred_at,
    a.reviewer_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:'::text || a.status AS action,
    a.reviewer_rationale AS reason
   FROM private.frontend_appeals a
  WHERE a.resolved_at IS NOT NULL
UNION ALL
 SELECT 'restriction_lift:'::text || x.id AS id,
    x.lifted_at AS occurred_at,
    x.lifted_by AS actor_id,
    x.account_id AS target_id,
    'account'::text AS target_type,
    'restriction:lifted'::text AS action,
    x.lift_reason AS reason
   FROM private.frontend_account_restrictions x
  WHERE x.lifted_at IS NOT NULL
UNION ALL
 SELECT 'privacy_request:'::text || e.id AS id,
    e.occurred_at,
    e.actor_id,
    e.request_id AS target_id,
    'case'::text AS target_type,
    'privacy:'::text || e.action AS action,
    NULL::text AS reason
   FROM private.privacy_request_events e
UNION ALL
 SELECT 'staff_role_proposal:'::text || x.id AS id,
    x.created_at AS occurred_at,
    x.proposer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:proposed'::text AS action,
    x.reason
   FROM private.frontend_staff_role_changes x
  WHERE NOT x.direct_removal
UNION ALL
 SELECT 'staff_role_outcome:'::text || x.id AS id,
    x.decided_at AS occurred_at,
    x.reviewer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:'::text || x.status AS action,
    COALESCE(x.note, x.reason) AS reason
   FROM private.frontend_staff_role_changes x
  WHERE x.status <> 'proposed'::text;
alter view private.frontend_staff_nonpayment_audit_events owner to postgres;
revoke all on private.frontend_staff_nonpayment_audit_events from public;

CREATE OR REPLACE FUNCTION internal.process_frontend_privacy_request(p_case uuid, p_revision integer, p_action text, p_note text DEFAULT NULL::text, p_assignee uuid DEFAULT NULL::uuid, p_attestation text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('dsar:manage');r private.privacy_requests;rule private.privacy_request_rules;now_at timestamptz;
  answer text;delivery text;note text;verified_subject uuid;matches integer;
begin
  if p_action is null or p_action not in('assign','extend','verify_identity','approve','reject','complete')
    or p_revision is null or p_revision not between 1 and 2147483646 then raise exception 'represented privacy request required' using errcode='22023';end if;
  if p_note is not null then note:=internal.privacy_text(p_note,1,2000);end if;
  select * into r from private.privacy_requests where id=p_case for update;
  if not found or r.revision<>p_revision or r.status not in('submitted','identity_pending','in_progress') then raise exception 'privacy request changed' using errcode='PT409';end if;
  actor:=internal.staff_actor('dsar:manage');now_at:=clock_timestamp();
  if actor=r.subject_user_id or exists(select 1 from auth.users u where u.id=actor and lower(u.email)=lower(r.requester_email))
    then raise exception 'another staff member must process your request' using errcode='42501';end if;
  if p_action='assign' then
    if p_assignee is not null and (p_assignee=r.subject_user_id or not exists(
      select 1 from private.staff_roles s join private.staff_capabilities c on c.role=s.role and c.capability='dsar:manage'
      join private.current_account_access a on a.id=s.user_id join auth.users u on u.id=s.user_id
      where s.user_id=p_assignee and s.revoked_at is null and lower(u.email)<>lower(r.requester_email)))
      then raise exception 'eligible staff assignee required' using errcode='22023';end if;
    update private.privacy_requests set assigned_to=p_assignee,revision=revision+1 where id=r.id;
    answer:=case when p_assignee is null then 'unassigned' else 'assigned' end;
  elsif p_action='extend' then
    select * into rule from private.privacy_request_rules where request_type=r.type;
    if rule.extension_days=0 or r.extended_due_at is not null or r.due_by<=now_at then raise exception 'deadline cannot be extended' using errcode='PT409';end if;
    note:=internal.privacy_text(p_note,10,1000);
    r.extended_due_at:=r.due_by+make_interval(days=>rule.extension_days);
    update private.privacy_requests set extended_due_at=r.extended_due_at,extension_reason=note,processed_by=actor,revision=revision+1 where id=r.id;
    answer:='extended';delivery:=answer;
  elsif p_action='verify_identity' then
    if r.identity_verified then raise exception 'identity was already reviewed' using errcode='PT409';end if;
    if r.identity_check='manual' then
      select count(*),(array_agg(u.id order by u.id))[1] into matches,verified_subject from auth.users u
        where lower(u.email)=lower(r.requester_email) and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_anonymous;
      if matches<>1 then verified_subject:=null;end if;
    else verified_subject:=r.subject_user_id;end if;
    update private.privacy_requests set identity_verified=true,verified_at=now_at,verified_by=actor,
      subject_user_id=verified_subject,processed_by=actor,revision=revision+1 where id=r.id;
    answer:='identity_verified';
    -- A request recorded by staff is linked to its account only here. If it
    -- was approved already, that account now gets the approval bell notice,
    -- once.
    if r.status='in_progress' and r.subject_user_id is null and verified_subject is not null
      and not exists(select 1 from private.notifications n where n.subject_id=r.id and n.kind='privacy_request_approved') then
      perform internal.notify_account(verified_subject,'privacy_request_approved',r.id,null,null);
    end if;
  elsif p_action in('approve','reject') then
    if r.status not in('submitted','identity_pending') then raise exception 'privacy request already decided' using errcode='PT409';end if;
    answer:=case p_action when 'approve' then 'in_progress' else 'rejected' end;
    -- The requester is emailed on approval too (privacy notice kind 'approved').
    delivery:=case answer when 'rejected' then 'rejected' else 'approved' end;
    update private.privacy_requests set status=answer,response_summary=note,processed_by=actor,revision=revision+1 where id=r.id;
    -- A rejected deletion request never lets its account be erased later on
    -- its own: the rejection is recorded and a legal hold placed (20261116175757_close_and_erase_account.sql).
    if answer='rejected' and r.type='deletion' then perform internal.reject_account_erasure(r.id,actor);end if;
  else
    if r.status<>'in_progress' or not r.identity_verified then raise exception 'verified in-progress privacy request required' using errcode='PT409';end if;
    if r.type='deletion' then
      -- An account named by the request is erased first (20261116175757_close_and_erase_account.sql).
      if exists(select 1 from private.account_erasure_requests l join private.account_erasures e on e.user_id=l.user_id
          where l.request_id=r.id and e.erased_at is null) then
        raise exception 'the account is not erased yet' using errcode='PT409',detail='erasure_pending';end if;
      if r.subject_user_id is not null and not exists(select 1 from private.account_erasure_requests l where l.request_id=r.id) then
        raise exception 'order the account erasure first' using errcode='PT409',detail='erasure_required';end if;
      note:=concat_ws(E'\n\n',note,'Deletion attestation: '||internal.privacy_text(p_attestation,10,2000));
    elsif p_attestation is not null then raise exception 'attestation applies only to deletion' using errcode='22023';end if;
    update private.privacy_requests set status='completed',response_summary=note,processed_by=actor,completed_at=now_at,revision=revision+1 where id=r.id;
    answer:='completed';delivery:=answer;
  end if;
  insert into private.privacy_request_events(request_id,actor_id,action,represented_revision)
    values(r.id,actor,case answer when 'in_progress' then 'started' else answer end,p_revision);
  if delivery is not null then insert into private.privacy_notice_jobs(request_id,kind) values(r.id,delivery);end if;
  -- The account named by the request also sees the approval in its bell.
  if delivery='approved' and r.subject_user_id is not null then
    perform internal.notify_account(r.subject_user_id,'privacy_request_approved',r.id,null,null);
  end if;
  perform internal.staff_actor('dsar:manage');
  return jsonb_build_object('id',r.id,'status',answer,'due',case when answer='extended' then r.extended_due_at end);
end$function$;
alter function internal.process_frontend_privacy_request(uuid,integer,text,text,uuid,text) owner to postgres;
revoke all on function internal.process_frontend_privacy_request(uuid,integer,text,text,uuid,text) from public;
grant execute on function internal.process_frontend_privacy_request(uuid,integer,text,text,uuid,text) to authenticated;

drop function api.get_account_closure_credit(uuid);
drop function api.record_account_closure_credit(uuid,text,uuid,text);
drop function api.find_staff_account(text);
drop function api.get_staff_house_slots();
drop function internal.get_account_closure_credit(uuid);
drop function internal.record_account_closure_credit(uuid,text,uuid,text);
drop function internal.find_staff_account(text);
drop function internal.get_staff_house_slots();
drop function internal.account_closure_credit_lines(uuid,timestamptz,timestamptz);
drop function internal.closure_notice_ends_at(uuid,timestamptz);
drop function internal.za_notice_end(timestamptz);
drop table private.staff_account_lookups;

alter table private.account_erasures drop constraint account_erasures_credit;
alter table private.account_erasures drop column credit_decision, drop column credit_refund_id,
  drop column credit_reason, drop column credit_decided_by, drop column credit_decided_at;
alter table private.account_erasures drop constraint account_erasures_blocked_reason_check;
alter table private.account_erasures add constraint account_erasures_blocked_reason_check CHECK (blocked_reason = ANY (ARRAY['legal_hold'::text, 'fraud_hold'::text, 'content_hold'::text, 'report_open'::text, 'staff_role'::text, 'request_rejected'::text, 'payment_pending'::text, 'payment_unresolved'::text, 'refund_open'::text, 'transfer_waiting'::text, 'invoice_unpaid'::text, 'commission_unpaid'::text, 'error'::text]));
alter table private.privacy_notice_jobs drop constraint privacy_notice_jobs_kind_check;
alter table private.privacy_notice_jobs add constraint privacy_notice_jobs_kind_check CHECK (kind = ANY (ARRAY['submitted'::text, 'extended'::text, 'rejected'::text, 'completed'::text, 'approved'::text, 'exported'::text]));
alter table private.privacy_request_events drop constraint privacy_request_events_action_check;
alter table private.privacy_request_events add constraint privacy_request_events_action_check CHECK (action = ANY (ARRAY['submitted'::text, 'recorded'::text, 'assigned'::text, 'unassigned'::text, 'extended'::text, 'identity_verified'::text, 'started'::text, 'rejected'::text, 'completed'::text, 'exported'::text, 'erasure_ordered'::text]));
alter table private.customer_invoices drop constraint customer_invoices_void;
alter table private.customer_invoices add constraint customer_invoices_void CHECK ((status = 'void'::text) = (voided_at IS NOT NULL AND void_reason IS NOT NULL) AND (voided_by IS NOT NULL OR status <> 'void'::text OR void_reason = 'The package these slots were added to ended before the invoice was paid'::text));

commit;
