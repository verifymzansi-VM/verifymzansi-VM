-- Reviewed rollback for updates/20261211133000_clearer_notices_and_emails.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so. Prefer a forward fix.
--
-- It puts back the earlier outbox and notification kind checks and the earlier
-- bodies of internal.claim_supported_notification_outbox,
-- internal.notify_member_of_outbox_event, internal.notify_frontend_business_check,
-- internal.notify_post_moderation and internal.list_my_frontend_notices byte
-- for byte (same signatures, grants and owners), and drops
-- private.business_check_notices (business check notices then keep the general
-- wording). A website from the update's pull request keeps working: the earlier
-- claim refuses the new email kinds and the email job drops them (laterKinds),
-- and the bell reads the new fields as optional. It refuses (55000) unless the
-- five functions and the two kind checks have this update's definitions (a
-- later update changed one: undo that update first), and while any email or
-- notice of a new kind is queued or recorded (the earlier kind checks would
-- refuse those rows, and a notice is a record that the member was told: fix
-- forward instead).
begin;
set local lock_timeout='5s';

do $$
declare shape text; recorded integer;
begin
  for shape in
    select v.sig||' '||coalesce((select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(v.sig)),'absent')
    from (values ('internal.claim_supported_notification_outbox(text[],integer)'),
      ('internal.notify_member_of_outbox_event()'),
      ('internal.notify_frontend_business_check()'),
      ('internal.notify_post_moderation()'),
      ('internal.list_my_frontend_notices(integer,boolean,timestamp with time zone)')) v(sig)
    union all
    select v.name||' '||coalesce((select md5(pg_get_constraintdef(c.oid)) from pg_constraint c
      where c.conrelid=v.tab::regclass and c.conname=v.name),'missing')
    from (values ('private.outbox_events','outbox_events_kind_check'),
      ('private.notifications','notifications_kind_check')) v(tab,name)
  loop
    if shape not in (
        'internal.claim_supported_notification_outbox(text[],integer) 1f2ebe5b0d3f4a9a282bde0fb3f1e95c',
        'internal.notify_member_of_outbox_event() e1b87b506ce413c862bd794bef4e3725',
        'internal.notify_frontend_business_check() 66ce11088c892e7405f2ddde3e899d6b',
        'internal.notify_post_moderation() 0043150d7481865cad2a91f51ca61c49',
        'internal.list_my_frontend_notices(integer,boolean,timestamp with time zone) c48c7fc88183a3da3b8bafbca1541f61',
        'outbox_events_kind_check abc8d23c94394c2d302aef842ae22d40',
        'notifications_kind_check 7fac0b3eee7c6f51e499b041f176c699') then
      raise exception 'rollback precondition: % is not this update''s definition', shape using errcode='55000';
    end if;
  end loop;
  select (select count(*) from private.outbox_events where kind in('post_rejected','post_changes_rejected'))
    +(select count(*) from private.notifications where kind in('sticker_renewal_reminder','term_ending_notice',
      'free_credit_reminder','package_team_invite','organisation_membership_ending','organisation_registration_decided'))
    into recorded;
  if recorded > 0 then
    raise exception 'clearer notices rollback: % notices of the new kinds were already recorded; fix forward', recorded
      using errcode='55000';
  end if;
end$$;

alter table private.outbox_events drop constraint if exists outbox_events_kind_check;
alter table private.outbox_events add constraint outbox_events_kind_check check (kind = any (array['payment_completed',
  'payment_reversed','payment_reconciliation_required','trial_started','post_expired','post_expiry_reminder',
  'draft_deletion_warning','post_deleted','verification_phone_confirmed','identity_accepted','enquiry_received',
  'account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update',
  'post_sold','post_kept','verification_returned','slot_renewal_reminder','term_ending_notice',
  'free_credit_reminder','staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder',
  'invoice_issued','package_team_invite','organisation_application_received','organisation_application_decided',
  'organisation_membership_ended','organisation_membership_ending','organisation_registration_decided',
  'event_ended']));
alter table private.notifications drop constraint if exists notifications_kind_check;
alter table private.notifications add constraint notifications_kind_check check (kind = any (array['enquiry_received',
  'organisation_application_received','organisation_application_decided','organisation_affiliation_ended',
  'organisation_sponsorship_activated','organisation_sponsorship_ended','partner_commission_approved',
  'partner_commission_reversed','account_warning','content_hidden','account_suspended','account_banned',
  'appeal_decided','business_check_update','verification_returned','identity_accepted',
  'verification_phone_confirmed','payment_completed','payment_reversed','payment_reconciliation_required',
  'trial_started','post_expired','draft_deletion_warning','post_deleted','post_sold','post_kept',
  'slot_renewal_reminder','post_approved','post_rejected','post_changes_approved','post_changes_rejected',
  'invoice_issued','content_restored','privacy_request_approved','privacy_export_made','event_ended']));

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
  -- with every kind keeps their priority (20261210104628).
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

