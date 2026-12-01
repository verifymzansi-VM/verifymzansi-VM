-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.account_closure_credit_lines(p_user uuid, p_closed timestamp with time zone, p_notice_from timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare lines jsonb; suggested bigint;
begin
  with facts as (
    select l.payment_id, l.id as line_id, l.amount_cents,
      -- What was left to refund at the closure: refunds recorded before it.
      greatest(0, least(
        p.amount_cents - coalesce((select sum(r.amount_cents) from private.payment_refund_requests r
          where r.payment_id = p.id and r.requested_at < p_closed
            and r.status in ('awaiting_approval', 'approved', 'sent', 'applied')), 0),
        l.amount_cents - coalesce((select sum(r.amount_cents) from private.payment_refund_requests r
          where r.payment_line_id = l.id and r.requested_at < p_closed
            and r.status in ('awaiting_approval', 'approved', 'sent', 'applied')), 0)))::bigint as left_cents,
      -- What was left on the whole payment, shared across its lines below.
      greatest(0, p.amount_cents - coalesce((select sum(r.amount_cents) from private.payment_refund_requests r
          where r.payment_id = p.id and r.requested_at < p_closed
            and r.status in ('awaiting_approval', 'approved', 'sent', 'applied')), 0))::bigint as payment_left_cents,
      g.starts_at, g.ends_at,
      case when p.snapshot->>'category' is distinct from 'slot_package_add'
        then (select v.duration_days from private.plan_versions v where v.id = l.plan_version_id) end as paid_days,
      (select coalesce(max(t.days), 0) from (select sum(a.days) as days
          from private.lost_day_additions a join private.entitlements e on e.id = a.entitlement_id
          where e.payment_line_id = l.id and a.starts_after = a.starts_before group by a.entitlement_id) t)::integer
        as lost_days,
      p.snapshot->>'label' as plan, g.package_id
    from private.payment_lines l join private.payments p on p.id = l.payment_id
    cross join lateral (select min(e.starts_at) as starts_at, max(e.ends_at) as ends_at,
        (array_agg(e.package_id order by e.id) filter (where e.package_id is not null))[1] as package_id
      from private.entitlements e where e.payment_line_id = l.id) g
    -- Paid before the closure and still running at it (a refund since may
    -- have changed the payment's status, never its dates).
    where p.completed_at is not null and p.completed_at <= p_closed
      and p.status in ('complete', 'refunded', 'chargeback')
      and exists (select 1 from private.entitlements e where e.payment_line_id = l.id and e.owner_id = p_user
        and e.source = 'retail_paid' and e.ends_at > p_closed)
      and g.starts_at is not null and g.ends_at is not null
  ), terms as (
    -- At most the grant's own paid days (slots added to a package are priced
    -- for the days left); free lost days come off the end first.
    select f.*, f.ends_at - make_interval(days => f.lost_days) as paid_ends,
      least(coalesce(f.paid_days, 2147483647), round(extract(epoch from
        (f.ends_at - make_interval(days => f.lost_days) - f.starts_at)) / 86400)::integer) as term_days
    from facts f
  ), days as (
    select t.*, greatest(0, least(t.term_days, round(extract(epoch from
        (t.paid_ends - greatest(p_notice_from, t.starts_at))) / 86400)::integer)) as unused_days,
      coalesce(t.package_id::text, t.line_id::text) as fee_group
    from terms t where t.term_days > 0
  ), line_credit as (
    select d.*, least(d.left_cents, (d.amount_cents * d.unused_days) / d.term_days) as line_cents
    from days d
  ), credit as (
    -- The lines of one payment share what was left on it: never more in all.
    select x.*, greatest(0, least(x.line_cents, x.payment_left_cents - coalesce(sum(x.line_cents) over (
        partition by x.payment_id order by x.starts_at, x.line_id
        rows between unbounded preceding and 1 preceding), 0)))::bigint as gross_cents,
      row_number() over (partition by x.fee_group order by x.starts_at, x.line_id) as in_group
    from line_credit x
  )
  select coalesce(jsonb_agg(jsonb_build_object('payment_id', c.payment_id, 'line_id', c.line_id, 'plan', c.plan,
        'starts_at', c.starts_at, 'ends_at', c.ends_at, 'unused_days', c.unused_days,
        'daily_cents', round(c.amount_cents::numeric / c.term_days, 2), 'credit_cents', c.gross_cents,
        'fee_cents', case when c.in_group = 1 then 5000 else 0 end, 'left_cents', c.left_cents)
      order by c.starts_at, c.line_id), '[]'::jsonb),
    coalesce((select sum(greatest(0, g.gross - 5000)) from (select sum(x.gross_cents) as gross from credit x
      group by x.fee_group) g), 0)
    into lines, suggested from credit c;
  return jsonb_build_object('lines', lines, 'suggested_cents', suggested);
end;
$function$;
alter function internal.account_closure_credit_lines(uuid,timestamp with time zone,timestamp with time zone) owner to postgres;
revoke all on function internal.account_closure_credit_lines(uuid,timestamp with time zone,timestamp with time zone) from public;
