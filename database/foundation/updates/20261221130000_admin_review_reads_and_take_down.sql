-- What the admin screens could not show or do (owner request, 21 December 2026).
--
-- internal.cost_usage (full body): also counts today's post views, new likes
-- and SMS codes, from the counters their daily limits already use. The admin
-- home showed "Could not load" for these three.
-- api.get_frontend_staff_seller_facts: for the posts the reviewer has claimed,
-- the account's age, ID check, live posts, rejections, reports and active
-- restrictions, and the poster's social sharing answer for the post.
-- api.get_frontend_staff_live_posts: the live posts of one area, 25 a page,
-- searched by title, seller's public name or exact post number.
-- api.take_down_frontend_post: hides one live post without a report first.
-- Same capability (content:hide), hold, notice, appeal and independent restore
-- as hiding a reported post; never the staff member's own post.
-- private.frontend_staff_nonpayment_audit_events: also lists those take-downs.
--
-- private.cost_allowances: the three Supabase limits read as the Pro plan the
-- project is on (they still showed the Free plan). A limit someone has changed
-- since is left as it is.
--
-- Claiming one item needs nothing here: api.claim_queue_item already exists.
--
-- Expand only: one replaced function body (signature, owner and grants
-- unchanged), three new commands, one more branch in an internal view, and
-- three reference rows; no table changes.
-- ORDER: apply first, then merge. The live website reads the new cost figures
-- as it is; the new website needs the new commands.
-- It refuses with 55000 unless cost_usage has its reviewed body (or this
-- update's).
-- Read-only preflight: ../preflight/20261221130000_admin_review_reads_and_take_down.check.sql.
-- Rollback: ../rollback/20261221130000_admin_review_reads_and_take_down.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.cost_usage()');
  if body is null or not body=any(array['724791e37c6dc91b5e0704f27377f77f','8dc32f6700c1608c1e8bde27a7e37bd2']) then
    raise exception 'admin review reads and take down precondition: internal.cost_usage() is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.cost_usage()
 RETURNS TABLE(metric text, used numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select 'object_storage_bytes',
    (select coalesce(sum(greatest(coalesce(m.size_bytes, 0), m.declared_bytes)), 0)
       from private.media_objects m where m.state <> 'deleted')
    -- three resized display copies per photo, about 0.5 MB together
    + (select count(*) * 524288 from private.media_objects m where m.state = 'ready' and m.kind = 'image')
    + (select coalesce(sum(a.size_bytes), 0) from private.evidence_artifacts a where a.state <> 'deleted')
  union all
  select 'object_writes_month',
    (select count(*) * 4 from private.media_objects m where m.kind = 'image'
       and m.created_at >= date_trunc('month', statement_timestamp() at time zone 'UTC') at time zone 'UTC')
    + (select count(*) from private.media_objects m where m.kind = 'video'
       and m.created_at >= date_trunc('month', statement_timestamp() at time zone 'UTC') at time zone 'UTC')
    + (select count(*) from private.evidence_artifacts a
       where a.created_at >= date_trunc('month', statement_timestamp() at time zone 'UTC') at time zone 'UTC')
  union all
  select 'database_bytes', pg_catalog.pg_database_size(pg_catalog.current_database())::numeric
  union all
  select 'monthly_active_users', (select count(*) from auth.users u
    where u.last_sign_in_at > statement_timestamp() - interval '30 days')::numeric
  union all
  select 'notifications_month', (select count(*) from private.outbox_events o
    where o.created_at >= date_trunc('month', statement_timestamp() at time zone 'UTC') at time zone 'UTC')::numeric
  union all
  select 'payments_month', (select count(*) from private.payments p where p.completed_at >= date_trunc('month', statement_timestamp() at time zone 'UTC') at time zone 'UTC')::numeric
  union all
  -- Daily counters (South African day): the ones the safety limits use. A day
  -- without a row counted nothing.
  select 'post_views_counted', coalesce((select s.views from private.post_view_salts s
    where s.day = (statement_timestamp() at time zone 'Africa/Johannesburg')::date), 0)::numeric
  union all
  select 'post_likes_new', coalesce((select s.likes from private.post_view_salts s
    where s.day = (statement_timestamp() at time zone 'Africa/Johannesburg')::date), 0)::numeric
  union all
  select 'sms_codes_day', coalesce((select d.sent from private.sms_code_days d
    where d.day = (statement_timestamp() at time zone 'Africa/Johannesburg')::date), 0)::numeric;
$function$;
alter function internal.cost_usage() owner to postgres;
revoke all on function internal.cost_usage() from public,anon,authenticated,service_role;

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
revoke all on function internal.get_frontend_staff_seller_facts(uuid[]) from public,anon,authenticated,service_role;
grant execute on function internal.get_frontend_staff_seller_facts(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION api.get_frontend_staff_seller_facts(p_posts uuid[])
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$select internal.get_frontend_staff_seller_facts(p_posts)$function$;
alter function api.get_frontend_staff_seller_facts(uuid[]) owner to postgres;
revoke all on function api.get_frontend_staff_seller_facts(uuid[]) from public,anon,authenticated,service_role;
grant execute on function api.get_frontend_staff_seller_facts(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_frontend_staff_live_posts(p_area text, p_query text DEFAULT NULL::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('queue:view'); query text := lower(btrim(coalesce(p_query, '')));
  page_size constant integer := 25; answer jsonb;
begin
  if p_area is null or p_area not in ('market', 'business', 'tourism_events')
    or p_page is null or p_page not between 1 and 10000 or length(query) > 100 then
    raise exception 'bounded live post search required' using errcode='22023'; end if;
  with found as materialized (
    select p.id, p.published_at from private.posts p
      left join private.profiles s on s.account_id = p.owner_id
      where p.status = 'live' and p.edit_of is null and p.area = p_area
        and exists(select 1 from private.public_eligible_posts e where e.id = p.id)
        -- Only what the public page shows is searched: the title, the seller's
        -- short public name, or the exact post number.
        and (query = '' or position(query in lower(p.title)) > 0 or p.id::text = query
          or position(query in lower(coalesce(internal.profile_public_name(s.display_name), ''))) > 0)
  ), page as (
    select f.id from found f order by f.published_at desc, f.id desc
      limit page_size offset (p_page - 1) * page_size
  )
  select jsonb_build_object('total', (select count(*) from found), 'page', p_page, 'page_size', page_size,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'area', p.area,
        'category', p.category_key, 'title', p.title, 'owner_name', internal.profile_public_name(s.display_name),
        'mine', p.owner_id = actor, 'published_at', p.published_at, 'revision', p.revision,
        'open_reports', (select count(*) from private.reports r where r.post_id = p.id and r.status = 'open'))
        order by p.published_at desc, p.id desc)
      from page g join private.posts p on p.id = g.id
      left join private.profiles s on s.account_id = p.owner_id), '[]'::jsonb))
    into answer;
  perform internal.staff_actor('queue:view');
  return answer;
end;
$function$;
alter function internal.get_frontend_staff_live_posts(text,text,integer) owner to postgres;
revoke all on function internal.get_frontend_staff_live_posts(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function internal.get_frontend_staff_live_posts(text,text,integer) to authenticated;

CREATE OR REPLACE FUNCTION api.get_frontend_staff_live_posts(p_area text, p_query text DEFAULT NULL::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$select internal.get_frontend_staff_live_posts(p_area,p_query,p_page)$function$;
alter function api.get_frontend_staff_live_posts(text,text,integer) owner to postgres;
revoke all on function api.get_frontend_staff_live_posts(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function api.get_frontend_staff_live_posts(text,text,integer) to authenticated;

CREATE OR REPLACE FUNCTION internal.take_down_frontend_post(p_post uuid, p_expected_revision integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('content:hide'); subject uuid; post private.posts;
  take_down_reason text; hold uuid := gen_random_uuid(); prior uuid;
begin
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'represented post revision required' using errcode='22023'; end if;
  take_down_reason := internal.validate_attribute_value('{"type":"string","minLength":10,"maxLength":500}'::jsonb, to_jsonb(p_reason)) #>> '{}';
  if take_down_reason is null or take_down_reason ~ U&'[\0001-\0008\000B-\000C\000E-\001F\007F\202A-\202E\2066-\2069\FEFF]' then
    raise exception 'valid take-down reason required' using errcode='22023'; end if;
  select p.owner_id into subject from private.posts p where p.id = p_post and p.edit_of is null;
  if not found then raise exception 'post unavailable' using errcode='PT409'; end if;
  perform internal.lock_verification_subject(subject);
  select * into post from private.posts p where p.id = p_post for update;
  actor := internal.staff_actor('content:hide'); -- authority after any lock wait
  if post.id is null or post.owner_id is distinct from subject then
    raise exception 'post unavailable' using errcode='PT409'; end if;
  -- As with a reported post: never the staff member's own post, nor one they
  -- reported themselves (another reviewer decides that report).
  if actor = subject or exists(select 1 from private.reports r where r.post_id = p_post and r.status = 'open'
      and actor in (r.reporter_id, r.duplicate_created_by)) then
    raise exception 'independent reviewer required' using errcode='42501', detail='independent_reviewer_required'; end if;
  -- The same request sent twice answers with the hold it made.
  select h.id into prior from private.frontend_content_holds h where h.post_id = p_post and h.actor_id = actor
    and h.released_at is null and h.reason = take_down_reason and post.revision = p_expected_revision + 1 limit 1;
  if found then return jsonb_build_object('post_id', p_post, 'hold_id', prior, 'status', 'taken_down', 'reused', true); end if;
  if post.status <> 'live' or post.revision <> p_expected_revision or post.revision >= 2147483647 then
    raise exception 'post changed since it was shown' using errcode='PT409'; end if;
  insert into private.frontend_post_hold_state as s (post_id, prior_status, prior_reason, hidden_revision)
    values (post.id, post.status, post.status_reason, post.revision + 1)
    on conflict (post_id) do update set content_changed = s.content_changed or s.hidden_revision <> post.revision,
      hidden_revision = excluded.hidden_revision;
  update private.posts set status = 'paused', status_reason = 'staff_hidden', revision = revision + 1 where id = post.id;
  update private.post_search_documents set is_visible = false where post_id = post.id;
  -- The hold tells the member, lets them appeal, and keeps the media.
  insert into private.frontend_content_holds (id, post_id, account_id, actor_id, reporter_id, reason, applied_at)
    values (hold, post.id, subject, actor, null, take_down_reason, clock_timestamp());
  perform internal.staff_actor('content:hide');
  return jsonb_build_object('post_id', p_post, 'hold_id', hold, 'status', 'taken_down');
end;
$function$;
alter function internal.take_down_frontend_post(uuid,integer,text) owner to postgres;
revoke all on function internal.take_down_frontend_post(uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function internal.take_down_frontend_post(uuid,integer,text) to authenticated;

CREATE OR REPLACE FUNCTION api.take_down_frontend_post(p_post uuid, p_expected_revision integer, p_reason text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$select internal.take_down_frontend_post(p_post,p_expected_revision,p_reason)$function$;
alter function api.take_down_frontend_post(uuid,integer,text) owner to postgres;
revoke all on function api.take_down_frontend_post(uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function api.take_down_frontend_post(uuid,integer,text) to authenticated;

create or replace view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as
 SELECT 'moderation:'::text || m.id::text AS id,
    m.decided_at AS occurred_at,
    m.staff_id AS actor_id,
    m.post_id AS target_id,
    'post'::text AS target_type,
        CASE
            WHEN m.self_approved THEN 'post:self_approved'::text
            ELSE 'post:'::text || m.decision
        END AS action,
    m.reason
   FROM private.moderation_log m
UNION ALL
 SELECT 'evidence_access:'::text || e.id::text AS id,
    e.accessed_at AS occurred_at,
    e.staff_id AS actor_id,
    e.case_id AS target_id,
    'case'::text AS target_type,
    'evidence:read'::text AS action,
    e.purpose AS reason
   FROM private.evidence_access_log e
UNION ALL
 SELECT 'decision_proposed:'::text || d.id::text AS id,
    d.proposed_at AS occurred_at,
    d.proposed_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:proposed'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
UNION ALL
 SELECT 'decision_approved:'::text || d.id::text AS id,
    d.approved_at AS occurred_at,
    d.approved_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:approved'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
  WHERE d.approved_at IS NOT NULL
UNION ALL
 SELECT 'decision_withdrawn:'::text || d.id::text AS id,
    d.withdrawn_at AS occurred_at,
    d.withdrawn_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:withdrawn'::text AS action,
    d.withdrawal_reason AS reason
   FROM private.decisions d
  WHERE d.withdrawn_at IS NOT NULL
UNION ALL
 SELECT 'organisation:'::text || o.id::text AS id,
    o.created_at AS occurred_at,
    o.actor_id,
    o.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:'::text || o.action AS action,
    o.reason
   FROM private.organisation_events o
UNION ALL
 SELECT 'partner:'::text || p.id::text AS id,
    p.created_at AS occurred_at,
    p.actor_id,
    p.partner_id AS target_id,
    'partner'::text AS target_type,
    'partner:'::text || p.action AS action,
    p.reason
   FROM private.partner_events p
UNION ALL
 SELECT 'queue:'::text || q.id::text AS id,
    q.created_at AS occurred_at,
    q.actor_id,
    COALESCE(q.post_id, q.report_id) AS target_id,
        CASE
            WHEN q.post_id IS NULL THEN 'report'::text
            ELSE 'post'::text
        END AS target_type,
    'queue:'::text || q.event AS action,
    q.reason
   FROM private.queue_claim_events q
UNION ALL
 SELECT 'staff_granted:'::text || r.id::text AS id,
    r.granted_at AS occurred_at,
    r.granted_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:granted'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
UNION ALL
 SELECT 'staff_revoked:'::text || r.id::text AS id,
    r.revoked_at AS occurred_at,
    r.revoked_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:revoked'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
  WHERE r.revoked_at IS NOT NULL
UNION ALL
 SELECT 'governance_note:'::text || g.id::text AS id,
    g.created_at AS occurred_at,
    g.actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'governance:'::text || g.action AS action,
    g.reason
   FROM private.frontend_governance_events g
     JOIN private.decisions d ON d.id = g.decision_id
UNION ALL
 SELECT 'feature_flag:'::text || f.id::text AS id,
    f.created_at AS occurred_at,
    f.actor_id,
    f.flag_id AS target_id,
    'feature_flag'::text AS target_type,
    'feature_flag:updated'::text AS action,
    f.reason
   FROM private.frontend_feature_flag_events f
UNION ALL
 SELECT 'evidence_claim:'::text || h.id::text AS id,
    h.created_at AS occurred_at,
    h.actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'queue:'::text || h.event AS action,
    h.reason
   FROM private.frontend_evidence_claim_events h
UNION ALL
 SELECT 'report_action:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.actor_id,
    r.report_id AS target_id,
    'report'::text AS target_type,
    ('report:'::text || r.action) ||
        CASE r.status
            WHEN 'proposed'::text THEN '_proposed'::text
            WHEN 'emergency_applied'::text THEN '_emergency'::text
            ELSE ''::text
        END AS action,
    r.reason
   FROM private.frontend_report_action_receipts r
UNION ALL
 SELECT 'appeal_submit:'::text || a.id AS id,
    a.created_at AS occurred_at,
    a.appellant_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:submitted'::text AS action,
    NULL::text AS reason
   FROM private.frontend_appeals a
UNION ALL
 SELECT 'appeal_review:'::text || a.id AS id,
    a.resolved_at AS occurred_at,
    a.reviewer_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:'::text || a.status AS action,
    a.reviewer_rationale AS reason
   FROM private.frontend_appeals a
  WHERE a.resolved_at IS NOT NULL
UNION ALL
 SELECT 'restriction_lift:'::text || x.id AS id,
    x.lifted_at AS occurred_at,
    x.lifted_by AS actor_id,
    x.account_id AS target_id,
    'account'::text AS target_type,
    'restriction:lifted'::text AS action,
    x.lift_reason AS reason
   FROM private.frontend_account_restrictions x
  WHERE x.lifted_at IS NOT NULL
UNION ALL
 SELECT 'privacy_request:'::text || e.id AS id,
    e.occurred_at,
    e.actor_id,
    e.request_id AS target_id,
    'case'::text AS target_type,
    'privacy:'::text || e.action AS action,
    NULL::text AS reason
   FROM private.privacy_request_events e
UNION ALL
 SELECT 'staff_role_proposal:'::text || x.id AS id,
    x.created_at AS occurred_at,
    x.proposer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:proposed'::text AS action,
    x.reason
   FROM private.frontend_staff_role_changes x
  WHERE NOT x.direct_removal
UNION ALL
 SELECT 'staff_role_outcome:'::text || x.id AS id,
    x.decided_at AS occurred_at,
    x.reviewer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:'::text || x.status AS action,
    COALESCE(x.note, x.reason) AS reason
   FROM private.frontend_staff_role_changes x
  WHERE x.status <> 'proposed'::text
UNION ALL
 SELECT 'account_lookup:'::text || l.id::text AS id,
    l.looked_up_at AS occurred_at,
    l.staff_id AS actor_id,
    l.account_id AS target_id,
    'account'::text AS target_type,
    'account:looked_up'::text AS action,
        CASE
            WHEN l.account_id IS NULL THEN 'No account found'::text
            ELSE NULL::text
        END AS reason
   FROM private.staff_account_lookups l
UNION ALL
 SELECT 'post_take_down:'::text || h.id::text AS id,
    h.applied_at AS occurred_at,
    h.actor_id,
    h.post_id AS target_id,
    'post'::text AS target_type,
    'post:taken_down'::text AS action,
    h.reason
   FROM private.frontend_content_holds h
  WHERE NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts r
          WHERE r.id = h.id));
alter view private.frontend_staff_nonpayment_audit_events owner to postgres;
revoke all on private.frontend_staff_nonpayment_audit_events from public,anon,authenticated,service_role;

-- Shown on the admin home's cost card; they change no limit on members.
update private.cost_allowances set free_quantity=8589934592,
    overage_note='Pro plan includes 8 GB of disk per project; more is billed per GB (check current Supabase pricing)'
  where metric='database_bytes' and free_quantity=524288000;
update private.cost_allowances set free_quantity=100000,
    overage_note='Pro plan includes 100,000 monthly active users; more are billed per user (check current Supabase pricing)'
  where metric='monthly_active_users' and free_quantity=50000;
update private.cost_allowances set free_quantity=268435456000,
    overage_note='Pro plan includes 250 GB per month; more is billed per GB. Read from the Supabase usage page'
  where metric='database_egress_month' and free_quantity=5368709120;

commit;
