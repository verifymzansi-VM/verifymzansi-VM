-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.staff_last_admin_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if old.role = 'admin' and old.revoked_at is null
    and (new.revoked_at is not null or new.role <> 'admin') then
    -- One admin role ends at a time. The check below is a new statement, so
    -- after waiting here it sees what the earlier change committed; only read
    -- committed does.
    if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
      raise exception 'end an admin role in a read committed transaction' using errcode = '55000';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.staff_roles:last_admin', 2408));
    -- Another admin must remain who can work now: the account and
    -- authenticator app conditions of internal.staff_actor.
    if not exists (select 1 from private.staff_roles r
        join private.current_account_access a on a.id = r.user_id
        where r.role = 'admin' and r.revoked_at is null and r.id <> old.id
          and exists (select 1 from auth.mfa_factors f where f.user_id = r.user_id
            and f.factor_type = 'totp' and f.status = 'verified')) then
      raise exception 'the last active administrator cannot be removed' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$;
alter function internal.staff_last_admin_guard() owner to postgres;
revoke all on function internal.staff_last_admin_guard() from public;
