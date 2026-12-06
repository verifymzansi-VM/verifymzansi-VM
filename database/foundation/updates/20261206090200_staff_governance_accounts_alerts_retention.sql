-- Staff governance, accounts, alerts and retention: review follow-ups (launch
-- checklist item 56, package DB-2). Numbers are the follow-up numbers of item
-- 56.
--
-- 12  internal.queue_free_credit_reminders sends again a gift reminder that
--     was skipped while its member could not sign in.
-- 66  private.identity_checks: the consent version and time are set together
--     (new check constraint).
-- 69  the consent version and time of an ID check never change (new trigger
--     identity_check_consent_fixed; internal.identity_check_consent_required
--     also refuses the change).
-- 127 internal.queue_staff_deadline_emails catches its own errors.
-- 131 private.lost_email_alerts gains send_tries; internal.claim_lost_email_alert
--     offers an alert at most 3 times, then lets newer alerts through, and
--     internal.get_staff_operations_health lists the alert given up.
-- 134 internal.claim_lost_email_alert also reports privacy notices whose
--     address no longer matches.
-- 171 internal.propose_frontend_staff_role: no direct lowering, for 7 days, of
--     someone whose admin role an approved proposal ended.
-- 172 the same command withdraws a waiting proposal whose proposer lost the
--     authority to make it.
-- 178 internal.retention_verification keeps a closed account's place while a
--     fraud hold is open. 222: it withdraws a closed account's undecided
--     business checks and clears their details.
-- 182 internal.confirm_verification_locality moves the profile revision on
--     (internal.save_restored_profile no longer does it itself).
-- 190 internal.approve_decision refuses an identity ban while an account with
--     the same ID fingerprint holds an active admin role.
-- 204 internal.propose_phone_number_release needs 10 visible characters.
-- 218 internal.submit_my_frontend_appeal locks what it appeals against.
-- 219 internal.prepare_invoice_email answers 'void' (skipped) for an account
--     that closed or cannot sign in.
--
-- One new column, one new check constraint, one new trigger; 13 replaced
-- bodies. No command, argument, result shape or grant changes (expand only).
-- ORDER: apply-first. It refuses with 55000 unless the 13 functions have their
-- reviewed bodies, or when an ID check holds only one of its consent fields;
-- once applied, running it again changes nothing.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare want jsonb:='{
  "internal.queue_free_credit_reminders(integer)":"11040161aaa93a255c2a153c476d1d55",
  "internal.identity_check_consent_required()":"f185c1b90bcfa2e459d64455c2c1dcbb",
  "internal.queue_staff_deadline_emails()":"f71d05b7a15b81300ec49cbba78d2c45",
  "internal.claim_lost_email_alert(integer)":"174244d1d29cb28747f23b7a72c9b22e",
  "internal.get_staff_operations_health()":"538377ebf0adfeacdb59369b0924d31d",
  "internal.propose_frontend_staff_role(text,text,text)":"e6d446d2702768234f979cdcaa20f281",
  "internal.retention_verification(integer)":"87ae0ad18adf7104720d88bb0dc3d922",
  "internal.confirm_verification_locality(text,text)":"9b5a984d71c4532ab4aa4799ddfef20c",
  "internal.save_restored_profile(integer,text,text,text,text)":"48421eaa51e80c26f0cfc295bd70c82c",
  "internal.approve_decision(uuid)":"46ede56eac0b30fae87597fa886ef604",
  "internal.propose_phone_number_release(text,text)":"a2b9cfd400f07abee9661118ec68a4e4",
  "internal.submit_my_frontend_appeal(uuid,text)":"1954f7432d9ef385106b801de08fea54",
  "internal.prepare_invoice_email(uuid,text)":"9c2e40f1b2996022919e8fa136af884d"
}'; f text; body text;
  applied boolean:=exists(select 1 from pg_attribute where attrelid='private.lost_email_alerts'::regclass
    and attname='send_tries' and not attisdropped);
begin
  -- Once applied, a repeated run replaces the same bodies again.
  if applied then return; end if;
  for f in select jsonb_object_keys(want) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(f);
    if body is distinct from want->>f then
      raise exception 'staff governance follow-ups precondition: % is not the reviewed body (%)',f,coalesce(body,'absent')
        using errcode='55000';
    end if;
  end loop;
  if exists(select 1 from private.identity_checks k where (k.consent_version is null)<>(k.consented_at is null)) then
    raise exception 'staff governance follow-ups precondition: an ID check holds only one consent field'
      using errcode='55000';
  end if;
end$$;

-- 131: how many times an alert was offered (an alert made before this update
-- counts as offered once).
alter table private.lost_email_alerts add column if not exists send_tries integer not null default 1;
alter table private.lost_email_alerts drop constraint if exists lost_email_alerts_send_tries_check;
alter table private.lost_email_alerts add constraint lost_email_alerts_send_tries_check
  check (send_tries between 1 and 3);

-- 66: the consent version and its time are set together.
alter table private.identity_checks drop constraint if exists identity_checks_consent_pair_check;
alter table private.identity_checks add constraint identity_checks_consent_pair_check
  check ((consent_version is null) = (consented_at is null));

-- 69: the consent fields never change after insert.
drop trigger if exists identity_check_consent_fixed on private.identity_checks;
create trigger identity_check_consent_fixed before update of consent_version, consented_at
  on private.identity_checks for each row execute function internal.identity_check_consent_required();


