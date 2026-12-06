-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_staff_packages()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('payments:view'); result jsonb;
begin
  select jsonb_build_object('items', coalesce(jsonb_agg(x.item order by jsonb_array_length(x.item->'problems') > 0 desc,
      x.created_at desc, x.id), '[]'::jsonb))
    into result
  from (
    select k.id, k.created_at, jsonb_build_object(
      'id', k.id, 'owner_id', k.owner_id,
      'owner_name', internal.profile_public_name((select pr.display_name from private.profiles pr
        where pr.account_id = k.owner_id)),
      'term_days', k.term_days, 'slots_bought', k.slot_count,
      'places', coalesce(n.places, 0),
      'state', case when n.package_id is not null then 'running' else 'ended' end,
      'starts_at', (select min(e.starts_at) from private.entitlements e where e.package_id = k.id and e.status = 'active'),
      'ends_at', coalesce(n.ends_at, (select max(e.ends_at) from private.entitlements e
        where e.package_id = k.id and e.status = 'active' and e.starts_at <= statement_timestamp())),
      'posts', internal.slot_package_posts(k.id),
      'renewal', (select jsonb_build_object('slots', sum(e.slot_capacity)::integer, 'starts_at', min(e.starts_at),
          'ends_at', max(e.ends_at), 'cancel_requested_at', max(e.renewal_cancel_requested_at))
        from private.entitlements e where e.package_id = k.id and e.status = 'active'
          and e.starts_at > statement_timestamp() having count(*) > 0),
      'team', coalesce((select jsonb_agg(jsonb_build_object('member_id', t.member_id,
          'name', internal.profile_public_name(pr.display_name)) order by t.member_id)
        from (select distinct m.member_id from private.entitlement_members m
            join private.entitlements e on e.id = m.entitlement_id where e.package_id = k.id) t
          left join private.profiles pr on pr.account_id = t.member_id), '[]'::jsonb),
      'lines', coalesce((select jsonb_agg(jsonb_build_object('payment_id', pay.id,
          'merchant_reference', pay.merchant_reference, 'payment_line_id', l.id,
          'category', coalesce(pay.snapshot->>'category', 'slot_package'), 'slots', l.slot_count,
          'amount_cents', l.amount_cents::text, 'payment_status', pay.status, 'line_status', l.status,
          'grant_status', e.status, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'paid_at', pay.completed_at,
          'cancel_requested_at', e.renewal_cancel_requested_at)
          order by e.starts_at, e.id)
        from private.entitlements e join private.payments pay on pay.id = e.payment_id
          join private.payment_lines l on l.id = e.payment_line_id
        where e.package_id = k.id), '[]'::jsonb),
      'problems', to_jsonb(k.problems)) as item
    -- 291: the 200 shown are the packages with a problem first, then the
    -- newest, so a problem on an older package is never left out.
    from (select q.* from (select p.*, array_remove(array[
          case when internal.package_invoice_blocking(p.owner_id, null) is not null then 'invoice_unpaid' end,
          case when exists(select 1 from private.slot_package_move_failures f where f.package_id = p.id
            and f.last_failed_at >= statement_timestamp() - interval '15 minutes') then 'post_move_failing' end,
          case when exists(select 1 from private.entitlements e where e.package_id = p.id and e.status = 'active'
            and e.renewal_cancel_requested_at is not null) then 'renewal_refund_waiting' end], null) as problems
        from private.slot_packages p) q
      order by cardinality(q.problems) > 0 desc, q.created_at desc, q.id limit 200) k
      left join lateral (select s.* from internal.slot_package_now(k.owner_id) s where s.package_id = k.id) n on true
  ) x;
  if internal.staff_actor('payments:view') is distinct from actor then
    raise exception 'staff actor changed' using errcode='42501';
  end if;
  return result;
end;
$function$;
alter function internal.get_staff_packages() owner to postgres;
revoke all on function internal.get_staff_packages() from public;
grant execute on function internal.get_staff_packages() to authenticated;
