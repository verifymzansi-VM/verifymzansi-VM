-- Quieter scheduled jobs (owner approved in words, 10 December 2026).
--
-- With no visitors the scheduled jobs made about 16,000 database requests a
-- day. Three changes, expand only (no command, argument, table, field or grant
-- is added, removed or renamed):
-- 1. internal.list_reconcilable_payments (full body): a failed, expired,
--    cancelled or pending payment is checked with the provider again with
--    growing gaps instead of every 10 minutes for 14 days: every run in its
--    first 2 hours, then about hourly to 2 days, then about daily to its 14th
--    day. Which payments qualify, and the 14-day window, are unchanged.
-- 2. internal.claim_supported_notification_outbox (full body): payment
--    messages are handed out before every other kind, so the email job claims
--    all kinds in one call (one call a minute when nothing waits, instead of
--    two) and payment messages keep their priority. Nothing else changes.
-- 3. internal.scheduled_job_catalogue (full body): each job's schedule as it
--    now runs. The clean-ups (inbox purge, engagement purge, retention, form
--    drafts, evidence and media clean-up) run hourly and are late after 2
--    hours; the 5-minute sweeps, payment alerts and privacy notices say every
--    5 minutes (late after 10 minutes, unchanged).
--
-- ORDER: website-first. The live website's operations page reader accepts
-- only the schedules it knows, and 'hour' is new: merge and deploy, then apply
-- straight after. Until it is applied the website's single email claim still
-- works (payment messages simply lose their priority for those minutes), and
-- the hourly jobs read as late on the operations page after 30 minutes.
-- It refuses with 55000 unless each replaced function has its reviewed body
-- (or this update's).
-- Read-only preflight: ../preflight/20261210020922_quieter_scheduled_jobs.check.sql.
-- Rollback: ../rollback/20261210020922_quieter_scheduled_jobs.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body record;
begin
  for body in select * from (values
      ('internal.list_reconcilable_payments(integer)', '1b57a44a8df95030317a71e46d90d2b7', '6401cd19f7ca9ddbd3c73432f4dfb4a6'),
      ('internal.claim_supported_notification_outbox(text[],integer)', '9fcd14913cb3c2c214b7b4c7eb88c296', '99fed9b1e005267a26bd402a04471132'),
      ('internal.scheduled_job_catalogue()', '64487ac2aa106de196e413992e126488', '55206c168ec94989085285788f34ae62')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed, body.applied then null;
      else raise exception 'quieter scheduled jobs precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
end$$;

-- 1. Payment checks back off.
CREATE OR REPLACE FUNCTION internal.list_reconcilable_payments(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_limit not between 1 and 50 then raise exception 'invalid reconciliation limit' using errcode='22023'; end if;
  -- A payment is asked about again with growing gaps, as payment providers
  -- retry: every run (10 minutes) in its first 2 hours, then about hourly to
  -- 2 days, then about daily to 14 days. Gaps are a little short of the hour
  -- and the day so a 10-minute run is never just missed.
  return coalesce((select jsonb_agg(internal.billing_payment_dto(p)) from
    (select * from private.payments where status in ('pending','failed','expired','cancelled')
      and provider_request_id is not null and created_at>statement_timestamp()-interval '14 days'
      and (reconciliation_checked_at is null or reconciliation_checked_at<=statement_timestamp()-case
        when created_at>statement_timestamp()-interval '2 hours' then interval '5 minutes'
        when created_at>statement_timestamp()-interval '2 days' then interval '55 minutes'
        else interval '23 hours' end)
      order by reconciliation_checked_at nulls first,created_at limit p_limit) p),'[]');
end;
$function$;
alter function internal.list_reconcilable_payments(integer) owner to postgres;
revoke all on function internal.list_reconcilable_payments(integer) from public,anon,authenticated,service_role;
grant execute on function internal.list_reconcilable_payments(integer) to service_role;

-- 2. One email claim, payment messages first.
CREATE OR REPLACE FUNCTION internal.claim_supported_notification_outbox(p_supported_kinds text[], p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  -- Each kind once; 35 kinds since the event ended notice (20261205222536).
  -- Payment messages are handed out before every other kind, so one claim
  -- with every kind keeps their priority (20261210020922).
  if p_supported_kinds is null or cardinality(p_supported_kinds) not between 1 and 35 or coalesce(array_ndims(p_supported_kinds),0)<>1
    or (select count(distinct coalesce(k,'')) from unnest(p_supported_kinds) k)<>cardinality(p_supported_kinds) then raise exception 'supported mail kinds required' using errcode='22023';end if;
  if exists(select 1 from unnest(p_supported_kinds) k where k is null or k not in('payment_completed','payment_reversed','payment_reconciliation_required','trial_started','post_expired','post_expiry_reminder','draft_deletion_warning','post_deleted','verification_phone_confirmed','identity_accepted','enquiry_received','account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update','post_sold','post_kept','verification_returned','slot_renewal_reminder','term_ending_notice','free_credit_reminder','staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder','invoice_issued','package_team_invite','organisation_application_received','organisation_application_decided','organisation_membership_ended','organisation_membership_ending','organisation_registration_decided','event_ended')) then raise exception 'unsupported mail kind' using errcode='22023';end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'invalid limit' using errcode='22023'; end if;
  with due as (select id from private.outbox_events where kind=any(p_supported_kinds) and processed_at is null
    and delivery_attempts<8 and delivery_after<=statement_timestamp()
    and (delivery_until is null or delivery_until<statement_timestamp())
    order by kind not in('payment_completed','payment_reversed','payment_reconciliation_required'),created_at,id
    for update skip locked limit p_limit), claimed as (
    update private.outbox_events o set delivery_attempts=o.delivery_attempts+1,
      delivery_claim=pg_catalog.gen_random_uuid(),delivery_until=statement_timestamp()+interval '90 seconds'
    from due where o.id=due.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'kind',o.kind,'subject_id',o.subject_id,
    'owner_id',o.owner_id,'claim_token',o.delivery_claim,'locked_until',o.delivery_until,
    'attempts',o.delivery_attempts,'recipient',case when u.email_confirmed_at is not null and not u.is_anonymous and (o.kind not in('account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update','verification_returned','invoice_issued') or not exists(select 1 from private.account_closures c where c.user_id=u.id))
      and (o.kind<>'slot_renewal_reminder' or internal.slot_renewal_due(o.subject_id,o.owner_id)
        -- B4: a package's renewal reminder, while the package can still be renewed.
        or (sg.package_id is not null and internal.slot_package_renewal_end(o.owner_id,sg.package_id) is not null))
      and (o.kind<>'term_ending_notice' or internal.term_ending_notice_due(o.subject_id,o.owner_id))
      -- B4: a package team invitation, while it waits for an answer.
      and (o.kind<>'package_team_invite' or exists(select 1 from private.package_team_invites i
        where i.package_id=o.subject_id and i.member_id=o.owner_id))
      and (o.kind<>'free_credit_reminder' or o.dedupe_key=internal.free_credit_reminder_key(o.subject_id,o.owner_id))
      and (o.kind not in('staff_privacy_request','staff_appeal','staff_report') or internal.staff_email_due(o.kind,o.subject_id,o.owner_id))
      and (o.kind<>'sticker_renewal_reminder' or o.dedupe_key=internal.sticker_renewal_reminder_key(o.subject_id,o.owner_id)) then u.email end,
    'post_title',p.title,'post_id',p.id,'created_at',o.created_at,'notice_reason',case when o.kind='account_warning' then (select r.reason from private.frontend_report_action_receipts r join private.frontend_account_warnings w on w.receipt_id=r.id where r.id=o.subject_id and w.account_id=o.owner_id) end,
    'deletes_at',p.deletes_at,
    'holds_slot',case when p.id is not null then exists(select 1 from private.post_activations a where a.post_id=p.id and a.released_at is null) end,
    'trial_ends_at',tr.ends_at,
    'trial_funds_post',case when tr.id is not null then exists(select 1 from private.post_activations a
      join private.posts fp on fp.id=a.post_id where a.entitlement_id=tr.id and a.released_at is null and fp.status='live') end,
    -- The renewal reminder: when the slot ends, and whether more than one of
    -- the member's slots ends unrenewed within 7 days ("Renew all").
    'slot_ends_at',sg.ends_at,
    'renewal_kind',case when sg.package_id is not null then 'package' when sg.id is not null then 'individual' end,
    'slot_renew_all',case when sg.id is not null and sg.package_id is null then (select count(*)>1 from private.entitlements x
      where x.owner_id=o.owner_id and x.status='active' and x.ends_at<=statement_timestamp()+interval '7 days'
        and internal.slot_renewal_due(x.id,o.owner_id)) end,
    -- The term-ending notice: when the term ends, what it is, whether the
    -- member can sign in now (not while banned or suspended) and, for an
    -- Individual slot, whether the Multi-listing package its post moves into
    -- when it ends (internal.slot_package_now) runs past that end.
    'term_ends_at',tg.ends_at,
    'term_has_access',case when tg.id is not null then exists(select 1 from private.current_account_access a where a.id=o.owner_id) end,
    'term_kind',case when tg.id is null then null when tg.package_id is not null then 'package'
      when exists(select 1 from private.payment_lines l join private.plan_versions v on v.id=l.plan_version_id
        where l.id=tg.payment_line_id and internal.individual_slot_plan(v.plan_code)) then 'individual'
      else 'other' end,
    'term_package_continues',case when tg.id is not null and tg.package_id is null
      and exists(select 1 from private.payment_lines l join private.plan_versions v on v.id=l.plan_version_id
        where l.id=tg.payment_line_id and internal.individual_slot_plan(v.plan_code))
      then exists(select 1 from internal.slot_package_now(o.owner_id) n where n.ends_at>tg.ends_at) end,
    -- The free credit reminder: when the gift ends.
    'credit_ends_at',fc.ends_at,
    -- The staff deadline emails: the request type, appeal kind or report
    -- reason, the report's severity, when it was received and its deadline
    -- (an appeal 3 and a report 2 business days after it was received).
    'staff_item_type',case o.kind when 'staff_privacy_request' then sp.type when 'staff_appeal' then sa.kind
      when 'staff_report' then coalesce(sr.frontend_reason,sr.category) end,
    'staff_severity',sr.severity,
    'staff_received_at',coalesce(sp.received_at,sa.created_at,sr.created_at),
    'staff_due_at',case o.kind when 'staff_privacy_request' then sp.effective_due_at
      when 'staff_appeal' then internal.staff_due_after(sa.created_at,3)
      when 'staff_report' then internal.staff_due_after(sr.created_at,2) end,
    -- The sticker renewal reminder: which sticker, when it ends and its
    -- business (the email links to that business's verification page).
    'sticker_kind',sc.kind,
    'sticker_expires_at',sc.expires_at,
    'sticker_business_id',sc.business_id,
    -- The package team invitation (B4): who invited the member.
    'team_owner_name',case when o.kind='package_team_invite' then coalesce((select internal.profile_public_name(pr.display_name)
      from private.slot_packages k join private.profiles pr on pr.account_id=k.owner_id where k.id=o.subject_id),'A member') end,
    -- The organisation emails: which organisation, the decision and the
    -- organisation's reason, the "member until" date, and whether a sponsored
    -- place ended (its post stays live to the end of its 30 days).
    'organisation_name',coalesce(oa_org.name,of_org.name,rg.name),
    'organisation_slug',coalesce(oa_org.slug,of_org.slug,rg_org.slug),
    'organisation_decision',coalesce(oa.status,rg.status),
    'organisation_reason',case when o.kind='organisation_application_decided' then oa.decision_note
      when o.kind='organisation_registration_decided' then rg.decision_reason
      when o.kind='organisation_membership_ended' and o.dedupe_key not like 'organisation_place_ended:%' then ofx.revoke_reason end,
    'member_until',ofx.member_until,
    'organisation_place_ended',case when o.kind='organisation_membership_ended' then o.dedupe_key like 'organisation_place_ended:%' end)
    order by o.created_at,o.id),'[]'::jsonb)
    into result from claimed o left join auth.users u on u.id=o.owner_id
    left join private.enquiries e on o.kind='enquiry_received' and e.id=o.subject_id
    left join private.posts p on o.kind not in('staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder','invoice_issued','package_team_invite',
        'organisation_application_received','organisation_application_decided','organisation_membership_ended',
        'organisation_membership_ending','organisation_registration_decided')
      and p.id=case when o.kind='enquiry_received' then e.post_id else o.subject_id end
    left join private.entitlements tr on o.kind='trial_started' and tr.id=o.subject_id and tr.source='intro_trial'
      and tr.owner_id=o.owner_id and tr.status='active'
    left join private.entitlements sg on o.kind='slot_renewal_reminder' and sg.id=o.subject_id and sg.owner_id=o.owner_id
    left join private.entitlements tg on o.kind='term_ending_notice' and tg.id=o.subject_id and tg.owner_id=o.owner_id
    left join private.entitlements fc on o.kind='free_credit_reminder' and fc.id=o.subject_id and fc.owner_id=o.owner_id
      and fc.source='free_credit'
    left join private.privacy_requests sp on o.kind='staff_privacy_request' and sp.id=o.subject_id
    left join private.frontend_appeals sa on o.kind='staff_appeal' and sa.id=o.subject_id
    left join private.reports sr on o.kind='staff_report' and sr.id=o.subject_id
    left join private.frontend_business_checks sc on o.kind='sticker_renewal_reminder' and sc.id=o.subject_id
      and sc.owner_id=o.owner_id and sc.kind in('cipc','seen')
    left join private.organisation_applications oa on o.kind in('organisation_application_received','organisation_application_decided')
      and oa.id=o.subject_id
    left join private.organisations oa_org on oa_org.id=oa.organisation_id
    left join private.organisation_affiliations ofx on o.kind in('organisation_membership_ended','organisation_membership_ending')
      and ofx.id=o.subject_id
    left join private.organisations of_org on of_org.id=ofx.organisation_id
    left join private.organisation_registrations rg on o.kind='organisation_registration_decided' and rg.id=o.subject_id
    left join private.organisations rg_org on rg_org.id=rg.organisation_id;
  return result;
end;
$function$;
alter function internal.claim_supported_notification_outbox(text[],integer) owner to postgres;
revoke all on function internal.claim_supported_notification_outbox(text[],integer) from public;
grant execute on function internal.claim_supported_notification_outbox(text[],integer) to service_role;

-- 3. The schedules as they now run.
CREATE OR REPLACE FUNCTION internal.scheduled_job_catalogue()
 RETURNS TABLE(job text, every text, late_after interval, ord integer)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- The timed Workers' schedules: wrangler.ops-jobs.toml (emails every
  -- minute, sweeps every 5 minutes, clean-ups hourly),
  -- wrangler.retention-cleanup.toml (hourly) and
  -- wrangler.payment-cleanup.toml (every 10 minutes; the refund check daily).
  select v.job, v.every, v.late_after, v.ord from (values
    (1, 'slot_renewals', '5_minutes', interval '10 minutes'),
    (2, 'post_lifecycle', '5_minutes', interval '10 minutes'),
    (3, 'sponsorships', '5_minutes', interval '10 minutes'),
    (4, 'inbox_purge', 'hour', interval '2 hours'),
    (5, 'intro_trials', '5_minutes', interval '10 minutes'),
    (6, 'commissions', '5_minutes', interval '10 minutes'),
    (7, 'bank_transfer_expiry', '5_minutes', interval '10 minutes'),
    (8, 'package_add_invoices', '5_minutes', interval '10 minutes'),
    (9, 'email_delivery', 'minute', interval '10 minutes'),
    (10, 'payment_alerts', '5_minutes', interval '10 minutes'),
    (11, 'privacy_notices', '5_minutes', interval '10 minutes'),
    (12, 'retention', 'hour', interval '2 hours'),
    (13, 'form_drafts', 'hour', interval '2 hours'),
    (14, 'evidence_cleanup', 'hour', interval '2 hours'),
    (15, 'media_cleanup', 'hour', interval '2 hours'),
    (16, 'payment_checks', '10_minutes', interval '40 minutes'),
    (17, 'refund_check', 'day', interval '26 hours'),
    (18, 'engagement_purge', 'hour', interval '2 hours')
  ) v(ord, job, every, late_after)
$function$;
alter function internal.scheduled_job_catalogue() owner to postgres;
revoke all on function internal.scheduled_job_catalogue() from public,anon,authenticated,service_role;

commit;
