-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.viewed_scope(p private.posts)
 RETURNS bytea
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select sha256(convert_to(jsonb_build_array(p.owner_id,p.kind,p.area,p.category_key,p.activity_key,
    lower(btrim(p.title)),p.description,p.city_id,p.province_id,p.locality_label,
    (select data->>'location_address' from private.post_presentations where post_id=p.id),
    case when p.kind='listing' then jsonb_build_array(p.id,
      (select to_jsonb(d) from private.listing_details d where d.post_id=p.id),
      (select jsonb_agg(m.object_id order by m.purpose,m.position) from private.post_media m where m.post_id=p.id))
    end)::text,'UTF8'));
$function$;
alter function internal.viewed_scope(private.posts) owner to postgres;
revoke all on function internal.viewed_scope(private.posts) from public;
