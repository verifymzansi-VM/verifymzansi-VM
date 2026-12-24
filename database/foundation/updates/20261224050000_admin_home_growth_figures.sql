-- Figures for the admin Home (24 December 2026).
--
-- New: api.get_staff_growth_overview() (internal function of the same name).
-- For admins only: it asks for payments:view and the admin role, so the
-- database refuses moderators and governors. Totals: open accounts and the ID
-- stage of each, posts anyone can see now, views, likes and sales; for 90 days
-- the accounts, views, likes and sales of each South African day, with the
-- first day a record exists; and the five most viewed and most liked public
-- posts of the last 28 days (public title and area). No name, email, phone
-- number, account id or ID data. It only reads.
--
-- internal.restored_staff_queues (full body): business checks and posts to
-- review are counted as their own pages list them for the viewer.
-- internal.staff_dashboard_overview (full body): its counts are the queues'
-- own, read once, and escalations leave out report proposals that lapsed, as
-- their page does. Same fields as before; checks unchanged. Neither is marked
-- stable any more, because the staff check they call is not.
--
-- private.post_view_days_day_idx: the 90-day read finds its days without
-- reading every day ever recorded.
--
-- Expand only: one new command, two replaced bodies and one index; no table,
-- argument, result field or existing grant changes.
-- ORDER: apply first, then merge. The live website works with it unchanged.
-- Writes to post_view_days wait while the index is built (reads do not).
-- It refuses with 55000 unless every function has its reviewed body (or this
-- update's).
-- Read-only preflight: ../preflight/20261224050000_admin_home_growth_figures.check.sql.
-- Rollback: ../rollback/20261224050000_admin_home_growth_figures.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text; named constant regclass:=to_regclass('private.post_view_days_day_idx');
begin
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.restored_staff_queues()'));
  if body is null or body not in('eeabf5112eaca63d3f0285dbb1e54ac8','2d0edb2b40fe377b4d845586f8d5ca65') then
    raise exception 'admin home growth figures precondition: internal.restored_staff_queues() is not a reviewed body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.staff_dashboard_overview()'));
  if body is null or body not in('dc6c8b614ec04dd08a3bfb0006fb4c38','e024d4e74f0eb9d43aa5bfdde179b4e7') then
    raise exception 'admin home growth figures precondition: internal.staff_dashboard_overview() is not a reviewed body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.get_staff_growth_overview()'));
  if body is not null and body<>'c60ba5dd23223262644a6d25772f4881' then
    raise exception 'admin home growth figures precondition: internal.get_staff_growth_overview() has another body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('api.get_staff_growth_overview()'));
  if body is not null and body<>'e5abbd0c1bbb4bd6f5d2609ed79da23b' then
    raise exception 'admin home growth figures precondition: api.get_staff_growth_overview() has another body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  if named is not null and pg_catalog.pg_get_indexdef(named) is distinct from
    'CREATE INDEX post_view_days_day_idx ON private.post_view_days USING btree (day)' then
    raise exception 'admin home growth figures precondition: post_view_days_day_idx has another definition' using errcode='55000'; end if;
end$$;

CREATE OR REPLACE FUNCTION internal.restored_staff_queues()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view'); reports jsonb; kyc jsonb; content jsonb; business jsonb;
  unverified boolean:=internal.current_verified_identity(actor) is null;
  single_admin boolean:=internal.single_administrator(actor);
begin
  select jsonb_build_object('open',count(*),'oldest_at',min(r.created_at),
    'breached',count(*) filter(where r.created_at<statement_timestamp()-case when r.severity='high' then interval '4 hours' else interval '24 hours' end),
    'claimed',(select count(*) from private.queue_claims q join private.reports r2 on r2.id=q.report_id
      where r2.status='open' and q.claim_expires_at>statement_timestamp())) into reports
    from private.reports r where r.status='open';
  -- ID checks: only cases the queue lists (internal.get_frontend_staff_verification_queue):
  -- open, a current submission at the case's version, an active account.
  select jsonb_build_object('pending',count(*),'oldest_at',min(s.created_at),
    'high_risk',count(*) filter(where s.risk_score>50),
    'claimed',count(*) filter(where e.claim_expires_at>statement_timestamp())) into kyc
    from private.evidence_cases e
      join private.verification_current_submissions v on v.case_id=e.id
      join private.verification_identity_submissions s on s.id=v.submission_id and s.case_version=e.version
      where e.kind='kyc' and e.status='open' and e.subject_id<>actor
        and exists(select 1 from private.profiles p where p.account_id=e.subject_id)
        and exists(select 1 from private.current_account_access u where u.id=e.subject_id);
  -- Posts: only those the viewer's own list counts (internal.get_frontend_staff_moderation_queue):
  -- none without an accepted ID review of their own, and not their own posts
  -- outside single-administrator mode.
  select jsonb_build_object('pending',count(*),'oldest_at',min(p.submitted_at),
    'claimed',count(*) filter(where exists(select 1 from private.queue_claims q
      where q.post_id=p.id and q.claim_expires_at>statement_timestamp()))) into content
    from private.posts p where p.status='pending_moderation'
      and not (unverified or (p.owner_id=actor and not single_admin));
  -- Business checks: only those the page lists as waiting for staff
  -- (internal.get_frontend_business_review_queue): sent in, not waiting for
  -- the owner, and not the viewer's own.
  select jsonb_build_object('pending',count(*),'oldest_at',min(x.created_at),
    'breached',count(*) filter(where x.created_at<statement_timestamp()-interval '24 hours'),
    'claimed',count(*) filter(where e.claim_expires_at>statement_timestamp())) into business
    from private.frontend_business_checks x
      join private.posts p on p.id=x.business_id
      join private.evidence_cases e on e.id=x.id
      where x.status='pending' and x.owner_id<>actor
        and (x.kind='seen' or exists(select 1 from private.frontend_cipc_reviews d
          where d.check_id=x.id and d.submitted_at is not null));
  return jsonb_build_object('restored_queues',jsonb_build_object(
    'reports',reports,'kyc',kyc,'content',content,'business_kyc',business,'support',null));
