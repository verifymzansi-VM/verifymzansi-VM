-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.notify_member_of_outbox_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare post private.posts; link uuid; org uuid; notice text:=new.kind;
begin
  -- Only the email kinds that add no notice of their own; enquiries, account
  -- notices, business checks, returned ID checks, post decisions and the
  -- organisation decisions already do. From 20261211133000 also the badge
  -- renewal reminder, the paid term ending, free credits ending, a package
  -- team invitation, an organisation membership ending or ended by its date,
  -- and an institution registration decision.
  if new.kind not in('identity_accepted','verification_phone_confirmed','payment_completed','payment_reversed',
      'payment_reconciliation_required','trial_started','post_expired','draft_deletion_warning','post_deleted',
      'post_sold','post_kept','slot_renewal_reminder','event_ended','sticker_renewal_reminder',
      'term_ending_notice','free_credit_reminder','package_team_invite','organisation_membership_ending',
      'organisation_membership_ended','organisation_registration_decided') then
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
  if new.kind='sticker_renewal_reminder' then
    -- The badge's business, so the notice goes with it.
    select c.business_id into link from private.frontend_business_checks c
      where c.id=new.subject_id and c.owner_id=new.owner_id;
    if link is null then return null; end if;
  elsif new.kind in('organisation_membership_ending','organisation_membership_ended') then
    -- A sponsored place that ended adds organisation_sponsorship_ended, and a
    -- link the organisation ended adds organisation_affiliation_ended, already.
    if new.dedupe_key like 'organisation_place_ended:%' then return null; end if;
    if new.kind='organisation_membership_ended' then
      if exists(select 1 from private.notifications n where n.account_id=new.owner_id
          and n.kind='organisation_affiliation_ended' and n.subject_id=new.subject_id) then
        return null;
      end if;
      notice:='organisation_affiliation_ended';
    end if;
    select a.organisation_id,a.post_id into org,link from private.organisation_affiliations a where a.id=new.subject_id;
  elsif new.kind='organisation_registration_decided' then
    select r.organisation_id into org from private.organisation_registrations r where r.id=new.subject_id;
  end if;
  -- A post notice links its post, so it goes with the post. post_deleted and
  -- event_ended are written just before their post is removed: they keep the
  -- id as subject only.
  perform internal.notify_account(new.owner_id,notice,new.subject_id,
    coalesce(case when new.kind not in('post_deleted','event_ended') then post.id end,link),org);
  return null;
end;
$function$;
alter function internal.notify_member_of_outbox_event() owner to postgres;
revoke all on function internal.notify_member_of_outbox_event() from public;
