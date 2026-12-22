-- Detail filters for tourism businesses and events in public search.
-- Expand only: no command, argument, table or response field is removed,
-- renamed or changed.
--
-- internal.search_posts(jsonb) (api.search_posts, api.search_post_cards and the
-- Tourism & Events page) accepts one new optional request field, `details`:
-- what a post says about itself in the posting form. It needs the category
-- events, or tourism_hospitality with an activity, because each activity has
-- its own questions. Everything it reads is already on the public post page
-- (internal.public_post_presentation_data), so it reveals nothing new.
--
--   Tourism: max_price_cents (the "from" price), price_unit, sleeps and
--   bedrooms (at least), accommodation_types, meal_options, amenities,
--   treatment_types, activity_types, services_offered, specializations,
--   vehicle_types (every option asked for), tgcsa_grading, tour_duration,
--   difficulty_level, visit_duration, pets_allowed, guided_tours,
--   insurance_included, delivery_collection.
--   Events: entry (free or paid), max_price_cents (the cheapest entry or
--   ticket price, as the page shows), event_date (one South African day),
--   age_restriction, accessibility (every option asked for),
--   parking_available, food_drinks_available.
--
-- A post that left an answer blank does not match a filter on it, except that
-- an event without an age restriction is for all ages, as the form says. Options
-- match in any case, because the edit form lets an owner type them. Unknown
-- names and malformed values are refused with 22023. A request without
-- `details` answers as before.
--
-- ORDER: apply-first. The website release sends `details` only when a visitor
-- uses one of the new filters; until this is applied such a search is refused.
-- Applying it first changes nothing for the live website.
-- It refuses with 55000 unless search_posts has the reviewed body, or the
-- update is already in place.
-- Read-only preflight: ../preflight/20261222060000_tourism_event_detail_filters.check.sql.
-- Rollback: ../rollback/20261222060000_tourism_event_detail_filters.down.sql.
begin;
set local lock_timeout='5s';

do $$
begin
  case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure('internal.search_posts(jsonb)'))
    when '186de04f6683692caf6c95014414383a', '189e27da5609c606b7b6c0eb9d968cbe' then null;
    else raise exception 'tourism and event detail filters precondition: internal.search_posts(jsonb) is not the reviewed body' using errcode='55000';
  end case;
end$$;

