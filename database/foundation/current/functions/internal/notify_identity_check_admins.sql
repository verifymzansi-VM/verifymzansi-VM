-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.notify_identity_check_admins()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform internal.notify_account(r.user_id,'admin_identity_'||new.status,new.id,null,null)
    from private.staff_roles r join private.current_account_access a on a.id=r.user_id
    where r.role='admin' and r.revoked_at is null;
  return new;
end;
$function$;
alter function internal.notify_identity_check_admins() owner to postgres;
revoke all on function internal.notify_identity_check_admins() from public;
