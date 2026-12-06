-- Sessions end; second sign-in step (launch checklist item 53).
--
-- 1. Sessions end after a limit. internal.retention_operations, run by the
--    5-minute retention job (api.run_retention, service only), ends every
--    session signed in more than 90 days ago or unused for more than 30 days
--    (no refresh: the latest of its sign-in, update and refresh times), at most
--    p_limit per run, and deletes their refresh tokens with them (hosted Auth
--    only; its foreign key would also remove them). Its result gains the count
--    'auth_sessions'. A deleted session can no longer refresh, and every member
--    and staff check already refuses it ("live session required").
-- 2. A second sign-in step for members. The new internal.member_second_step
--    holds the rule once:
--    - an account with a verified authenticator app (TOTP) passes only with a
--      session raised to aal2 (the token and the session row), otherwise
--      'second sign-in step required' (42501, second_step_required);
--    - an account without one passes, unless it is an organisation
--      administrator or holds a live business sticker (an approved, not
--      withdrawn, unexpired private.frontend_business_checks row, any kind),
--      which is refused 'second sign-in step setup required' (42501,
--      second_step_setup_required).
--    The four member checks call it after their own checks:
--    internal.price_draft_actor (so get_my_account_context and
--    internal.organisation_actor too), internal.consent_actor,
--    internal.account_closing_actor and internal.frontend_self_review_actor.
--    internal.staff_actor is unchanged (it already requires aal2 and an
--    authenticator code within 12 hours).
--
-- One new internal function (no grant to any API role) and five replaced
-- bodies; signatures, owners and grants unchanged. No API command, argument,
-- table or trigger is added or removed. ORDER: website-first (the live website
-- would show the new refusals as an error page instead of the two-step page;
-- the website that understands them does nothing until they appear).
-- It refuses with 55000 unless the five functions have their reviewed bodies
-- (before this update, or this update's).
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare want jsonb:='{
  "internal.price_draft_actor()":["1d70271a4447ba5d1377f3f64a6cf029"],
  "internal.consent_actor()":["099a58b1b468c01729de1ee233a6de84"],
  "internal.account_closing_actor()":["f693dcfec7976a87e42941286d8b2305"],
  "internal.frontend_self_review_actor()":["f305c7035ee75b3e151416b243f7f81b"],
  "internal.retention_operations(integer)":["a76b7c5b983c43c687d0abf47965f6f6"]
}'; f text; body text; applied boolean:=to_regprocedure('internal.member_second_step(uuid,jsonb)') is not null;
begin
  for f in select jsonb_object_keys(want) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(f);
    if body is null or not (applied or want->f ? body) then
      raise exception 'member second step precondition: % is not the reviewed body (%)',f,coalesce(body,'absent')
        using errcode='55000';
    end if;
  end loop;
end$$;