end;
$function$;
alter function internal.restored_staff_queues() owner to postgres;
revoke all on function internal.restored_staff_queues() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.staff_dashboard_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view'); staff_role text; claims jsonb; queues jsonb;
begin
  select r.role into strict staff_role from private.staff_roles r
    where r.user_id=actor and r.revoked_at is null;
  select coalesce(jsonb_agg(jsonb_build_object(
    'subject_id',c.subject_id,'kind',c.kind,'expires_at',c.expires_at)
    order by c.expires_at,c.subject_id),'[]'::jsonb) into claims
  from (
    select coalesce(q.post_id,q.report_id) as subject_id,
      case when q.post_id is not null then 'content' else 'report' end as kind,
      q.claim_expires_at as expires_at
    from private.queue_claims q where q.claimed_by=actor and q.claim_expires_at>statement_timestamp()
    union all
    select e.id,'identity',e.claim_expires_at from private.evidence_cases e
      where e.claimed_by=actor and e.claim_expires_at>statement_timestamp()
    order by expires_at,subject_id limit 40
  ) c;
  -- The queues' own figures; the counts below are the same ones, read once.
  queues:=internal.restored_staff_queues();
  return queues || jsonb_build_object(
    'version',1,'role',staff_role,'generated_at',statement_timestamp(),
    'counts',jsonb_build_object(
      'reports',queues#>'{restored_queues,reports,open}',
      'content',queues#>'{restored_queues,content,pending}',
      'kyc',queues#>'{restored_queues,kyc,pending}',
      'business_kyc',queues#>'{restored_queues,business_kyc,pending}',
      -- The escalations page's own rule (internal.staff_decision_page): a
      -- report proposal that lapsed is not waiting any more.
      'decisions',(select count(*) from private.decisions d where d.status='proposed'
        and (d.scope_kind='native' or internal.current_report_proposal(d.id))),
      -- The caller's own proposals still waiting for a second staff member.
      'escalations_open',(select count(*) from private.decisions d where d.status='proposed' and d.proposed_by=actor
        and (d.scope_kind='native' or internal.current_report_proposal(d.id))),
      -- Report proposals that lapse within 24 hours.
      'decisions_expiring_24h',(select count(*) from private.decisions d
        join private.frontend_report_proposals rp on rp.decision_id=d.id
        where d.status='proposed' and rp.expires_at>statement_timestamp()
          and rp.expires_at<=statement_timestamp()+interval '24 hours')),
    'claims',claims,
    'platform',case when staff_role='admin' then jsonb_build_object(
      'jobs_waiting',(select count(*) from private.outbox_events o where o.processed_at is null),
      'cost_alarms',(select count(*) from private.cost_alarms a where a.acknowledged_at is null),
      'active_staff',(select count(*) from private.staff_roles r where r.revoked_at is null),
      'staff_by_role',jsonb_build_object(
        'moderator',(select count(*) from private.staff_roles r where r.revoked_at is null and r.role='moderator'),
        'governor',(select count(*) from private.staff_roles r where r.revoked_at is null and r.role='governor'),
        'admin',(select count(*) from private.staff_roles r where r.revoked_at is null and r.role='admin'))) else null end
  );
end;
$function$;
alter function internal.staff_dashboard_overview() owner to postgres;
revoke all on function internal.staff_dashboard_overview() from public, anon, authenticated, service_role;
grant execute on function internal.staff_dashboard_overview() to authenticated;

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
revoke all on function internal.get_staff_growth_overview() from public, anon, authenticated, service_role;
grant execute on function internal.get_staff_growth_overview() to authenticated;

CREATE OR REPLACE FUNCTION api.get_staff_growth_overview()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.get_staff_growth_overview();
$function$;
alter function api.get_staff_growth_overview() owner to postgres;
revoke all on function api.get_staff_growth_overview() from public, anon, authenticated, service_role;
grant execute on function api.get_staff_growth_overview() to authenticated;

create index if not exists post_view_days_day_idx on private.post_view_days (day);

commit;
