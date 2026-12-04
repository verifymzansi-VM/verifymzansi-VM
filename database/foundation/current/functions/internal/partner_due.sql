-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.partner_due(p_partner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object(
    'payable_cents',coalesce((select sum(c.amount_cents) from private.partner_commissions c
      where c.partner_id=p_partner and c.status='approved'
        and not exists(select 1 from private.payment_refund_requests r where r.payment_id=c.payment_id
          and r.status in('awaiting_approval','approved','sent'))),0),
    'clawback_cents',coalesce((select sum(c.amount_cents) from private.partner_commissions c
      where c.partner_id=p_partner and c.status='reversed' and c.paid_at is not null
        and c.recovered_payout_id is null),0));
$function$;
alter function internal.partner_due(uuid) owner to postgres;
revoke all on function internal.partner_due(uuid) from public;
