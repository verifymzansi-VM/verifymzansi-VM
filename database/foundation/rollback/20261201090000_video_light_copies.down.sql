-- Reviewed rollback for updates/20261201090000_video_light_copies.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the bodies of
-- internal.get_public_post, internal.showroom_feed and
-- internal.search_post_cards byte for byte (same signatures, grants and
-- owners), drops the three copy commands, the index, the constraint and the
-- copy columns. Videos then play their originals again. Copies already stored
-- stay in storage until their video is deleted (media clean-up deletes the
-- '.light.mp4' and '.hd.mp4' keys of every object it removes).
-- Run this rollback SQL first, then revert the website (its pull request): the
-- reverted website's strict parsers refuse the new read fields, so they must
-- be gone before it deploys. Between the two, the current website reads the
-- old shape (the fields are optional) and its video copies job fails and
-- retries until the website is reverted.
-- It refuses (55000) unless the three read functions have this update's
-- bodies (a later update changed one: undo that update first).
begin;
set local lock_timeout='5s';

do $$
declare shape text;
begin
  for shape in
    select v.sig||' '||coalesce((select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(v.sig)),'absent')
    from (values ('internal.get_public_post(uuid)'),
      ('internal.showroom_feed(jsonb)'),
      ('internal.search_post_cards(jsonb)')) v(sig)
  loop
    if shape not in (
        'internal.get_public_post(uuid) e487895fc28a71c4cf2beff6c5923420',
        'internal.showroom_feed(jsonb) ff23c44c009d6bd8bc4c1907ea3f180a',
        'internal.search_post_cards(jsonb) 59eb0d977dcc5eae5e4adaf20f5f420a') then
      raise exception 'rollback precondition: % is not this update''s body', shape using errcode='55000';
    end if;
  end loop;
end$$;

