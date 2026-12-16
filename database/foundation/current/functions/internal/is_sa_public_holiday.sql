-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.is_sa_public_holiday(d date)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
  -- South African public holidays (Public Holidays Act 36 of 1994): the fixed
  -- days, Good Friday and Family Day from Easter (Gregorian, anonymous
  -- algorithm), and the Monday after a fixed holiday on a Sunday. One-off days
  -- the President declares are not known in advance and are not listed.
  with y as (select extract(year from d)::int as y),
  e as (select y.y, y.y % 19 as a, y.y / 100 as b, y.y % 100 as c from y),
  f as (select e.*, e.b / 4 as dd, e.b % 4 as ee, (e.b + 8) / 25 as ff from e),
  g as (select f.*, (f.b - f.ff + 1) / 3 as gg from f),
  h as (select g.*, (19 * g.a + g.b - g.dd - g.gg + 15) % 30 as hh, g.c / 4 as ii, g.c % 4 as kk from g),
  l as (select h.*, (32 + 2 * h.ee + 2 * h.ii - h.hh - h.kk) % 7 as ll from h),
  m as (select l.*, (l.a + 11 * l.hh + 22 * l.ll) / 451 as mm from l),
  easter as (select make_date(m.y, (m.hh + m.ll - 7 * m.mm + 114) / 31,
      (m.hh + m.ll - 7 * m.mm + 114) % 31 + 1) as day, m.y from m),
  fixed as (select make_date(easter.y, v.mo, v.dy) as day from easter
    cross join (values (1, 1), (3, 21), (4, 27), (5, 1), (6, 16), (8, 9), (9, 24), (12, 16),
      (12, 25), (12, 26)) v(mo, dy))
  select exists(select 1 from fixed where fixed.day = d)
    or exists(select 1 from fixed where extract(isodow from fixed.day) = 7 and fixed.day + 1 = d)
    or exists(select 1 from easter where d in (easter.day - 2, easter.day + 1));
$function$;
alter function internal.is_sa_public_holiday(date) owner to postgres;
revoke all on function internal.is_sa_public_holiday(date) from public;
