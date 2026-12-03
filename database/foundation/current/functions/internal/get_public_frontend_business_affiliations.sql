-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_public_frontend_business_affiliations(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_post_ids is null or cardinality(p_post_ids)>100
    then raise exception 'at most 100 business ids required' using errcode='22023';end if;
  -- Every section's posts (the name is kept). The tag follows the owner's
  -- link (one link per business); it shows only where
  -- internal.organisation_tag_visible says so. "Supported by" when the
  -- organisation's sponsored place funds the post.
  return (select coalesce(jsonb_agg(q.badge order by q.post_id,q.sponsored desc,q.confirmed_at,q.id),'[]'::jsonb)
    from (select p.id post_id,(s.id is not null) sponsored,f.confirmed_at,f.id,jsonb_build_object(
    'business_id',p.id,'organisation_id',o.id,'organisation_slug',o.slug,'organisation_name',o.name,
    'logo_object_key',internal.organisation_logo_key(o),'label',internal.affiliation_label(f.affiliation_type,o.name,pr.name),
    'programme_name',pr.name,'confirmed_at',f.confirmed_at,'sponsored',s.id is not null,
    'sponsorship_label',case when s.id is not null then 'Supported by '||o.name end) badge
    from private.posts p
    join private.public_eligible_posts e on e.id=p.id
    join private.organisation_affiliations f on f.account_id=p.owner_id and f.status='active'
    join private.organisations o on o.id=f.organisation_id
    left join private.organisation_programmes pr on pr.id=f.programme_id
    left join lateral (select x.id from private.post_activations a
      join private.entitlements en on en.id=a.entitlement_id and en.source='sponsorship'
      join private.organisation_sponsorships x on x.id=en.sponsorship_id and x.organisation_id=o.id and x.status='active'
        and x.starts_at<=statement_timestamp() and x.ends_at>statement_timestamp()
      where a.post_id=p.id and a.released_at is null limit 1) s on true
    where p.id=any(p_post_ids) and internal.organisation_tag_visible(p.id,o.id)
    order by p.id,(s.id is not null) desc,f.confirmed_at,f.id limit 1000)q);
end$function$;
alter function internal.get_public_frontend_business_affiliations(uuid[]) owner to postgres;
revoke all on function internal.get_public_frontend_business_affiliations(uuid[]) from public;
grant execute on function internal.get_public_frontend_business_affiliations(uuid[]) to anon;
grant execute on function internal.get_public_frontend_business_affiliations(uuid[]) to authenticated;
