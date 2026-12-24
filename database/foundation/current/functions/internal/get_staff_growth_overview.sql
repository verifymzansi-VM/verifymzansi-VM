-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_staff_growth_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid:=internal.staff_actor('payments:view');
  today date:=(statement_timestamp() at time zone 'Africa/Johannesburg')::date;
  first_day date:=today-89;
  first_at timestamptz:=(today-89)::timestamp at time zone 'Africa/Johannesburg';
  popular_day date:=today-27;
  popular_at timestamptz:=(today-27)::timestamp at time zone 'Africa/Johannesburg';
  accounts jsonb; identity jsonb; posts jsonb; views jsonb; likes jsonb; sales jsonb;
begin
  -- Admins only, whichever role holds the capability later.
  if not exists(select 1 from private.staff_roles r
      where r.user_id=actor and r.role='admin' and r.revoked_at is null) then
    raise exception 'admin role required' using errcode='42501'; end if;

  -- Open accounts (closed and erased ones are not in it), and the ID stage of
  -- each: every account is in exactly one, the first that fits.
  with people as (
    select u.id,u.created_at,u.email_confirmed_at from auth.users u
      where u.is_anonymous is false and u.deleted_at is null
        and not exists(select 1 from private.account_closures c where c.user_id=u.id)
  ), cases as (
    select distinct on (c.subject_id) c.subject_id,c.id,c.version,c.status,c.created_at
      from private.evidence_cases c where c.kind='kyc'
      order by c.subject_id,c.created_at desc,c.id
  ), checks as (
    select distinct on (k.owner_id) k.owner_id,k.status,k.expires_at
      from private.identity_checks k where k.status<>'unavailable'
      order by k.owner_id,k.created_at desc,k.id desc
  ), staged as (
    select p.created_at,p.email_confirmed_at,case
      when exists(select 1 from private.accepted_identity_facts f where f.owner_id=p.id and f.revoked_at is null) then 'verified'
      when c.status='open' and exists(select 1 from private.verification_current_submissions v
        join private.verification_identity_submissions s on s.id=v.submission_id and s.case_version=c.version
        where v.case_id=c.id) then 'with_staff'
      when k.status='started' and k.expires_at>statement_timestamp() then 'in_progress'
      when k.status='declined' or exists(select 1 from private.verification_return_requests r
        where r.case_id=c.id and r.case_version=c.version) then 'declined'
      when k.owner_id is null and c.status='open' and c.created_at>statement_timestamp()-interval '24 hours' then 'in_progress'
      when k.owner_id is not null or c.id is not null then 'stopped'
      else 'not_started' end as stage
    from people p left join cases c on c.subject_id=p.id left join checks k on k.owner_id=p.id
  ), daily as (
    select (s.created_at at time zone 'Africa/Johannesburg')::date as day,count(*) as n
      from staged s where s.created_at>=first_at group by 1
  )
  select jsonb_build_object('total',count(*),
      'unconfirmed',count(*) filter(where s.email_confirmed_at is null),
      'since',(min(s.created_at) at time zone 'Africa/Johannesburg')::date,
      'daily',(select jsonb_agg(coalesce(d.n,0) order by g.i) from generate_series(0,89) g(i)
        left join daily d on d.day=first_day+g.i)),
    jsonb_build_object('not_started',count(*) filter(where s.stage='not_started'),
      'in_progress',count(*) filter(where s.stage='in_progress'),
      'stopped',count(*) filter(where s.stage='stopped'),
      'with_staff',count(*) filter(where s.stage='with_staff'),
      'declined',count(*) filter(where s.stage='declined'),
      'verified',count(*) filter(where s.stage='verified'))
    into accounts,identity from staged s;

  -- Posts anyone can see now, and the most viewed and most liked of them over
  -- the last 28 days. Titles are the public ones.
  with live as materialized (
    select d.post_id,d.kind,d.area,d.title from private.post_search_documents d
      join private.public_eligible_posts e on e.id=d.post_id
      where d.is_visible and (d.visible_until is null or d.visible_until>statement_timestamp())
  ), viewed as (
    select l.*,x.n from live l join (select v.post_id,sum(v.views)::bigint as n from private.post_view_days v
      where v.day>=popular_day group by v.post_id) x on x.post_id=l.post_id
      order by x.n desc,l.post_id limit 5
  ), liked as (
    select l.*,x.n from live l join (select k.post_id,count(*) as n from private.post_likes k
      where not k.waiting and k.counts_from>=popular_at group by k.post_id) x on x.post_id=l.post_id
      order by x.n desc,l.post_id limit 5
  )
  select jsonb_build_object(
    'market',(select count(*) from live l where l.area='market'),
    'business',(select count(*) from live l where l.area='business'),
    'tourism_events',(select count(*) from live l where l.area='tourism_events'),
    'most_viewed',coalesce((select jsonb_agg(jsonb_build_object('id',v.post_id,'area',v.area,'title',v.title,'count',v.n)
      order by v.n desc,v.post_id) from viewed v),'[]'::jsonb),
    'most_liked',coalesce((select jsonb_agg(jsonb_build_object('id',k.post_id,'area',k.area,'title',k.title,'count',k.n)
      order by k.n desc,k.post_id) from liked k),'[]'::jsonb)) into posts;

  -- Counted views, per South African day as they were recorded.
  with daily as (select v.day,sum(v.views)::bigint as n from private.post_view_days v
      where v.day>=first_day group by v.day)
  select jsonb_build_object('total',(select coalesce(sum(t.views),0)::bigint from private.post_engagement_totals t),
    'since',(select min(v.day) from private.post_view_days v),
    'daily',(select jsonb_agg(coalesce(d.n,0) order by g.i) from generate_series(0,89) g(i)
      left join daily d on d.day=first_day+g.i)) into views;

  -- Likes that are still in place, on the day they were given: one taken back
  -- leaves no record.
  with daily as (select (k.counts_from at time zone 'Africa/Johannesburg')::date as day,count(*) as n
      from private.post_likes k where not k.waiting and k.counts_from>=first_at group by 1)
  select jsonb_build_object('total',(select coalesce(sum(t.likes),0)::bigint from private.post_engagement_totals t),
    'since',(select (min(k.counts_from) at time zone 'Africa/Johannesburg')::date from private.post_likes k where not k.waiting),
    'daily',(select jsonb_agg(coalesce(d.n,0) order by g.i) from generate_series(0,89) g(i)
      left join daily d on d.day=first_day+g.i)) into likes;

  -- Sales as the payments page counts them (internal.get_staff_sales_summary):
  -- net of refunds, on the day each payment was paid.
  with paid as (select (p.completed_at at time zone 'Africa/Johannesburg')::date as day,internal.payment_net_cents(p) as net
      from private.payments p where p.status in('complete','refunded','chargeback') and p.completed_at is not null
  ), daily as (select x.day,sum(x.net)::bigint as n from paid x where x.day>=first_day group by x.day)
  select jsonb_build_object('total_cents',coalesce(sum(x.net),0)::bigint,'payments',count(*),'since',min(x.day),
    'daily_cents',(select jsonb_agg(coalesce(d.n,0) order by g.i) from generate_series(0,89) g(i)
      left join daily d on d.day=first_day+g.i)) into sales from paid x;

  return jsonb_build_object('version',1,'generated_at',statement_timestamp(),'first_day',first_day,'today',today,
    'accounts',accounts,'identity',identity,'posts',posts,'views',views,'likes',likes,'sales',sales);
end;
$function$;
alter function internal.get_staff_growth_overview() owner to postgres;
revoke all on function internal.get_staff_growth_overview() from public;
grant execute on function internal.get_staff_growth_overview() to authenticated;