-- 12: a gift reminder skipped while its member could not sign in (a short
-- suspension) is sent once they can again, while the gift still ends within 3
-- days. The reminder's key names the gift's end, and the email job records
-- "skipped" when the key no longer matches (internal.free_credit_reminder_key
-- is null while the member has no access); at most 6 tries.
CREATE OR REPLACE FUNCTION internal.queue_free_credit_reminders(p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare queued integer; reopened integer;
begin
  if p_limit is null or p_limit < 1 then
    return 0;
  end if;
  update private.outbox_events o set processed_at=null, delivery_error=null,
      delivery_after=statement_timestamp()
    from (select internal.free_credit_reminder_key(g.id, g.owner_id) as dedupe_key
      from private.entitlements g
      where g.status='active' and g.source='free_credit'
        and g.ends_at>statement_timestamp() and g.ends_at<=statement_timestamp()+interval '3 days') d
    where o.dedupe_key=d.dedupe_key and o.kind='free_credit_reminder'
      and o.processed_at is not null and o.delivery_error='skipped' and o.delivery_attempts<7;
  get diagnostics reopened = row_count;
  insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    select 'free_credit_reminder', d.id, d.owner_id, d.dedupe_key from (
      select g.id, g.owner_id, g.ends_at, internal.free_credit_reminder_key(g.id, g.owner_id) as dedupe_key
      from private.entitlements g
      where g.status='active' and g.source='free_credit'
        and g.ends_at>statement_timestamp() and g.ends_at<=statement_timestamp()+interval '3 days'
    ) d
    where d.dedupe_key is not null
      and not exists(select 1 from private.outbox_events o where o.dedupe_key=d.dedupe_key)
    order by d.ends_at, d.id limit p_limit
    on conflict (dedupe_key) do nothing;
  get diagnostics queued = row_count;
  return queued + reopened;
end;
$function$;
alter function internal.queue_free_credit_reminders(integer) owner to postgres;
revoke all on function internal.queue_free_credit_reminders(integer) from public;
grant execute on function internal.queue_free_credit_reminders(integer) to service_role;

-- 69: the consent version and time of an ID check never change after the
-- check is made (the new trigger identity_check_consent_fixed below).
CREATE OR REPLACE FUNCTION internal.identity_check_consent_required()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='UPDATE' then
    if (new.consent_version,new.consented_at) is distinct from (old.consent_version,old.consented_at) then
      raise exception 'identity check consent cannot change' using errcode='55000',detail='identity_check_consent_fixed';
    end if;
    return new;
  end if;
  if new.consented_at is null or new.consent_version is null
    or new.consent_version not in (internal.identity_check_consent_version(), 'identity-check-consent-v1') then
    raise exception 'identity check consent required' using errcode='PT409',detail='identity_check_consent_required';
  end if;
  return new;
end$function$;
alter function internal.identity_check_consent_required() owner to postgres;
revoke all on function internal.identity_check_consent_required() from public;

-- 127: the staff deadline emails never fail the insert that caused them: any
-- error queuing them is caught (a warning in the database log) and the privacy
-- request, appeal or report is still saved.
CREATE OR REPLACE FUNCTION internal.queue_staff_deadline_emails()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare
  item jsonb := to_jsonb(new);
  email_kind text := tg_argv[0];
  needed text := internal.staff_email_capability(tg_argv[0]);
  submitters uuid[];
  room bigint;
begin
 begin
  if needed is null then raise exception 'unknown staff email kind' using errcode='22023'; end if;
  -- A staff duplicate-event report: the staff member raised it.
  if email_kind='staff_report' and item->>'report_origin' is distinct from 'public' then return null; end if;
  -- Whoever submitted it already knows: the member, the staff member who
  -- recorded a request received another way, the appellant, the reporter.
  -- The person a report is about is never told of it.
  submitters := array_remove(array[(item->>'subject_user_id')::uuid,(item->>'intake_by')::uuid,
    (item->>'appellant_id')::uuid,(item->>'reporter_id')::uuid,(item->>'subject_account_id')::uuid],null);
  -- Whoever took, approved or reported the decision appealed against may not
  -- decide the appeal.
  if email_kind='staff_appeal' then
    submitters := submitters||coalesce((select array_agg(b) from private.frontend_appealable_actions d
      cross join lateral unnest(array[d.actor_id,d.approver_id,d.reporter_id]) b
      where d.id=(item->>'action_id')::uuid and d.account_id=(item->>'appellant_id')::uuid and b is not null),
      '{}'::uuid[]);
  end if;
  -- A privacy request has a legal deadline, so it is outside the cap below:
  -- each member's first request in any 24 hours is emailed; later ones (a
  -- member may file 5 an hour) are only in the staff queue. A member's
  -- requests queue one at a time. One recorded by staff for someone without
  -- an account is always emailed.
  if email_kind='staff_privacy_request' then
    if item->>'subject_user_id' is not null then
      perform pg_advisory_xact_lock(hashtextextended('private.staff_deadline_emails:'||(item->>'subject_user_id'),0));
      if exists(select 1 from private.outbox_events o join private.privacy_requests p on p.id=o.subject_id
          where o.kind='staff_privacy_request' and o.created_at>statement_timestamp()-interval '24 hours'
            and p.subject_user_id=(item->>'subject_user_id')::uuid and p.id<>new.id) then
        return null;
      end if;
    end if;
  -- Appeals and reports: at most 30 in any 24 hours together, so the email
  -- provider's daily allowance keeps room for members' emails; items past it
  -- are still in the staff queues. Submissions queue one at a time, so
  -- overlapping ones cannot pass the cap; that holds only at read committed
  -- (each statement sees what committed before it), so at a stricter level
  -- none is queued.
  else
    if current_setting('transaction_isolation') in('repeatable read','serializable') then return null; end if;
    perform pg_advisory_xact_lock(hashtextextended('private.staff_deadline_emails',0));
    room := 30-(select count(*) from private.outbox_events o
      where o.kind in('staff_appeal','staff_report')
        and o.created_at>statement_timestamp()-interval '24 hours');
    if room<=0 then return null; end if;
  end if;
  insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
  select email_kind,new.id,r.user_id,email_kind||':'||new.id::text||':'||r.user_id::text
  from private.staff_roles r
  join private.staff_capabilities c on c.role=r.role and c.capability=needed
  join auth.users u on u.id=r.user_id
  where r.revoked_at is null and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
    and not (r.user_id=any(submitters))
    -- Every staff page needs one (internal.staff_actor).
    and exists(select 1 from auth.mfa_factors f where f.user_id=r.user_id and f.factor_type='totp' and f.status='verified')
  order by r.granted_at,r.user_id
  limit room
  on conflict (dedupe_key) do nothing;
  return null;
 exception when others then
  raise warning 'staff deadline emails not queued (%)', sqlstate;
  return null;
 end;
end;
$function$;
alter function internal.queue_staff_deadline_emails() owner to postgres;
revoke all on function internal.queue_staff_deadline_emails() from public;

