-- Reviewed rollback for updates/20261224050000_admin_home_growth_figures.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the two earlier
-- bodies and drops the new command and its index. No record changes. The
-- website keeps working: the figures it no longer finds read "Not available".
-- It refuses (55000) unless every function has the update's body.
begin;
set local lock_timeout='5s';

do $$
declare body text; named constant regclass:=to_regclass('private.post_view_days_day_idx');
begin
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.restored_staff_queues()'));
  if body is null or body not in('2d0edb2b40fe377b4d845586f8d5ca65') then
    raise exception 'admin home growth figures rollback precondition: internal.restored_staff_queues() is not the update''s body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.staff_dashboard_overview()'));
  if body is null or body not in('e024d4e74f0eb9d43aa5bfdde179b4e7') then
    raise exception 'admin home growth figures rollback precondition: internal.staff_dashboard_overview() is not the update''s body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.get_staff_growth_overview()'));
  if body is distinct from 'c60ba5dd23223262644a6d25772f4881' then
    raise exception 'admin home growth figures rollback precondition: internal.get_staff_growth_overview() has another body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('api.get_staff_growth_overview()'));
  if body is distinct from 'e5abbd0c1bbb4bd6f5d2609ed79da23b' then
    raise exception 'admin home growth figures rollback precondition: api.get_staff_growth_overview() has another body (%)',coalesce(body,'absent') using errcode='55000'; end if;
  if named is not null and pg_catalog.pg_get_indexdef(named) is distinct from
    'CREATE INDEX post_view_days_day_idx ON private.post_view_days USING btree (day)' then
    raise exception 'admin home growth figures rollback precondition: post_view_days_day_idx has another definition' using errcode='55000'; end if;
end$$;

CREATE OR REPLACE FUNCTION internal.restored_staff_queues()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view'); reports jsonb; kyc jsonb; content jsonb; business jsonb;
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
  select jsonb_build_object('pending',count(*),'oldest_at',min(p.submitted_at),
    'claimed',(select count(*) from private.queue_claims q join private.posts p2 on p2.id=q.post_id
      where p2.status='pending_moderation' and q.claim_expires_at>statement_timestamp())) into content
    from private.posts p where p.status='pending_moderation';
  select jsonb_build_object('pending',count(*),'oldest_at',min(e.created_at),
    'breached',count(*) filter(where e.created_at<statement_timestamp()-interval '24 hours'),
    'claimed',count(*) filter(where e.claim_expires_at>statement_timestamp())) into business
    from private.evidence_cases e where e.kind='business' and e.status='open';
  return jsonb_build_object('restored_queues',jsonb_build_object(
    'reports',reports,'kyc',kyc,'content',content,'business_kyc',business,'support',null));
end;
$function$;
alter function internal.restored_staff_queues() owner to postgres;
revoke all on function internal.restored_staff_queues() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.staff_dashboard_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view'); staff_role text; claims jsonb;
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
  -- Selected frontend queue presentation, from canonical private records.
  return internal.restored_staff_queues() || jsonb_build_object(
    'version',1,'role',staff_role,'generated_at',statement_timestamp(),
    'counts',jsonb_build_object(
      'reports',(select count(*) from private.reports r where r.status='open'),
      'content',(select count(*) from private.posts p where p.status='pending_moderation'),
      -- The ID check queue's own rule (internal.get_frontend_staff_verification_queue):
      -- open, a current submission at the case's version, an active account.
      'kyc',(select count(*) from private.evidence_cases e
      join private.verification_current_submissions v on v.case_id=e.id
      join private.verification_identity_submissions s on s.id=v.submission_id and s.case_version=e.version
      where e.kind='kyc' and e.status='open' and e.subject_id<>actor
        and exists(select 1 from private.profiles p where p.account_id=e.subject_id)
        and exists(select 1 from private.current_account_access u where u.id=e.subject_id)),
      'business_kyc',(select count(*) from private.evidence_cases e where e.status='open' and e.kind='business'),
      'decisions',(select count(*) from private.decisions d where d.status='proposed'),
      -- The caller's own proposals still waiting for a second staff member.
      'escalations_open',(select count(*) from private.decisions d where d.status='proposed' and d.proposed_by=actor),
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

drop function api.get_staff_growth_overview();
drop function internal.get_staff_growth_overview();
drop index if exists private.post_view_days_day_idx;

commit;
