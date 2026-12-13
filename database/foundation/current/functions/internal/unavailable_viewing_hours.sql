-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.unavailable_viewing_hours(subject uuid, verifier uuid, skip_case uuid, video boolean)
 RETURNS timestamp with time zone[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  with capacity as (
    select count(distinct r.user_id) n,count(distinct l.verifier) lines from private.staff_roles r
    left join private.viewing_lines l on l.verifier=r.user_id
    join private.current_account_access a on a.id=r.user_id
    join private.staff_capabilities c on c.role=r.role and c.capability='case:claim'
    join private.staff_capabilities v on v.role=r.role and v.capability='evidence:view'
    where r.revoked_at is null and r.user_id<>subject
  ), occupied as (
    select b.id,b.owner_id,t.at_time,t.staff,b.seen_method,exists(select 1 from private.viewing_lines vl where vl.verifier=t.staff) uses_line from private.frontend_business_checks b
    cross join lateral (values
      (coalesce(b.scheduled_for,case when b.available_slots[1] ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[.]000Z$'
        and pg_input_is_valid(b.available_slots[1],'timestamptz') then b.available_slots[1]::timestamptz end),b.assigned_to),
      (b.proposed_for,b.proposed_by)) t(at_time,staff)
    where b.kind='seen' and b.status in('pending','info_requested') and b.id is distinct from skip_case
  ), hours as (
    select h from generate_series(date_trunc('hour',statement_timestamp())+interval '1 hour',
      statement_timestamp()+interval '30 days',interval '1 hour') h
    where extract(hour from h at time zone 'Africa/Johannesburg') between 10 and 16
  )
  select array(select h from hours cross join capacity left join occupied o
      on o.at_time>h-interval '1 hour' and o.at_time<h+interval '1 hour'
    group by h,n,lines having count(distinct o.id)>=n
      or (video and count(distinct o.id) filter(where o.seen_method='video' or o.uses_line)>=lines) or bool_or(o.owner_id=subject or o.staff=verifier)
    order by h);
$function$;
alter function internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean) owner to postgres;
revoke all on function internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean) from public;
