-- The poster's choice: may VerifyMzansi share a post on its official social
-- media accounts? (social media plan, WP5 and bug fix BF2). Expand only: no
-- command, argument or table is removed or renamed.
--
-- 1. private.post_social_share_events, append-only: one row per answer, for
--    the original post (an edit copy's answer is its original's), with the
--    wording version the poster saw, the posting terms version, where the
--    answer was given (create_form, copy_form or dashboard, always set by the
--    database) and when. The latest row is the current answer; no row means
--    not answered, which counts as no. post_id has no foreign key, so the
--    record outlives the post; account_id cascades with the Auth user, and
--    internal.guard_consent_record keeps rows unchanged otherwise.
-- 2. internal.social_share_terms_versions(): the posting terms versions that
--    offer sharing (posting-v8, published by the next update). A later
--    version that keeps the "Sharing your post on our social media" section
--    replaces this function (and the website's SOCIAL_SHARE_TERMS_VERSIONS)
--    in the update that publishes it, or earlier; otherwise Yes is refused
--    once it is current.
-- 3. internal.consume_frontend_post_command records the answer a create form
--    sends (social_share: granted, wording_version), with the terms version
--    the form accepted. Refused (22023): a malformed answer
--    (social_share_invalid), an answer on an edit (social_share_not_on_edit)
--    and an answer with terms that do not offer sharing
--    (social_share_unavailable, checked after the terms are accepted). Its
--    result is unchanged.
-- 4. api.list_my_post_social_share_choices(): the caller's current answer per
--    original post, whether the current terms offer sharing (available) and
--    whether the caller accepted the current terms (terms_accepted).
-- 5. api.set_my_post_social_share_choice(post, granted, wording_version): the
--    dashboard's change and a copy's first answer. The database sets the
--    source: copy_form for a copied post's first answer, otherwise dashboard.
--    Only the caller's own original post (42501). Yes needs the current terms
--    to offer sharing (PT409 social_share_unavailable), the caller's
--    acceptance of them (PT409 social_share_terms_required) and an active
--    account (42501); at most 200 dashboard Yes answers in 24 hours (PT429
--    social_share_limit). No is never refused or capped. An unchanged answer
--    records nothing.
-- 6. api.list_shareable_posts(limit 1 to 500), staff with the new social:share
--    capability (admins only, the 12-hour authenticator rule): live, publicly
--    shown original posts whose answer is Yes, excluding restricted or banned
--    accounts and posts with an open report; and withdrawn_recently, the posts
--    changed from Yes to No in the last 30 days. Post id, kind, area, title,
--    public path, when the Yes was given and when it was withdrawn; never the
--    owner or their contact details.
-- 7. Retention (internal.retention_social_share, in internal.run_retention)
--    deletes the choices of accounts closed more than 30 days ago, except
--    under a legal hold; account erasure deletes them too.
-- 8. The privacy export adds social_share_choices (each post's latest answer),
--    social_share_history (the 2,000 most recent answers) with
--    social_share_history_summary, and intro_trial_requests (the free first
--    post requests, which it missed): 51 datasets. The
--    website accepts 42 or more, so no website step is needed first.
--
-- It does not publish posting terms and does not change which version is
-- current. Until a version that offers sharing is current, the website shows
-- nothing new and Yes is refused.
--
-- ORDER: apply-first (it adds API commands and fields no live reader parses).
-- Apply it before the website release that uses it is merged.
-- It refuses with 55000 unless every replaced function has its reviewed body,
-- or the update is already fully in place.
-- Read-only preflight: ../preflight/20261205214500_post_social_share_choice.check.sql.
-- Rollback: ../rollback/20261205214500_post_social_share_choice.down.sql.
begin;
set local lock_timeout='5s';

do $$
declare body record; reviewed integer:=0; applied integer:=0;
begin
  for body in select * from (values
      ('internal.consume_frontend_post_command(uuid)', 'ac18d7da42fe46c377abfbca8c2936c5', 'b661c504e9fb72d5a7394c68a7676e57'),
      ('internal.erase_closed_account(uuid,text)', '4ea5aedb2d558311a078dde54f93d402', '691c89da634c47d97de82ecd18bed619'),
      ('internal.frontend_privacy_export_data(uuid)', '4da498a9fcd5112b164f1f1b2f0f59a0', '62832fe512f55752bcf3528f0ca06f88'),
      ('internal.run_retention(integer)', '55c133c8f2f031c62aac57eca13fb3b5', 'dec83be8e04e5283c9c73c50afd88d2a')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'social share precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 4) then
    raise exception 'social share precondition: % of 4 functions are in place', applied using errcode='55000';
  end if;
end$$;

-- ------------------------------------------------------------------ table

create table if not exists private.post_social_share_events (
  id uuid default gen_random_uuid() not null,
  post_id uuid not null,
  account_id uuid not null,
  granted boolean not null,
  wording_version text not null,
  terms_version text not null,
  source text not null,
  recorded_at timestamp with time zone default clock_timestamp() not null,
  constraint post_social_share_events_pkey primary key (id),
  constraint post_social_share_events_account_id_fkey foreign key (account_id) references auth.users(id) on delete cascade,
  constraint post_social_share_events_source_check check (source in ('create_form', 'copy_form', 'dashboard')),
  constraint post_social_share_events_wording_version_check check (wording_version ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  constraint post_social_share_events_terms_version_check check (terms_version ~ '^[a-z0-9][a-z0-9-]{0,63}$')
);
alter table private.post_social_share_events owner to postgres;
alter table private.post_social_share_events enable row level security;
revoke all on private.post_social_share_events from public;
create index if not exists post_social_share_events_account_idx on private.post_social_share_events (account_id);
create index if not exists post_social_share_events_post_idx on private.post_social_share_events (post_id, recorded_at desc);
drop trigger if exists post_social_share_events_immutable on private.post_social_share_events;
create trigger post_social_share_events_immutable before delete or update on private.post_social_share_events
  for each row execute function internal.guard_consent_record();
drop trigger if exists post_social_share_events_no_truncate on private.post_social_share_events;
create trigger post_social_share_events_no_truncate before truncate on private.post_social_share_events
  for each statement execute function internal.append_only_guard();
comment on table private.post_social_share_events is 'Social media sharing choices (20261205214500_post_social_share_choice.sql): every answer a poster gave for an original post, with the wording and posting terms versions and where it was given. Append-only; the latest row is the current answer; deleted 30 days after the account closes (retention) and by erasure.';

-- --------------------------------------------------------------- capability

insert into private.staff_capabilities(role, capability, requires_recent_mfa)
  values ('admin', 'social:share', false)
  on conflict (role, capability) do nothing;

-- ---------------------------------------------------------- new functions

create or replace function internal.social_share_terms_versions()
 returns text[]
 language sql
 stable
 set search_path to 'pg_catalog'
as $function$
  select array['posting-v8']::text[];
$function$;
alter function internal.social_share_terms_versions() owner to postgres;
revoke all on function internal.social_share_terms_versions() from public;

create or replace function internal.list_my_post_social_share_choices()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.consent_actor(); terms_version text; terms_hash text; items jsonb;
begin
  select c.version, v.document_hash into terms_version, terms_hash
    from private.posting_terms_current c join private.posting_terms_versions v on v.version=c.version
    where c.singleton;
  select coalesce(jsonb_agg(jsonb_build_object('post_id', l.post_id, 'granted', l.granted,
      'recorded_at', l.recorded_at) order by l.post_id), '[]'::jsonb)
    into items
    from (select distinct on (e.post_id) e.post_id, e.granted, e.recorded_at
      from private.post_social_share_events e join private.posts p on p.id = e.post_id
      where e.account_id = actor and p.owner_id = actor and p.edit_of is null
      order by e.post_id, e.recorded_at desc, e.id desc) l;
  return jsonb_build_object(
    'available', coalesce(terms_version = any(internal.social_share_terms_versions()), false),
    'terms_accepted', exists(select 1 from private.posting_terms_acceptances a
      where a.owner_id = actor and a.version = terms_version and a.document_hash = terms_hash),
    'items', items);
end;
$function$;
alter function internal.list_my_post_social_share_choices() owner to postgres;
revoke all on function internal.list_my_post_social_share_choices() from public;
grant execute on function internal.list_my_post_social_share_choices() to authenticated;

create or replace function internal.set_my_post_social_share_choice(p_post uuid, p_granted boolean, p_wording_version text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.consent_actor(); prior private.post_social_share_events; terms_version text;
  terms_hash text; answer_source text; recent integer; saved private.post_social_share_events;
begin
  if p_post is null or p_granted is null or p_wording_version is null
    or p_wording_version !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
    raise exception 'invalid social media sharing answer' using errcode='22023', detail='social_share_invalid';
  end if;
  -- One change at a time per account, then the caller check again after the wait.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('social-share:'||actor::text, 1709));
  perform internal.consent_actor();
  if not exists(select 1 from private.posts p where p.id = p_post and p.owner_id = actor and p.edit_of is null) then
    raise exception 'own original post required' using errcode='42501';
  end if;
  -- The current terms cannot change until this answer is recorded.
  select c.version, v.document_hash into terms_version, terms_hash
    from private.posting_terms_current c join private.posting_terms_versions v on v.version = c.version
    where c.singleton for share of c;
  if p_granted then
    if terms_version is null or not (terms_version = any(internal.social_share_terms_versions())) then
      raise exception 'social media sharing is not offered with the current posting terms'
        using errcode='PT409', detail='social_share_unavailable';
    end if;
    if not exists(select 1 from private.posting_terms_acceptances a
        where a.owner_id = actor and a.version = terms_version and a.document_hash = terms_hash) then
      raise exception 'accept the current posting terms first' using errcode='PT409', detail='social_share_terms_required';
    end if;
    -- Saying yes needs an active account; saying no never does.
    perform internal.price_draft_actor();
  end if;
  select * into prior from private.post_social_share_events e
    where e.post_id = p_post and e.account_id = actor order by e.recorded_at desc, e.id desc limit 1;
  if found and prior.granted = p_granted and prior.wording_version = p_wording_version
      and (not p_granted or prior.terms_version = terms_version) then
    return jsonb_build_object('post_id', prior.post_id, 'granted', prior.granted, 'recorded_at', prior.recorded_at);
  end if;
  answer_source := case when prior.id is null and exists(select 1 from private.post_copies c where c.post_id = p_post)
    then 'copy_form' else 'dashboard' end;
  if p_granted and answer_source = 'dashboard' then
    select count(*) into recent from private.post_social_share_events e
      where e.account_id = actor and e.granted and e.source = 'dashboard'
        and e.recorded_at > statement_timestamp() - interval '24 hours';
    if recent >= 200 then
      raise exception 'too many changes today; try again tomorrow' using errcode='PT429', detail='social_share_limit';
    end if;
  end if;
  insert into private.post_social_share_events(post_id, account_id, granted, wording_version, terms_version, source)
    values (p_post, actor, p_granted, p_wording_version, terms_version, answer_source)
    returning * into saved;
  return jsonb_build_object('post_id', saved.post_id, 'granted', saved.granted, 'recorded_at', saved.recorded_at);
end;
$function$;
alter function internal.set_my_post_social_share_choice(uuid,boolean,text) owner to postgres;
revoke all on function internal.set_my_post_social_share_choice(uuid,boolean,text) from public;
grant execute on function internal.set_my_post_social_share_choice(uuid,boolean,text) to authenticated;

create or replace function internal.list_shareable_posts(p_limit integer)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare shareable jsonb; withdrawn jsonb;
begin
  perform internal.staff_actor('social:share');
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'limit 1 to 500' using errcode='22023';
  end if;
  with latest as (
    select distinct on (e.post_id) e.post_id, e.granted, e.recorded_at
      from private.post_social_share_events e
      order by e.post_id, e.recorded_at desc, e.id desc)
  select coalesce(jsonb_agg(jsonb_build_object('post_id', x.id, 'kind', x.kind, 'area', x.area, 'title', x.title,
      'public_path', case when x.kind = 'listing' then '/listing/' when x.area = 'business' then '/mzansi-business/'
        else '/tourism-events/' end || x.id::text,
      'shared_since', x.recorded_at) order by x.recorded_at desc, x.id), '[]'::jsonb)
    into shareable
    from (select p.id, p.kind, p.area, p.title, l.recorded_at
      from latest l join private.posts p on p.id = l.post_id
      where l.granted and p.edit_of is null and p.status = 'live'
        and exists(select 1 from private.public_eligible_posts v where v.id = p.id)
        and not exists(select 1 from private.reports r where r.post_id = p.id and r.status = 'open')
      order by l.recorded_at desc, p.id limit p_limit) x;
  with latest as (
    select distinct on (e.post_id) e.post_id, e.granted, e.recorded_at
      from private.post_social_share_events e
      order by e.post_id, e.recorded_at desc, e.id desc)
  select coalesce(jsonb_agg(jsonb_build_object('post_id', w.post_id, 'kind', w.kind, 'area', w.area, 'title', w.title,
      'public_path', case when w.kind is null then null when w.kind = 'listing' then '/listing/'
        when w.area = 'business' then '/mzansi-business/' else '/tourism-events/' end || w.post_id::text,
      'shared_since', w.shared_since, 'withdrawn_at', w.withdrawn_at) order by w.withdrawn_at desc, w.post_id), '[]'::jsonb)
    into withdrawn
    from (select l.post_id, p.kind, p.area, p.title, l.recorded_at as withdrawn_at,
        (select max(y.recorded_at) from private.post_social_share_events y
          where y.post_id = l.post_id and y.granted and y.recorded_at < l.recorded_at) as shared_since
      from latest l left join private.posts p on p.id = l.post_id
      where not l.granted and l.recorded_at > statement_timestamp() - interval '30 days'
        and exists(select 1 from private.post_social_share_events y
          where y.post_id = l.post_id and y.granted and y.recorded_at < l.recorded_at)
      order by l.recorded_at desc, l.post_id limit p_limit) w;
  perform internal.staff_actor('social:share');
  return jsonb_build_object('shareable', shareable, 'withdrawn_recently', withdrawn);
end;
$function$;
alter function internal.list_shareable_posts(integer) owner to postgres;
revoke all on function internal.list_shareable_posts(integer) from public;
grant execute on function internal.list_shareable_posts(integer) to authenticated;

create or replace function internal.retention_social_share(p_limit integer)
 returns integer
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare n integer;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023'; end if;
  delete from private.post_social_share_events e where e.id in (
    select s.id from private.post_social_share_events s join private.account_erasures x on x.user_id = s.account_id
    where x.closed_at <= statement_timestamp() - interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id = s.account_id and h.released_at is null)
    order by s.recorded_at, s.id limit p_limit);
  get diagnostics n = row_count;
  return n;
end;
$function$;
alter function internal.retention_social_share(integer) owner to postgres;
revoke all on function internal.retention_social_share(integer) from public;

-- ------------------------------------------------------------ api commands

create or replace function api.list_my_post_social_share_choices()
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.list_my_post_social_share_choices();
$function$;
alter function api.list_my_post_social_share_choices() owner to postgres;
revoke all on function api.list_my_post_social_share_choices() from public;
grant execute on function api.list_my_post_social_share_choices() to authenticated;

create or replace function api.set_my_post_social_share_choice(p_post uuid, p_granted boolean, p_wording_version text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.set_my_post_social_share_choice(p_post, p_granted, p_wording_version);
$function$;
alter function api.set_my_post_social_share_choice(uuid,boolean,text) owner to postgres;
revoke all on function api.set_my_post_social_share_choice(uuid,boolean,text) from public;
grant execute on function api.set_my_post_social_share_choice(uuid,boolean,text) to authenticated;

create or replace function api.list_shareable_posts(p_limit integer)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.list_shareable_posts(p_limit);
$function$;
alter function api.list_shareable_posts(integer) owner to postgres;
revoke all on function api.list_shareable_posts(integer) from public;
grant execute on function api.list_shareable_posts(integer) to authenticated;

-- ------------------------------------------------- replaced functions

-- Records the poster's answer to "Share this post on our social media?" when
-- a new post is submitted from a create form; refuses an answer on an edit and
-- one sent with posting terms that do not offer sharing (checked after the
-- terms are accepted, so stale terms are reported first).
CREATE OR REPLACE FUNCTION internal.consume_frontend_post_command(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); command private.frontend_post_commands; share jsonb;
  terms_version text; answer jsonb;
begin
  -- The same lock order as internal.apply_frontend_post_command: the member,
  -- then their command.
  perform internal.lock_verification_subject(actor);
  select * into command from private.frontend_post_commands c
    where c.owner_id=actor and c.request_id=p_request for update;
  if found and command.result is null and command.payload ? 'social_share' then
    share:=command.payload->'social_share';
    if command.payload->>'target_id' is not null then
      raise exception 'social media sharing is chosen in the dashboard for a saved post'
        using errcode='22023', detail='social_share_not_on_edit';
    end if;
    if jsonb_typeof(share) is distinct from 'object'
      or (select count(*) from jsonb_object_keys(share))<>2
      or jsonb_typeof(share->'granted') is distinct from 'boolean'
      or coalesce(share->>'wording_version','') !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
      raise exception 'invalid social media sharing answer' using errcode='22023', detail='social_share_invalid';
    end if;
    terms_version:=command.payload->'terms'->>'version';
  end if;
  -- Accepts the posting terms the form showed (refusing terms that are no
  -- longer current) and creates the post.
  answer:=internal.apply_frontend_post_command(p_request,true);
  if share is not null then
    if terms_version is null or not (terms_version = any(internal.social_share_terms_versions())) then
      raise exception 'social media sharing is not offered with these posting terms'
        using errcode='22023', detail='social_share_unavailable';
    end if;
    insert into private.post_social_share_events(post_id,account_id,granted,wording_version,terms_version,source)
      values((answer->>'original_id')::uuid,actor,(share->>'granted')::boolean,share->>'wording_version',
        terms_version,'create_form');
  end if;
  return answer;
end$function$;
alter function internal.consume_frontend_post_command(uuid) owner to postgres;
revoke all on function internal.consume_frontend_post_command(uuid) from public;
grant execute on function internal.consume_frontend_post_command(uuid) to authenticated;

-- Adds social media sharing choices of closed accounts to the retention run.
CREATE OR REPLACE FUNCTION internal.run_retention(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023'; end if;
  perform pg_catalog.set_config('vm.retention','on',true);
  perform internal.purge_frontend_post_commands(p_limit);perform internal.purge_frontend_post_actions(p_limit); result:=jsonb_build_object(
    'accounts',internal.run_account_erasures(least(p_limit,20)),
    'privacy_requests',internal.retention_privacy_requests(p_limit),
    'inbox',internal.purge_expired_inbox(p_limit),
    'identity_bans',internal.purge_expired_identity_bans(p_limit),
    'trial_identities',internal.purge_expired_trial_identities(p_limit),
    'verification',internal.retention_verification(p_limit),
    'staff_records',internal.retention_staff_records(p_limit),
    'commerce',internal.retention_commerce(p_limit),
    'operations',internal.retention_operations(p_limit),
    'member_invitations',internal.purge_member_invitations(p_limit),
    'capture_handoffs',internal.purge_capture_handoffs(p_limit),
    'copy_drafts',internal.purge_copy_drafts(p_limit),
    'social_share',internal.retention_social_share(p_limit));
  perform pg_catalog.set_config('vm.retention','off',true);
  return result;
end;
$function$;
alter function internal.run_retention(integer) owner to postgres;
revoke all on function internal.run_retention(integer) from public;
grant execute on function internal.run_retention(integer) to service_role;

-- Erasure also deletes the member's social media sharing choices.
CREATE OR REPLACE FUNCTION internal.erase_closed_account(p_user uuid, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare er private.account_erasures; reason text; earlier_retention text; counts jsonb := '{}'::jsonb; n integer;
begin
  if p_user is null or p_by is null or p_by not in ('staff', 'sweep') then
    raise exception 'account and erasing party required' using errcode = '22023';
  end if;
  perform internal.lock_evidence_subject(p_user);
  select * into er from private.account_erasures e where e.user_id = p_user for update;
  if not found then raise exception 'account is not closed' using errcode = 'PT404', detail = 'account_not_closed'; end if;
  if er.erased_at is not null or er.erase_after > statement_timestamp() then
    return internal.account_erasure_state(p_user);
  end if;
  reason := internal.account_erasure_hold(p_user);
  if reason is not null then
    update private.account_erasures set blocked_at = statement_timestamp(), blocked_reason = reason
      where user_id = p_user;
    return internal.account_erasure_state(p_user);
  end if;
  earlier_retention := coalesce(pg_catalog.current_setting('vm.retention', true), '');
  perform pg_catalog.set_config('vm.retention', 'on', true);
  perform pg_catalog.set_config('vm.erasure', p_user::text, true);

  select count(*) into n from private.enquiries q where q.owner_id = p_user or q.sender_account_id = p_user;
  counts := counts || jsonb_build_object('enquiries', n);
  -- Enquiries the account sent, with the other owner's notice and email.
  with gone as (
    delete from private.enquiries q where q.sender_account_id = p_user returning q.id
  ), notices as (
    delete from private.notifications x using gone where x.kind = 'enquiry_received' and x.subject_id = gone.id
  )
  delete from private.outbox_events o using gone where o.kind = 'enquiry_received' and o.subject_id = gone.id;
  -- Sponsored places first: deleting a place returns its grant.
  delete from private.organisation_sponsorships s where s.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('sponsored_places', n);
  -- Posts, with their edit copies, contacts, media links, search documents,
  -- received enquiries and everything else that belongs to a post.
  delete from private.posts p where p.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('posts', n);
  delete from private.event_submissions e where e.owner_id = p_user;
  delete from private.enquiries q where q.owner_id = p_user;
  delete from private.notifications x where x.account_id = p_user;
  delete from private.outbox_events o where o.owner_id = p_user;
  delete from private.profiles x where x.account_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('profile', n);
  -- Likes made signed in (20261119172135_post_views_and_likes.sql).
  delete from private.post_likes l where l.account_id = p_user;
  delete from private.frontend_form_drafts d where d.owner_id = p_user;
  delete from private.listing_price_drafts d where d.owner_id = p_user;
  delete from private.intro_trial_requests t where t.owner_id = p_user;
  delete from private.frontend_business_checks b where b.owner_id = p_user;
  delete from private.organisation_admins a where a.account_id = p_user;
  delete from private.organisation_applications a where a.applicant_id = p_user;
  -- 20261203200027: the member's organisation links (their sponsored places
  -- go with them) and institution registrations. A registration's letter
  -- case closes; the letter file and the case follow the verification
  -- retention.
  delete from private.organisation_affiliations f where f.account_id = p_user;
  update private.evidence_cases c set status = 'closed', claimed_by = null, claim_expires_at = null,
      claim_nonce = null, version = least(c.version::bigint+1,2147483647)::integer
    where c.subject_id = p_user and c.kind = 'registration' and c.status = 'open';
  delete from private.organisation_registrations r where r.applicant_id = p_user;
  delete from private.entitlement_members m where m.member_id = p_user or m.added_by = p_user
    or m.entitlement_id in (select e.id from private.entitlements e where e.owner_id = p_user);
  delete from private.frontend_post_commands c where c.owner_id = p_user;
  delete from private.frontend_post_action_receipts r where r.owner_id = p_user;
  delete from private.account_acquisitions a where a.account_id = p_user;
  delete from private.communication_choice_events c where c.account_id = p_user;
  -- 20261205214500: the member's social media sharing choices.
  delete from private.post_social_share_events s where s.account_id = p_user;
  delete from private.signup_terms_acceptances a where a.account_id = p_user;
  delete from private.posting_terms_acceptances a where a.owner_id = p_user;
  -- Member invitations (20261120040242_signup_mode_member_invitations.sql):
  -- the one the account used and any for its address, with their history.
  delete from private.member_invitation_events e where e.email in (
    select m.email from private.member_invitations m where m.claimed_by = p_user
    union select lower(u.email) from auth.users u where u.id = p_user and u.email is not null);
  delete from private.member_invitations m where m.claimed_by = p_user
    or m.email = (select lower(u.email) from auth.users u where u.id = p_user);
  delete from private.verification_localities l where l.owner_id = p_user;
  -- Photos and videos nothing kept still uses: queued for deletion from
  -- storage now (the media cleanup job deletes the objects).
  update private.media_objects m set state = 'cleanup_required', cleanup_lease_until = null
    where m.owner_id = p_user and m.state in ('intent', 'ready', 'rejected') and not internal.media_object_in_use(m.id);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('media_queued', n);

  -- Paid time ends; payment records stay for their tax years, no longer
  -- linked to the account.
  update private.entitlements e set status = 'revoked', revoked_reason = 'account_erased'
    where e.owner_id = p_user and e.status <> 'revoked';
  update private.trial_identities t set owner_id = null, entitlement_id = null,
      detached_at = er.closed_at, retain_until = er.closed_at + interval '3 years'
    where t.owner_id = p_user;
  update private.post_activations a set owner_id = null where a.owner_id = p_user;
  update private.entitlements e set owner_id = null where e.owner_id = p_user;
  update private.payments p set owner_id = null where p.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('payments_unlinked', n);
  update private.customer_invoices i set account_id = null where i.account_id = p_user;
  update private.invoice_transfers t set account_id = null where t.account_id = p_user;
  update private.payment_refund_requests r set account_id = null where r.account_id = p_user;
  update private.partner_commissions c set referred_account_id = null where c.referred_account_id = p_user;
  update private.individual_slot_limits l set account_id = null where l.account_id = p_user;
  update private.slot_packages k set owner_id = null where k.owner_id = p_user;
  -- Package invoice requests (20261119025106): an open one is withdrawn (it
  -- leaves the staff queue), then every one is kept unlinked like its invoice.
  update private.package_invoice_requests r set status = 'withdrawn', closed_at = statement_timestamp()
    where r.account_id = p_user and r.status in ('requested', 'awaiting_approval');
  update private.package_invoice_requests r set account_id = null where r.account_id = p_user;

  perform internal.remove_account_sign_in(p_user);
  perform pg_catalog.set_config('vm.erasure', '', true);
  perform pg_catalog.set_config('vm.retention', earlier_retention, true);
  update private.account_erasures set erased_at = statement_timestamp(), erased_by = p_by, erased_counts = counts,
      blocked_at = null, blocked_reason = null, auth_checked_at = statement_timestamp()
    where user_id = p_user;
  -- Deleting the Auth user never undoes the finished erasure: a failure is
  -- recorded and the daily check tries again.
  begin
    if internal.remove_erased_auth_user(p_user) then
      update private.account_erasures set auth_removed_at = statement_timestamp() where user_id = p_user;
    end if;
  exception when others then
    update private.account_erasures set blocked_at = statement_timestamp(), blocked_reason = 'error',
        blocked_detail = sqlstate
      where user_id = p_user;
  end;
  return internal.account_erasure_state(p_user);
end;
$function$;
alter function internal.erase_closed_account(uuid,text) owner to postgres;
revoke all on function internal.erase_closed_account(uuid,text) from public;

-- The privacy export adds social_share_choices (each post's latest answer,
-- the 2,000 most recent posts), social_share_history (the 2,000 most recent
-- answers) and social_share_history_summary (how many answers, first and last),
-- so a member who changes their answers often keeps an export within its
-- 2,500-row limit, as post_likes does; and intro_trial_requests (the free first
-- post requests, missing until now).
CREATE OR REPLACE FUNCTION internal.frontend_privacy_export_data(p_subject uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare entry record;items jsonb;row_count integer;result jsonb:='{}';size_so_far bigint:=0;
begin
  for entry in select * from (values
    ('profile',$q$select account_id,display_name,bio,legal_first_name,legal_last_name,legal_name_locked_at,created_at,updated_at from private.profiles where account_id=$1$q$),
    ('account',$q$select id,email,email_confirmed_at,phone,phone_confirmed_at,created_at,last_sign_in_at from auth.users where id=$1 and deleted_at is null$q$),
    ('listing_drafts',$q$select category_key,price_mode,price_cents,price_negotiable,revision,expires_at from private.listing_price_drafts where owner_id=$1$q$),
    ('post_templates',$q$select id,kind,name,data,created_at,updated_at from private.post_templates where owner_id=$1 order by created_at,id$q$),
    ('posts',$q$select p.id,p.kind,p.area,p.category_key,p.activity_key,p.title,p.description,p.province_id,p.city_id,p.locality_label,
      p.status,p.status_reason,p.created_at,p.submitted_at,p.published_at,p.visible_until,p.edit_of,
      l.price_mode,l.price_cents,l.price_negotiable,l.attributes,b.business_type,e.starts_at,e.ends_at,e.timezone,
      s.slug,d.data presentation,d.contacts contact_details,c.channels,cp.source_post_id copied_from
      from private.posts p left join private.listing_details l on l.post_id=p.id left join private.business_details b on b.post_id=p.id
      left join private.event_details e on e.post_id=p.id left join private.post_slugs s on s.post_id=p.id
      left join private.post_presentations d on d.post_id=p.id left join private.post_contacts c on c.post_id=p.id
      left join private.post_copies cp on cp.post_id=p.id
      where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('post_reviews',$q$select m.post_id,m.edit_id,m.decision,m.reason,m.decided_at,m.price_only
      from private.moderation_log m join private.posts p on p.id=m.post_id where p.owner_id=$1 order by m.decided_at,m.id$q$),
    ('media_metadata',$q$select id,kind,size_bytes,mime,width,height,state,created_at,deleted_at from private.media_objects where owner_id=$1 order by created_at,id$q$),
    ('payments',$q$select p.id,p.product_kind,p.target_post_id,p.amount_cents,p.currency,p.status,p.fulfillment_status,p.merchant_reference,
      p.provider,p.created_at,p.completed_at,coalesce((p.snapshot->>'renewal')::boolean,false) renewal,
      p.snapshot->'cooling_off_consent' cooling_off_consent,p.snapshot->'renewal_starts' renewal_starts,
      (select jsonb_agg(jsonb_build_object('line_number',l.line_number,'amount_cents',l.amount_cents,'status',l.status,
          'renews_entitlement_id',l.renews_entitlement_id,'slot_count',l.slot_count,'reversal_kind',l.reversal_kind,
          'reversed_at',l.reversed_at)
        order by l.line_number) from private.payment_lines l where l.payment_id=p.id) lines
      from private.payments p where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('invoices',$q$select i.id,i.payment_id,i.invoice_number,i.amount_ex_vat_cents,i.vat_cents,i.total_cents,i.description,i.issued_at
      from private.invoices i join private.payments p on p.id=i.payment_id where p.owner_id=$1 order by i.issued_at,i.id$q$),
    ('customer_invoices',$q$select i.invoice_number,i.status,i.description,i.slots,i.unit_price_cents,i.total_cents,i.issued_at,i.due_on,
      i.buyer_name,i.buyer_address,i.buyer_registration_number,i.buyer_saved_at,i.cooling_off_consent_at,i.cooling_off_consent_version,
      i.payment_id,i.paid_at,i.voided_at,(select array_agg(l.payment_id order by l.attempt) from private.customer_invoice_payments l
        where l.invoice_id=i.id) payment_attempts
      from private.customer_invoices i where i.account_id=$1 order by i.issued_at,i.id$q$),
    ('bank_transfers',$q$select t.id,t.payment_id,v.duration_days term_days,t.slots,t.amount_received_cents,t.bank_reference,t.cleared_on,
      t.cooling_off_waiver_confirmed,t.status,t.recorded_at,t.confirmed_at,t.declined_at,t.expired_at
      from private.invoice_transfers t join private.plan_versions v on v.id=t.plan_version_id where t.account_id=$1 order by t.recorded_at,t.id$q$),
    ('entitlements',$q$select id,source,area,slot_capacity,activations_per_period,activation_period_days,max_photos,max_videos,starts_at,ends_at,status,revoked_reason,
      renews_entitlement_id,slot_id,package_id
      from private.entitlements where owner_id=$1 order by created_at,id$q$),
    ('house_slot_events',$q$select h.entitlement_id,h.action,h.ends_at,h.recorded_at from private.house_slot_events h
      join private.entitlements e on e.id=h.entitlement_id where e.owner_id=$1 order by h.recorded_at,h.id$q$),
    ('lost_day_additions',$q$select r.entitlement_id,r.days,r.starts_before,r.starts_after,r.ends_before,r.ends_after,r.reason,r.created_at
      from private.lost_day_additions r join private.entitlements e on e.id=r.entitlement_id where e.owner_id=$1 order by r.created_at,r.id$q$),
    ('slot_packages',$q$select id,term_days,slot_count,created_at from private.slot_packages where owner_id=$1
      order by created_at,id$q$),
    ('package_invoice_requests',$q$select r.id,r.term_days,r.slots,r.unit_price_cents,r.total_cents,r.requested_at,r.consent_at,
      r.consent_version,r.status,r.closed_at,(select i.invoice_number from private.customer_invoices i where i.id=r.invoice_id) invoice_number,
      r.kind,r.package_id,r.days_left,r.invoiced_days
      from private.package_invoice_requests r where r.account_id=$1 order by r.requested_at,r.id$q$),
    ('post_activations',$q$select post_id,entitlement_id,activated_at,released_at,release_reason,continued
      from private.post_activations where owner_id=$1 order by activated_at,id$q$),
    ('event_submissions',$q$select post_id,submitted_at,released_at,release_reason
      from private.event_submissions where owner_id=$1 order by submitted_at,id$q$),
    ('introductory_trials',$q$select post_id,trial_entitlement_id,claimed_at,converted_at
      from private.post_trial_claims where owner_id=$1 order by claimed_at,post_id$q$),
    ('intro_trial_requests',$q$select post_id,requested_at from private.intro_trial_requests where owner_id=$1
      order by requested_at,post_id$q$),
    ('posting_terms',$q$select version,document_hash,accepted_at from private.posting_terms_acceptances where owner_id=$1 order by accepted_at,version$q$),
    ('signup_terms',$q$select version,document_hash,method,accepted_at from private.signup_terms_acceptances where account_id=$1$q$),
    ('communication_choices',$q$select purpose,granted,wording_version,recorded_at from private.communication_choice_events
      where account_id=$1 order by recorded_at,id$q$),
    ('social_share_choices',$q$select c.post_id,c.granted,c.wording_version,c.terms_version,c.source,c.recorded_at
      from (select l.* from (select distinct on (post_id) post_id,granted,wording_version,terms_version,source,recorded_at,id
        from private.post_social_share_events where account_id=$1 order by post_id,recorded_at desc,id desc) l
        order by l.recorded_at desc,l.id limit 2000) c$q$),
    ('social_share_history',$q$select h.post_id,h.granted,h.wording_version,h.terms_version,h.source,h.recorded_at
      from (select post_id,granted,wording_version,terms_version,source,recorded_at,id from private.post_social_share_events
        where account_id=$1 order by recorded_at desc,id limit 2000) h$q$),
    ('social_share_history_summary',$q$select count(*) total,min(recorded_at) first_at,max(recorded_at) last_at
      from private.post_social_share_events where account_id=$1$q$),
    ('verification_cases',$q$select id,kind,status,created_at from private.evidence_cases where subject_id=$1 order by created_at,id$q$),
    ('verification_reviews',$q$select r.case_id,r.reason,r.decision,r.created_at from private.verification_return_requests r join private.evidence_cases c on c.id=r.case_id
      where c.subject_id=$1 order by r.created_at,r.id$q$),
    ('evidence_metadata',$q$select id,case_id,purpose,state,size_bytes,created_at,retain_until,deleted_at
      from private.evidence_artifacts where owner_id=$1 order by created_at,id$q$),
    ('phone_verification',$q$select phone,verified_at,contact_changed_at,revoked_at from private.verification_phone_proofs where owner_id=$1 order by verified_at,id$q$),
    ('locality_verification',$q$select province_id,city_id,assurance,confirmed_at from private.verification_localities where owner_id=$1$q$),
    ('locality_changes',$q$select from_province_id,from_city_id,to_province_id,to_city_id,changed_at
      from private.verification_locality_changes where owner_id=$1 order by changed_at,id$q$),
    ('enquiries_sent',$q$select id,post_id,message,created_at from private.enquiries where sender_account_id=$1 order by created_at,id$q$),
    ('enquiries_received',$q$select id,post_id,message,status,created_at from private.enquiries where owner_id=$1 order by created_at,id$q$),
    ('post_likes',$q$select l.post_id,l.created_at from (select post_id,created_at,id from private.post_likes
      where account_id=$1 order by created_at desc,id limit 2000) l$q$),
    ('post_likes_summary',$q$select count(*) total,min(created_at) first_at,max(created_at) last_at
      from private.post_likes where account_id=$1$q$),
    ('notifications',$q$select id,kind,post_id,created_at,read_at from private.notifications where account_id=$1 order by created_at,id$q$),
    ('reports_submitted',$q$select id,post_id,coalesce(frontend_reason,category) category,description,status,created_at,resolved_at
      from private.reports where reporter_id=$1 order by created_at,id$q$),
    ('moderation_decisions',$q$select id,kind,reason,starts_at,ends_at,active from private.frontend_appealable_actions
      where account_id=$1 order by starts_at,id$q$),
    ('appeals',$q$select id,action_id,kind,reason,status,reviewer_rationale,created_at,resolved_at from private.frontend_appeals
      where appellant_id=$1 order by created_at,id$q$),
    ('organisation_applications',$q$select id,organisation_id,programme_id,post_id,reason,member_reference,share_representative_name,consented_at,
      status,info_request,info_response,decision_at,decision_note,created_at from private.organisation_applications where applicant_id=$1 order by created_at,id$q$),
    ('organisation_affiliations',$q$select a.id,a.organisation_id,a.programme_id,a.post_id,a.affiliation_type,a.status,a.confirmed_at,a.revoked_at,a.revoke_reason
      from private.organisation_affiliations a where a.account_id=$1 order by a.created_at,a.id$q$),
    ('organisation_roles',$q$select organisation_id,role,created_at from private.organisation_admins where account_id=$1 order by created_at,organisation_id$q$),
    ('institution_registrations',$q$select id,name,organisation_type,website,official_email,status,created_at,decided_at,decision_reason,organisation_id
      from private.organisation_registrations where applicant_id=$1 order by created_at,id$q$),
    ('sponsorships',$q$select id,organisation_id,post_id,sponsor_type,status,starts_at,ends_at,ended_at,end_reason
      from private.organisation_sponsorships where owner_id=$1 order by created_at,id$q$),
    ('partner_account',$q$select id,code,status,commission_bps,created_at,updated_at,agreement_version,agreement_accepted_at,
      agreement_signed_name from private.partners where account_id=$1 order by created_at,id$q$),
    ('partner_commissions',$q$select c.id,c.base_cents,c.rate_bps,c.amount_cents,c.status,c.eligible_at,c.approved_at,c.paid_at,c.reversed_at
      from private.partner_commissions c join private.partners p on p.id=c.partner_id where p.account_id=$1 order by c.created_at,c.id$q$),
    ('partner_payouts',$q$select y.id,y.amount_cents,y.commission_cents,y.clawback_cents,y.reference,y.created_at
      from private.partner_payouts y join private.partners p on p.id=y.partner_id where p.account_id=$1 order by y.created_at,y.id$q$),
    ('acquisition',$q$select source,campaign,landing_path,referrer_host,first_touch_at,recorded_at from private.account_acquisitions where account_id=$1$q$),
    ('account_closure',$q$select closed_at,evidence_delete_after from private.account_closures where user_id=$1$q$),
    ('data_requests',$q$select id,type,description,status,received_at,due_by,extended_due_at,extension_reason,response_summary,completed_at
      from private.privacy_requests where subject_user_id=$1 order by received_at,id$q$)
  ) as registry(dataset,statement) loop
    execute 'select coalesce(jsonb_agg(to_jsonb(x)),''[]''::jsonb),count(*) from ('||entry.statement||' limit 2501)x'
      into items,row_count using p_subject;
    size_so_far:=size_so_far+octet_length(items::text);
    if row_count>2500 or size_so_far>4194304 then raise exception 'privacy export exceeds the direct delivery limit' using errcode='PT413';end if;
    result:=result||jsonb_build_object(entry.dataset,items);
  end loop;
  return result;
end$function$;
alter function internal.frontend_privacy_export_data(uuid) owner to postgres;
revoke all on function internal.frontend_privacy_export_data(uuid) from public;
commit;
