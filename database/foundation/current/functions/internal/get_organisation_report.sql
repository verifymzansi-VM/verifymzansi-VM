-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_organisation_report(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare o private.organisations; result jsonb;
begin
  perform internal.organisation_actor(p_org);
  select * into o from private.organisations where id=p_org;
  with links as (
    select f.account_id from private.organisation_affiliations f where f.organisation_id=p_org and f.status='active'),
  tagged as (
    select p.id,p.area,p.province_id from links l cross join lateral (select y.* from private.posts y where y.owner_id=l.account_id offset 0) p
    cross join lateral (select 1 from private.public_eligible_posts e0 where e0.id=p.id offset 0) e
    where internal.organisation_tag_visible(p.id,p_org))
  select jsonb_build_object('organisation_name',o.name,'generated_at',statement_timestamp(),
    'live_posts',(select count(*) from tagged),
    'by_section',jsonb_build_object('market',(select count(*) from tagged where area='market'),
      'business',(select count(*) from tagged where area='business'),
      'tourism_events',(select count(*) from tagged where area='tourism_events')),
    'by_province',coalesce((select jsonb_agg(jsonb_build_object('province',x.province_id,'posts',x.n)
      order by x.n desc,x.province_id) from (select province_id,count(*)::integer n from tagged
        group by province_id) x),'[]'::jsonb),
    'businesses',(select count(*) from links),
    'id_reviewed',(select count(*) from links l where internal.current_verified_identity(l.account_id) is not null),
    'cipc_registered',(select count(*) from links l where exists(select 1 from private.frontend_current_cipc_stickers c
      where c.owner_id=l.account_id and c.kind='cipc')),
    'places',jsonb_build_object('capacity',case when o.programme_status in('founding_trial','active_paid')
        then o.sponsored_capacity else 0 end,
      'used',(select count(*) from private.organisation_sponsorships s where s.organisation_id=p_org and s.status='active'),
      'waiting',(select count(*) from private.organisation_sponsorships s where s.organisation_id=p_org
        and s.status='waitlisted')),
    'views',(select coalesce(sum(v.views),0) from private.post_view_days v where v.post_id in(select id from tagged)),
    'enquiries',(select count(*) from private.enquiries q where q.post_id in(select id from tagged)))
  into result;
  perform internal.organisation_actor(p_org);
  return result;
end;
$function$;
alter function internal.get_organisation_report(uuid) owner to postgres;
revoke all on function internal.get_organisation_report(uuid) from public;
grant execute on function internal.get_organisation_report(uuid) to authenticated;
