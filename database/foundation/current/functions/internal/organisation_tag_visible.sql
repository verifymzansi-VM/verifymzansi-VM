-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.organisation_tag_visible(p_post uuid, p_org uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select exists(
    select 1 from private.posts p
    join private.organisation_affiliations f on f.account_id=p.owner_id and f.organisation_id=p_org
      and f.status='active' and (f.member_until is null or f.member_until>internal.customer_invoice_day(statement_timestamp()))
    join private.organisations o on o.id=f.organisation_id
    join private.post_activations a on a.post_id=p.id and a.released_at is null
    join private.entitlements e on e.id=a.entitlement_id and e.status='active' and e.starts_at<=statement_timestamp()
    where p.id=p_post and p.edit_of is null and internal.organisation_listed(o)
      and ((e.source='retail_paid' and (e.ends_at>statement_timestamp() or internal.slot_chain_end(e.id)>statement_timestamp())
          and exists(select 1 from private.payments pay where pay.id=e.payment_id and pay.owner_id=e.owner_id
            and pay.status='complete'))
        or (e.source='sponsorship' and e.ends_at>statement_timestamp()
          and exists(select 1 from private.organisation_sponsorships s where s.id=e.sponsorship_id
            and s.organisation_id=p_org and s.status='active' and s.starts_at<=statement_timestamp()
            and s.ends_at>statement_timestamp()))));
$function$;
alter function internal.organisation_tag_visible(uuid,uuid) owner to postgres;
revoke all on function internal.organisation_tag_visible(uuid,uuid) from public;
