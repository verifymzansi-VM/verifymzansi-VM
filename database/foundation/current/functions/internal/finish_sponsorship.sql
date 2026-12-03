-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.finish_sponsorship(p_id uuid, p_status text, p_reason text, p_actor uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare s private.organisation_sponsorships; run_out timestamptz;
begin
  select * into s from private.organisation_sponsorships where id=p_id for update nowait;
  if not found or s.status not in('active','waitlisted') then return false; end if;
  -- Notice period: an ended place stops tagging the post
  -- at once, but the post stays live to the end of its current 30 days; the
  -- sweep releases the place after that. A revoked place (programme
  -- suspended, owner account unavailable) is released at once.
  if p_status='ended' and s.entitlement_id is not null then
    select least(e.ends_at,a.activated_at+interval '30 days'*greatest(1,ceil(extract(epoch from
        (statement_timestamp()-a.activated_at))/2592000.0)))
      into run_out
      from private.entitlements e join private.post_activations a on a.entitlement_id=e.id and a.released_at is null
      where e.id=s.entitlement_id and e.status='active'
      order by a.activated_at limit 1;
  end if;
  if run_out is not null and run_out>statement_timestamp() then
    -- The funded post is not being changed elsewhere (as a release checks).
    perform p.id from private.posts p where p.id in(select a.post_id from private.post_activations a
      where a.entitlement_id=s.entitlement_id and a.released_at is null) order by p.id for update of p nowait;
    perform 1 from private.entitlements e where e.id=s.entitlement_id for update nowait;
    update private.entitlements set ends_at=run_out where id=s.entitlement_id and ends_at>run_out;
  else
    perform internal.release_sponsorship_entitlement(s.entitlement_id);
  end if;
  update private.organisation_sponsorships set status=p_status,ended_at=statement_timestamp(),ended_by=p_actor,
    end_reason=p_reason where id=s.id;
  if s.status='active' then
    perform internal.notify_account(s.owner_id,'organisation_sponsorship_ended',s.id,s.post_id,s.organisation_id);
    perform internal.queue_organisation_email('organisation_membership_ended',s.affiliation_id,s.owner_id,
      'organisation_place_ended:'||s.id);
  end if;
  return s.status='active';
exception when lock_not_available then
  raise exception 'sponsorship is busy; retry the operation' using errcode='PT409',detail='sponsorship_busy';
end;
$function$;
alter function internal.finish_sponsorship(uuid,text,text,uuid) owner to postgres;
revoke all on function internal.finish_sponsorship(uuid,text,text,uuid) from public;
