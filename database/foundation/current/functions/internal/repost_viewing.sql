-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.repost_viewing()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare prior private.frontend_business_checks; scope bytea;
begin
  if tg_op='DELETE' then
    select * into prior from private.frontend_business_checks b
      where b.business_id=old.id and b.owner_id=old.owner_id and b.kind='seen'
      and (b.status='approved' or b.revoked_at is not null)
      order by b.decided_at desc,b.id desc limit 1 for update;
    if prior.status='approved' and prior.expires_at>statement_timestamp() and prior.viewed_scope is not null then
      update private.frontend_business_checks set business_id=null where id=prior.id;
    end if;
    return old;
  end if;
  if new.status<>'live' or new.edit_of is not null or old.status='live' or
    exists(select 1 from private.frontend_business_checks b where b.business_id=new.id and b.kind='seen')
    then return new;end if;
  scope:=internal.viewed_scope(new);
  select * into prior from private.frontend_business_checks b
    where b.owner_id=new.owner_id and b.kind='seen' and b.viewed_scope=scope
      and (b.status='approved' or b.revoked_at is not null)
    order by b.decided_at desc,b.id desc limit 1 for update;
  if prior.status='approved' and prior.expires_at>statement_timestamp() and
    (prior.business_id is null or exists(select 1 from private.posts p where p.id=prior.business_id and p.status='archived'
      and not exists(select 1 from private.frontend_business_checks b where b.business_id=p.id and b.kind='seen'
        and b.id<>prior.id and (b.status='approved' or b.revoked_at is not null)))) then
    update private.frontend_business_checks set business_id=new.id where id=prior.id;
  end if;
  return new;
end$function$;
alter function internal.repost_viewing() owner to postgres;
revoke all on function internal.repost_viewing() from public;