-- 131 (owner, 28 November: back off after 3 tries and tell staff): an alert
-- is offered at most 3 times; then it stays unsent, no longer holds back newer
-- alerts and is listed on the staff Operations page (below). 134: privacy
-- request notices that can never be sent because the account's address no
-- longer matches the request (not minimised, not checked by hand, no erasure)
-- are reported as lost a day after they were queued (only those of the last
-- 30 days), with last_error 'address_changed'. Unsent alerts given up are
-- deleted 400 days after they were made.
CREATE OR REPLACE FUNCTION internal.claim_lost_email_alert(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  now_at timestamptz := clock_timestamp();
  batch private.lost_email_alerts;
  batch_id uuid;
  lost_total integer;
  lost_payments integer;
  listed jsonb;
  nothing constant jsonb := jsonb_build_object('claim',null,'total',0,'items','[]'::jsonb);
begin
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'invalid lost email alert limit' using errcode='22023'; end if;
  -- One email job at a time takes or makes an alert.
  perform pg_advisory_xact_lock(hashtextextended('private.lost_email_alerts',0));
  -- Sent alerts are kept 400 days after sending, also while nothing is lost.
  delete from private.lost_email_alerts where sent_at<now_at-interval '400 days'
    or (sent_at is null and send_tries>=3 and claimed_until<=now_at and created_at<now_at-interval '400 days');
  -- An alert whose send failed (its lease ended or was given back) is offered
  -- again first, unchanged: same id, same list; 3 tries at most.
  update private.lost_email_alerts a set claimed_until=now_at+interval '5 minutes',send_tries=a.send_tries+1
    where a.id=(select x.id from private.lost_email_alerts x where x.sent_at is null and x.claimed_until<=now_at
      and x.send_tries<3
      order by x.created_at,x.id limit 1)
    returning a.* into batch;
  if found then
    return jsonb_build_object('claim',batch.id,'total',batch.total,'payments',batch.payments,'items',batch.items);
  end if;
  -- An alert still being sent, or one sent in the last 15 minutes: wait, so
  -- many losses at once give one email. An alert given up after 3 tries
  -- waits for nothing.
  if exists(select 1 from private.lost_email_alerts x
      where (x.sent_at is null and (x.send_tries<3 or x.claimed_until>now_at))
        or x.sent_at>now_at-interval '15 minutes') then
    return nothing;
  end if;
  -- Every lost row not yet reported: unsent after its last attempt, with its
  -- lease ended, and privacy notices whose address no longer matches.
  batch_id := pg_catalog.gen_random_uuid();
  with outbox as (
    update private.outbox_events o set lost_alert_id=batch_id
      where o.processed_at is null and o.delivery_attempts>=8 and o.lost_alert_id is null
        and (o.delivery_until is null or o.delivery_until<now_at)
      returning o.id,o.created_at,jsonb_build_object('source','outbox','id',o.id,'kind',o.kind,
        'attempts',o.delivery_attempts,'queued_at',o.created_at,'last_error',o.delivery_error) as item),
  notices as (
    update private.privacy_notice_jobs j set lost_alert_id=batch_id
      from private.privacy_requests r
      where r.id=j.request_id and j.delivered_at is null and j.lost_alert_id is null
        and (j.locked_until is null or j.locked_until<now_at)
        and (j.attempts>=8 or (j.created_at<now_at-interval '1 day' and j.created_at>=now_at-interval '30 days'
          and r.minimised_at is null and r.identity_check<>'manual'
          and not exists(select 1 from private.account_erasure_requests l where l.request_id=r.id)
          and not exists(select 1 from auth.users u where u.id=r.subject_user_id and u.email_confirmed_at is not null
            and not u.is_anonymous and u.deleted_at is null and lower(u.email)=lower(r.requester_email))))
      returning j.id,j.created_at,jsonb_build_object('source','privacy_notice','id',j.id,
        'kind','privacy_notice_'||j.kind,'attempts',j.attempts,'queued_at',j.created_at,
        'last_error',case when j.attempts<8 then 'address_changed' end) as item),
  lost as (select * from outbox union all select * from notices)
  select (select count(*) from lost),
    -- The payment emails among all of them, listed or not.
    (select count(*) from lost l where starts_with(l.item->>'kind','payment_')),
    coalesce((select jsonb_agg(l.item order by l.created_at,l.id)
      from (select * from lost order by created_at,id limit p_limit) l),'[]'::jsonb)
    into lost_total, lost_payments, listed;
  if lost_total=0 then return nothing; end if;
  insert into private.lost_email_alerts(id,created_at,claimed_until,items,total,payments)
    values(batch_id,now_at,now_at+interval '5 minutes',listed,lost_total,lost_payments);
  return jsonb_build_object('claim',batch_id,'total',lost_total,'payments',lost_payments,'items',listed);
end;
$function$;
alter function internal.claim_lost_email_alert(integer) owner to postgres;
revoke all on function internal.claim_lost_email_alert(integer) from public;
grant execute on function internal.claim_lost_email_alert(integer) to service_role;

-- 131: an alert given up after 3 tries is counted as a stuck email and
-- listed first (kind 'lost_email_alert', last_error 'alert_not_sent') on the
-- staff Operations page; the result's shape is unchanged.
CREATE OR REPLACE FUNCTION internal.get_staff_operations_health()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('audit:view'); now_at timestamptz := statement_timestamp();
  result jsonb;
begin
  select jsonb_build_object(
    'generated_at', now_at,
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('job', c.job, 'every', c.every,
        'last_run_at', r.last_run_at,
        -- A time in the future (written by hand) is not trusted: late.
        'late', r.last_run_at is null or r.last_run_at < now_at - c.late_after
          or r.last_run_at > clock_timestamp())
        order by c.ord), '[]'::jsonb)
      from internal.scheduled_job_catalogue() c
        left join private.scheduled_job_runs r on r.job = c.job),
    -- Unsent after the last of 8 attempts, or unsent a day after queuing.
    'emails', (select jsonb_build_object(
        'waiting', (select count(*) from private.outbox_events o where o.processed_at is null),
        'stuck', (select count(*) from private.outbox_events o where o.processed_at is null
          and (o.delivery_attempts >= 8 or o.created_at < now_at - interval '1 day'))
          + (select count(*) from private.lost_email_alerts a where a.sent_at is null
            and a.send_tries >= 3 and a.claimed_until <= now_at),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind,
            'attempts', x.delivery_attempts, 'queued_at', x.created_at, 'last_error', x.delivery_error)
            order by x.ord, x.created_at, x.id), '[]'::jsonb)
          from (select y.* from ((select 0 as ord, a.id, 'lost_email_alert'::text as kind,
                a.send_tries as delivery_attempts, a.created_at, 'alert_not_sent'::text as delivery_error
              from private.lost_email_alerts a where a.sent_at is null
                and a.send_tries >= 3 and a.claimed_until <= now_at
              order by a.created_at, a.id limit 50)
            union all
            (select 1, o.id, o.kind, o.delivery_attempts, o.created_at, o.delivery_error
              from private.outbox_events o where o.processed_at is null
                and (o.delivery_attempts >= 8 or o.created_at < now_at - interval '1 day')
              order by o.created_at, o.id limit 50)) y
            order by y.ord, y.created_at, y.id limit 50) x))),
    -- Notices the notice job can still send (internal.claim_frontend_privacy_notice's
    -- own rule: the request is not minimised, and it was checked by hand, or
    -- belongs to an erased account, or its address is the account's confirmed
    -- one) are stuck after the last of 8 attempts or a day after queuing; the
    -- others can never be sent and are only counted.
    'notices', (with waiting as (
        select j.id, j.kind, j.attempts, j.created_at,
          r.minimised_at is null
            and (r.identity_check = 'manual'
              or exists(select 1 from private.account_erasure_requests l where l.request_id = r.id)
              or exists(select 1 from auth.users u where u.id = r.subject_user_id
                and u.email_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
                and lower(u.email) = lower(r.requester_email))) as deliverable
        from private.privacy_notice_jobs j join private.privacy_requests r on r.id = j.request_id
        where j.delivered_at is null)
      select jsonb_build_object(
        'stuck', count(*) filter (where w.deliverable
          and (w.attempts >= 8 or w.created_at < now_at - interval '1 day')),
        -- Only the last 30 days: retention minimises a closed request after
        -- 30 days, while its notice rows stay for years.
        'undeliverable', count(*) filter (where not w.deliverable
          and w.created_at >= now_at - interval '30 days'),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'attempts', x.attempts,
            'queued_at', x.created_at) order by x.created_at, x.id), '[]'::jsonb)
          from (select w2.id, w2.kind, w2.attempts, w2.created_at from waiting w2
              where w2.deliverable and (w2.attempts >= 8 or w2.created_at < now_at - interval '1 day')
              order by w2.created_at, w2.id limit 50) x))
      from waiting w),
    'payments', (select jsonb_build_object(
        'problems', (select count(*) from private.payment_problems p
          where p.last_seen_at > now_at - interval '7 days'),
        'not_activated', (select count(*) from private.payments p
          where p.fulfillment_status = 'needs_reconciliation'),
        'items', (select coalesce(jsonb_agg(jsonb_build_object(
            'payment_ref', left(x.payment_id::text, 8), 'reason', x.reason, 'source', x.source,
            'first_seen_at', x.first_seen_at, 'last_seen_at', x.last_seen_at,
            'occurrences', x.occurrences, 'alerted', x.alerted_at is not null)
            order by x.last_seen_at desc, x.id), '[]'::jsonb)
          from (select p.* from private.payment_problems p where p.last_seen_at > now_at - interval '7 days'
              order by p.last_seen_at desc, p.id limit 50) x))),
    'deletions', (select jsonb_build_object(
        'accounts_blocked', (select count(*) from private.account_erasures e
          where e.erased_at is null and e.blocked_at is not null),
        'files_stuck', (select count(*) from private.media_objects m where m.state = 'cleanup_required'
            and m.state_changed_at < now_at - interval '1 day')
          + (select count(*) from private.evidence_artifacts a where a.state = 'cleanup_required'
            and a.state_changed_at < now_at - interval '1 day'),
        'files_queued', (select count(*) from private.media_objects m where m.state = 'cleanup_required')
          + (select count(*) from private.evidence_artifacts a where a.state = 'cleanup_required'),
        -- Due for deletion over a day ago (the cleanup claim's own rule: a
        -- selfie whose identity record is kept is not due) and not kept by a
        -- legal or fraud hold.
        'evidence_overdue', (select count(*) from private.evidence_artifacts a
          where a.state in ('uploaded', 'clean', 'rejected')
            and coalesce(a.retain_until, a.created_at + interval '90 days') < now_at - interval '1 day'
            and not exists(select 1 from private.verification_identity_submissions s
              where s.selfie_artifact_id = a.id and internal.identity_record_kept(s.id))
            and not exists(select 1 from private.legal_holds h where h.subject_id = a.owner_id
              and h.released_at is null)
            and not internal.evidence_fraud_held(a.case_id)),
        'legal_holds', (select count(distinct h.subject_id) from private.legal_holds h
          where h.released_at is null),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('reason', x.blocked_reason,
            'blocked_at', x.blocked_at, 'erase_after', x.erase_after, 'closed_by', x.closed_by)
            order by x.blocked_at, x.user_id), '[]'::jsonb)
          from (select e.user_id, e.blocked_reason, e.blocked_at, e.erase_after, e.closed_by
              from private.account_erasures e where e.erased_at is null and e.blocked_at is not null
              order by e.blocked_at, e.user_id limit 50) x))),
    'incidents', (select jsonb_build_object(
        'open', (select count(*) from private.cost_alarms a where a.acknowledged_at is null),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('metric', x.metric, 'level', x.level,
            'period', x.period, 'raised_at', x.raised_at) order by x.raised_at desc, x.id), '[]'::jsonb)
          from (select a.id, a.metric, a.level, a.period, a.raised_at from private.cost_alarms a
              where a.acknowledged_at is null order by a.raised_at desc, a.id limit 50) x))))
  into result;
  if internal.staff_actor('audit:view') is distinct from actor then
    raise exception 'staff actor changed' using errcode='42501';
  end if;
  return result;
