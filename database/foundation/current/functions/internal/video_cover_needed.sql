-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.video_cover_needed(p_object_id uuid, p_claim_token uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_object_id is null or p_claim_token is null
      or internal.video_copy_claim(p_object_id, p_claim_token) is null then
    raise exception 'copy claim not found' using errcode = 'PT409';
  end if;
  return exists (select 1 from internal.video_cover_posts(p_object_id));
end;
$function$;
alter function internal.video_cover_needed(uuid,uuid) owner to postgres;
revoke all on function internal.video_cover_needed(uuid,uuid) from public;
grant execute on function internal.video_cover_needed(uuid,uuid) to service_role;
