-- Count taps on "Order online", "Get the app" and social links (owner
-- decision, 14 December 2026: "Do not leave anything out"; the gap left by
-- 20261214140622_taps_by_post.sql, whose Performance page could show WhatsApp,
-- Call, website, directions, booking and ticket taps but not these).
--
-- private.post_activity_days gets three daily counters, order_taps, app_taps
-- and social_taps (integer, default 0, not null; added without rewriting the
-- table), and its non-negative check covers them.
-- internal.record_post_activity (full body) accepts the metrics 'order_taps',
-- 'app_taps' and 'social_taps' with the same rules as the other taps (a
-- publicly live post the visitor does not own; staff never counted; each
-- (post, counter) adds at most 1 per call).
-- internal.get_my_post_performance (full body) adds them: last_30_days gains
-- order_click, app_click and social_click; top_posts[].taps gains order, app
-- and social; each post's contacts total includes them. Everything else it
-- returns is unchanged, and a member still sees only their own posts.
--
-- Expand only: three new columns, one replaced check, two replaced function
-- bodies (signatures, owners, grants and security unchanged); no command,
-- argument, grant or stored row changes.
-- ORDER: apply first, after the website whose Performance reader accepts the
-- new fields is live (pull request 550). Then merge the website that sends
-- the new taps. The live website never sends the new metrics before that, and
-- its reader treats the new fields as optional.
-- It refuses with 55000 unless both functions have their reviewed bodies (or
-- this update's). The columns are added only when absent.
-- Read-only preflight: ../preflight/20261214213000_more_tap_types.check.sql.
-- Rollback: ../rollback/20261214213000_more_tap_types.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.record_post_activity(uuid[],text[],uuid,uuid)');
  if body is null or not body=any(array['e91d4d7ff65461c7d2d599edb5a9ffb5','7ee5e2cea6c350c94c26ef9047928501']) then
    raise exception 'more tap types precondition: internal.record_post_activity(uuid[],text[],uuid,uuid) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.get_my_post_performance()');
  if body is null or not body=any(array['51583684b5062015fb7106e550f3c3a7','019c1067ad6e01decd65405c40d9f5d9']) then
    raise exception 'more tap types precondition: internal.get_my_post_performance() is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

alter table private.post_activity_days
  add column if not exists order_taps integer default 0 not null,
  add column if not exists app_taps integer default 0 not null,
  add column if not exists social_taps integer default 0 not null;
alter table private.post_activity_days drop constraint post_activity_days_counts_check;
alter table private.post_activity_days add constraint post_activity_days_counts_check
  CHECK (LEAST(list_impressions, search_appearances, homepage_appearances, showroom_home, showroom_business, showroom_market, showroom_tourism, showroom_programme, directory_appearances, views_direct, views_internal, views_search, views_social, views_referral, whatsapp_taps, phone_taps, website_taps, directions_taps, booking_taps, ticket_taps, order_taps, app_taps, social_taps, shares) >= 0);

