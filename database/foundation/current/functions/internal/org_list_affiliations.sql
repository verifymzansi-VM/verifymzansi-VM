-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.org_list_affiliations(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.organisation_actor(p_org);
begin
  -- One row per linked business (the link is to the account), with its posts
  -- that are not archived and, for each, whether the tag shows ("Badge
  -- showing") or why not.
  return (select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'post_id',f.post_id,
      'business_name',coalesce(p.title,(select x.title from private.posts x where x.owner_id=f.account_id
        and x.edit_of is null and x.status<>'archived' order by x.created_at desc,x.id limit 1),'Business'),
      'category',p.category_key,'province',p.province_id,'city',p.city_id,
      'live',exists(select 1 from private.posts x join private.public_eligible_posts e on e.id=x.id
        where x.owner_id=f.account_id),
      'affiliation_type',f.affiliation_type,'programme_name',g.name,'confirmed_at',f.confirmed_at,
      'member_until',f.member_until,
      'posts',coalesce((select jsonb_agg(jsonb_build_object('post_id',x.id,'title',x.title,'area',x.area,
          'status',x.status,'badge_showing',internal.organisation_tag_visible(x.id,f.organisation_id))
          order by x.created_at desc,x.id)
        from (select * from private.posts y where y.owner_id=f.account_id and y.edit_of is null
          and y.status not in('archived','draft') order by y.created_at desc,y.id limit 50) x),'[]'::jsonb))
      order by f.confirmed_at desc),'[]')
    from (select * from private.organisation_affiliations x where x.organisation_id=p_org and x.status='active'
      order by x.confirmed_at desc limit 500) f
    left join private.posts p on p.id=f.post_id
    left join private.organisation_programmes g on g.id=f.programme_id);
end;
$function$;
alter function internal.org_list_affiliations(uuid) owner to postgres;
revoke all on function internal.org_list_affiliations(uuid) from public;
grant execute on function internal.org_list_affiliations(uuid) to authenticated;