end;
$function$;
alter function internal.get_staff_operations_health() owner to postgres;
revoke all on function internal.get_staff_operations_health() from public;
grant execute on function internal.get_staff_operations_health() to authenticated;

-- 171: an admin lowered by an approved proposal is not lowered further at
-- once for 7 days: a further lowering is a proposal another admin approves.
-- 172: a waiting proposal whose proposer no longer has the authority to make
-- it (the rule internal.review_frontend_staff_role applies) is withdrawn
-- before a new proposal about the same person.
CREATE OR REPLACE FUNCTION internal.propose_frontend_staff_role(p_email text, p_role text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('role:review');actor_role text;target uuid;reason_text text;
  assignment private.staff_roles;change_row private.frontend_staff_role_changes;before_role text;now_at timestamptz;direct_removal boolean;
begin
  if p_role is null or internal.frontend_staff_rank(p_role) is null or p_email is null or length(p_email)>254
    then raise exception 'valid account and role required' using errcode='22023';end if;
  reason_text:=internal.privacy_text(p_reason,5,500);
  select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
    and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_anonymous;
  if target is null then raise exception 'confirmed account not found' using errcode='PT404';end if;
  if target=actor then raise exception 'staff cannot change their own role' using errcode='42501';end if;
  perform internal.lock_verification_subject(target);
  lock table private.staff_roles in share row exclusive mode;
  actor:=internal.staff_actor('role:review');now_at:=clock_timestamp();
  if not exists(select 1 from auth.users u where u.id=target and lower(u.email)=lower(btrim(p_email))
    and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_anonymous)
    then raise exception 'confirmed account not found' using errcode='PT404';end if;
  select role into actor_role from private.staff_roles where user_id=actor and revoked_at is null;
  select * into assignment from private.staff_roles where user_id=target and revoked_at is null;
  before_role:=coalesce(assignment.role,'member');
  if before_role=p_role then raise exception 'account already has this role' using errcode='PT409';end if;
  if p_role='admin' and not exists(select 1 from private.owner_admin_invitations i where i.claimed_by=target and i.revoked_at is null)
    then raise exception 'owner-approved administrator invitation required' using errcode='42501';end if;
  if actor_role<>'admin' and not(actor_role='governor' and before_role='moderator' and p_role='member')
    then raise exception 'staff role change not authorized' using errcode='42501';end if;
  -- An admin lowers a moderator or a governor at once. Lowering another admin
  -- waits for a different admin's approval (review_frontend_staff_role), so
  -- one admin cannot remove another alone; so does lowering, within 7 days,
  -- someone whose admin role an approved proposal ended.
  direct_removal:=actor_role='admin' and before_role<>'admin'
    and internal.frontend_staff_rank(p_role)<internal.frontend_staff_rank(before_role)
    and not exists(select 1 from private.frontend_staff_role_changes c where c.target_id=target
      and c.status='applied' and c.from_role='admin' and c.decided_at>now_at-interval '7 days');
  update private.frontend_staff_role_changes set status='withdrawn',decided_at=now_at,note='Expired before another proposal'
    where target_id=target and status='proposed' and expires_at<=now_at;
  update private.frontend_staff_role_changes c set status='withdrawn',decided_at=now_at,
      note='Withdrawn: the proposer no longer has the authority'
    where c.target_id=target and c.status='proposed'
      and not exists(select 1 from private.staff_roles r join private.current_account_access a on a.id=r.user_id
        where r.user_id=c.proposer_id and r.revoked_at is null
          and (r.role='admin' or (r.role='governor' and c.from_role='moderator' and c.to_role='member')));
  if direct_removal then
    update private.frontend_staff_role_changes set status='withdrawn',decided_at=now_at,note='Superseded by the current removal'
      where target_id=target and status='proposed';
  elsif exists(select 1 from private.frontend_staff_role_changes where target_id=target and status='proposed') then
    raise exception 'a role change is already pending' using errcode='PT409';
  end if;
  insert into private.frontend_staff_role_changes(target_id,prior_assignment_id,from_role,to_role,proposer_id,reviewer_id,reason,status,direct_removal,created_at,expires_at,decided_at)
    values(target,assignment.id,before_role,p_role,actor,case when direct_removal then actor end,reason_text,
      case when direct_removal then 'applied' else 'proposed' end,direct_removal,now_at,now_at+interval '7 days',case when direct_removal then now_at end)
    returning * into change_row;
  if direct_removal then perform internal.apply_frontend_staff_role(change_row,actor);end if;
  perform internal.staff_actor('role:review');
  return jsonb_build_object('id',change_row.id,'status',change_row.status);
end$function$;
alter function internal.propose_frontend_staff_role(text,text,text) owner to postgres;
revoke all on function internal.propose_frontend_staff_role(text,text,text) from public;
grant execute on function internal.propose_frontend_staff_role(text,text,text) to authenticated;

-- 178 (owner, 28 November): a closed account's place and its change history
-- wait while a fraud hold on any of its cases is open, like its other
-- verification records; each account is checked again under its lock. 222: a
-- business check never decided (still waiting, or waiting for the member's
-- answer) of an account closed over 30 days ago is withdrawn, its case closed,
-- its files due for deletion and its details cleared at once.
CREATE OR REPLACE FUNCTION internal.retention_verification(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare candidate record; numbers integer:=0; challenges integer; proofs integer; localities integer;
  acceptances integer; signup_acceptances integer; choice_events integer; histories integer:=0; cases uuid[];
  attempt_names integer; checks integer; ask_reasons integer; disclosures integer; mode_events integer; overdue integer;
  return_reasons integer; business_details integer:=0; business_checks integer:=0; business_check private.frontend_business_checks;
  changed boolean; clear_details boolean;
begin
  -- The encrypted ID number goes with the selfie: once the selfie is deleted
  -- or due, unless its identity record is kept (internal.identity_record_kept).
  for candidate in
    select s.id,s.owner_id,s.case_id from private.verification_identity_submissions s
      join private.evidence_artifacts a on a.id=s.selfie_artifact_id
    where s.number_erased_at is null
      and (a.state in('cleanup_required','deleted') or a.retain_until<=statement_timestamp())
      and not internal.identity_record_kept(s.id)
      and not internal.evidence_fraud_held(s.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=s.owner_id and h.released_at is null)
    order by s.owner_id,s.id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.owner_id::text,2408)) then continue; end if;
    update private.verification_identity_submissions
      set number_ciphertext=null,number_iv=null,number_tag=null,number_erased_at=statement_timestamp()
    where id=candidate.id and number_erased_at is null
      and exists(select 1 from private.evidence_artifacts a where a.id=selfie_artifact_id
        and (a.state in('cleanup_required','deleted') or a.retain_until<=statement_timestamp()))
      and not internal.identity_record_kept(candidate.id)
      and not internal.evidence_fraud_held(candidate.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=candidate.owner_id and h.released_at is null);
    if found then numbers:=numbers+1; end if;
  end loop;

  -- A failed attempt keeps only its fingerprint: the names it was made with go
  -- once its ID number is erased.
  delete from private.identity_submission_names where submission_id in(select s.id
    from private.verification_identity_submissions s join private.identity_submission_names n on n.submission_id=s.id
    where s.number_erased_at is not null
      and not exists(select 1 from private.accepted_identity_facts f where f.submission_id=s.id)
      and not internal.evidence_fraud_held(s.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=s.owner_id and h.released_at is null)
    order by s.number_erased_at,s.id limit p_limit);
  get diagnostics attempt_names=row_count;

  -- A check that did not lead to an accepted identity goes 7 days after it
  -- finished (the spending guard counts 7 days), once the partner's copy is
  -- deleted and no person is still to decide it, with its "ask a person"
  -- reason.
  delete from private.identity_checks where id in(select k.id from private.identity_checks k
    where k.status<>'started' and k.finished_at<statement_timestamp()-interval '7 days'
      and (k.session_id is null or k.provider_deleted_at is not null)
      and not exists(select 1 from private.accepted_identity_facts f where f.submission_id=k.submission_id)
      and not internal.identity_submission_waiting(k.submission_id)
      and not internal.evidence_fraud_held(k.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
    order by k.finished_at,k.id limit p_limit for update skip locked);
  get diagnostics checks=row_count;

  -- A closed account's "ask a person" reasons go with its selfie, 90 days
  -- after closure.
  update private.identity_checks set ask_reason=null where id in(select k.id from private.identity_checks k
    join private.account_closures x on x.user_id=k.owner_id
    where k.ask_reason is not null and x.evidence_delete_after<=statement_timestamp()
      and not internal.evidence_fraud_held(k.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
    order by x.closed_at,k.id limit p_limit for update of k skip locked);
  get diagnostics ask_reasons=row_count;

  -- Revoked phone proofs go 30 days after revocation, except the numbers an
  -- account with an accepted identity had verified when it closed: those stay
  -- with its identity record for the five-year sweep below.
  delete from private.verification_phone_proofs where id in(select p.id from private.verification_phone_proofs p
    where p.revoked_at<statement_timestamp()-interval '30 days'
      and not (exists(select 1 from private.account_closures x where x.user_id=p.owner_id and p.revoked_at>=x.closed_at)
        and exists(select 1 from private.accepted_identity_facts f where f.owner_id=p.owner_id))
    order by p.revoked_at limit p_limit for update skip locked);
  get diagnostics proofs=row_count;
  delete from private.verification_phone_challenges where id in(select c.id from private.verification_phone_challenges c
    where c.expires_at<statement_timestamp()-interval '24 hours'
      and not exists(select 1 from private.verification_phone_proofs p where p.challenge_id=c.id)
    order by c.expires_at limit p_limit for update skip locked);
  get diagnostics challenges=row_count;

  -- Thirty days after closure: home area and the consent records go
  -- (posting-terms acceptances, the sign-up Terms acceptance and the
  -- communication choice history, together). Each batch takes the oldest
  -- closed accounts that still hold such rows, so the sweep never stalls on
  -- accounts already cleared.
  -- The place waits while a legal hold or a fraud hold is open; fraud hold
  -- writers take the account's lock, so it is checked again under it.
  localities:=0;
  for candidate in
    select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=x.user_id and h.closed_at is null)
      and exists(select 1 from private.verification_localities l where l.owner_id=x.user_id)
    order by x.closed_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text,2408)) then continue; end if;
    delete from private.verification_localities l where l.owner_id=candidate.user_id
      and not exists(select 1 from private.legal_holds h where h.subject_id=candidate.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=candidate.user_id and h.closed_at is null);
    if found then localities:=localities+1; end if;
  end loop;
  delete from private.posting_terms_acceptances where owner_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.posting_terms_acceptances a where a.owner_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics acceptances=row_count;
  delete from private.signup_terms_acceptances where account_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.signup_terms_acceptances a where a.account_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics signup_acceptances=row_count;
  delete from private.communication_choice_events where account_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.communication_choice_events e where e.account_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics choice_events=row_count;

  -- Reasons for returning an ID: 12 months after the return, unless a hold
  -- keeps them. Before the five-year sweep below: a kept return would stop
  -- its case from being deleted (the foreign key restricts).
  delete from private.verification_return_requests where id in(select r.id from private.verification_return_requests r
    join private.evidence_cases c on c.id=r.case_id
    where r.created_at<statement_timestamp()-interval '12 months'
      and not internal.evidence_fraud_held(r.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=c.subject_id and h.released_at is null)
    order by r.created_at limit p_limit for update of r skip locked);
  get diagnostics return_reasons=row_count;

  -- Business checks, as the Privacy page says. 30 days after the decision (a
  -- revocation is a later decision) the details go: the visit address, the
  -- visit report, photo locations, messages, the CIPC document records, the
  -- representative's email and the call notes. The sticker, its date and
  -- town, the outcome and the staff note stay. The check itself goes 12
  -- months after it ended (the sticker expired or was revoked, or the
  -- decision). A CIPC link sticker runs as long as its root business's
  -- sticker (frontend_current_cipc_stickers), so while it is the latest
  -- result of its business it ends when that root ends. Every reader shows
  -- the latest result of a business (approved or revoked, by decided_at then
  -- id; seen and CIPC apart), so results go oldest first: a result waits
  -- while an older one of the same business is left, and deleting one never
  -- changes what a business shows. The oldest is never kept waiting, and one
  -- that is not the latest ends at its own date, so every record goes. An
  -- open legal hold on the owner or fraud hold on the case keeps everything.
  -- A check never decided of an account closed over 30 days ago is withdrawn
  -- and its details cleared at once (222).
  for candidate in
    select x.id,x.owner_id from private.frontend_business_checks x
    where ((x.decided_at is null and exists(select 1 from private.account_closures c where c.user_id=x.owner_id
        and c.closed_at<statement_timestamp()-interval '30 days'))
      or (x.decided_at is not null
      and (greatest(coalesce(x.revoked_at,x.expires_at,x.decided_at),case when x.kind='cipc_link' then
          (select coalesce(root.revoked_at,root.expires_at) from private.frontend_cipc_latest_result l
            join private.frontend_cipc_latest_result root on root.business_id=l.linked_business_id and root.owner_id=l.owner_id
              and root.kind='cipc' and root.registration_number=l.registration_number
            where l.business_id=x.business_id and l.id=x.id and l.status='approved') end)<statement_timestamp()-interval '12 months'
          and (not (x.status='approved' or x.revoked_at is not null)
            or not exists(select 1 from private.frontend_business_checks o where o.business_id=x.business_id
              and (o.kind='seen')=(x.kind='seen') and (o.status='approved' or o.revoked_at is not null)
              and (o.decided_at,o.id)<(x.decided_at,x.id)))
        or (coalesce(x.revoked_at,x.decided_at)<statement_timestamp()-interval '30 days'
          and (x.visit_address is not null or x.visit_report is not null
            or exists(select 1 from private.frontend_business_seen_photos p where p.check_id=x.id
              and (p.latitude is not null or p.longitude is not null))
            or exists(select 1 from private.frontend_business_check_messages m where m.check_id=x.id)
            or exists(select 1 from private.frontend_cipc_documents d where d.check_id=x.id)
            or exists(select 1 from private.frontend_cipc_reviews r where r.check_id=x.id
              and (r.representative_email is not null or r.callback_record is not null)))))))
      and not internal.evidence_fraud_held(x.id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.owner_id and h.released_at is null)
    order by x.decided_at,x.id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.owner_id::text,2408)) then continue; end if;
    -- Revocations and hold writers take the same lock: read the check and the
    -- holds again under it.
    select * into business_check from private.frontend_business_checks x where x.id=candidate.id;
    if not found or internal.evidence_fraud_held(candidate.id)
      or exists(select 1 from private.legal_holds h where h.subject_id=candidate.owner_id and h.released_at is null) then continue; end if;
    clear_details:=false;
    if business_check.decided_at is null then
      if not exists(select 1 from private.account_closures c where c.user_id=candidate.owner_id
          and c.closed_at<statement_timestamp()-interval '30 days') then continue; end if;
      update private.evidence_cases set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1
        where id=candidate.id and status='open';
      update private.frontend_business_checks set status='withdrawn',decided_at=statement_timestamp(),updated_at=statement_timestamp()
        where id=candidate.id and decided_at is null;
      update private.evidence_artifacts set retain_until=least(coalesce(retain_until,'infinity'::timestamptz),statement_timestamp())
        where case_id=candidate.id and state='clean';
      clear_details:=true;
    elsif greatest(coalesce(business_check.revoked_at,business_check.expires_at,business_check.decided_at),
        case when business_check.kind='cipc_link' then
          (select coalesce(root.revoked_at,root.expires_at) from private.frontend_cipc_latest_result l
            join private.frontend_cipc_latest_result root on root.business_id=l.linked_business_id and root.owner_id=l.owner_id
              and root.kind='cipc' and root.registration_number=l.registration_number
            where l.business_id=business_check.business_id and l.id=business_check.id and l.status='approved') end)
        <statement_timestamp()-interval '12 months'
      and (not (business_check.status='approved' or business_check.revoked_at is not null)
        or not exists(select 1 from private.frontend_business_checks o where o.business_id=business_check.business_id
          and (o.kind='seen')=(business_check.kind='seen') and (o.status='approved' or o.revoked_at is not null)
          and (o.decided_at,o.id)<(business_check.decided_at,business_check.id))) then
      delete from private.frontend_business_checks where id=candidate.id;
      business_checks:=business_checks+1;
    else
      clear_details:=coalesce(business_check.revoked_at,business_check.decided_at)<statement_timestamp()-interval '30 days';
    end if;
    if clear_details then
      update private.frontend_business_checks set visit_address=null,visit_report=null
        where id=candidate.id and (visit_address is not null or visit_report is not null);
      changed:=found;
      update private.frontend_business_seen_photos set latitude=null,longitude=null
        where check_id=candidate.id and (latitude is not null or longitude is not null);
      changed:=changed or found;
      delete from private.frontend_business_check_messages where check_id=candidate.id;
      changed:=changed or found;
      delete from private.frontend_cipc_documents where check_id=candidate.id;
      changed:=changed or found;
      update private.frontend_cipc_reviews set representative_email=null,callback_record=null
        where check_id=candidate.id and (representative_email is not null or callback_record is not null);
      if changed or found then business_details:=business_details+1; end if;
    end if;
  end loop;

  -- Five years after closure: the verification history of the account, once
  -- every file is deleted, no ban still depends on it and the partner holds
  -- no copy of its checks.
  for candidate in
    select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '5 years'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_artifacts a where a.owner_id=x.user_id and a.state<>'deleted')
      and not exists(select 1 from private.identity_checks k where k.owner_id=x.user_id
        and k.session_id is not null and k.provider_deleted_at is null)
      and not exists(select 1 from private.decisions d join private.evidence_cases c on c.id=d.case_id
        where c.subject_id=x.user_id and (exists(select 1 from private.banned_identities b where b.decision_id=d.id)
          or exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id)))
      and (exists(select 1 from private.evidence_cases c where c.subject_id=x.user_id
          and not exists(select 1 from private.decisions d where d.case_id=c.id and d.status='approved' and d.action='restrict_account'))
        or exists(select 1 from private.verification_phone_challenges p where p.owner_id=x.user_id))
    order by x.closed_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text,2408)) then continue; end if;
    -- Candidate discovery may precede other subjects' work in this batch.
    -- Recheck preservation rules under the same lock used by hold writers.
    if exists(select 1 from private.legal_holds h where h.subject_id=candidate.user_id and h.released_at is null)
      or exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=candidate.user_id and h.closed_at is null)
      or exists(select 1 from private.evidence_artifacts a where a.owner_id=candidate.user_id and a.state<>'deleted')
      or exists(select 1 from private.identity_checks k where k.owner_id=candidate.user_id
        and k.session_id is not null and k.provider_deleted_at is null)
      or exists(select 1 from private.decisions d join private.evidence_cases c on c.id=d.case_id
        where c.subject_id=candidate.user_id and (exists(select 1 from private.banned_identities b where b.decision_id=d.id)
          or exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id))) then continue; end if;
    select coalesce(array_agg(c.id),'{}') into cases from private.evidence_cases c where c.subject_id=candidate.user_id;
    delete from private.identity_submission_names where owner_id=candidate.user_id;
    delete from private.verification_current_submissions where case_id=any(cases);
    delete from private.identity_review_proposals where submission_id in(select s.id from private.verification_identity_submissions s
      where s.owner_id=candidate.user_id) or decision_id in(select d.id from private.decisions d where d.case_id=any(cases));
    delete from private.identity_ban_proposal_requests where owner_id=candidate.user_id;
    delete from private.accepted_identity_facts where owner_id=candidate.user_id;
    delete from private.decisions where case_id=any(cases) and not (status='approved' and action='restrict_account');
    delete from private.evidence_access_log where case_id=any(cases);
    delete from private.evidence_fraud_holds where case_id=any(cases);
    delete from private.verification_identity_submissions where owner_id=candidate.user_id;
    delete from private.evidence_artifacts where owner_id=candidate.user_id;
    delete from private.verification_return_requests where case_id=any(cases);
    delete from private.evidence_cases c where c.id=any(cases) and not exists(select 1 from private.decisions d where d.case_id=c.id);
    delete from private.verification_phone_proofs where owner_id=candidate.user_id;
    delete from private.verification_phone_challenges where owner_id=candidate.user_id;
    delete from private.legal_holds where subject_id=candidate.user_id and released_at is not null;
    histories:=histories+1;
  end loop;

  -- Authority-request logs: deleted 5 years after the search once every
  -- named account is gone and none has an open legal hold (a search that
  -- named nobody: 5 years after the search). An account is gone when it
  -- closed more than 5 years ago, or when its Auth user no longer exists and
  -- no erasure record is left either (the erasure record, kept 5 years after
  -- the erasure, otherwise dates the closure).
  delete from private.identity_disclosures where id in(select d.id from private.identity_disclosures d
    where d.opened_at<statement_timestamp()-interval '5 years'
      and coalesce((select bool_and((exists(select 1 from private.account_closures x where x.user_id=a.id
            and x.closed_at<statement_timestamp()-interval '5 years')
          or exists(select 1 from private.account_erasures e where e.user_id=a.id
            and e.closed_at<statement_timestamp()-interval '5 years')
          or (not exists(select 1 from auth.users u where u.id=a.id)
            and not exists(select 1 from private.account_erasures e where e.user_id=a.id)))
          and not exists(select 1 from private.legal_holds h where h.subject_id=a.id and h.released_at is null))
        from unnest(d.subject_ids) a(id)),true)
    order by d.opened_at,d.id limit p_limit for update skip locked);
  get diagnostics disclosures=row_count;
  -- The automatic ID check setting's change log: 5 years.
  delete from private.identity_check_mode_events where id in(select e.id from private.identity_check_mode_events e
    where e.changed_at<statement_timestamp()-interval '5 years'
    order by e.changed_at,e.id limit p_limit for update skip locked);
  get diagnostics mode_events=row_count;
  -- Overdue partner deletions (holds excepted): a stalled or failing deletion
  -- job shows here. Counted from dates the deletion job does not move (each
  -- claim pushes provider_delete_due 5 minutes ahead): a day after the 30
  -- days from the acceptance, otherwise 32 days after the check finished;
  -- and only while the deletion is due (a claim's lease is at most 5 minutes
  -- ahead) or, after an acceptance, never scheduled. A check waiting for a
  -- person has no due date and is not counted.
  select count(*) into overdue from private.identity_checks k
    cross join lateral (select max(f.reviewed_at) as accepted_at from private.accepted_identity_facts f
      where f.submission_id=k.submission_id) f
    where k.session_id is not null and k.provider_deleted_at is null
      and (k.provider_delete_due<=statement_timestamp()+interval '5 minutes'
        or (k.provider_delete_due is null and f.accepted_at is not null))
      and coalesce(f.accepted_at+interval '31 days',k.finished_at+interval '32 days')<statement_timestamp()
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
      and not internal.evidence_fraud_held(k.case_id);

  return jsonb_build_object('identity_numbers_erased',numbers,'phone_proofs',proofs,'phone_challenges',challenges,
    'closed_account_localities',localities,'closed_account_terms_acceptances',acceptances,
    'closed_account_signup_terms',signup_acceptances,'closed_account_communication_choices',choice_events,
    'closed_account_verification_histories',histories,'failed_attempt_names',attempt_names,
    'identity_checks',checks,'closed_account_ask_reasons',ask_reasons,'identity_disclosures',disclosures,
    'identity_check_mode_events',mode_events,'overdue_partner_deletions',overdue,'return_reasons',return_reasons,
    'business_check_details',business_details,'business_checks',business_checks);