CREATE OR REPLACE FUNCTION internal.get_public_post(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object('id', p.id, 'kind', p.kind, 'area', p.area, 'category', p.category_key,
    'activity', p.activity_key, 'title', p.title, 'description', p.description, 'province', p.province_id,
    'city', p.city_id, 'locality', d.locality_label, 'price_mode', d.price_mode, 'price_cents', d.price_cents::text,
    'price_negotiable', d.price_negotiable,
    'published_at', p.published_at, 'visible_until', internal.post_shown_until(p.id, p.kind, p.visible_until),
    'event_window',case when p.kind='event' then jsonb_build_object(
      'starts_at',to_char(e.starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'ends_at',to_char(e.ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'timezone',e.timezone) else null end,
    'condition', case when p.kind='listing' then d.facets->>'condition' end,
    'media', coalesce((select jsonb_agg(jsonb_build_object('purpose', pm.purpose, 'position', pm.position,
        'object_key', m.object_key, 'kind', m.kind, 'width', m.width, 'height', m.height,
        'focal_x', pm.focal_x, 'focal_y', pm.focal_y) order by pm.purpose, pm.position)
      from private.post_media pm join private.media_objects m on m.id = pm.object_id
      where pm.post_id = p.id and m.state = 'ready'), '[]'),
    'seller', jsonb_build_object(
      'public_name', internal.profile_public_name(pr.display_name),
      'avatar_object_key', (select m.object_key from private.media_objects m
        where m.id=pr.avatar_object_id and m.state='ready' and m.kind='image'),
      'identity_verified', exists(select 1 from private.accepted_identity_facts f
        where f.owner_id=p.owner_id and f.revoked_at is null)))
  from private.posts p join private.post_search_documents d on d.post_id = p.id
  left join private.event_details e on e.post_id=p.id and p.kind='event'
  left join private.profiles pr on pr.account_id=p.owner_id
  where p.id = p_id and d.is_visible and (d.visible_until is null or d.visible_until>statement_timestamp())
    and exists(select 1 from private.public_eligible_posts eligible where eligible.id=p.id);
$function$;
alter function internal.get_public_post(uuid) owner to postgres;
revoke all on function internal.get_public_post(uuid) from public;
grant execute on function internal.get_public_post(uuid) to anon;
grant execute on function internal.get_public_post(uuid) to authenticated;

CREATE OR REPLACE FUNCTION internal.showroom_feed(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  req jsonb := coalesce(p_request, '{}'::jsonb);
  v_showroom text;
  v_area text;
  v_province text;
  v_city text;
  v_places integer;
  today date := (statement_timestamp() at time zone 'Africa/Johannesburg')::date;
  -- Of every 7 places: 1, 4 and 6 the visitor's city (group 1), 2 and 5 the
  -- rest of the province (group 2), 3 and 7 the rest of South Africa (group 3).
  pattern constant integer[] := array[1, 2, 3, 1, 2, 1, 3];
  q_city uuid[];
  q_province uuid[];
  q_rest uuid[];
  q_new uuid[];
  taken integer[] := array[0, 0, 0];
  chosen uuid[] := '{}'::uuid[];
  g integer;
  h integer;
  picked uuid;
  result jsonb;
begin
  if jsonb_typeof(req) <> 'object' or octet_length(req::text) > 1024 then
    raise exception 'invalid showroom request' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e
      where e.key not in ('showroom', 'province', 'city') or jsonb_typeof(e.value) <> 'string') then
    raise exception 'unknown showroom filter' using errcode = '22023';
  end if;
  v_showroom := coalesce(req->>'showroom', 'home');
  if v_showroom not in ('home', 'business', 'market', 'tourism') then
    raise exception 'unknown showroom' using errcode = '22023';
  end if;
  v_area := case v_showroom when 'business' then 'business' when 'market' then 'market'
    when 'tourism' then 'tourism_events' end;
  v_places := case when v_showroom = 'home' then 15 else 7 end;
  v_province := req->>'province';
  if v_province is not null and not exists (select 1 from private.provinces p where p.id = v_province) then
    raise exception 'unknown province' using errcode = '22023';
  end if;
  v_city := req->>'city';
  if v_city is not null and (v_province is null or not exists (select 1 from private.cities c
      where c.id = v_city and c.province_id = v_province)) then
    raise exception 'city requires its province' using errcode = '22023';
  end if;

  with candidates as materialized (
    -- The showroom's posts: publicly live as in public search.
    select d.post_id, d.province_id, d.city_id, d.published_at
    from private.post_search_documents d
    where d.is_visible and d.published_at <= statement_timestamp()
      and (d.visible_until is null or d.visible_until > statement_timestamp())
      and (v_area is null or d.area = v_area)
      and exists (select 1 from private.public_eligible_posts e where e.id = d.post_id)
  ), shown as (
    select a.post_id, sum(case v_showroom when 'home' then a.showroom_home
        when 'business' then a.showroom_business when 'market' then a.showroom_market
        else a.showroom_tourism end) as n
    from private.post_activity_days a
    where a.day >= today - 6
    group by a.post_id
  ), average as (
    select coalesce((select sum(s.n) from shown s), 0)::numeric
      / nullif((select count(*) from candidates), 0) as n
  ), fair as (
    -- The fair share (at least 1), and how much of the video and likes
    -- nudges applies: none without appearances, all from 1 per post.
    select greatest(a.n, 1) as share, least(coalesce(a.n, 0), 1) as nudge
    from average a
  ), approved_before as (
    -- Recent posts that an earlier approval already put live once.
    select distinct m.post_id
    from private.moderation_log m
    join candidates c on c.post_id = m.post_id
    where c.published_at > statement_timestamp() - interval '72 hours'
      and m.edit_id is null and m.decision = 'approve' and m.decided_at < c.published_at
  ), scored as (
    select c.post_id, x.is_new,
      case when v_province is null or seen.n > 2 * f.share then 3
        when v_city is not null and c.city_id = v_city then 1
        when c.province_id = v_province then 2
        else 3 end as grp,
      (f.share - seen.n) / f.share
        + case when x.is_new
            then 1 - extract(epoch from statement_timestamp() - c.published_at) / 259200 else 0 end
        + f.nudge * (case when exists (select 1 from private.post_media pm
            join private.media_objects m on m.id = pm.object_id
            where pm.post_id = c.post_id and m.state = 'ready' and m.kind = 'video') then 0.15 else 0 end
          + least(0.15, 0.75 * (coalesce(t.likes, 0) + 1)::numeric / (coalesce(t.views, 0) + 20)))
        + (random() * 0.3)::numeric as score
    from candidates c
    cross join fair f
    left join shown s on s.post_id = c.post_id
    left join private.post_engagement_totals t on t.post_id = c.post_id
    -- Appearances count up to 3 fair shares, so no flood can bury a post deeper.
    cross join lateral (select least(coalesce(s.n, 0), 3 * f.share) as n) seen
    cross join lateral (select c.published_at > statement_timestamp() - interval '72 hours'
      and not exists (select 1 from approved_before b where b.post_id = c.post_id) as is_new) x
  ), ranked as (
    select r.*, row_number() over (partition by r.grp order by r.score desc, r.post_id) as rn
    from scored r
  )
  select
    coalesce(array_agg(r.post_id order by r.rn) filter (where r.grp = 1), '{}'),
    coalesce(array_agg(r.post_id order by r.rn) filter (where r.grp = 2), '{}'),
    coalesce(array_agg(r.post_id order by r.rn) filter (where r.grp = 3), '{}'),
    coalesce(array_agg(r.post_id) filter (where r.is_new), '{}')
  into q_city, q_province, q_rest, q_new
  from ranked r
  where r.rn <= v_places;

  for k in 1..v_places loop
    g := pattern[(k - 1) % 7 + 1];
    picked := null;
    -- The place's own group, else the next one along.
    for t in 0..2 loop
      h := (g - 1 + t) % 3 + 1;
      if taken[h] < cardinality(case h when 1 then q_city when 2 then q_province else q_rest end) then
        taken[h] := taken[h] + 1;
        picked := (case h when 1 then q_city when 2 then q_province else q_rest end)[taken[h]];
        exit;
      end if;
    end loop;
    exit when picked is null;
    chosen := chosen || picked;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('id', d.post_id, 'kind', d.kind, 'area', d.area,
      'category', d.category_key, 'activity', d.activity_key, 'title', d.title, 'summary', d.summary,
      'price_mode', d.price_mode, 'price_cents', d.price_cents::text, 'price_negotiable', d.price_negotiable,
      'province', d.province_id, 'condition', case when d.kind = 'listing' then d.facets->>'condition' end,
      'city', d.city_id, 'locality', d.locality_label, 'published_at', d.published_at,
      'is_new', d.post_id = any (q_new),
      'preview', jsonb_build_object(
        'image_key', (select m.object_key from private.post_media pm
          join private.media_objects m on m.id = pm.object_id
          where pm.post_id = d.post_id and m.state = 'ready' and m.kind = 'image'
          order by (pm.purpose = 'cover') desc, pm.position limit 1),
        'video_key', (select m.object_key from private.post_media pm
          join private.media_objects m on m.id = pm.object_id
          where pm.post_id = d.post_id and m.state = 'ready' and m.kind = 'video'
          order by pm.position limit 1)))
    order by x.place), '[]'::jsonb)
  into result
  from unnest(chosen) with ordinality x(post_id, place)
  join private.post_search_documents d on d.post_id = x.post_id;

  return jsonb_build_object('items', result);
end;
$function$;
alter function internal.showroom_feed(jsonb) owner to postgres;
revoke all on function internal.showroom_feed(jsonb) from public;
grant execute on function internal.showroom_feed(jsonb) to anon;
grant execute on function internal.showroom_feed(jsonb) to authenticated;

CREATE OR REPLACE FUNCTION internal.search_post_cards(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb; cards jsonb; presentation boolean:=false; frontend boolean:=false;
begin
  if p_request ? 'ids_only' then
    raise exception 'ids_only is not a card option' using errcode='22023';
  end if;
  if p_request ? 'presentation' then
    if jsonb_typeof(p_request->'presentation') is distinct from 'boolean' then
      raise exception 'invalid presentation option' using errcode='22023';
    end if;
    presentation := (p_request->>'presentation')::boolean;
  end if;
  if p_request ? 'frontend_presentation' then
      if jsonb_typeof(p_request->'frontend_presentation') is distinct from 'boolean' then raise exception 'invalid frontend presentation option' using errcode='22023'; end if;
      frontend:=(p_request->>'frontend_presentation')::boolean;
    end if;
    if frontend and not presentation then raise exception 'presentation option required' using errcode='22023'; end if;
    result := internal.search_posts(p_request-array['presentation','frontend_presentation']);
  select coalesce(jsonb_agg(item.value||jsonb_build_object('preview',jsonb_build_object(
    'image_key',(select m.object_key from private.post_media pm join private.media_objects m on m.id=pm.object_id
      where pm.post_id=(item.value->>'id')::uuid and m.state='ready' and m.kind='image'
      order by (pm.purpose='cover') desc,pm.position limit 1),
    'video_key',(select m.object_key from private.post_media pm join private.media_objects m on m.id=pm.object_id
      where pm.post_id=(item.value->>'id')::uuid and m.state='ready' and m.kind='video' order by pm.position limit 1)
  )) || case when presentation then jsonb_build_object('presentation',jsonb_build_object(
    'business_type',(select b.business_type from private.business_details b where b.post_id=(item.value->>'id')::uuid),
    'event_window',(select jsonb_build_object(
      'starts_at',to_char(e.starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'ends_at',to_char(e.ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'timezone',e.timezone) from private.event_details e where e.post_id=(item.value->>'id')::uuid)
  ) || case when frontend then jsonb_build_object('frontend',internal.frontend_post_presentation((item.value->>'id')::uuid)) else '{}'::jsonb end) else '{}'::jsonb end order by item.ordinality),'[]'::jsonb) into cards
  from jsonb_array_elements(result->'items') with ordinality item(value,ordinality);
  return jsonb_set(result,'{items}',cards) || case when presentation then jsonb_build_object('presentation_contract','restored-public-v1') else '{}'::jsonb end;
end;
$function$;
alter function internal.search_post_cards(jsonb) owner to postgres;
revoke all on function internal.search_post_cards(jsonb) from public;
grant execute on function internal.search_post_cards(jsonb) to anon;
grant execute on function internal.search_post_cards(jsonb) to authenticated;

drop function api.record_video_copies(uuid,uuid,boolean,boolean,text);
drop function api.video_copy_claim(uuid,uuid);
drop function api.claim_video_copy_jobs(integer);
drop function internal.record_video_copies(uuid,uuid,boolean,boolean,text);
drop function internal.video_copy_claim(uuid,uuid);
drop function internal.claim_video_copy_jobs(integer);
drop index private.media_objects_copy_due_idx;
alter table private.media_objects drop constraint media_objects_copy_keys_check;
alter table private.media_objects
  drop column light_key,
  drop column converted_key,
  drop column copy_token,
  drop column copy_lease_until,
  drop column copy_attempt,
  drop column copied_at;

commit;
