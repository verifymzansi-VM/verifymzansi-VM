-- Where staff posted a shared post on VerifyMzansi's own social media accounts
-- (staff social sharing tool, approved by the owner on 6 December 2026).
-- Expand only: no command, argument, table or response field is removed,
-- renamed or changed.
--
-- 1. private.social_share_posting_events, append-only: one row each time a
--    staff member marks a post as posted on one of our four accounts
--    (facebook, instagram, tiktok, youtube) or clears that mark (removed),
--    with the staff member and when. The latest row per post and account is
--    the current state. post_id has no foreign key, so a mark outlives its
--    post (a deleted post's share must still come down); staff_id has none
--    either (like private.partner_payouts.paid_by), so a staff member's
--    account erasure is never blocked and their marks stay.
-- 2. internal.post_social_shareable(post): whether staff may share a post now,
--    the rule of api.list_shareable_posts: a live, publicly shown original
--    post whose latest sharing answer is yes, without an open report.
-- 3. api.mark_social_share_posting(post, platform), staff with social:share
--    (admins, the 12-hour authenticator rule): records the post as posted on
--    that account. Refused with 22023 social_share_posting_invalid when the
--    post or account is missing or the account is not one of the four, and
--    with PT409 social_share_not_shareable when the post may not be shared
--    now (also a post id that does not exist). Marking a post that is already
--    marked records nothing and answers repeated: true.
-- 4. api.clear_social_share_posting(post, platform), the same staff: records
--    that the share came down; allowed for any post, also a withdrawn or
--    deleted one. Clearing an unmarked post records nothing (repeated: true).
-- 5. api.list_social_share_postings(limit 1 to 2000), the same staff: every
--    post and account currently marked as posted, those whose post may no
--    longer be shared first (so the limit never hides a share to take down),
--    then the rest; each group newest first, with who
--    marked it (posted_by_name, the short public name; posted_by_me), the
--    post's kind, area, title and public path (null once the post is gone or
--    no longer publicly shown, so the page never links to a missing page)
--    and whether it may still be shared. Never the poster or their contact
--    details.
-- 6. Retention (internal.retention_social_share, already in
--    internal.run_retention) also deletes a post and account's rows 12 months
--    after the share was removed (the removal and every earlier row for that
--    post and account; social media guide, "Publication log"). A current
--    posted mark is never deleted. Its result stays one count. The rows name staff only, so the privacy export
--    and member erasure are unchanged, as for the other staff action records.
--
-- ORDER: apply-first (it adds API commands no live reader calls, and the one
-- replaced body keeps its result type). Apply it before the website release
-- that uses it is merged.
-- It refuses with 55000 unless the replaced function has its reviewed body,
-- or the update is already fully in place.
-- Read-only preflight: ../preflight/20261206092356_social_share_postings.check.sql.
-- Rollback: ../rollback/20261206092356_social_share_postings.down.sql.
begin;
set local lock_timeout='5s';

