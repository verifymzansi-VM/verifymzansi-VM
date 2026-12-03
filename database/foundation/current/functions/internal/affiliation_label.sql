-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.affiliation_label(p_type text, p_organisation text, p_programme text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select case when p_type='participant'
    then 'Part of the '||coalesce(p_programme,p_organisation)||' programme'
    else 'Member of '||p_organisation end;
$function$;
alter function internal.affiliation_label(text,text,text) owner to postgres;
revoke all on function internal.affiliation_label(text,text,text) from public;

CREATE OR REPLACE FUNCTION internal.affiliation_label(p_type text, p_wording text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select case p_type when 'member' then 'Member' when 'affiliate' then 'Affiliated with' else p_wording end;
$function$;
alter function internal.affiliation_label(text,text) owner to postgres;
revoke all on function internal.affiliation_label(text,text) from public;
