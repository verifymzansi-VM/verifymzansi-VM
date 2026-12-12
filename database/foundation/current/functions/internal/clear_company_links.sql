-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.clear_company_links()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  delete from private.account_companies where owner_id=new.user_id;
  delete from private.visit_alerts where owner_id=new.user_id;
  return new;
end$function$;
alter function internal.clear_company_links() owner to postgres;
revoke all on function internal.clear_company_links() from public;