do $$
declare body record;
begin
  for body in select * from (values
      ('internal.retention_social_share(integer)', 'db14d7b3967eb6f0ded8176a1890b15a', 'b44f3e70aef47486fb49095b2ebd9fe2')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed, body.applied then null;
      else raise exception 'social share postings precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
end$$;

-- ------------------------------------------------------------------ table

create table if not exists private.social_share_posting_events (
  id uuid default gen_random_uuid() not null,
  post_id uuid not null,
  platform text not null,
  action text not null,
  staff_id uuid not null,
  recorded_at timestamp with time zone default clock_timestamp() not null,
  constraint social_share_posting_events_pkey primary key (id),
  constraint social_share_posting_events_platform_check check (platform in ('facebook', 'instagram', 'tiktok', 'youtube')),
  constraint social_share_posting_events_action_check check (action in ('posted', 'removed'))
);
alter table private.social_share_posting_events owner to postgres;
alter table private.social_share_posting_events enable row level security;
revoke all on private.social_share_posting_events from public, anon, authenticated, service_role;
create index if not exists social_share_posting_events_post_idx
  on private.social_share_posting_events (post_id, platform, recorded_at desc, id desc);
create index if not exists social_share_posting_events_staff_idx on private.social_share_posting_events (staff_id);
create index if not exists social_share_posting_events_recorded_idx on private.social_share_posting_events (recorded_at);
drop trigger if exists social_share_posting_events_append_only on private.social_share_posting_events;
create trigger social_share_posting_events_append_only before delete or update on private.social_share_posting_events
  for each row execute function internal.append_only_guard();
drop trigger if exists social_share_posting_events_no_truncate on private.social_share_posting_events;
create trigger social_share_posting_events_no_truncate before truncate on private.social_share_posting_events
  for each statement execute function internal.append_only_guard();
comment on table private.social_share_posting_events is 'Where staff posted shared posts on our social media accounts (20261206092356_social_share_postings.sql): one row per mark (posted) or cleared mark (removed), with the staff member and when. Append-only; the latest row per post and account is the current state; retention deletes a removal and the earlier rows for its post and account 12 months after the removal, never a current posted mark.';

-- ---------------------------------------------------------- new functions

create or replace function internal.post_social_shareable(p_post uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'pg_catalog'
as $function$
  select exists(select 1 from private.posts p
    where p.id = p_post and p.edit_of is null and p.status = 'live'
      and exists(select 1 from private.public_eligible_posts v where v.id = p.id)
      and not exists(select 1 from private.reports r where r.post_id = p.id and r.status = 'open')
      and coalesce((select e.granted from private.post_social_share_events e where e.post_id = p.id
        order by e.recorded_at desc, e.id desc limit 1), false));
$function$;
alter function internal.post_social_shareable(uuid) owner to postgres;
revoke all on function internal.post_social_shareable(uuid) from public;

create or replace function internal.change_social_share_posting(p_post uuid, p_platform text, p_posted boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.staff_actor('social:share'); latest private.social_share_posting_events;
  saved private.social_share_posting_events;
begin
  if p_post is null or p_posted is null or p_platform is null
    or p_platform not in ('facebook', 'instagram', 'tiktok', 'youtube') then
    raise exception 'post and social media account required' using errcode='22023', detail='social_share_posting_invalid';
  end if;
  -- One change at a time per post and account, then the staff check again
  -- after the wait.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('social-share-posting:'||p_post::text||':'||p_platform, 1709));
  actor:=internal.staff_actor('social:share');
  select * into latest from private.social_share_posting_events e
    where e.post_id = p_post and e.platform = p_platform order by e.recorded_at desc, e.id desc limit 1;
  if coalesce(latest.action = 'posted', false) = p_posted then
    return jsonb_build_object('post_id', p_post, 'platform', p_platform, 'posted', p_posted,
      'recorded_at', latest.recorded_at, 'repeated', true);
  end if;
  if p_posted and not internal.post_social_shareable(p_post) then
    raise exception 'this post may not be shared now' using errcode='PT409', detail='social_share_not_shareable';
  end if;
  insert into private.social_share_posting_events(post_id, platform, action, staff_id)
    values (p_post, p_platform, case when p_posted then 'posted' else 'removed' end, actor)
    returning * into saved;
  return jsonb_build_object('post_id', saved.post_id, 'platform', saved.platform, 'posted', p_posted,
    'recorded_at', saved.recorded_at, 'repeated', false);
end;
$function$;
alter function internal.change_social_share_posting(uuid,text,boolean) owner to postgres;
revoke all on function internal.change_social_share_posting(uuid,text,boolean) from public;
grant execute on function internal.change_social_share_posting(uuid,text,boolean) to authenticated;

create or replace function internal.list_social_share_postings(p_limit integer)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'pg_catalog'
as $function$
declare actor uuid:=internal.staff_actor('social:share'); items jsonb;
begin
  if p_limit is null or p_limit not between 1 and 2000 then
    raise exception 'limit 1 to 2000' using errcode='22023';
  end if;
  with latest as (
    select distinct on (e.post_id, e.platform) e.post_id, e.platform, e.action, e.staff_id, e.recorded_at
      from private.social_share_posting_events e
      order by e.post_id, e.platform, e.recorded_at desc, e.id desc)
  select coalesce(jsonb_agg(jsonb_build_object('post_id', x.post_id, 'platform', x.platform,
      'posted_at', x.recorded_at, 'posted_by_me', x.staff_id = actor,
      'posted_by_name', internal.profile_public_name((select f.display_name from private.profiles f
        where f.account_id = x.staff_id)),
      'kind', x.kind, 'area', x.area, 'title', x.title,
      'public_path', case when x.kind is null or not (x.shareable
          or exists(select 1 from private.public_eligible_posts v where v.id = x.post_id)) then null
        when x.kind = 'listing' then '/listing/'
        when x.area = 'business' then '/mzansi-business/' else '/tourism-events/' end || x.post_id::text,
      'shareable', x.shareable)
      order by x.shareable, x.recorded_at desc, x.post_id, x.platform), '[]'::jsonb)
    into items
    from (select y.* from (select l.post_id, l.platform, l.staff_id, l.recorded_at, p.kind, p.area,
        p.title, internal.post_social_shareable(l.post_id) as shareable
      from latest l left join private.posts p on p.id = l.post_id
      where l.action = 'posted') y
      order by y.shareable, y.recorded_at desc, y.post_id, y.platform limit p_limit) x;
  actor:=internal.staff_actor('social:share');
  return jsonb_build_object('items', items);
end;
$function$;
alter function internal.list_social_share_postings(integer) owner to postgres;
revoke all on function internal.list_social_share_postings(integer) from public;
grant execute on function internal.list_social_share_postings(integer) to authenticated;

-- ------------------------------------------------------------ api commands

create or replace function api.mark_social_share_posting(p_post_id uuid, p_platform text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.change_social_share_posting(p_post_id, p_platform, true);
$function$;
alter function api.mark_social_share_posting(uuid,text) owner to postgres;
revoke all on function api.mark_social_share_posting(uuid,text) from public;
grant execute on function api.mark_social_share_posting(uuid,text) to authenticated;

create or replace function api.clear_social_share_posting(p_post_id uuid, p_platform text)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.change_social_share_posting(p_post_id, p_platform, false);
$function$;
alter function api.clear_social_share_posting(uuid,text) owner to postgres;
revoke all on function api.clear_social_share_posting(uuid,text) from public;
grant execute on function api.clear_social_share_posting(uuid,text) to authenticated;

create or replace function api.list_social_share_postings(p_limit integer)
 returns jsonb
 language sql
 set search_path to 'pg_catalog'
as $function$
  select internal.list_social_share_postings(p_limit);
$function$;
alter function api.list_social_share_postings(integer) owner to postgres;
revoke all on function api.list_social_share_postings(integer) from public;
grant execute on function api.list_social_share_postings(integer) to authenticated;

-- ------------------------------------------------- replaced functions

-- Also deletes the record of a share on our accounts 12 months after it was
-- removed: the removal and every earlier row for that post and account. A
-- current posted mark (no removal after it) is never deleted.
CREATE OR REPLACE FUNCTION internal.retention_social_share(p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare n integer; marks integer;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023'; end if;
  delete from private.post_social_share_events e where e.id in (
    select s.id from private.post_social_share_events s join private.account_erasures x on x.user_id = s.account_id
    where x.closed_at <= statement_timestamp() - interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id = s.account_id and h.released_at is null)
    order by s.recorded_at, s.id limit p_limit);
  get diagnostics n = row_count;
  -- 20261206092356_social_share_postings.sql: staff marks.
  delete from private.social_share_posting_events e where e.id in (
    select s.id from private.social_share_posting_events s
    where exists(select 1 from private.social_share_posting_events r
        where r.post_id = s.post_id and r.platform = s.platform and r.action = 'removed'
          and r.recorded_at < statement_timestamp() - interval '12 months'
          and (r.recorded_at, r.id) >= (s.recorded_at, s.id))
    order by s.recorded_at, s.id limit p_limit);
  get diagnostics marks = row_count;
  return n + marks;
end;
$function$;
alter function internal.retention_social_share(integer) owner to postgres;
revoke all on function internal.retention_social_share(integer) from public;
commit;
