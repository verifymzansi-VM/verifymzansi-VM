-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_frontend_staff_seller_facts(p_posts uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('queue:view'); items jsonb;
begin
  if p_posts is null or cardinality(p_posts) > 25 then
    raise exception 'up to 25 posts' using errcode='22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'post_id', p.id,
      'joined_at', u.created_at,
      'id_check', case when internal.frontend_business_identity_reviewed(u.id) then 'accepted'
        when exists (select 1 from private.evidence_cases c where c.subject_id = u.id and c.kind = 'kyc'
          and c.status = 'open' and (
            exists(select from private.identity_checks k where k.case_id = c.id and k.status = 'started'
              and k.expires_at > statement_timestamp())
            or exists(select from private.verification_current_submissions v where v.case_id = c.id
              and internal.identity_submission_waiting(v.submission_id)))) then 'pending' else 'none' end,
      'live_posts', (select count(*) from private.posts x where x.owner_id = u.id and x.status = 'live'),
      -- Rejections of the posts the account still has (posts and edits).
      'rejections', (select count(*) from private.posts x join private.moderation_log m on m.post_id = x.id
        where x.owner_id = u.id and m.decision = 'reject'),
      'open_reports', (select count(*) from private.reports r
        where r.subject_account_id = u.id and r.status = 'open'),
      'upheld_reports', (select count(*) from private.reports r
        where r.subject_account_id = u.id and r.status = 'resolved'),
      'restrictions', (select count(*) from private.frontend_account_restrictions x where x.account_id = u.id
        and x.lifted_at is null and x.starts_at <= statement_timestamp()
        and (x.ends_at is null or x.ends_at > statement_timestamp())),
      -- The poster's latest answer for the original post; null when not asked.
      'social_share', (select e.granted from private.post_social_share_events e
        where e.post_id = coalesce(p.edit_of, p.id) order by e.recorded_at desc, e.id desc limit 1))
    order by p.id), '[]'::jsonb)
  into items
  from private.posts p
  join auth.users u on u.id = p.owner_id
  where p.id = any(p_posts) and p.status = 'pending_moderation'
    and exists(select 1 from private.queue_claims q where q.post_id = p.id and q.claimed_by = actor
      and q.claim_expires_at > clock_timestamp());
  perform internal.staff_actor('queue:view');
  return jsonb_build_object('items', items);
end;
$function$;
alter function internal.get_frontend_staff_seller_facts(uuid[]) owner to postgres;
revoke all on function internal.get_frontend_staff_seller_facts(uuid[]) from public;
grant execute on function internal.get_frontend_staff_seller_facts(uuid[]) to authenticated;