end;
$function$;
alter function internal.retention_verification(integer) owner to postgres;
revoke all on function internal.retention_verification(integer) from public;

-- 182: setting or changing the place (from My profile or the verification
-- page) moves the profile's revision on, like any profile change.
CREATE OR REPLACE FUNCTION internal.confirm_verification_locality(p_province text, p_city text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); prior private.verification_localities; next_change timestamptz;
begin
  perform internal.lock_verification_subject(actor);
  actor:=internal.price_draft_actor();
  if not exists(select 1 from private.cities c where c.id=p_city and c.province_id=p_province) then
    raise exception 'canonical city/province pair required' using errcode='22023'; end if;
  select l.* into prior from private.verification_localities l where l.owner_id=actor;
  if found then
    if (prior.province_id,prior.city_id) is not distinct from (p_province,p_city) then
      return jsonb_build_object('status','approved','assurance','self_declared','province_id',p_province,'city_id',p_city,'reused',true);
    end if;
    -- A member changes their place at most once every 15 days; each change
    -- is recorded (from and to) for audit.
    select max(c.changed_at)+interval '15 days' into next_change
      from private.verification_locality_changes c where c.owner_id=actor;
    if next_change>clock_timestamp() then
      raise exception 'locality change not eligible' using errcode='PT409', detail='location_change_cooldown',
        hint=to_char(next_change at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'); end if;
    insert into private.verification_locality_changes(owner_id,from_province_id,from_city_id,to_province_id,to_city_id)
      values(actor,prior.province_id,prior.city_id,p_province,p_city);
    update private.verification_localities set province_id=p_province,city_id=p_city,confirmed_at=clock_timestamp()
      where owner_id=actor;
    update private.profiles set revision=revision+1,updated_at=statement_timestamp() where account_id=actor;
    return jsonb_build_object('status','approved','assurance','self_declared','province_id',p_province,'city_id',p_city,'reused',false);
  end if;
  insert into private.verification_localities(owner_id,province_id,city_id) values(actor,p_province,p_city)
  on conflict(owner_id) do update set province_id=excluded.province_id,city_id=excluded.city_id,confirmed_at=clock_timestamp();
  update private.profiles set revision=revision+1,updated_at=statement_timestamp() where account_id=actor;
  return jsonb_build_object('status','approved','assurance','self_declared','province_id',p_province,'city_id',p_city);
end;
$function$;
alter function internal.confirm_verification_locality(text,text) owner to postgres;
revoke all on function internal.confirm_verification_locality(text,text) from public;
grant execute on function internal.confirm_verification_locality(text,text) to authenticated;

-- 182: the place command now moves the revision on itself.
CREATE OR REPLACE FUNCTION internal.save_restored_profile(p_expected_revision integer, p_display_name text, p_bio text, p_province text, p_city text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); p private.profiles;
begin
  -- Identity/locality commands take this lock before profile rows. Keep that
  -- order when composing the two native commands to avoid a lock inversion.
  perform internal.lock_verification_subject(actor);
  perform internal.price_draft_actor();
  if (p_province is null) <> (p_city is null) then
    raise exception 'select a province and city together' using errcode='22023',detail='location_invalid'; end if;
  perform internal.save_my_profile(p_expected_revision,p_display_name,p_bio);
  if p_province is not null then
    perform internal.confirm_verification_locality(p_province,p_city);
  end if;
  select * into strict p from private.profiles where account_id=actor;
  perform internal.price_draft_actor();
  return internal.owner_profile_dto(p);
end;
$function$;
alter function internal.save_restored_profile(integer,text,text,text,text) owner to postgres;
revoke all on function internal.save_restored_profile(integer,text,text,text,text) from public;
grant execute on function internal.save_restored_profile(integer,text,text,text,text) to authenticated;

-- 190: an identity ban is refused at approval while any account sharing the
-- banned identity (an accepted ID review with the same fingerprint, revoked
-- included) holds an active admin role: the ban would block that admin's
-- identity and phone numbers too. Role grants and invitation claims take the
-- staff roles lock this check waits for.
CREATE OR REPLACE FUNCTION internal.approve_decision(p_decision_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('decision:approve'); d private.decisions; c private.evidence_cases; case_id uuid; subject uuid;
begin
  select x.case_id,e.subject_id into case_id,subject from private.decisions x join private.evidence_cases e on e.id=x.case_id where x.id=p_decision_id;
  if not found then raise exception 'decision not open' using errcode='22023'; end if;
  perform internal.lock_evidence_subject(subject);
  select * into c from private.evidence_cases e where e.id=case_id for update;
  select * into d from private.decisions x where x.id = p_decision_id for update;
  if not found or d.status <> 'proposed' then raise exception 'decision not open' using errcode = '22023'; end if;
  actor:=internal.staff_actor('decision:approve');
  if actor in (d.proposed_by, c.subject_id) then
    raise exception 'a second, independent approver is required' using errcode = '42501';
  end if;
  if c.version is distinct from d.case_version or c.status <> 'open'
    or internal.evidence_case_snapshot(c.id) is distinct from d.reviewed_snapshot then
    raise exception 'case changed after proposal' using errcode = 'PT409';
  end if;
  -- 20261125174942: checked again at approval, in case the person became an
  -- admin after the proposal.
  if d.action = 'restrict_account' and exists(select 1 from private.staff_roles s
      where s.user_id = c.subject_id and s.role = 'admin' and s.revoked_at is null) then
    raise exception 'End this person''s admin role first' using errcode = 'PT409', detail = 'subject_is_admin';
  end if;
  if d.action = 'restrict_account' and d.payload ? 'identity_fact_id' then
    lock table private.staff_roles in share mode;
    if exists(select 1 from private.accepted_identity_facts f
        join private.accepted_identity_facts o on o.identity_hmac = f.identity_hmac
        join private.staff_roles s on s.user_id = o.owner_id and s.role = 'admin' and s.revoked_at is null
        where f.id::text = d.payload->>'identity_fact_id') then
      raise exception 'End this person''s admin role first' using errcode = 'PT409', detail = 'subject_is_admin';
    end if;
  end if;
  update private.decisions set status = 'approved', approved_by = actor, approved_at = statement_timestamp()
  where id = d.id;
  update private.evidence_cases set status = 'decided', version = version + 1, claimed_by = null, claim_expires_at = null,claim_nonce=null
  where id = c.id;
  return jsonb_build_object('decision_id', d.id, 'status', 'approved');
end;
$function$;
alter function internal.approve_decision(uuid) owner to postgres;
revoke all on function internal.approve_decision(uuid) from public;
grant execute on function internal.approve_decision(uuid) to authenticated;

-- 204: a release reason needs 10 visible characters: spaces and invisible
-- characters (no-break and zero-width spaces, joiners) do not count.
CREATE OR REPLACE FUNCTION internal.propose_phone_number_release(p_phone text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore');reason_text text;now_at timestamptz;
  blocked integer;waiting integer;requests integer;mine integer;
begin
  if p_phone is null or p_phone !~ '^\+27[0-9]{9}$' then
    raise exception 'valid phone number required' using errcode='22023';end if;
  reason_text:=internal.privacy_text(p_reason,10,500);
  if length(regexp_replace(reason_text,U&'[\0009-\000D\0020\0085\00A0\1680\180E\2000-\200F\2028\2029\202F\205F\2060-\2064\3000\FEFF]','','g'))<10 then
    raise exception 'check the request text' using errcode='22023';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||p_phone,2702));
  actor:=internal.staff_actor('account:restore');now_at:=clock_timestamp();
  -- The number's unreleased rows under running bans, locked; how many carry a
  -- waiting request, in how many requests, and how many carry this staff
  -- member's same request.
  perform 1 from private.banned_phone_numbers n join private.banned_identities b on b.identity_hmac=n.identity_hmac
    where n.phone=p_phone and n.released_at is null and b.retain_until>now_at for update of n;
  select count(*),count(*) filter(where n.release_proposed_at>now_at-interval '7 days'),
      count(distinct n.release_proposed_at) filter(where n.release_proposed_at>now_at-interval '7 days'),
      count(*) filter(where n.release_proposed_at>now_at-interval '7 days' and n.release_proposed_by=actor and n.release_reason=reason_text)
    into blocked,waiting,requests,mine
    from private.banned_phone_numbers n join private.banned_identities b on b.identity_hmac=n.identity_hmac
    where n.phone=p_phone and n.released_at is null and b.retain_until>now_at;
  if blocked=0 then
    raise exception 'phone number not blocked' using errcode='PT404',detail='phone_not_blocked';end if;
  if internal.phone_release_conflict(actor,p_phone) then
    raise exception 'staff who verified this number cannot release it' using errcode='42501',detail='phone_release_conflict';end if;
  -- A request waits when one request covers every ban row of the number. One
  -- that covers only some (a later ban added a row) is replaced.
  if waiting=blocked and requests=1 then
    if mine=blocked then
      return jsonb_build_object('phone',p_phone,'status','proposed','reused',true);end if;
    raise exception 'a release is already waiting' using errcode='PT409',detail='phone_release_pending';
  end if;
  update private.banned_phone_numbers n set release_reason=reason_text,release_proposed_by=actor,release_proposed_at=now_at
    from private.banned_identities b
    where b.identity_hmac=n.identity_hmac and n.phone=p_phone and n.released_at is null and b.retain_until>now_at;
  perform internal.staff_actor('account:restore');
  return jsonb_build_object('phone',p_phone,'status','proposed');
end$function$;
alter function internal.propose_phone_number_release(text,text) owner to postgres;
revoke all on function internal.propose_phone_number_release(text,text) from public;
grant execute on function internal.propose_phone_number_release(text,text) to authenticated;

-- 218: an appeal locks the warning's report or the content hold it is
-- about before reading it, so the daily clean-up, which skips locked rows,
-- never deletes it while the appeal is sent; one already being deleted is
-- refused as gone.
CREATE OR REPLACE FUNCTION internal.submit_my_frontend_appeal(p_action uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.frontend_self_review_actor();explanation text;x private.frontend_appealable_actions;a private.frontend_appeals;
begin
  explanation:=internal.validate_attribute_value('{"type":"string","minLength":20,"maxLength":2000}'::jsonb,to_jsonb(p_reason)) #>> '{}';
  if explanation is null or explanation ~ U&'[\0001-\0008\000B-\000C\000E-\001F\007F\202A-\202E\2066-\2069\FEFF]' then raise exception 'appeal reason required' using errcode='22023';end if;
  perform internal.lock_verification_subject(actor);
  perform internal.frontend_self_review_actor();
  perform 1 from private.reports r join private.frontend_report_action_receipts c on c.report_id=r.id
    join private.frontend_account_warnings w on w.receipt_id=c.id
    where c.id=p_action and w.account_id=actor for share of r;
  perform 1 from private.frontend_content_holds h where h.id=p_action and h.account_id=actor for share;
  select * into x from private.frontend_appealable_actions where id=p_action and account_id=actor;
  if not found or not x.appealable then raise exception 'decision cannot be appealed' using errcode='PT409';end if;
  select * into a from private.frontend_appeals where action_id=p_action;
  if found then
    if a.appellant_id=actor and a.reason=explanation and a.status='submitted'
      then return jsonb_build_object('appeal_id',a.id,'status','submitted','reused',true);end if;
    raise exception 'decision already appealed' using errcode='PT409';
  end if;
  insert into private.frontend_appeals(action_id,appellant_id,kind,reason) values(p_action,actor,x.kind,explanation) returning * into a;
  return jsonb_build_object('appeal_id',a.id,'status','submitted');
end$function$;
alter function internal.submit_my_frontend_appeal(uuid,text) owner to postgres;
revoke all on function internal.submit_my_frontend_appeal(uuid,text) from public;
grant execute on function internal.submit_my_frontend_appeal(uuid,text) to authenticated;

-- 219: an invoice email is not sent to an account that closed, or cannot
-- sign in (suspended or banned), after the email job claimed it: the answer
-- reads 'void' so the job records it as skipped, and the payment link is not
-- replaced. The invoice itself is unchanged.
CREATE OR REPLACE FUNCTION internal.prepare_invoice_email(p_invoice_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare inv private.customer_invoices; can_pay boolean;
begin
  if p_invoice_id is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invoice and payment link hash required' using errcode='22023';
  end if;
  -- Each sending gets a new link: its hash replaces the earlier one, while the
  -- invoice is unpaid.
  select exists(select 1 from private.customer_invoices i join private.current_account_access a on a.id = i.account_id
    where i.id = p_invoice_id) into can_pay;
  update private.customer_invoices set pay_link_hash = p_token_hash
    where id = p_invoice_id and status = 'issued' and account_id is not null and can_pay;
  select * into inv from private.customer_invoices i where i.id = p_invoice_id and i.account_id is not null;
  if not found then
    raise exception 'invoice not found' using errcode='PT404', detail='invoice_unavailable';
  end if;
  return jsonb_build_object('invoice_number', inv.invoice_number,
    'status', case when can_pay or inv.status <> 'issued' then inv.status else 'void' end, 'owner_id', inv.account_id,
    'description', inv.description, 'total_cents', inv.total_cents,
    'due_on', to_char(inv.due_on::timestamp, 'YYYY-MM-DD'));
end;
$function$;
alter function internal.prepare_invoice_email(uuid,text) owner to postgres;
revoke all on function internal.prepare_invoice_email(uuid,text) from public;
grant execute on function internal.prepare_invoice_email(uuid,text) to service_role;

commit;
