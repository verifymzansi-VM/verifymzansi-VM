-- Main button, app links and "T. Dlamini" names (owner request, 11 December
-- 2026: contact buttons proposal, phases 2 and 3).
--
-- 1. The poster's main button. Every posting form now asks "What should
--    people do first?", with choices that fit its area: Market (WhatsApp,
--    Call, Send an enquiry, Visit website), Business (those plus Book online,
--    Order online and Get the app), Tourism (Book now first) and Events (Buy
--    tickets first). The choice is stored in each post's presentation as
--    before (no new table, column, command or argument): Business and Tourism
--    under category_details (primary_action, with app_store_url,
--    play_store_url and order_url beside it), Events under event_details
--    (primary_action) and Market listings at the top level (primary_action).
--    The public card read returns only the keys listed in
--    internal.public_post_presentation_data, so this update lists the new
--    ones (full body: the earlier list plus the new keys).
-- 2. Public names: internal.profile_public_name (full body) shows a person as
--    first initial and surname, "T. Dlamini", instead of "Thando D.", for
--    every member. Middle names are left out; a surname prefix stays with the
--    surname ("R. du Plessis", "P. van der Merwe"); a single name shows as it
--    is; a name whose surname is only an initial keeps the older form. Every
--    reader that shows a member's public name (post cards and pages, staff
--    screens, invoices and invoice requests, share postings) uses this
--    function, so all of them change together. The function becomes
--    plpgsql; its signature, volatility (immutable, parallel safe), owner and
--    grants are unchanged, and no index or stored column uses it.
--
-- Expand only: two replaced function bodies; no command, argument, grant,
-- table or stored row changes.
-- ORDER: website-first. Merge and deploy, then apply straight after. The new
-- website reads a name the database already shortened the same way in both
-- forms, so it is right before and after; the old website would shorten
-- "T. Dlamini" again to "T. D." on a listing page. Until the update is
-- applied, the new forms' main button and app links are saved but not yet
-- shown publicly (the bottom bar uses its usual buttons).
-- It refuses with 55000 unless both functions have their reviewed bodies (or
-- this update's).
-- Read-only preflight: ../preflight/20261211213000_main_button_and_surname_names.check.sql.
-- Rollback: ../rollback/20261211213000_main_button_and_surname_names.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare item record;
begin
  for item in select v.sig,v.allowed,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(v.sig)) as body
    from (values
      ('internal.public_post_presentation_data(text,jsonb)',array['a07fefcadbed5f09ec48986f583008df','c690f4489033058eda4c18999e184b38']),
      ('internal.profile_public_name(text)',array['4e5bc26d138b3abc6b7f33811e380c25','106fba74c82baf04184271147da7e781'])) v(sig,allowed)
  loop
    if item.body is null or not item.body=any(item.allowed) then
      raise exception 'main button and names precondition: % is not the reviewed body (%)',item.sig,coalesce(item.body,'absent')
        using errcode='55000';
    end if;
  end loop;
end$$;

