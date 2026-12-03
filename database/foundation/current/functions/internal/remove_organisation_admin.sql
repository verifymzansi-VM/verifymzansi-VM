-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.remove_organisation_admin(p_org uuid, p_account uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('organisation:manage'); o private.organisations;
begin
  perform internal.organisation_reason(p_reason);
  select * into o from private.organisations where id=p_org for update;
  actor:=internal.staff_actor('organisation:manage');
  -- An organisation always keeps an owner: removing the only owner hands
  -- ownership to the longest-serving other administrator; with none, an
  -- organisation that has not ended refuses (add a second administrator).
  if o.id is not null and exists(select 1 from private.organisation_admins a
      where a.organisation_id=p_org and a.account_id=p_account and a.role='owner')
    and not exists(select 1 from private.organisation_admins a where a.organisation_id=p_org
      and a.account_id<>p_account and a.role='owner') then
    if exists(select 1 from private.organisation_admins a where a.organisation_id=p_org and a.account_id<>p_account) then
      update private.organisation_admins set role='owner' where organisation_id=p_org and account_id=(
        select a.account_id from private.organisation_admins a where a.organisation_id=p_org and a.account_id<>p_account
        order by a.created_at,a.account_id limit 1);
    elsif o.programme_status<>'ended' then
      raise exception 'the only administrator cannot be removed; add a second administrator first'
        using errcode='PT409',detail='sole_organisation_owner';
    end if;
  end if;
  delete from private.organisation_admins where organisation_id=p_org and account_id=p_account;
  if not found then raise exception 'administrator not found' using errcode='PT404',detail='admin_unavailable'; end if;
  perform internal.record_organisation_event(p_org,actor,'admin_removed',p_account,p_reason);
  return jsonb_build_object('removed',true);
end;
$function$;
alter function internal.remove_organisation_admin(uuid,uuid,text) owner to postgres;
revoke all on function internal.remove_organisation_admin(uuid,uuid,text) from public;
grant execute on function internal.remove_organisation_admin(uuid,uuid,text) to authenticated;
