-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.audit_reason(p_reason text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  -- A reason staff typed, as the audit log shows it: email addresses, phone
  -- numbers and 13-digit ID numbers are taken out. The record keeps them.
  select regexp_replace(regexp_replace(regexp_replace(p_reason,
    '[^[:space:]@<>()]+@[^[:space:]@<>()]+', '[email]', 'g'),
    '[0-9]{6}[ /-]?[0-9]{4}[ /-]?[0-9][ /-]?[0-9][ /-]?[0-9]', '[number]', 'g'),
    '(?<![0-9])(?![0-9]{2}[./-][0-9]{2}[./-][0-9]{4})([+][0-9]|(00)?27|0)([ ()./–-]{0,3}[0-9]){8,13}', '[number]', 'g');
$function$;
alter function internal.audit_reason(text) owner to postgres;
revoke all on function internal.audit_reason(text) from public;
