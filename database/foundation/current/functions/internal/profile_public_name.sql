-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
