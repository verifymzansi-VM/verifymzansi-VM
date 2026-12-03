-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.queue_organisation_email(p_kind text, p_subject uuid, p_owner uuid, p_key text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
    select p_kind,p_subject,p_owner,p_key
    where p_subject is not null and p_owner is not null
      and exists(select 1 from auth.users u where u.id=p_owner)
  on conflict(dedupe_key) do nothing;
$function$;
alter function internal.queue_organisation_email(text,uuid,uuid,text) owner to postgres;
revoke all on function internal.queue_organisation_email(text,uuid,uuid,text) from public;
