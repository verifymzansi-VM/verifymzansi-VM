-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION api.register_institution(p_name text, p_type text, p_website text, p_official_email text, p_letter_digest text, p_letter_mime text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.register_institution(p_name,p_type,p_website,p_official_email,p_letter_digest,p_letter_mime);
$function$;
alter function api.register_institution(text,text,text,text,text,text) owner to postgres;
revoke all on function api.register_institution(text,text,text,text,text,text) from public;
grant execute on function api.register_institution(text,text,text,text,text,text) to authenticated;
