-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_chain_end(p_entitlement uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select case when r.paid_end > statement_timestamp() then r.paid_end
    else coalesce(internal.slot_package_takeover_end(p_entitlement), r.paid_end) end
  from (select greatest(internal.slot_chain_paid_end(p_entitlement), (
    -- B4: a package's term runs on into its renewal (the package's grants
    -- that start by its end), as an Individual renewal does, while the
    -- renewal has a place for every post the package holds; with fewer places
    -- the sweep moves the posts the owner keeps (step 1d).
    select max(n.ends_at) from private.entitlements e
      join private.entitlements n on n.package_id = e.package_id and n.status = 'active'
        and n.starts_at <= e.ends_at and n.ends_at > e.ends_at
    where e.id = p_entitlement
    group by e.package_id
    having sum(n.slot_capacity) >= internal.slot_package_posts(e.package_id))) as paid_end) r;
$function$;
alter function internal.slot_chain_end(uuid) owner to postgres;
revoke all on function internal.slot_chain_end(uuid) from public;