CREATE OR REPLACE FUNCTION internal.record_post_activity(p_post_ids uuid[], p_metrics text[], p_device uuid, p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  today date := (statement_timestamp() at time zone 'Africa/Johannesburg')::date;
  viewer uuid := p_account; moved integer := 0; engaged integer := 0;
  salt_today bytea; salt_before bytea; pid uuid; seen bytea; again bytea;
  showroom_marks bytea[] := '{}'::bytea[]; day_marks integer; after_marks integer;
begin
  if p_post_ids is null or p_metrics is null or cardinality(p_post_ids) not between 1 and 50
    or cardinality(p_metrics) <> cardinality(p_post_ids)
    or array_position(p_post_ids, null) is not null or array_position(p_metrics, null) is not null
    or not p_metrics <@ array['list_impressions', 'search_appearances', 'homepage_appearances',
      'showroom_home', 'showroom_business', 'showroom_market', 'showroom_tourism', 'showroom_programme',
      'directory_appearances', 'views_direct', 'views_internal', 'views_search', 'views_social',
      'views_referral', 'whatsapp_taps', 'phone_taps', 'website_taps', 'directions_taps', 'booking_taps',
      'ticket_taps', 'order_taps', 'app_taps', 'social_taps', 'shares', 'engaged_views']
    or (p_device is null and 'engaged_views' = any(p_metrics)) then
    raise exception 'activity details are invalid' using errcode='22023', detail='activity_invalid';
  end if;
  -- An account that is not active counts as signed out.
  if viewer is not null and not exists(select 1 from private.current_account_access a where a.id=viewer) then
    viewer := null;
  end if;
  -- Staff activity is never counted.
  if viewer is not null and exists(select 1 from private.staff_roles r where r.user_id=viewer and r.revoked_at is null) then
    return jsonb_build_object('posts', 0, 'engaged', 0);
  end if;

  -- Showroom appearances count at most once per browser, post and showroom a
  -- day: a mark under the day's salt, as views use (deleted after 24 hours
  -- by the engagement clean-up), only for posts that would count (publicly
  -- live, not the viewer's own; an area showroom's counter only for a post of
  -- that area). Without a browser they do not count. The marks add to the
  -- views' daily count, but stop at 200,000 of it, so showroom traffic alone
  -- never closes the views' 300,000 storage valve.
  if p_device is not null and exists(select 1 from unnest(p_metrics) m where m like 'showroom\_%') then
    insert into private.post_view_salts(day, salt)
      values (today, decode(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),'hex'))
      on conflict (day) do nothing;
    select s.salt, s.views into salt_today, day_marks from private.post_view_salts s where s.day = today;
    if day_marks < 200000 then
      with fresh as (
        insert into private.post_view_marks(mark)
        select sha256(salt_today || convert_to('showroom:' || e.metric || ':' || p_device::text || '|' || e.post_id::text, 'UTF8'))
        from (select distinct x.post_id, x.metric from unnest(p_post_ids, p_metrics) x(post_id, metric)
          where x.metric like 'showroom\_%') e
        join private.posts p on p.id = e.post_id
        join private.post_search_documents d on d.post_id = p.id
        where d.is_visible and (d.visible_until is null or d.visible_until > statement_timestamp())
          and exists(select 1 from private.public_eligible_posts l where l.id = p.id)
          and p.owner_id is distinct from viewer
          and (e.metric not in ('showroom_business', 'showroom_market', 'showroom_tourism')
            or d.area = case e.metric when 'showroom_business' then 'business'
              when 'showroom_market' then 'market' else 'tourism_events' end)
        order by 1
        on conflict (mark) do nothing
        returning mark)
      select coalesce(array_agg(f.mark), '{}'::bytea[]) into showroom_marks from fresh f;
    end if;
  end if;

  -- The day's counters of each publicly live post the viewer does not own;
  -- each distinct (post, counter) pair adds at most 1 per call.
  insert into private.post_activity_days as a (post_id, day, list_impressions, search_appearances,
      homepage_appearances, showroom_home, showroom_business, showroom_market, showroom_tourism,
      showroom_programme, directory_appearances, views_direct, views_internal, views_search, views_social,
      views_referral, whatsapp_taps, phone_taps, website_taps, directions_taps, booking_taps, ticket_taps,
      order_taps, app_taps, social_taps, shares)
  select e.post_id, today,
    count(*) filter (where e.metric = 'list_impressions'),
    count(*) filter (where e.metric = 'search_appearances'),
    count(*) filter (where e.metric = 'homepage_appearances'),
    count(*) filter (where e.metric = 'showroom_home'),
    count(*) filter (where e.metric = 'showroom_business'),
    count(*) filter (where e.metric = 'showroom_market'),
    count(*) filter (where e.metric = 'showroom_tourism'),
    count(*) filter (where e.metric = 'showroom_programme'),
    count(*) filter (where e.metric = 'directory_appearances'),
    count(*) filter (where e.metric = 'views_direct'),
    count(*) filter (where e.metric = 'views_internal'),
    count(*) filter (where e.metric = 'views_search'),
    count(*) filter (where e.metric = 'views_social'),
    count(*) filter (where e.metric = 'views_referral'),
    count(*) filter (where e.metric = 'whatsapp_taps'),
    count(*) filter (where e.metric = 'phone_taps'),
    count(*) filter (where e.metric = 'website_taps'),
    count(*) filter (where e.metric = 'directions_taps'),
    count(*) filter (where e.metric = 'booking_taps'),
    count(*) filter (where e.metric = 'ticket_taps'),
    count(*) filter (where e.metric = 'order_taps'),
    count(*) filter (where e.metric = 'app_taps'),
    count(*) filter (where e.metric = 'social_taps'),
    count(*) filter (where e.metric = 'shares')
  from (select distinct x.post_id, x.metric from unnest(p_post_ids, p_metrics) x(post_id, metric)) e
  join private.posts p on p.id = e.post_id
  join private.post_search_documents d on d.post_id = p.id
  where e.metric <> 'engaged_views' and d.is_visible
    and (e.metric not like 'showroom\_%' or sha256(salt_today || convert_to('showroom:' || e.metric || ':'
      || p_device::text || '|' || e.post_id::text, 'UTF8')) = any (showroom_marks))
    and (d.visible_until is null or d.visible_until > statement_timestamp())
    and exists(select 1 from private.public_eligible_posts x where x.id = p.id)
    and p.owner_id is distinct from viewer
  group by e.post_id
  order by e.post_id
  on conflict (post_id, day) do update set
    list_impressions = a.list_impressions + excluded.list_impressions,
    search_appearances = a.search_appearances + excluded.search_appearances,
    homepage_appearances = a.homepage_appearances + excluded.homepage_appearances,
    showroom_home = a.showroom_home + excluded.showroom_home,
    showroom_business = a.showroom_business + excluded.showroom_business,
    showroom_market = a.showroom_market + excluded.showroom_market,
    showroom_tourism = a.showroom_tourism + excluded.showroom_tourism,
    showroom_programme = a.showroom_programme + excluded.showroom_programme,
    directory_appearances = a.directory_appearances + excluded.directory_appearances,
    views_direct = a.views_direct + excluded.views_direct,
    views_internal = a.views_internal + excluded.views_internal,
    views_search = a.views_search + excluded.views_search,
    views_social = a.views_social + excluded.views_social,
    views_referral = a.views_referral + excluded.views_referral,
    whatsapp_taps = a.whatsapp_taps + excluded.whatsapp_taps,
    phone_taps = a.phone_taps + excluded.phone_taps,
    website_taps = a.website_taps + excluded.website_taps,
    directions_taps = a.directions_taps + excluded.directions_taps,
    booking_taps = a.booking_taps + excluded.booking_taps,
    ticket_taps = a.ticket_taps + excluded.ticket_taps,
    order_taps = a.order_taps + excluded.order_taps,
    app_taps = a.app_taps + excluded.app_taps,
    social_taps = a.social_taps + excluded.social_taps,
    shares = a.shares + excluded.shares;
  get diagnostics moved = row_count;

  -- Engaged views: once per browser per post in 24 hours, only after that
  -- browser's view of the post was counted in the last 24 hours (its view
  -- mark, under today's or yesterday's salt).
  if 'engaged_views' = any(p_metrics) then
    select s.salt into salt_today from private.post_view_salts s where s.day = today;
    select s.salt into salt_before from private.post_view_salts s where s.day = today - 1;
    for pid in select distinct e.post_id from unnest(p_post_ids, p_metrics) e(post_id, metric)
        where e.metric = 'engaged_views' order by 1 loop
      exit when salt_today is null and salt_before is null;
      continue when not exists(select 1 from private.posts p
        join private.post_search_documents d on d.post_id = p.id
        where p.id = pid and d.is_visible and (d.visible_until is null or d.visible_until > statement_timestamp())
          and exists(select 1 from private.public_eligible_posts x where x.id = p.id)
          and p.owner_id is distinct from viewer);
      continue when not exists(select 1 from private.post_view_marks m
        where m.seen_at > statement_timestamp() - interval '24 hours'
          and m.mark in (sha256(coalesce(salt_today, salt_before) || convert_to('device:' || p_device::text || '|' || pid::text, 'UTF8')),
            sha256(coalesce(salt_before, salt_today) || convert_to('device:' || p_device::text || '|' || pid::text, 'UTF8'))));
      seen := sha256(coalesce(salt_today, salt_before) || convert_to('engaged:' || p_device::text || '|' || pid::text, 'UTF8'));
      again := sha256(coalesce(salt_before, salt_today) || convert_to('engaged:' || p_device::text || '|' || pid::text, 'UTF8'));
      continue when exists(select 1 from private.post_view_marks m
        where m.seen_at > statement_timestamp() - interval '24 hours' and m.mark in (seen, again));
      insert into private.post_view_marks(mark) values (seen) on conflict (mark) do nothing;
      -- An engaged view sent twice at once counts once.
      continue when not found;
      insert into private.post_engagement_totals as t (post_id, engaged_views) values (pid, 1)
        on conflict (post_id) do update set engaged_views = t.engaged_views + 1;
      engaged := engaged + 1;
    end loop;
  end if;
  -- The day's count of showroom marks, once per request and last (as views).
  if cardinality(showroom_marks) > 0 then
    update private.post_view_salts s set views = s.views + cardinality(showroom_marks) where s.day = today
      returning s.views into after_marks;
    perform internal.engagement_valve_alarms('post_views_counted', 300000,
      after_marks - cardinality(showroom_marks), after_marks);
  end if;
  return jsonb_build_object('posts', moved, 'engaged', engaged);