CREATE OR REPLACE FUNCTION internal.search_posts(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  req jsonb := coalesce(p_request, '{}');
  allowed text[] := array['q', 'sort', 'area', 'category', 'activity', 'province', 'city', 'price_mode',
    'min_price_cents', 'max_price_cents', 'condition', 'attributes', 'cursor', 'limit', 'offset', 'post_id', 'business_type', 'event_state', 'event_order', 'storefront', 'make',
    'organisation', 'programme', 'sponsored', 'kind', 'ids_only', 'details'];
  v_ids boolean := false;
  v_kind text;
  v_org_filter boolean := false;
  v_org uuid;
  v_programme uuid;
  v_sponsored boolean := false;
  v_sort text;
  v_offset integer := 0;
  v_post_id uuid;
  v_store uuid;
  v_store_package uuid;
  v_make text;
  v_business_type text;
  v_event_state text;
  v_event_order text;
  v_asof timestamptz := statement_timestamp();
  v_after_score numeric;
  v_limit integer := 24;
  v_q text;
  v_terms text[];
  v_tsquery tsquery;
  v_area text;
  v_category text;
  v_activity text;
  v_province text;
  v_city text;
  v_price_mode text;
  v_condition text;
  v_min bigint;
  v_max bigint;
  v_attrs jsonb := '{}';
  v_contains jsonb := '{}';
  v_ranges jsonb := '[]';
  v_texts jsonb := '[]'::jsonb;
  v_any jsonb := '[]'::jsonb;
  v_details jsonb := '{}'::jsonb;
  v_detail_kind text;
  v_detail_contains jsonb := '{}'::jsonb;
  v_detail_max bigint;
  v_entry text;
  v_all_ages boolean := false;
  v_sleeps integer;
  v_bedrooms integer;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_signature text;
  v_cursor jsonb;
  v_after_at timestamptz;
  v_after_id uuid;
  f record;
  attr record;
  v_items jsonb;
  v_total bigint;
  v_facets jsonb;
  v_has_more boolean;
begin
  if jsonb_typeof(req) <> 'object' or octet_length(req::text) > 4096 then
    raise exception 'invalid search request' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(req) k where k <> all (allowed)) then
    raise exception 'unknown search filter' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e where e.key not in ('attributes', 'details', 'limit', 'offset', 'min_price_cents', 'max_price_cents', 'sponsored', 'ids_only')
      and jsonb_typeof(e.value) <> 'string') then
    raise exception 'search filters must be strings' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e where e.key in ('sponsored', 'ids_only')
      and jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'sponsored and ids_only must be true or false' using errcode = '22023';
  end if;
  v_ids := coalesce((req->>'ids_only')::boolean, false);

  if req ? 'limit' then
    if jsonb_typeof(req->'limit') <> 'number' or (req->>'limit') !~ '^[0-9]{1,3}$'
      or (req->>'limit')::integer not between 1 and (case when v_ids then 200 else 48 end) then
      raise exception 'limit must be 1 to 48, or 1 to 200 with ids_only' using errcode = '22023';
    end if;
    v_limit := (req->>'limit')::integer;
  end if;

  if req ? 'offset' then
    if jsonb_typeof(req->'offset') <> 'number' or (req->>'offset') !~ '^[0-9]{1,6}$'
      -- 100 pages; an organisation's list is small, so its pages are not capped.
      or ((req->>'offset')::integer > 4800 and not req ? 'organisation') or req ? 'cursor' then
      raise exception 'invalid page offset' using errcode='22023';
    end if;
    v_offset := (req->>'offset')::integer;
  end if;
  if req ? 'post_id' then
    if req->>'post_id' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid post id' using errcode='22023';
    end if;
    v_post_id := (req->>'post_id')::uuid;
  end if;
  -- A business's storefront: the live Market listings of the package it
  -- represents (internal.storefront_package). A business without one has none.
  if req ? 'storefront' then
    if req->>'storefront' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid storefront' using errcode='22023';
    end if;
    v_store := (req->>'storefront')::uuid;
    v_store_package := internal.storefront_package(v_store);
  end if;
  -- A vehicle make, matched exactly (any case); only inside a storefront.
  v_make := req->>'make';
  if v_make is not null and (v_store is null or length(v_make) not between 1 and 80) then
    raise exception 'make filter requires a storefront' using errcode='22023';
  end if;
  v_kind := req->>'kind';
  if v_kind is not null and v_kind not in ('listing','business','event') then
    raise exception 'unknown post kind' using errcode='22023';
  end if;
  -- One listed organisation's supported posts (an unknown or unlisted slug
  -- matches nothing), optionally one of its programmes or its sponsored posts.
  if req ? 'organisation' then
    if req->>'organisation' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(req->>'organisation') > 60 then
      raise exception 'invalid organisation' using errcode='22023';
    end if;
    v_org_filter := true;
    select o.id into v_org from private.organisations o
      where o.slug = req->>'organisation' and internal.organisation_listed(o);
  end if;
  if (req ? 'programme' or req ? 'sponsored') and not v_org_filter then
    raise exception 'programme and sponsored filters require an organisation' using errcode='22023';
  end if;
  if req ? 'programme' then
    if req->>'programme' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid programme' using errcode='22023';
    end if;
    v_programme := (req->>'programme')::uuid;
  end if;
  v_sponsored := coalesce((req->>'sponsored')::boolean, false);
  v_business_type := req->>'business_type';
  if v_business_type is not null and v_business_type not in
    ('mall_store','standalone_shop','home_business','mobile_service','online_only','market_stall') then
    raise exception 'invalid business type' using errcode='22023';
  end if;
  v_event_state := req->>'event_state';
  if v_event_state is not null and v_event_state not in ('active','upcoming','ongoing','ended','all') then
    raise exception 'invalid event state' using errcode='22023';
  end if;
  v_event_order := req->>'event_order';
  if v_event_order is not null and v_event_order not in ('start_asc','end_desc') then
    raise exception 'invalid event order' using errcode='22023';
  end if;
  if (v_event_order is not null or req->>'sort' in ('price_asc','price_desc')) and not(req ? 'offset') then
    raise exception 'this ordering requires page offsets' using errcode='22023';
  end if;

  if req ? 'q' then
    v_q := lower(normalize(req->>'q', NFKC));
    if length(v_q) > 200 then raise exception 'query too long' using errcode = '22023'; end if;
    select array_agg(m[1]) into v_terms from regexp_matches(v_q, '([[:alnum:]]+)', 'g') m;
    if coalesce(cardinality(v_terms), 0) > 8 or exists (select 1 from unnest(v_terms) t where length(t) > 40) then
      raise exception 'too many or too long search terms' using errcode = '22023';
    end if;
    if coalesce(cardinality(v_terms), 0) > 0 then
      -- Any-term query used only for ranking; matching requires every term.
      v_tsquery := to_tsquery('simple', array_to_string(array(select t || ':*' from unnest(v_terms) t), ' | '));
    else
      v_terms := null;
    end if;
  end if;
  v_sort := coalesce(req->>'sort', case when v_terms is null then 'newest' else 'relevance' end);
  if v_sort not in ('relevance', 'newest', 'price_asc', 'price_desc') or (v_sort = 'relevance' and v_terms is null) then
    raise exception 'sort must be relevance (with a query) or newest' using errcode = '22023';
  end if;

  v_area := req->>'area';
  if v_area is not null and v_area not in ('market', 'business', 'tourism_events') then
    raise exception 'unknown area' using errcode = '22023';
  end if;
  v_category := req->>'category';
  if v_category is not null and not exists (select 1 from private.categories c where c.key = v_category
      and (v_area is null or c.area = v_area)) then
    raise exception 'unknown category for this area' using errcode = '22023';
  end if;
  v_activity := req->>'activity';
  if v_activity is not null and (v_category is null or not exists (select 1 from private.category_activities a
      where a.category_key = v_category and a.key = v_activity)) then
    raise exception 'activity requires its category' using errcode = '22023';
  end if;
  v_province := req->>'province';
  if v_province is not null and not exists (select 1 from private.provinces p where p.id = v_province) then
    raise exception 'unknown province' using errcode = '22023';
  end if;
  v_city := req->>'city';
  if v_city is not null and (v_province is null or not exists (select 1 from private.cities c
      where c.id = v_city and c.province_id = v_province)) then
    raise exception 'city requires its province' using errcode = '22023';
  end if;
  v_price_mode := req->>'price_mode';
  v_condition := req->>'condition';
  if v_condition is not null and v_condition not in ('new','like_new','good','fair','for_parts') then
    raise exception 'unknown listing condition' using errcode='22023';
  end if;
  if v_price_mode is not null and v_price_mode not in ('amount', 'free', 'on_request') then
    raise exception 'unknown price mode' using errcode = '22023';
  end if;
  for f in select k, req->k as v from unnest(array['min_price_cents', 'max_price_cents']) k where req ? k loop
    if jsonb_typeof(f.v) <> 'number' or (f.v #>> '{}') !~ '^[0-9]{1,12}$' then
      raise exception 'price bounds must be whole cents' using errcode = '22023';
    end if;
  end loop;
  v_min := (req->>'min_price_cents')::bigint;
  v_max := (req->>'max_price_cents')::bigint;
  if (v_min is not null or v_max is not null) then
    if v_price_mode is distinct from 'amount' then
      raise exception 'price ranges apply to amount prices only' using errcode = '22023';
    end if;
    if v_min > v_max then raise exception 'minimum exceeds maximum' using errcode = '22023'; end if;
  end if;

  if req ? 'attributes' then
    v_attrs := req->'attributes';
    if jsonb_typeof(v_attrs) <> 'object' then raise exception 'attributes must be an object' using errcode = '22023'; end if;
    if v_attrs <> '{}' and v_category is null then
      raise exception 'attribute filters require a category' using errcode = '22023';
    end if;
    if v_condition is not null and v_attrs ? 'condition'
      and v_attrs->>'condition' is distinct from v_condition then
      raise exception 'conflicting condition filters' using errcode='22023';
    end if;
    for attr in select e.key, e.value from jsonb_each(v_attrs) e loop
      select cf.* into f from private.category_fields cf
        where cf.category_key = v_category and cf.key = attr.key and cf.facet_kind is not null;
      if not found then
        -- A text or combobox field (make, brand, colour, ...) is not a facet:
        -- it matches a case-insensitive part of the listing's own value, as
        -- the chosen frontend's search matched it. Listing fields are public.
        select cf.* into f from private.category_fields cf
          where cf.category_key = v_category and cf.key = attr.key and cf.renderer in ('text', 'combobox');
        if not found then raise exception 'unknown attribute filter' using errcode = '22023'; end if;
        if jsonb_typeof(attr.value) <> 'string' or length(btrim(attr.value #>> '{}')) not between 1 and 200 then
          raise exception 'text filter expected' using errcode = '22023';
        end if;
        v_texts := v_texts || jsonb_build_array(jsonb_build_object('key', attr.key,
          'value', lower(btrim(attr.value #>> '{}'))));
        continue;
      end if;
      if f.facet_kind = 'boolean' then
        if jsonb_typeof(attr.value) <> 'boolean' then raise exception 'boolean filter expected' using errcode = '22023'; end if;
        v_contains := v_contains || jsonb_build_object(attr.key, attr.value);
      elsif f.facet_kind = 'contains' and jsonb_typeof(attr.value) = 'array' then
        -- Several ticked options match a listing with any of them, as the
        -- chosen frontend's search matched them.
        if jsonb_array_length(attr.value) not between 1 and 20 or exists(select 1
            from jsonb_array_elements(attr.value) o
            where jsonb_typeof(o) <> 'string' or not coalesce(f.validation->'enum' ? (o #>> '{}')
              or f.validation->'items'->'enum' ? (o #>> '{}'), false)) then
          raise exception 'unknown attribute choice' using errcode = '22023';
        end if;
        v_any := v_any || jsonb_build_array(jsonb_build_object('key', attr.key, 'values', attr.value));
      elsif f.facet_kind in ('choice', 'contains') then
        if jsonb_typeof(attr.value) <> 'string' or not coalesce(f.validation->'enum' ? (attr.value #>> '{}')
            or f.validation->'items'->'enum' ? (attr.value #>> '{}'), false) then
          raise exception 'unknown attribute choice' using errcode = '22023';
        end if;
        v_contains := v_contains || jsonb_build_object(attr.key,
          case when f.facet_kind = 'contains' then jsonb_build_array(attr.value) else attr.value end);
      else
        if jsonb_typeof(attr.value) <> 'object' or exists (select 1 from jsonb_object_keys(attr.value) k where k not in ('min', 'max'))
          or exists (select 1 from jsonb_each(attr.value) b where jsonb_typeof(b.value) <> 'number')
          or (attr.value->>'min')::numeric > (attr.value->>'max')::numeric then
          raise exception 'range filter expected' using errcode = '22023';
        end if;
        v_ranges := v_ranges || jsonb_build_array(jsonb_build_object('key', attr.key,
          'min', attr.value->'min', 'max', attr.value->'max'));
      end if;
    end loop;
  end if;

  -- What a tourism business or an event says about itself: the answers its
  -- public page shows (internal.public_post_presentation_data). A tourism
  -- business answers the questions of its own activity, so that is required.
  if req ? 'details' then
    v_details := req->'details';
    if jsonb_typeof(v_details) <> 'object' then raise exception 'details must be an object' using errcode = '22023'; end if;
    if v_details <> '{}' and not coalesce(v_category = 'events'
        or (v_category = 'tourism_hospitality' and v_activity is not null), false) then
      raise exception 'detail filters require events or a tourism activity' using errcode = '22023';
    end if;
    for attr in select e.key, e.value from jsonb_each(v_details) e loop
      v_detail_kind := case
        when attr.key = 'max_price_cents' then 'price'
        when v_category = 'events' then case
          when attr.key = 'age_restriction' then 'choice'
          when attr.key = 'accessibility' then 'list'
          when attr.key in ('parking_available', 'food_drinks_available') then 'yes'
          when attr.key in ('entry', 'event_date') then attr.key end
        else case
          when attr.key in ('price_unit', 'tgcsa_grading', 'tour_duration', 'difficulty_level', 'visit_duration') then 'choice'
          when attr.key in ('accommodation_types', 'meal_options', 'amenities', 'treatment_types', 'activity_types',
            'services_offered', 'specializations', 'vehicle_types') then 'list'
          when attr.key in ('pets_allowed', 'guided_tours', 'insurance_included', 'delivery_collection') then 'yes'
          when attr.key in ('sleeps', 'bedrooms') then 'least' end
        end;
      if v_detail_kind is null then
        raise exception 'unknown detail filter' using errcode = '22023';
      elsif v_detail_kind = 'choice' then
        if jsonb_typeof(attr.value) <> 'string' or length(attr.value #>> '{}') not between 1 and 80 then
          raise exception 'detail choice expected' using errcode = '22023';
        end if;
        -- The form's blank age answer reads "No restriction", so it is all ages too.
        if attr.key = 'age_restriction' and attr.value #>> '{}' = 'all_ages' then v_all_ages := true;
        else v_detail_contains := v_detail_contains || jsonb_build_object(attr.key, attr.value); end if;
      elsif v_detail_kind = 'list' then
        -- Every option asked for must be offered.
        if jsonb_typeof(attr.value) <> 'array' then raise exception 'detail list expected' using errcode = '22023'; end if;
        if jsonb_array_length(attr.value) not between 1 and 20 or exists (select 1 from jsonb_array_elements(attr.value) o
            where jsonb_typeof(o) <> 'string' or length(o #>> '{}') not between 1 and 80) then
          raise exception 'detail list expected' using errcode = '22023';
        end if;
        v_detail_contains := v_detail_contains || jsonb_build_object(attr.key, attr.value);
      elsif v_detail_kind = 'yes' then
        if attr.value <> 'true' then raise exception 'detail filter must be true' using errcode = '22023'; end if;
        v_detail_contains := v_detail_contains || jsonb_build_object(attr.key, true);
      elsif v_detail_kind = 'least' then
        if jsonb_typeof(attr.value) <> 'number' or (attr.value #>> '{}') !~ '^[1-9][0-9]{0,2}$' then
          raise exception 'detail minimum must be 1 to 999' using errcode = '22023';
        end if;
        if attr.key = 'sleeps' then v_sleeps := (attr.value #>> '{}')::integer;
        else v_bedrooms := (attr.value #>> '{}')::integer; end if;
      elsif v_detail_kind = 'price' then
        if jsonb_typeof(attr.value) <> 'number' or (attr.value #>> '{}') !~ '^[0-9]{1,12}$' then
          raise exception 'price bounds must be whole cents' using errcode = '22023';
        end if;
        v_detail_max := (attr.value #>> '{}')::bigint;
      elsif v_detail_kind = 'entry' then
        if attr.value not in ('"free"', '"paid"') then raise exception 'entry must be free or paid' using errcode = '22023'; end if;
        v_entry := attr.value #>> '{}';
      else
        -- One South African calendar day.
        if jsonb_typeof(attr.value) <> 'string' or (attr.value #>> '{}') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then
          raise exception 'invalid event date' using errcode = '22023';
        end if;
        begin
          v_day_start := (attr.value #>> '{}')::date::timestamp at time zone 'Africa/Johannesburg';
        exception when others then
          raise exception 'invalid event date' using errcode = '22023';
        end;
        v_day_end := v_day_start + interval '24 hours';
      end if;
    end loop;
    if v_detail_contains <> '{}' then
      v_detail_contains := jsonb_build_object(
        case when v_category = 'events' then 'event_details' else 'category_details' end, v_detail_contains);
      -- An owner can type an option on the edit form, in any case.
      v_detail_contains := lower(v_detail_contains::text)::jsonb;
    end if;
  end if;

  -- The cursor is bound to every filter so a page can never continue a different query.
  v_signature := md5((req - 'cursor' - 'limit')::text);
  if req ? 'cursor' then
    begin
      v_cursor := convert_from(decode(translate(req->>'cursor', '-_', '+/'), 'base64'), 'UTF8')::jsonb;
      v_after_at := (v_cursor->>'at')::timestamptz;
      v_after_id := (v_cursor->>'id')::uuid;
      v_asof := (v_cursor->>'asof')::timestamptz;
      v_after_score := (v_cursor->>'score')::numeric;
    exception when others then
      raise exception 'invalid cursor' using errcode = '22023';
    end;
    if v_cursor->>'sig' is distinct from v_signature or v_cursor->>'sort' is distinct from v_sort
      or v_after_at is null or v_after_id is null or v_asof is null
      or (v_sort = 'relevance' and v_after_score is null) then
      raise exception 'cursor does not match this search' using errcode = '22023';
    end if;
  end if;

  with matches as materialized (
    select d.*, e.starts_at as event_starts_at, e.ends_at as event_ends_at,
      case when v_sort = 'relevance' then round((
        0.75 * (ts_rank(d.document, v_tsquery, 32)
          + coalesce((select avg(extensions.word_similarity(t, d.search_text)) from unnest(v_terms) t), 0)) / 2
        + 0.25 / (1 + greatest(extract(epoch from (v_asof - d.published_at)), 0) / 2592000.0)
      )::numeric, 6) end as score
    from private.post_search_documents d
    left join private.business_details b on b.post_id=d.post_id
    left join private.event_details e on e.post_id=d.post_id
    where d.is_visible
      and exists(select 1 from private.public_eligible_posts eligible where eligible.id=d.post_id)
      and (v_post_id is null or d.post_id=v_post_id)
      and (v_store is null or (d.kind='listing' and exists(select 1 from private.post_activations a
        join private.entitlements c on c.id=a.entitlement_id
        where a.post_id=d.post_id and a.released_at is null and c.package_id=v_store_package)))
      and (v_make is null or exists(select 1 from private.listing_details ld
        where ld.post_id=d.post_id and lower(ld.attributes->>'make')=lower(v_make)))
      and (v_kind is null or d.kind=v_kind)
      -- The organisation's tagged posts in every section: the owner's link
      -- and internal.organisation_tag_visible (the same rule as the tag).
      and (not v_org_filter or (exists(select 1 from private.organisation_affiliations af
        join private.posts op on op.owner_id=af.account_id
        where af.organisation_id=v_org and op.id=d.post_id and af.status='active'
          and (v_programme is null or af.programme_id=v_programme))
        and internal.organisation_tag_visible(d.post_id,v_org)))
      and (not v_sponsored or exists(select 1 from private.post_activations sa
        join private.entitlements se on se.id=sa.entitlement_id and se.source='sponsorship'
        join private.organisation_sponsorships sp on sp.id=se.sponsorship_id
        where sa.post_id=d.post_id and sa.released_at is null and sp.organisation_id=v_org and sp.status='active'
          and sp.starts_at<=statement_timestamp() and sp.ends_at>statement_timestamp()))
      and (v_business_type is null or (d.kind='business' and b.business_type=v_business_type))
      and (v_event_state is null or (d.kind='event' and (
        v_event_state='all'
        or (v_event_state='active' and e.ends_at>=statement_timestamp())
        or (v_event_state='upcoming' and e.starts_at>statement_timestamp())
        or (v_event_state='ongoing' and e.starts_at<=statement_timestamp() and e.ends_at>=statement_timestamp())
        or (v_event_state='ended' and e.ends_at<statement_timestamp()))))
      and d.published_at <= v_asof
      and (d.visible_until is null or d.visible_until > statement_timestamp())
      and (v_terms is null or not exists (
        select 1 from unnest(v_terms) t
        where not (d.document @@ to_tsquery('simple', t || ':*')
          or (length(t) >= 4 and extensions.word_similarity(t, d.search_text) >= 0.5))))
      and (v_area is null or d.area = v_area)
      and (v_activity is null or d.activity_key = v_activity)
      and (v_province is null or d.province_id = v_province)
      and (v_city is null or d.city_id = v_city)
      and (v_price_mode is null or d.price_mode = v_price_mode)
      and (v_condition is null or (d.kind='listing' and d.facets->>'condition'=v_condition))
      and (v_min is null or d.price_cents >= v_min)
      and (v_max is null or d.price_cents <= v_max)
      and (v_contains = '{}' or d.facets @> v_contains)
      and not exists(select 1 from jsonb_array_elements(v_any) a
        where not exists(select 1 from jsonb_array_elements_text(a->'values') v
          where d.facets->(a->>'key') ? v))
      and (v_texts = '[]' or exists(select 1 from private.listing_details ld
        where ld.post_id=d.post_id and not exists(select 1 from jsonb_array_elements(v_texts) t
          where strpos(lower(coalesce(ld.attributes->>(t->>'key'), '')), t->>'value') = 0)))
      -- A post that left an answer blank does not match a filter on it.
      and (v_details = '{}' or (d.category_key = v_category and exists (
        select 1 from (select coalesce((select stored.data from private.post_presentations stored
          where stored.post_id = d.post_id), '{}') as data) pp
        cross join lateral (select
          -- The price the page shows: a tourism "from" price, or an event's
          -- cheapest entry or ticket price above zero, else its free entry.
          case when v_category = 'events' then (select coalesce(min(p.cents) filter (where p.cents > 0), min(p.cents))
              from (select case when jsonb_typeof(o.value) = 'number' then (o.value #>> '{}')::numeric end as cents
                from (select pp.data->'ticket_price_cents' as value
                  union all select t.value->'price_cents' from jsonb_array_elements(
                    case when jsonb_typeof(pp.data #> '{event_details,ticket_tiers}') = 'array'
                      then pp.data #> '{event_details,ticket_tiers}' else '[]' end) t) o) p)
            when jsonb_typeof(pp.data #> '{category_details,price_from_cents}') = 'number'
            then (pp.data #>> '{category_details,price_from_cents}')::numeric end as price,
          case when jsonb_typeof(pp.data #> '{category_details,sleeps}') = 'number'
            then (pp.data #>> '{category_details,sleeps}')::numeric end as sleeps,
          case when jsonb_typeof(pp.data #> '{category_details,bedrooms}') = 'number'
            then (pp.data #>> '{category_details,bedrooms}')::numeric end as bedrooms) answer
        where (v_detail_contains = '{}' or lower(jsonb_build_object('category_details', pp.data->'category_details',
            'event_details', pp.data->'event_details')::text)::jsonb @> v_detail_contains)
          and (not v_all_ages or coalesce(pp.data #>> '{event_details,age_restriction}', '') in ('', 'all_ages'))
          and (v_detail_max is null or answer.price <= v_detail_max)
          and (v_entry is null or (v_entry = 'free' and answer.price = 0) or (v_entry = 'paid' and answer.price > 0))
          and (v_sleeps is null or answer.sleeps >= v_sleeps)
          and (v_bedrooms is null or answer.bedrooms >= v_bedrooms))
        and (v_day_start is null or (e.starts_at < v_day_end and e.ends_at > v_day_start))))
      and not exists (
        select 1 from jsonb_array_elements(v_ranges) r
        where not (jsonb_typeof(d.facets->(r->>'key')) = 'number'
          and (r->'min' is null or (d.facets->>(r->>'key'))::numeric >= (r->>'min')::numeric)
          and (r->'max' is null or (d.facets->>(r->>'key'))::numeric <= (r->>'max')::numeric))
      )
  ),
  scoped as (
    select * from matches m where v_category is null or m.category_key = v_category
  ),
  page as materialized (
    select * from scoped s
    where v_after_at is null
      or (v_sort = 'newest' and (s.published_at, s.post_id) < (v_after_at, v_after_id))
      or (v_sort = 'relevance' and (s.score, s.published_at, s.post_id) < (v_after_score, v_after_at, v_after_id))
    order by case when v_sort = 'relevance' then s.score end desc nulls last,
      case when v_event_order='start_asc' then s.event_starts_at end asc nulls last,
      case when v_event_order='end_desc' then s.event_ends_at end desc nulls last,
      case when v_sort='price_asc' then s.price_cents end asc nulls last,
      case when v_sort='price_desc' then s.price_cents end desc nulls last,
      s.published_at desc, s.post_id desc
    limit v_limit + 1 offset v_offset
  )
  select
    (select jsonb_object_agg(x.category_key, x.n)
      from (select m.category_key, count(*) n from matches m group by m.category_key) x),
    (select count(*) from scoped),
    (select coalesce(jsonb_agg(jsonb_build_object('id', p.post_id, 'kind', p.kind, 'area', p.area,
        'category', p.category_key, 'activity', p.activity_key, 'title', p.title, 'summary', p.summary,
        'price_mode', p.price_mode, 'price_cents', p.price_cents::text, 'price_negotiable', p.price_negotiable, 'province', p.province_id,
        'condition', case when p.kind='listing' then p.facets->>'condition' end,
        'city', p.city_id, 'locality', p.locality_label, 'published_at', p.published_at,
        'score', p.score::text)
        order by case when v_sort = 'relevance' then p.score end desc nulls last,
          case when v_event_order='start_asc' then p.event_starts_at end asc nulls last,
          case when v_event_order='end_desc' then p.event_ends_at end desc nulls last,
          case when v_sort='price_asc' then p.price_cents end asc nulls last,
          case when v_sort='price_desc' then p.price_cents end desc nulls last,
          p.published_at desc, p.post_id desc), '[]') from page p),
    (select count(*) > v_limit from page)
  into v_facets, v_total, v_items, v_has_more;
  if v_has_more then
    v_items := v_items - v_limit;
  end if;

  return jsonb_build_object(
    'items', case when v_ids then (select coalesce(jsonb_agg(x.item->'id' order by x.n), '[]')
      from jsonb_array_elements(v_items) with ordinality x(item, n)) else v_items end,
    'sort', v_sort,
    'total', v_total,
    'facets', jsonb_build_object('categories', coalesce(v_facets, '{}')),
    'next_cursor', case when v_has_more and not(req ? 'offset') then
      translate(encode(convert_to(jsonb_build_object('at', v_items->(v_limit - 1)->>'published_at',
        'id', v_items->(v_limit - 1)->>'id', 'score', v_items->(v_limit - 1)->>'score',
        'sort', v_sort, 'asof', v_asof, 'sig', v_signature)::text, 'UTF8'), 'base64'), E'+/\n', '-_')
      end
  );
end;
$function$;
alter function internal.search_posts(jsonb) owner to postgres;
revoke all on function internal.search_posts(jsonb) from public;
grant execute on function internal.search_posts(jsonb) to anon;
grant execute on function internal.search_posts(jsonb) to authenticated;

commit;
