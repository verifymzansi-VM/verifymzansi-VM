-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.start_package_renewal_checkout(p_package_id uuid, p_slots integer, p_keep_post_ids uuid[], p_expected_total_cents bigint, p_cooling_off_consent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); pkg private.slot_packages; plan private.plan_versions;
  pay private.payments; renews_at timestamptz; total bigint; open_slots integer; keep uuid[];
begin
  if p_package_id is null or p_slots is null or p_expected_total_cents is null then
    raise exception 'package, number of slots and total required' using errcode='22023';
  end if;
  if p_cooling_off_consent is distinct from true then
    raise exception 'renewal consent required before payment' using errcode='22023';
  end if;
  keep := coalesce(p_keep_post_ids, '{}'::uuid[]);
  if coalesce(array_ndims(keep), 1) <> 1 or cardinality(keep) > 250 or array_position(keep, null) is not null
      or (select count(distinct k) from unnest(keep) k) <> cardinality(keep) then
    raise exception 'posts to keep invalid' using errcode='22023';
  end if;
  perform internal.lock_evidence_subject(actor);
  if not internal.slot_packages_on_sale() then
    raise exception 'Multi-listing packages are not on sale' using errcode='PT403', detail='packages_not_on_sale';
  end if;
  if internal.current_verified_identity(actor) is null then
    raise exception 'your ID review must be accepted before you renew' using errcode='PT412';
  end if;
  -- This account, then its package, as the other package checkouts lock them.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 707));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||actor::text, 707));
  select k.* into pkg from private.slot_packages k where k.id = p_package_id and k.owner_id = actor;
  renews_at := internal.slot_package_renewal_end(actor, pkg.id);
  if pkg.id is null or renews_at is null then
    raise exception 'a package can be renewed from 14 days before it ends, once'
      using errcode='PT409', detail='package_renewal_closed';
  end if;
  select x.* into plan from internal.slot_package_term_plan(pkg.term_days) x;
  if plan.id is null then
    raise exception 'this package term is not on sale' using errcode='PT409', detail='invoice_plan_unavailable';
  end if;
  if p_slots < 5 or p_slots > 250 then
    raise exception 'a package has 5 to 250 slots' using errcode='22023', detail='package_slots_invalid';
  end if;
  total := plan.price_cents * p_slots;
  if p_slots > 100 or total > internal.online_payment_max_cents() then
    raise exception 'renewals above 100 slots or the online payment limit of % cents are paid by invoice',
      internal.online_payment_max_cents() using errcode='PT413', detail='package_invoice_required';
  end if;
  if total <> p_expected_total_cents then
    raise exception 'the price changed; check the total again' using errcode='PT428';
  end if;
  if internal.package_invoice_blocking(actor, null) is not null then
    raise exception 'your package invoice is not paid yet; pay it, or ask us to cancel it first'
      using errcode='PT409', detail='package_invoice_unpaid';
  end if;
  if cardinality(keep) > p_slots or exists(select 1 from unnest(keep) k where not exists(
      select 1 from private.post_activations a join private.entitlements e on e.id = a.entitlement_id
      where a.post_id = k and a.released_at is null and e.package_id = pkg.id)) then
    raise exception 'keep only posts in this package, at most one per slot' using errcode='22023',
      detail='package_keep_invalid';
  end if;
  -- One package order open at a time (a new package, an add or a renewal; an
  -- invoice's own Pay now attempts are the invoice's).
  select p.* into pay from private.payments p join private.plan_versions v on v.id = p.plan_version_id
    where p.owner_id = actor and p.status = 'pending' and p.target_post_id is null
      and internal.slot_package_plan(v.plan_code)
      and not exists(select 1 from private.customer_invoice_payments l where l.payment_id = p.id)
    order by p.created_at desc, p.id limit 1
    for update of p;
  if found then
    select l.slot_count into open_slots from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1;
    if pay.checkout_url is not null then
      -- 290: open at Ozow for another package order (a new package or added
      -- slots): refused, so this renewal never answers with that payment; the
      -- member finishes or cancels it first.
      if pay.snapshot->>'category' is distinct from 'slot_package_renewal'
          or pay.snapshot->>'package_id' is distinct from pkg.id::text then
        raise exception 'another package order is open at Ozow; finish or cancel it first'
          using errcode='PT409', detail='package_order_open';
      end if;
      -- This renewal, open at Ozow: the member continues, checks or cancels it first.
      perform internal.price_draft_actor();
      return jsonb_build_object('payment_id', pay.id, 'merchant_reference', pay.merchant_reference,
        'amount_cents', pay.amount_cents::text, 'currency', pay.currency, 'status', pay.status,
        'slots', open_slots, 'package', true, 'reused', true);
    elsif pay.checkout_claim_until > clock_timestamp() then
      raise exception 'checkout is being created' using errcode='PT409';
    end if;
    if not (pay.snapshot->>'category' = 'slot_package_renewal' and pay.snapshot->>'package_id' = pkg.id::text
        and open_slots = p_slots and pay.amount_cents = total and pay.snapshot->'keep_post_ids' = to_jsonb(keep)
        and pay.created_at > statement_timestamp() - interval '30 minutes') then
      -- Never sent to Ozow, so it can never be paid: replaced.
      update private.payments set status = 'cancelled', status_changed_at = clock_timestamp() where id = pay.id;
      pay := null;
    end if;
  end if;
  if pay.id is null then
    insert into private.payments (owner_id, product_kind, plan_version_id, amount_cents, currency, snapshot)
    values (actor, 'plan', plan.id, total, plan.currency, jsonb_build_object('kind', 'plan',
        'category', 'slot_package_renewal', 'package_id', pkg.id, 'renews_at', renews_at,
        'keep_post_ids', to_jsonb(keep),
        'code', plan.plan_code, 'version', plan.version, 'label', plan.label, 'area', plan.area,
        'price_cents', plan.price_cents, 'slots', p_slots, 'total_cents', total,
        'duration_days', plan.duration_days, 'slot_capacity', p_slots,
        'activations_per_period', plan.activations_per_period * p_slots,
        'activation_period_days', plan.activation_period_days,
        'max_photos', plan.max_photos, 'max_videos', plan.max_videos,
        'addon_capabilities', to_jsonb(plan.addon_capabilities),
        'invoice_description', 'Multi-listing package renewal: ' || p_slots::text || ' slots × '
          || plan.duration_days::text || ' days',
        'cooling_off_consent', jsonb_build_object('accepted_at', statement_timestamp(),
          'terms_version', (select c.version from private.posting_terms_current c where c.singleton),
          'wording_version', 'package-renewal-v1',
          'wording', 'My renewed term starts when my current term ends. Nothing renews automatically. If I cancel before it starts, I get a full refund')))
    returning * into pay;
    insert into private.payment_lines (payment_id, line_number, plan_version_id, amount_cents, slot_count)
      values (pay.id, 1, plan.id, total, p_slots);
  end if;
  perform internal.price_draft_actor(); -- final live owner/session check after all waits
  return jsonb_build_object('payment_id', pay.id, 'merchant_reference', pay.merchant_reference,
    'amount_cents', pay.amount_cents::text, 'currency', pay.currency, 'status', pay.status,
    'slots', p_slots, 'package', true, 'reused', pay.created_at < statement_timestamp());
end;
$function$;
alter function internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) owner to postgres;
revoke all on function internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) from public;
grant execute on function internal.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) to authenticated;
