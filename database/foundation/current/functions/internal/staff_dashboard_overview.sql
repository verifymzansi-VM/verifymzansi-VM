-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
revoke all on function internal.staff_dashboard_overview() from public;
grant execute on function internal.staff_dashboard_overview() to authenticated;
