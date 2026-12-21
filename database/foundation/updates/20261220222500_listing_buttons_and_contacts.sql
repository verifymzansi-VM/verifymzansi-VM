-- Public display choices and private, per-channel contact overrides.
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
         ,'primary_action','action_order','follow_network','app_store_url','play_store_url','order_url']) v) c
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
       ,'primary_action','action_order'])
     else e.value end as value
   from jsonb_each(case when jsonb_typeof(p_data)='object' then p_data else '{}'::jsonb end) e
   cross join (select p_kind='business' and p_data#>'{category_details,customer_access}' is not null
       and p_data#>'{category_details,customer_access,publishAddress}' is distinct from 'true'::jsonb as hidden) h
   where e.key=any(array['slug','location_town','location_address','store_number','map_directions','website',
       'social_links','services_offered','service_areas','business_details','category_details','operating_hours',
       'payment_methods_accepted','delivery_options','layout_template','event_details','business_id',
       'category_key','source_attributes','layout_width','layout_height','media_width','media_height',
       'ticket_price_cents','category_label'
       ,'primary_action','action_order'])
     and not (p_kind='listing' and e.key='location_address')
     and not (h.hidden and (e.key in('location_address','store_number')
       or (e.key='map_directions' and p_data->'public_pin' is distinct from 'true'::jsonb)))
 ) f where f.value is not null;
$function$;
alter function internal.public_post_presentation_data(text,jsonb) owner to postgres;
revoke all on function internal.public_post_presentation_data(text,jsonb) from public;

-- Retain account verification, listing eligibility and channel checks. Older posts
-- follow the current verified phone unless a separate number was explicitly set.
create or replace function internal.reveal_post_phone(p_post_id uuid, p_channel text)
returns text language plpgsql stable security definer set search_path to 'pg_catalog'
as $function$
declare number text;
begin
  if p_channel is null or p_channel not in ('call','whatsapp') then
    raise exception 'invalid channel' using errcode='22023';
  end if;
  select case when d.contacts->'custom' ? p_channel
    then internal.business_contact_number(d.data,d.contacts,p_channel)
    else f.phone end into number
  from private.public_eligible_posts eligible
    join private.posts p on p.id=eligible.id
    join private.verification_phone_proofs f on f.owner_id=p.owner_id and f.revoked_at is null
    left join private.post_presentations d on d.post_id=p.id
    left join private.post_contacts c on c.post_id=p.id
  where p.id=p_post_id and case when p.kind='business'
    then internal.business_contact_number(d.data,d.contacts,p_channel) is not null
    else p_channel=any(c.channels) end;
  return number;
end;
$function$;
alter function internal.reveal_post_phone(uuid,text) owner to postgres;
revoke all on function internal.reveal_post_phone(uuid,text) from public;
grant execute on function internal.reveal_post_phone(uuid,text) to service_role;