CREATE OR REPLACE FUNCTION internal.notify_member_of_outbox_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare post private.posts;
begin
  -- Only the email kinds that add no notice of their own; enquiries, account
  -- notices, business checks and returned ID checks already do.
  if new.kind not in('identity_accepted','verification_phone_confirmed','payment_completed','payment_reversed',
      'payment_reconciliation_required','trial_started','post_expired','draft_deletion_warning','post_deleted',
      'post_sold','post_kept','slot_renewal_reminder','event_ended') then
    return null;
  end if;
  -- A notice never fails the event that caused it.
  if not exists(select 1 from auth.users u where u.id=new.owner_id) then return null; end if;
  if new.kind in('post_expired','draft_deletion_warning','post_deleted','post_sold','post_kept','event_ended') then
    select p.* into post from private.posts p where p.id=new.subject_id;
    -- A rejected edit's copy is warned about and deleted like a post, but the
    -- live post stays; its owner was already told the changes were rejected.
    if post.edit_of is not null then return null; end if;
  end if;
  -- Reversing several lines of one payment queues one email per line: one
  -- notice is enough.
  if new.kind='payment_reversed' and exists(select 1 from private.notifications n where n.account_id=new.owner_id
      and n.kind='payment_reversed' and n.subject_id=new.subject_id and n.created_at>=transaction_timestamp()) then
    return null;
  end if;
  -- A payment that could not be applied also queues payment_reconciliation_required:
  -- "payment received" would contradict it.
  if new.kind='payment_completed' and exists(select 1 from private.payments y where y.id=new.subject_id
      and y.fulfillment_status='needs_reconciliation') then
    return null;
  end if;
  -- A post notice links its post, so it goes with the post. post_deleted and
  -- event_ended are written just before their post is removed: they keep the
  -- id as subject only.
  perform internal.notify_account(new.owner_id,new.kind,new.subject_id,
    case when new.kind not in('post_deleted','event_ended') then post.id end,null);
  return null;
end;
$function$;
alter function internal.notify_member_of_outbox_event() owner to postgres;
revoke all on function internal.notify_member_of_outbox_event() from public;

CREATE OR REPLACE FUNCTION internal.notify_frontend_business_check()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.frontend_business_checks;event_id uuid:=gen_random_uuid();
begin
  if tg_table_name='frontend_business_check_messages' then
    if new.author_role<>'staff' then return new;end if;
    select * into x from private.frontend_business_checks where id=new.check_id and status in('pending','info_requested');
    if not found then return new;end if;
  else
    x:=new;
    if not ((new.status is distinct from old.status and (new.status in('approved','rejected') or new.revoked_at is not null))
      or new.scheduled_for is distinct from old.scheduled_for) then return new;end if;
  end if;
  insert into private.notifications(account_id,kind,subject_id,post_id) values(x.owner_id,'business_check_update',event_id,x.business_id);
  insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key) values('business_check_update',event_id,x.owner_id,'business_check_update:'||event_id);
  perform internal.signal_owner_inbox(x.owner_id);
  return new;
end$function$;
alter function internal.notify_frontend_business_check() owner to postgres;
revoke all on function internal.notify_frontend_business_check() from public;

CREATE OR REPLACE FUNCTION internal.notify_post_moderation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare owner uuid;
begin
  -- post_id is the live post (for an edit, the post the edit changes).
  select p.owner_id into owner from private.posts p where p.id=new.post_id;
  if owner is null or not exists(select 1 from auth.users u where u.id=owner) then return null; end if;
  perform internal.notify_account(owner,
    case when new.edit_id is null then case when new.decision='approve' then 'post_approved' else 'post_rejected' end
      else case when new.decision='approve' then 'post_changes_approved' else 'post_changes_rejected' end end,
    coalesce(new.edit_id,new.post_id),new.post_id,null);
  return null;
end;
$function$;
alter function internal.notify_post_moderation() owner to postgres;
revoke all on function internal.notify_post_moderation() from public;

CREATE OR REPLACE FUNCTION internal.list_my_frontend_notices(p_limit integer, p_unread boolean, p_before timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 50 or p_unread is null then raise exception 'invalid notification query' using errcode='22023'; end if;
  select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object(
    'id',n.id,'kind',n.kind,'post_id',n.post_id,'post_title',p.title,'organisation_name',o.name,'organisation_slug',o.slug,
    'warning_reason',case when n.kind='account_warning' then (select r.reason from private.frontend_report_action_receipts r join private.frontend_account_warnings w on w.receipt_id=r.id where w.account_id=actor and r.id=n.subject_id) end,'created_at',n.created_at,'read_at',n.read_at) order by n.created_at desc,n.id desc)
    from (select * from private.notifications n where n.account_id=actor and (n.kind<>'account_warning' or exists(
    select 1 from private.frontend_account_warnings w where w.account_id=actor and w.receipt_id=n.subject_id))
      and not exists(select 1 from private.notification_dismissals d where d.notification_id=n.id)
      and (not p_unread or n.read_at is null) and (p_before is null or n.created_at<p_before)
      order by n.created_at desc,n.id desc limit p_limit) n
    left join private.posts p on p.id=n.post_id left join private.organisations o on o.id=n.organisation_id),'[]'::jsonb),
    'unread_count',(select count(*) from private.notifications n where n.account_id=actor and (n.kind<>'account_warning' or exists(
    select 1 from private.frontend_account_warnings w where w.account_id=actor and w.receipt_id=n.subject_id)) and n.read_at is null)) into result;
  perform internal.price_draft_actor(); return result;
end;
$function$;
alter function internal.list_my_frontend_notices(integer,boolean,timestamp with time zone) owner to postgres;
revoke all on function internal.list_my_frontend_notices(integer,boolean,timestamp with time zone) from public;
grant execute on function internal.list_my_frontend_notices(integer,boolean,timestamp with time zone) to authenticated;

drop table if exists private.business_check_notices;

commit;
