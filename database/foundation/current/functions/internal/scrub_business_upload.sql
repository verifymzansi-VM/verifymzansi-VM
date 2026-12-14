-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.scrub_business_upload()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if new.purpose='registration' and new.state='cleanup_required' and old.state<>new.state then
    delete from private.frontend_cipc_documents where artifact_id=new.id;
    delete from private.cipc_identity_files where artifact_id=new.id;
  end if;
  return new;
end$function$;
alter function internal.scrub_business_upload() owner to postgres;
revoke all on function internal.scrub_business_upload() from public;