CREATE OR REPLACE FUNCTION internal.member_second_step(p_actor uuid, p_claims jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if exists(select 1 from auth.mfa_factors f where f.user_id=p_actor and f.factor_type='totp' and f.status='verified') then
    -- Supabase's pattern: a verified factor means aal2, in the token and in
    -- the live session row (so a token cannot claim a step its session lacks).
    if p_claims->>'aal' is distinct from 'aal2' or not exists(select 1 from auth.sessions s
        where s.id::text=p_claims->>'session_id' and s.user_id=p_actor and s.aal='aal2') then
      raise exception 'second sign-in step required' using errcode='42501', detail='second_step_required';
    end if;
    return;
  end if;
  if exists(select 1 from private.organisation_admins a where a.account_id=p_actor)
    or exists(select 1 from private.frontend_business_checks c where c.owner_id=p_actor and c.status='approved'
      and c.revoked_at is null and c.expires_at>clock_timestamp()) then
    raise exception 'second sign-in step setup required' using errcode='42501', detail='second_step_setup_required';
  end if;
end;
$function$;
alter function internal.member_second_step(uuid, jsonb) owner to postgres;
revoke all on function internal.member_second_step(uuid, jsonb) from public;

CREATE OR REPLACE FUNCTION internal.price_draft_actor()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=auth.uid(); claims jsonb:=auth.jwt();
begin
  if actor is null or claims->>'role' is distinct from 'authenticated'
    or coalesce((claims->>'is_anonymous')::boolean,false)
    or not exists(select 1 from private.current_account_access u where u.id=actor) then
    raise exception 'active authenticated member required' using errcode='42501';
  end if;
  if not exists(select 1 from auth.sessions s where s.id::text=claims->>'session_id'
    and s.user_id=actor and (s.not_after is null or s.not_after>clock_timestamp())) then
    raise exception 'live session required' using errcode='42501';
  end if;
  perform internal.member_second_step(actor,claims);
  return actor;
end;
$function$;
alter function internal.price_draft_actor() owner to postgres;
revoke all on function internal.price_draft_actor() from public;
grant execute on function internal.price_draft_actor() to authenticated;

CREATE OR REPLACE FUNCTION internal.consent_actor()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=auth.uid(); claims jsonb:=auth.jwt();
begin
  if actor is null or claims->>'role' is distinct from 'authenticated'
    or coalesce((claims->>'is_anonymous')::boolean,false)
    or not exists(select 1 from auth.users u where u.id=actor and u.is_anonymous is false
      and u.deleted_at is null and u.email_confirmed_at is not null) then
    raise exception 'signed-in member required' using errcode='42501';
  end if;
  if not exists(select 1 from auth.sessions s where s.id::text=claims->>'session_id'
    and s.user_id=actor and (s.not_after is null or s.not_after>clock_timestamp())) then
    raise exception 'live session required' using errcode='42501';
  end if;
  perform internal.member_second_step(actor,claims);
  return actor;
end;
$function$;
alter function internal.consent_actor() owner to postgres;
revoke all on function internal.consent_actor() from public;

CREATE OR REPLACE FUNCTION internal.account_closing_actor()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := auth.uid(); claims jsonb := auth.jwt(); signed_in_at bigint;
begin
  if actor is null or claims->>'role' is distinct from 'authenticated'
    or coalesce((claims->>'is_anonymous')::boolean, false)
    or not exists (select 1 from auth.users u join auth.sessions s on s.user_id = u.id
      where u.id = actor and u.is_anonymous is false and u.deleted_at is null and u.email_confirmed_at is not null
        and s.id::text = claims->>'session_id' and (s.not_after is null or s.not_after > clock_timestamp())) then
    raise exception 'live confirmed member session required' using errcode = '42501';
  end if;
  perform internal.member_second_step(actor, claims);
  select max((a->>'timestamp')::bigint) into signed_in_at
  from jsonb_array_elements(case when jsonb_typeof(claims->'amr') = 'array' then claims->'amr' else '[]'::jsonb end) a
  -- Only a sign-in by the member counts: a password or Google (oauth), as
  -- foundationLatestSignIn in the website; never a stamp in the future.
  where jsonb_typeof(a) = 'object' and a->>'method' in ('password', 'oauth')
    and jsonb_typeof(a->'timestamp') = 'number' and a->>'timestamp' ~ '^[0-9]{1,12}$'
    and (a->>'timestamp')::bigint <= extract(epoch from clock_timestamp())::bigint + 30;
  if signed_in_at is null or signed_in_at < extract(epoch from clock_timestamp() - interval '15 minutes') then
    raise exception 'sign in again to close the account' using errcode = '42501', detail = 'recent_sign_in_required';
  end if;
  if exists (select 1 from private.staff_roles r where r.user_id = actor and r.revoked_at is null) then
    raise exception 'a staff account is closed only after its roles end' using errcode = '42501',
      detail = 'staff_account';
  end if;
  return actor;
end;
$function$;
alter function internal.account_closing_actor() owner to postgres;
revoke all on function internal.account_closing_actor() from public;

CREATE OR REPLACE FUNCTION internal.frontend_self_review_actor()
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=auth.uid();claims jsonb:=auth.jwt();
begin
  if actor is null or claims->>'role' is distinct from 'authenticated' or coalesce((claims->>'is_anonymous')::boolean,false)
    or not exists(select 1 from auth.users u join auth.sessions s on s.user_id=u.id
      where u.id=actor and u.is_anonymous is false and u.email_confirmed_at is not null and u.deleted_at is null
        and (u.banned_until is null or u.banned_until<=clock_timestamp())
        and s.id::text=claims->>'session_id' and (s.not_after is null or s.not_after>clock_timestamp()))
    or exists(select 1 from private.account_closures c where c.user_id=actor)
    then raise exception 'live confirmed member session required' using errcode='42501';end if;
  perform internal.member_second_step(actor,claims);
  return actor;
end$function$;
alter function internal.frontend_self_review_actor() owner to postgres;
revoke all on function internal.frontend_self_review_actor() from public;

CREATE OR REPLACE FUNCTION internal.retention_operations(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare auth_audit integer; outbox integer; drafts integer; invites integer; applications integer;
  notes integer; events integer; tickets integer; owner_invites integer; flag_events integer; mode_events integer;
  ended uuid[];
begin
  delete from auth.audit_log_entries where id in(select a.id from auth.audit_log_entries a
    where a.created_at<statement_timestamp()-interval '30 days' order by a.created_at limit p_limit);
  get diagnostics auth_audit=row_count;
  -- Sessions end 90 days after sign-in, or after 30 days unused (no refresh).
  -- GoTrue stores refreshed_at without a time zone, in UTC.
  with gone as(delete from auth.sessions s where s.id in(select x.id from auth.sessions x
      where x.created_at<statement_timestamp()-interval '90 days'
        or greatest(x.created_at,x.updated_at,x.refreshed_at at time zone 'UTC')<statement_timestamp()-interval '30 days'
      order by x.created_at limit p_limit)
    returning s.id)
  select coalesce(array_agg(gone.id),'{}') into ended from gone;
  if cardinality(ended)>0 and pg_catalog.to_regclass('auth.refresh_tokens') is not null then
    execute 'delete from auth.refresh_tokens where session_id = any($1)' using ended;
  end if;
  delete from private.outbox_events where id in(select o.id from private.outbox_events o
    where o.processed_at<statement_timestamp()-interval '30 days' order by o.processed_at limit p_limit for update skip locked);
  get diagnostics outbox=row_count;
  delete from private.listing_price_drafts where owner_id in(select d.owner_id from private.listing_price_drafts d
    where d.expires_at<=statement_timestamp() order by d.expires_at limit p_limit for update skip locked);
  get diagnostics drafts=row_count;
  delete from private.organisation_invites where id in(select i.id from private.organisation_invites i
    where coalesce(i.accepted_at,i.revoked_at,i.expires_at)<statement_timestamp()-interval '30 days'
    order by i.created_at limit p_limit for update skip locked);
  get diagnostics invites=row_count;
  delete from private.organisation_applications where id in(select a.id from private.organisation_applications a
    where a.status in('approved','declined','withdrawn')
      and coalesce(a.decision_at,a.updated_at)<statement_timestamp()-interval '2 years'
    order by a.updated_at limit p_limit for update skip locked);
  get diagnostics applications=row_count;
  delete from private.organisation_notes where id in(select n.id from private.organisation_notes n
    where n.created_at<statement_timestamp()-interval '2 years' order by n.created_at limit p_limit);
  get diagnostics notes=row_count;
  delete from private.organisation_events where id in(select e.id from private.organisation_events e
    where e.created_at<statement_timestamp()-interval '2 years' order by e.created_at limit p_limit);
  get diagnostics events=row_count;
  -- Contact-form messages: 12 months after they were resolved (their last
  -- 'resolved' status, or when they arrived if none). Open ones stay in the
  -- staff inbox until resolved.
  delete from private.support_tickets where id in(select t.id from private.support_tickets t
    where t.status='resolved'
      and coalesce((select max(e.created_at) from private.support_ticket_events e
        where e.ticket_id=t.id and e.status='resolved'),t.created_at)<statement_timestamp()-interval '12 months'
    order by t.created_at limit p_limit for update skip locked);
  get diagnostics tickets=row_count;
  -- Owner administrator invitations: 12 months after they were revoked. A
  -- claimed one is the owner's approval of that administrator, so it stays
  -- until 12 months after the claimant's account was erased.
  delete from private.owner_admin_invitations where email in(select i.email from private.owner_admin_invitations i
    where i.revoked_at<statement_timestamp()-interval '12 months'
      or exists(select 1 from private.account_erasures e where e.user_id=i.claimed_by
        and e.erased_at<statement_timestamp()-interval '12 months')
    order by i.created_at limit p_limit for update skip locked);
  get diagnostics owner_invites=row_count;
  -- Change logs of the runtime switches and the sign-up mode: 5 years.
  delete from private.frontend_feature_flag_events where id in(select e.id from private.frontend_feature_flag_events e
    where e.created_at<statement_timestamp()-interval '5 years' order by e.created_at limit p_limit);
  get diagnostics flag_events=row_count;
  delete from private.signup_mode_events where id in(select e.id from private.signup_mode_events e
    where e.changed_at<statement_timestamp()-interval '5 years' order by e.changed_at limit p_limit);
  get diagnostics mode_events=row_count;
  return jsonb_build_object('auth_audit_log',auth_audit,'auth_sessions',cardinality(ended),
    'outbox_events',outbox,'listing_price_drafts',drafts,
    'organisation_invites',invites,'organisation_applications',applications,'organisation_notes',notes,
    'organisation_events',events,'support_tickets',tickets,'owner_admin_invitations',owner_invites,
    'feature_flag_events',flag_events,'signup_mode_events',mode_events);
end;
$function$;
alter function internal.retention_operations(integer) owner to postgres;
revoke all on function internal.retention_operations(integer) from public;

commit;
