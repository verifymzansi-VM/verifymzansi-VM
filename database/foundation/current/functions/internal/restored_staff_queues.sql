-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
revoke all on function internal.restored_staff_queues() from public;