end;
$function$;
alter function internal.record_post_activity(uuid[],text[],uuid,uuid) owner to postgres;
revoke all on function internal.record_post_activity(uuid[],text[],uuid,uuid) from public;
grant execute on function internal.record_post_activity(uuid[],text[],uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION internal.get_my_post_performance()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid := internal.price_draft_actor();
  today date := (statement_timestamp() at time zone 'Africa/Johannesburg')::date;
  since timestamptz := ((statement_timestamp() at time zone 'Africa/Johannesburg')::date - 29)::timestamp
    at time zone 'Africa/Johannesburg';
  result jsonb;
begin
  with mine as (
    select p.id, p.title, p.area,
      exists(select 1 from private.post_search_documents d where d.post_id = p.id and d.is_visible
        and (d.visible_until is null or d.visible_until > statement_timestamp())
        and exists(select 1 from private.public_eligible_posts x where x.id = p.id)) as live
    from private.posts p where p.owner_id = actor and p.edit_of is null
  ), stats as (
    select m.id, m.title, m.area, m.live,
      coalesce(t.views, 0) as views_total, coalesce(t.engaged_views, 0) as engaged_total,
      coalesce(a.list_impressions, 0) as list_impressions, coalesce(a.search_appearances, 0) as search_appearances,
      coalesce(a.homepage_appearances, 0) as homepage_appearances, coalesce(a.showroom, 0) as showroom,
      coalesce(a.directory_appearances, 0) as directory_appearances,
      coalesce(a.views_direct, 0) as views_direct, coalesce(a.views_internal, 0) as views_internal,
      coalesce(a.views_search, 0) as views_search, coalesce(a.views_social, 0) as views_social,
      coalesce(a.views_referral, 0) as views_referral,
      coalesce(a.whatsapp_taps, 0) as whatsapp_taps, coalesce(a.phone_taps, 0) as phone_taps,
      coalesce(a.website_taps, 0) as website_taps, coalesce(a.directions_taps, 0) as directions_taps,
      coalesce(a.booking_taps, 0) as booking_taps, coalesce(a.ticket_taps, 0) as ticket_taps,
      coalesce(a.order_taps, 0) as order_taps, coalesce(a.app_taps, 0) as app_taps,
      coalesce(a.social_taps, 0) as social_taps,
      coalesce(a.shares, 0) as shares, coalesce(u.viewers, 0) as unique_viewers, coalesce(l.saves, 0) as saves
    from mine m
    left join private.post_engagement_totals t on t.post_id = m.id
    left join lateral (select sum(x.list_impressions) as list_impressions, sum(x.search_appearances) as search_appearances,
        sum(x.homepage_appearances) as homepage_appearances,
        sum(x.showroom_home + x.showroom_business + x.showroom_market + x.showroom_tourism + x.showroom_programme) as showroom,
        sum(x.directory_appearances) as directory_appearances, sum(x.views_direct) as views_direct,
        sum(x.views_internal) as views_internal, sum(x.views_search) as views_search, sum(x.views_social) as views_social,
        sum(x.views_referral) as views_referral, sum(x.whatsapp_taps) as whatsapp_taps, sum(x.phone_taps) as phone_taps,
        sum(x.website_taps) as website_taps, sum(x.directions_taps) as directions_taps,
        sum(x.booking_taps) as booking_taps, sum(x.ticket_taps) as ticket_taps,
        sum(x.order_taps) as order_taps, sum(x.app_taps) as app_taps, sum(x.social_taps) as social_taps,
        sum(x.shares) as shares
      from private.post_activity_days x where x.post_id = m.id and x.day >= today - 29) a on true
    left join lateral (select sum(x.views) as viewers from private.post_view_days x
      where x.post_id = m.id and x.day >= today - 29) u on true
    left join lateral (select count(*) as saves from private.post_likes x
      where x.post_id = m.id and not x.waiting and x.counts_from >= since) l on true
  ), per_post as (
    select s.*,
      s.list_impressions + s.search_appearances + s.homepage_appearances + s.showroom + s.directory_appearances as appearances,
      s.views_direct + s.views_internal + s.views_search + s.views_social + s.views_referral as detail_views,
      s.whatsapp_taps + s.phone_taps + s.website_taps + s.directions_taps + s.booking_taps + s.ticket_taps
        + s.order_taps + s.app_taps + s.social_taps as contacts
    from stats s
  ), surface_totals as (
    select v.surface, v.appearances from (
      select coalesce(sum(x.showroom_home), 0) as home, coalesce(sum(x.showroom_business), 0) as business,
        coalesce(sum(x.showroom_market), 0) as market, coalesce(sum(x.showroom_tourism), 0) as tourism
      from private.post_activity_days x where x.day >= today - 6) s
    cross join lateral (values ('home', s.home), ('business', s.business), ('market', s.market),
      ('tourism', s.tourism)) v(surface, appearances)
  ), eligible as (
    select v.surface, v.posts from (
      select count(*) as home, count(*) filter (where p.area = 'business') as business,
        count(*) filter (where p.area = 'market') as market,
        count(*) filter (where p.area = 'tourism_events') as tourism
      from private.post_search_documents d join private.posts p on p.id = d.post_id
      where d.is_visible and (d.visible_until is null or d.visible_until > statement_timestamp())
        and exists(select 1 from private.public_eligible_posts x where x.id = p.id)) s
    cross join lateral (values ('home', s.home), ('business', s.business), ('market', s.market),
      ('tourism', s.tourism)) v(surface, posts)
  ), turns as (
    select m.id, m.title, v.surface, coalesce(sum(case v.surface when 'home' then x.showroom_home
        when 'business' then x.showroom_business when 'market' then x.showroom_market
        else x.showroom_tourism end), 0) as appearances
    from mine m
    cross join lateral (values ('home'), (case m.area when 'tourism_events' then 'tourism' else m.area end)) v(surface)
    left join private.post_activity_days x on x.post_id = m.id and x.day >= today - 6
    where m.live
    group by m.id, m.title, v.surface
  )
  select jsonb_build_object(
    'posts', (select count(*) from per_post),
    'live_posts', (select count(*) from per_post where live),
    'views', (select coalesce(sum(views_total), 0) from per_post),
    'engaged_views', (select coalesce(sum(engaged_total), 0) from per_post),
    'leads', (select count(*) from private.enquiries e where e.owner_id = actor),
    'last_30_days', (select jsonb_build_object(
        'impression', coalesce(sum(list_impressions), 0),
        'detail_view', coalesce(sum(detail_views), 0),
        'whatsapp_click', coalesce(sum(whatsapp_taps), 0),
        'phone_click', coalesce(sum(phone_taps), 0),
        'website_click', coalesce(sum(website_taps), 0),
        'directions_click', coalesce(sum(directions_taps), 0),
        'booking_click', coalesce(sum(booking_taps), 0),
        'ticket_click', coalesce(sum(ticket_taps), 0),
        'order_click', coalesce(sum(order_taps), 0),
        'app_click', coalesce(sum(app_taps), 0),
        'social_click', coalesce(sum(social_taps), 0),
        'showroom_appearance', coalesce(sum(showroom), 0),
        'organisation_directory_appearance', coalesce(sum(directory_appearances), 0),
        'search_appearance', coalesce(sum(search_appearances), 0),
        'homepage_appearance', coalesce(sum(homepage_appearances), 0),
        'share', coalesce(sum(shares), 0),
        'save', coalesce(sum(saves), 0),
        'unique_viewers', coalesce(sum(unique_viewers), 0)) from per_post),
    'top_posts', coalesce((select jsonb_agg(jsonb_build_object('post_id', t.id, 'title', t.title, 'area', t.area,
        'appearances', t.appearances, 'views', t.detail_views, 'unique_viewers', t.unique_viewers,
        'contacts', t.contacts, 'saves', t.saves, 'shares', t.shares,
        'taps', jsonb_build_object('whatsapp', t.whatsapp_taps, 'phone', t.phone_taps,
          'website', t.website_taps, 'directions', t.directions_taps, 'booking', t.booking_taps,
          'tickets', t.ticket_taps, 'order', t.order_taps, 'app', t.app_taps,
          'social', t.social_taps))
        order by t.detail_views + t.contacts desc, t.appearances desc, t.id)
      from (select * from per_post
        where appearances + detail_views + unique_viewers + contacts + saves + shares > 0
        order by detail_views + contacts desc, appearances desc, id limit 10) t), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('source', v.source, 'views', v.views)
        order by v.views desc, v.source)
      from (select sum(views_direct) as direct, sum(views_internal) as internal, sum(views_search) as search,
          sum(views_social) as social, sum(views_referral) as referral from per_post) s
      cross join lateral (values ('direct', s.direct), ('internal', s.internal), ('search', s.search),
        ('social', s.social), ('referral', s.referral)) v(source, views)
      where v.views > 0), '[]'::jsonb),
    'showroom_turns', coalesce((select jsonb_agg(jsonb_build_object('post_id', t.id, 'title', t.title,
        'surface', t.surface, 'appearances', t.appearances,
        'fair_share', coalesce(round(st.appearances::numeric / nullif(e.posts, 0), 1), 0),
        'eligible_posts', e.posts)
        order by t.title, t.surface, t.id)
      from turns t join surface_totals st on st.surface = t.surface join eligible e on e.surface = t.surface),
      '[]'::jsonb))
  into result;
  return result;
end;
$function$;
alter function internal.get_my_post_performance() owner to postgres;
revoke all on function internal.get_my_post_performance() from public;
grant execute on function internal.get_my_post_performance() to authenticated;

commit;
