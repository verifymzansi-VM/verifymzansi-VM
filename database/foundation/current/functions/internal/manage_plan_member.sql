-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.manage_plan_member(p_entitlement_id uuid, p_action text, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); ent private.entitlements; target uuid; r record; moved integer:=0;
begin
  if p_action not in ('add','remove') or length(btrim(coalesce(p_email,''))) not between 3 and 254 then
    raise exception 'invalid member command' using errcode='22023'; end if;
  select * into ent from private.entitlements e where e.id=p_entitlement_id and e.owner_id=actor for update;
  if found and ent.package_id is not null then
    -- B4: a Multi-listing package's team. The owner of the running package
    -- adds an account by its email (the member's own ID review is checked
    -- when they post) or removes one; at most 10 members, one kind. A member
    -- sits on every grant of the package that has not ended (later grants
    -- copy the team, trigger entitlements_package_team), so every check that
    -- reads the team by grant sees it.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||actor::text, 707));
    if not exists(select 1 from internal.slot_package_now(actor) n where n.package_id=ent.package_id)
      or internal.current_verified_identity(actor) is null then
      raise exception 'package team unavailable' using errcode='42501'; end if;
    if p_action='add' then
      select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
        and u.email_confirmed_at is not null and not u.is_anonymous and u.id<>actor
        and exists(select 1 from private.current_account_access a where a.id=u.id);
      if target is null then
        raise exception 'no account can join with this email' using errcode='22023', detail='package_member_unavailable'; end if;
      if not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id=m.entitlement_id
          where e.package_id=ent.package_id and m.member_id=target)
        and (select count(distinct m.member_id) from private.entitlement_members m
          join private.entitlements e on e.id=m.entitlement_id where e.package_id=ent.package_id)>=10 then
        raise exception 'a package team has at most 10 members' using errcode='PT409', detail='package_team_full'; end if;
      insert into private.entitlement_members(entitlement_id,member_id,added_by)
        select e.id,target,actor from private.entitlements e
        where e.package_id=ent.package_id and e.owner_id=actor and e.status='active' and e.ends_at>statement_timestamp()
        on conflict do nothing;
    else
      select m.member_id into target from private.entitlement_members m
        join private.entitlements e on e.id=m.entitlement_id join auth.users u on u.id=m.member_id
        where e.package_id=ent.package_id and lower(u.email)=lower(btrim(p_email)) limit 1;
      if target is null then
        raise exception 'not a member of this package' using errcode='22023', detail='package_member_unavailable'; end if;
      -- The posts the member holds in the package move to the owner and stay
      -- in the same place (decision 2), with their waiting edits and files;
      -- a post under a staff hold stays with the member and ends with its
      -- funding.
      perform pg_catalog.set_config('vm.post_owner_move', target::text||':'||actor::text, true);
      for r in
        select p.id from private.posts p
        where p.owner_id=target and p.edit_of is null
          and exists(select 1 from private.post_activations a join private.entitlements e on e.id=a.entitlement_id
            where a.post_id=p.id and a.released_at is null and e.package_id=ent.package_id)
          and not exists(select 1 from private.frontend_content_holds h where h.post_id=p.id and h.released_at is null)
        order by p.id for update of p
      loop
        update private.posts set owner_id=actor where edit_of=r.id and owner_id=target;
        update private.posts set owner_id=actor where id=r.id;
        update private.post_activations set owner_id=actor where post_id=r.id and released_at is null;
        update private.media_objects m set owner_id=actor
          where m.owner_id=target and m.id in (select x.object_id from private.post_media x join private.posts q on q.id=x.post_id
              where q.id=r.id or q.edit_of=r.id
            union select x.object_id from private.post_presentation_media x join private.posts q on q.id=x.post_id
              where q.id=r.id or q.edit_of=r.id)
            and not exists(select 1 from private.post_media y join private.posts z on z.id=y.post_id
              where y.object_id=m.id and z.owner_id=target)
            and not exists(select 1 from private.post_presentation_media y join private.posts z on z.id=y.post_id
              where y.object_id=m.id and z.owner_id=target);
        moved:=moved+1;
      end loop;
      perform pg_catalog.set_config('vm.post_owner_move', '', true);
      delete from private.entitlement_members m using private.entitlements e
        where e.id=m.entitlement_id and e.package_id=ent.package_id and m.member_id=target;
    end if;
    perform internal.price_draft_actor();
    return jsonb_build_object('success',true,'posts_moved',moved);
  end if;
  if not found or ent.slot_capacity<2 or ent.source<>'retail_paid' or ent.status<>'active' or ent.ends_at<=clock_timestamp()
    or internal.current_verified_identity(actor) is null then raise exception 'shared plan unavailable' using errcode='42501'; end if;
  if p_action='remove' then
    -- B4: an administrator is removed by the email on the plan, whatever their
    -- ID review now says.
    select m.member_id into target from private.entitlement_members m join auth.users u on u.id=m.member_id
      where m.entitlement_id=ent.id and lower(u.email)=lower(btrim(p_email));
    if target is null then raise exception 'verified member unavailable' using errcode='22023'; end if;
    delete from private.entitlement_members where entitlement_id=ent.id and member_id=target;
  else
    select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
      and u.email_confirmed_at is not null and u.id<>actor
      and exists(select 1 from private.current_account_access a where a.id=u.id)
      and internal.current_verified_identity(u.id) is not null;
    if target is null then raise exception 'verified member unavailable' using errcode='22023'; end if;
    if not exists(select 1 from private.entitlement_members where entitlement_id=ent.id and member_id=target)
      and exists(select 1 from private.entitlement_members where entitlement_id=ent.id) then
      raise exception 'shared plan member limit reached' using errcode='PT409'; end if;
    insert into private.entitlement_members(entitlement_id,member_id,added_by) values(ent.id,target,actor) on conflict do nothing;
  end if;
  perform internal.price_draft_actor();
  return jsonb_build_object('success',true);
end;
$function$;
alter function internal.manage_plan_member(uuid,text,text) owner to postgres;
revoke all on function internal.manage_plan_member(uuid,text,text) from public;
grant execute on function internal.manage_plan_member(uuid,text,text) to authenticated;
