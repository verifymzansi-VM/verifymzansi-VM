-- api.get_my_package_options answered 42703 (record "k" has no field "id")
-- for an account invited to a package team: in
-- internal.get_my_package_options the 'invites' list used k both as the
-- function's record variable and as the alias of private.slot_packages, and
-- plpgsql read k.id as the variable's field. The alias is now sp; nothing
-- else changes.
--
-- One replaced body (internal.get_my_package_options()); no command, argument
-- or grant changes. ORDER: apply-first (any order works; the website reads the
-- same answer).
-- It refuses with 55000 unless the function has the body of
-- 20261201093857_b4_packages.sql (or this update's).
-- Read-only preflight: ../preflight/20261201130509_b4_package_options_alias.check.sql.
-- Rollback: ../rollback/20261201130509_b4_package_options_alias.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'
',E'
')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.get_my_package_options()');
  if body is null or body not in('5a764490c7581d54943af585b687cd74','edb47d4621e6765ec58f67ab3187addc') then
    raise exception 'package options alias precondition: internal.get_my_package_options() is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.get_my_package_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); k record; pkg private.slot_packages; result jsonb;
begin
  select n.* into k from internal.slot_package_now(actor) n;
  select p.* into pkg from private.slot_packages p where p.id = k.package_id;
  result := jsonb_build_object(
    'package', case when pkg.id is null then null else jsonb_build_object(
      'id', pkg.id, 'term_days', pkg.term_days, 'places', k.places, 'ends_at', k.ends_at,
      -- the grant to name in api.manage_plan_member for this package's team
      'team_entitlement_id', (select e.id from private.entitlements e where e.package_id = pkg.id
        and e.owner_id = actor and e.status = 'active' and e.starts_at <= statement_timestamp()
        and e.ends_at > statement_timestamp() order by e.ends_at desc, e.id limit 1),
      'team_max', 10,
      'team', coalesce((select jsonb_agg(jsonb_build_object('member_id', t.member_id,
          'name', coalesce(internal.profile_public_name(pr.display_name), 'Member'), 'email', u.email,
          'added_at', t.added_at) order by t.added_at, t.member_id)
        from (select m.member_id, min(m.created_at) as added_at from private.entitlement_members m
            join private.entitlements e on e.id = m.entitlement_id
          where e.package_id = pkg.id group by m.member_id) t
          join auth.users u on u.id = t.member_id
          left join private.profiles pr on pr.account_id = t.member_id), '[]'::jsonb),
      -- invitations not answered yet (they count toward team_max)
      'invited', coalesce((select jsonb_agg(jsonb_build_object('member_id', i.member_id, 'email', u.email,
          'invited_at', i.created_at) order by i.created_at, i.member_id)
        from private.package_team_invites i join auth.users u on u.id = i.member_id
        where i.package_id = pkg.id), '[]'::jsonb),
      'renew_from', k.ends_at - interval '14 days',
      'renew_open', internal.slot_package_renewal_end(actor, pkg.id) is not null
        and internal.slot_packages_on_sale(),
      'renewal_unit_price_cents', (select x.price_cents::text from internal.slot_package_term_plan(pkg.term_days) x),
      'online_limit_cents', internal.online_payment_max_cents()::text,
      'renewal', (select jsonb_build_object('slots', sum(e.slot_capacity)::integer, 'starts_at', min(e.starts_at),
          'ends_at', max(e.ends_at), 'cancel_requested_at', max(e.renewal_cancel_requested_at))
        from private.entitlements e where e.package_id = pkg.id and e.status = 'active'
          and e.starts_at > statement_timestamp()
        having count(*) > 0)) end,
    'member_of', coalesce((select jsonb_agg(jsonb_build_object('package_id', x.package_id,
        'owner_name', coalesce(internal.profile_public_name(pr.display_name), 'Member'), 'ends_at', x.ends_at)
        order by x.ends_at, x.package_id)
      from (select e.package_id, e.owner_id, max(e.ends_at) as ends_at from private.entitlement_members m
          join private.entitlements e on e.id = m.entitlement_id
        where m.member_id = actor and e.package_id is not null and e.status = 'active'
          and e.starts_at <= statement_timestamp() and e.ends_at > statement_timestamp()
        group by e.package_id, e.owner_id) x
        left join private.profiles pr on pr.account_id = x.owner_id), '[]'::jsonb),
    -- the package teams that invited the caller, while the package runs
    'invites', coalesce((select jsonb_agg(jsonb_build_object('package_id', i.package_id,
        'owner_name', coalesce(internal.profile_public_name(pr.display_name), 'Member'), 'ends_at', n.ends_at)
        order by i.created_at, i.package_id)
      from private.package_team_invites i join private.slot_packages sp on sp.id = i.package_id
        cross join lateral internal.slot_package_now(sp.owner_id) n
        left join private.profiles pr on pr.account_id = sp.owner_id
      where i.member_id = actor and n.package_id = sp.id), '[]'::jsonb));
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.get_my_package_options() owner to postgres;
revoke all on function internal.get_my_package_options() from public;
grant execute on function internal.get_my_package_options() to authenticated;

commit;
