-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.sweep_sponsorships(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare s record; o record; f record; ended integer:=0; started integer:=0; lapsed integer:=0; warned integer:=0;
  released integer:=0; places_ended integer:=0; today date:=internal.customer_invoice_day(statement_timestamp());
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'limit 1 to 1000' using errcode='22023'; end if;
  for s in select x.id,x.organisation_id,
        case when exists(select 1 from private.current_account_access u where u.id=x.owner_id)
          then 'ended' else 'revoked' end as next_status
      from private.organisation_sponsorships x join private.organisations g on g.id=x.organisation_id
      where x.status='active' and (x.ends_at<=statement_timestamp() or g.programme_ends_at<=statement_timestamp()
        or not exists(select 1 from private.current_account_access u where u.id=x.owner_id))
      order by x.ends_at,x.id limit p_limit loop
    perform 1 from private.organisations g where g.id=s.organisation_id for update;
    if internal.finish_sponsorship(s.id,s.next_status,
        case s.next_status when 'ended' then 'Sponsorship period ended' else 'Owner account unavailable' end,null) then
      ended:=ended+1; end if;
  end loop;
  -- A place that ran out (its post's last 30 days ended) is released.
  for s in select x.entitlement_id from private.organisation_sponsorships x
      join private.entitlements e on e.id=x.entitlement_id
      where x.status in('ended','revoked') and e.status='active' and e.ends_at<=statement_timestamp()
      order by e.ends_at,e.id limit p_limit loop
    perform internal.release_sponsorship_entitlement(s.entitlement_id);
    released:=released+1;
  end loop;
  -- A membership ends on its "member until" day; the business is emailed 14
  -- days before (once per link and date, recorded in organisation_events).
  for f in select x.id,x.organisation_id from private.organisation_affiliations x
      where x.status='active' and x.member_until is not null and x.member_until<=today
      order by x.member_until,x.id limit p_limit loop
    update private.organisation_affiliations set status='ended',revoked_at=statement_timestamp(),
      revoke_reason='Membership date ended' where id=f.id and status='active';
    perform internal.record_organisation_event(f.organisation_id,
      (select a.confirmed_by from private.organisation_affiliations a where a.id=f.id),
      'affiliation_member_until_ended',f.id,null);
    perform internal.queue_organisation_email('organisation_membership_ended',f.id,
      (select a.account_id from private.organisation_affiliations a where a.id=f.id),'organisation_membership_ended:'||f.id);
    lapsed:=lapsed+1;
  end loop;
  for f in select x.id,x.organisation_id,x.account_id,x.member_until,x.confirmed_by from private.organisation_affiliations x
      where x.status='active' and x.member_until is not null and x.member_until<=today+14 and x.member_until>today
        and not exists(select 1 from private.organisation_events v where v.organisation_id=x.organisation_id
          and v.subject_id=x.id and v.action='membership_ending_notice' and v.reason=x.member_until::text)
      order by x.member_until,x.id limit p_limit loop
    perform internal.record_organisation_event(f.organisation_id,f.confirmed_by,'membership_ending_notice',f.id,
      f.member_until::text);
    perform internal.queue_organisation_email('organisation_membership_ending',f.id,f.account_id,
      'organisation_membership_ending:'||f.id||':'||f.member_until);
    warned:=warned+1;
  end loop;
  -- A sponsor invoice's places end on their own date (add on): while the
  -- programme runs on, they are taken off once (recorded in
  -- organisation_events); places already running finish their own term. Only
  -- an invoice whose places were part of the current run counts: one that
  -- ended before the programme started again holds none of its places.
  for f in select i.id,i.organisation_id,i.slots,(p.snapshot->>'marked_by')::uuid as marked_by
      from private.customer_invoices i join private.payments p on p.id=i.payment_id
      join private.organisations g on g.id=i.organisation_id
      where i.organisation_id is not null and i.status='paid'
        and (p.snapshot->>'places_until')::timestamptz<=statement_timestamp()
        and (p.snapshot->>'places_until')::timestamptz>g.programme_starts_at
        and g.programme_status='active_paid' and g.programme_ends_at>statement_timestamp()
        and not exists(select 1 from private.organisation_events v where v.organisation_id=i.organisation_id
          and v.subject_id=i.id and v.action='invoice_places_ended')
      order by i.paid_at,i.id limit p_limit loop
    -- Under the organisation's lock, a sweep running at the same time may
    -- already have taken these places off.
    perform 1 from private.organisations g where g.id=f.organisation_id for update;
    continue when exists(select 1 from private.organisation_events v where v.organisation_id=f.organisation_id
      and v.subject_id=f.id and v.action='invoice_places_ended');
    update private.organisations set sponsored_capacity=greatest(sponsored_capacity-f.slots,0),
      revision=revision+1, updated_at=statement_timestamp() where id=f.organisation_id;
    perform internal.record_organisation_event(f.organisation_id,f.marked_by,'invoice_places_ended',f.id,null);
    places_ended:=places_ended+1;
  end loop;
  for o in select g.id from private.organisations g
      where g.programme_status in('founding_trial','active_paid')
        and exists(select 1 from private.organisation_sponsorships w where w.organisation_id=g.id and w.status='waitlisted')
        and (select count(*) from private.organisation_sponsorships a where a.organisation_id=g.id
          and a.status='active')<g.sponsored_capacity
      order by g.id limit 100 loop
    perform 1 from private.organisations g where g.id=o.id for update;
    started:=started+internal.fill_sponsorship_places(o.id);
  end loop;
  return jsonb_build_object('ended',ended,'started',started,'released',released,'memberships_ended',lapsed,
    'ending_notices',warned,'invoice_places_ended',places_ended);
end;
$function$;
alter function internal.sweep_sponsorships(integer) owner to postgres;
revoke all on function internal.sweep_sponsorships(integer) from public;
grant execute on function internal.sweep_sponsorships(integer) to service_role;
