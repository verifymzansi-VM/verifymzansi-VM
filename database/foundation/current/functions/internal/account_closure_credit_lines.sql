-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.account_closure_credit_lines(p_user uuid, p_closed timestamp with time zone, p_notice_from timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare ids uuid[]; room jsonb := '[]'::jsonb; lines jsonb; suggested bigint;
begin
  select coalesce(array_agg(distinct l.payment_id), '{}') into ids
    from private.entitlements e join private.payment_lines l on l.id = e.payment_line_id
    join private.payments p on p.id = l.payment_id
    where e.owner_id = p_user and e.source = 'retail_paid' and e.ends_at > p_closed and p.status = 'complete';
  -- Every payment, 50 at a time (the most get_staff_refunds_left reads).
  for i in 1 .. cardinality(ids) by 50 loop
    room := room || internal.get_staff_refunds_left(ids[i:i + 49]);
  end loop;
  with facts as (
    select (x->>'payment_id')::uuid as payment_id, (l->>'line_id')::uuid as line_id, pl.amount_cents,
      (l->>'left_cents')::bigint as left_cents, (l->>'starts_at')::timestamptz as starts_at,
      (l->>'ends_at')::timestamptz as ends_at, (l->>'paid_days')::integer as paid_days,
      coalesce((l->>'lost_days')::integer, 0) as lost_days, pay.snapshot->>'label' as plan,
      (select e.package_id from private.entitlements e where e.payment_line_id = pl.id and e.package_id is not null
        limit 1) as package_id
    from jsonb_array_elements(room) x cross join jsonb_array_elements(x->'lines') l
    join private.payment_lines pl on pl.id = (l->>'line_id')::uuid
    join private.payments pay on pay.id = pl.payment_id
    where (l->>'starts_at') is not null and (l->>'ends_at') is not null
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
  ), credit as (
    select d.*, least(d.left_cents, (d.amount_cents * d.unused_days) / d.term_days) as gross_cents,
      row_number() over (partition by d.fee_group order by d.starts_at, d.line_id) as in_group
    from days d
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