CREATE OR REPLACE FUNCTION internal.public_post_presentation_data(p_kind text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 select coalesce(jsonb_object_agg(f.key,f.value),'{}'::jsonb) from (
   select e.key,case e.key
     when 'business_details' then internal.json_object_keys_only(e.value,array[
       'type','mall_name','mall_address','mall_summary','mall_photos','floor_or_wing','nearest_entrance',
       'parking_notes','street_address','suburb','landmark','walk_in_policy','building_name','suite_or_unit',
       'service_suburb','appointment_required','customer_pickup_allowed','visitor_notes','travel_radius_km',
       'callout_fee_from','emergency_callouts','primary_order_channel','order_url','delivery_regions',
       'support_response_time','market_name','stall_label','trading_days','trading_hours'
       ,'visitor_features'])
       - case when h.hidden then array['street_address','suite_or_unit'] else array[]::text[] end
     when 'category_details' then (select c.v-array['customer_access','business_profile']
         || case when a.v is null then '{}'::jsonb else jsonb_build_object('customer_access',a.v) end
         || case when b.v is null then '{}'::jsonb else jsonb_build_object('business_profile',b.v) end
       from (select internal.json_object_keys_only(e.value,array[
         'contact_methods','customer_access','business_profile','venue_photos','meeting_point','subcategory',
         'practice_number','medical_aid_accepted','accepted_medical_aids','brands_serviced','roadside_assistance',
         'registration_body','registration_number','virtual_consultations','accreditation','age_range',
         'dietary_options','seating_capacity','byob_allowed','halal_certified','liquor_license','emergency_callout',
         'free_quotes','star_rating','number_of_rooms','accommodation_types','check_in_time','check_out_time',
         'price_range','amenities','meal_options','languages_spoken','cancellation_policy','booking_url',
         'tgcsa_grading','minimum_stay_nights','child_policy','nearby_attractions','seasonal_pricing',
         'pets_allowed','smoking_allowed','treatment_types','activity_types','tour_duration','max_group_size',
         'difficulty_level','equipment_provided','whats_included','age_restriction','guided_tours','audio_guide',
         'visit_duration','services_offered','specializations','vehicle_types','delivery_collection',
         'min_driver_age','insurance_included','gps_available'
         ,'price_from_cents','price_unit','sleeps','bedrooms','beds','bathrooms','backup_utilities',
         'cancellation_free_days','opening_hours'
         ,'primary_action','app_store_url','play_store_url','order_url']) v) c
       cross join lateral (select internal.json_object_keys_only(c.v->'customer_access',array[
         'version','methods','premises','venue','serviceAreas','deliveryAreas','nationwide','publishAddress']) v) a
       cross join lateral (select internal.json_object_keys_only(c.v->'business_profile',array[
         'year_established','bbbee_level','languages_spoken','load_shedding_ready','number_of_employees']) v) b)
     when 'event_details' then internal.json_object_keys_only(e.value,array[
       'event_type','venue_name','venue_capacity','ticket_tiers','tickets_url','website','map_directions',
       'social_links','age_restriction','dress_code','lineup','parking_available','accessibility',
       'food_drinks_available','bring_your_own','recurring','rain_policy','early_bird_deadline',
       'group_discount_available'
       ,'doors_open','refund_policy','refund_days','ticket_sales','gate_payment'
       ,'primary_action'])
     else e.value end as value
   from jsonb_each(case when jsonb_typeof(p_data)='object' then p_data else '{}'::jsonb end) e
   cross join (select p_kind='business' and p_data#>'{category_details,customer_access}' is not null
       and p_data#>'{category_details,customer_access,publishAddress}' is distinct from 'true'::jsonb as hidden) h
   where e.key=any(array['slug','location_town','location_address','store_number','map_directions','website',
       'social_links','services_offered','service_areas','business_details','category_details','operating_hours',
       'payment_methods_accepted','delivery_options','layout_template','event_details','business_id',
       'category_key','source_attributes','layout_width','layout_height','media_width','media_height',
       'ticket_price_cents','category_label'
       ,'primary_action'])
     and not (p_kind='listing' and e.key='location_address')
     and not (h.hidden and e.key in('location_address','store_number','map_directions'))
 ) f where f.value is not null;
$function$;
alter function internal.public_post_presentation_data(text,jsonb) owner to postgres;
revoke all on function internal.public_post_presentation_data(text,jsonb) from public;

CREATE OR REPLACE FUNCTION internal.profile_public_name(p_display_name text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
declare
  words text[];
  n integer;
  surname_start integer;
  surname text;
begin
  -- Initial and surname, the formal South African style: "Thando Sipho
  -- Dlamini" shows as "T. Dlamini", "René du Plessis" as "R. du Plessis".
  -- Middle names are left out; a surname prefix stays with the surname. The
  -- website builds names the same way (src/lib/account/public-name.ts).
  if p_display_name is null then
    return null;
  end if;
  words := regexp_split_to_array(regexp_replace(p_display_name, '^\s+|\s+$', '', 'g'), '\s+');
  n := cardinality(words);
  if n < 2 then
    return p_display_name;
  end if;
  -- A surname given only as an initial ("Thando D.") keeps that older form.
  if words[n] ~ '^[[:alpha:]]\.?$' then
    return words[1] || ' ' || upper(left(words[n], 1)) || '.';
  end if;
  surname_start := n;
  while surname_start > 2 and lower(words[surname_start - 1]) = any (array[
      'van', 'der', 'den', 'de', 'du', 'le', 'la', 'von', 'da', 'di', 'dos', 'das', 'del', 'ter',
      'ten', 'te']) loop
    surname_start := surname_start - 1;
  end loop;
  surname := words[surname_start];
  for i in surname_start + 1 .. n loop
    surname := surname || ' ' || words[i];
  end loop;
  return upper(left(words[1], 1)) || '. ' || surname;
end;
$function$;
alter function internal.profile_public_name(text) owner to postgres;
revoke all on function internal.profile_public_name(text) from public;

commit;
