-- Package features (plan B4 of 1 December 2026, docs/plans/b4/PLAN.md;
-- launch checklist items 15, 19, 17 (database part), 18, 26 and the last part
-- of item 1). Expand only: no command, argument or result field is removed or
-- renamed, and no answer the live website reads strictly gains a field.
--
-- 1. Package teams. api.manage_plan_member now takes a grant of the caller's
--    running Multi-listing package: 'add' invites an account by its email
--    (confirmed, able to sign in; the member's own ID review is checked when
--    they post) and emails it (outbox kind package_team_invite); at most 10
--    members and invitations (PT409 package_team_full). The invited account
--    joins only when it answers 'accept' (or refuses with 'decline'), naming
--    the package; until then it is a row of private.package_team_invites and
--    posts nothing into the package. 'remove' (the owner, by email; an
--    unanswered invitation is withdrawn) or 'leave' (the member) moves the
--    posts the member holds in the package to the owner, in the same place,
--    with their waiting edits and files (decision 2). A member sits on every
--    grant of the package that has not ended; a grant added later (added
--    slots, a renewal) copies the team when it is issued, so every existing
--    check that reads private.entitlement_members by grant lets a member post
--    into the package's places. Members edit only their own posts (posts stay
--    theirs). The post and media identity guards allow that one owner move
--    (vm.post_owner_move). An administrator of an older shared plan is
--    removed by the email on the plan, whatever their ID review says.
-- 2. Renewing a package. api.start_package_renewal_checkout: from 14 days
--    before the running term ends, once, the next full term at the term's
--    price per slot, 5 to 100 slots online (above: PT413
--    package_invoice_required), starting when the current term ends, with
--    the posts to keep first (the newest fill the rest). Delivered by the
--    existing Ozow notice and staff activation as a further grant of the
--    package (internal.issue_slot_line_entitlements); money that arrives
--    when the package can no longer be renewed goes to reconciliation. While
--    the new term has a place for every post the package holds, those posts
--    are funded into it at read time (internal.slot_chain_end, as an
--    Individual renewal); the minute sweep (internal.run_slot_renewals) moves
--    the posts into the new term when it starts, up to its places (step 1d),
--    and with fewer places the rest end normally.
--    It also queues reminder emails 14 and 3 days before a package ends
--    while it can be renewed (kind slot_renewal_reminder, renewal_kind
--    package). Never automatic. api.cancel_my_package_renewal records the
--    owner's request to cancel before the term starts; staff refund it in
--    full with api.record_staff_refund (reason renewal_cancelled_before_start
--    now covers a package's next term, refunded in full when the owner asked
--    to cancel before it started). api.get_my_package_options reads the
--    team, the renewal, the invitations waiting for the caller and the
--    packages the caller posts in as a member.
-- 3. Bulk actions. api.run_my_post_bulk_action: pause, reactivate, mark sold
--    or send for review up to 50 of the caller's own posts, each through
--    api.execute_my_frontend_post_action (its rules and receipts); per-post
--    results; repeating a request returns the same answers.
-- 4. Spreadsheet upload. api.import_my_listing_drafts: up to 100 rows staged
--    by the website (api.stage_frontend_post_command, unchanged) become
--    private Mzansi Market drafts, saved exactly as the post form saves
--    (internal.consume_frontend_post_command's body is now
--    internal.apply_frontend_post_command, which can keep a new post a
--    draft); only for an account posting into a running package.
-- 5. Staff Packages page. api.get_staff_packages (payments:view): every
--    package with its owner, slots, dates, team, purchase lines and problems.
--
-- ORDER: apply-first (it adds API commands). Earlier releases keep working
-- with it applied. Package renewal reminders reach the live website's email
-- job only for packages ending within 14 days; team invitation emails wait
-- for the website that sends them.
-- It refuses with 55000 unless every replaced function has its reviewed body,
-- or the update is already fully in place.
-- Read-only preflight: ../preflight/20261201093857_b4_packages.check.sql.
-- Rollback: ../rollback/20261201093857_b4_packages.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body record; reviewed integer:=0; applied integer:=0;
begin
  for body in select * from (values
      ('internal.manage_plan_member(uuid,text,text)', '285ce1cc4dc56a1e262811362a345da8', '002d7515706dfbbf6580db4a99491cd6'),
      ('internal.core_identity_guard()', '8d8ff75d485997d1dbcafe0bccc47d61', 'a6e27d2ebb37e49f179b2b7679339022'),
      ('internal.media_object_transition_guard()', 'e3add64969ae482cc7a65f147ecbcf42', 'b8d3afafd620d3f303ef7054bf70176b'),
      ('internal.refund_renewal_not_started(uuid,uuid)', '4d5c9cc568bfb4edd04da482d1a465dc', '86ac22dd99715fc44ad2f070aab04768'),
      ('internal.issue_slot_line_entitlements(uuid)', 'b81aadc5fd06b47c33fc96b81d49b586', 'f6c6b7c78fb0085a96476de6ab395395'),
      ('internal.claim_checkout_request(uuid,uuid)', '9d136593beb5f0e4aef35cb1f5fd5c75', 'd4888cb474ab79f2743c63d5adb52912'),
      ('internal.apply_provider_event(jsonb)', '3a7487b374df1d1334d007111fd1d97f', 'db7c1a08b3373651082bbad3162787e2'),
      ('internal.activate_staff_paid_payment(uuid,text)', '369ef2cc3b3a3139cfe83a3e7edb74eb', 'd72247d95bd24c8bb67c0f6758378e0e'),
      ('internal.run_slot_renewals(integer)', '287781841f49b3a0e2aa3a6d10280a5f', '743a4aed375e1f401142000ebe09fd22'),
      ('internal.claim_supported_notification_outbox(text[],integer)', '5956225673e82e882b257114e2b7d13a', '9db1592d57267bb54e9b34004c8cad6f'),
      ('internal.consume_frontend_post_command(uuid)', 'd765f1d3ae821aadea6f73e5f524b784', 'ac18d7da42fe46c377abfbca8c2936c5'),
      ('internal.slot_chain_end(uuid)', 'fe36eb29f4128a1eef3c967c9c501c76', 'cd8a7723258881556c6fd2dbc5f09093')
    ) v(sig, reviewed, applied) loop
    case (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig))
      when body.reviewed then reviewed:=reviewed+1;
      when body.applied then applied:=applied+1;
      else raise exception 'B4 packages precondition: % is not the reviewed body', body.sig using errcode='55000';
    end case;
  end loop;
  if reviewed not in (0, 12) then
    raise exception 'B4 packages precondition: % of 12 functions are in place', applied using errcode='55000';
  end if;
end$$;

-- ------------------------------------------------------------------ tables

-- A package owner's request to cancel a renewal before it starts (part 2):
-- staff refund it in full with api.record_staff_refund, and the staff
-- Packages page lists it until then. No new table: it belongs to the grant.
alter table private.entitlements add column if not exists renewal_cancel_requested_at timestamptz;
alter table private.entitlements drop constraint if exists entitlements_renewal_cancel;
alter table private.entitlements add constraint entitlements_renewal_cancel
  check (renewal_cancel_requested_at is null or package_id is not null);

-- An invitation to a package team waiting for the invited account's answer
-- (part 1). New table: private.entitlement_members holds only members who
-- agreed, so the 13 functions that read it to let a member post need no
-- change; an "accepted" column there would need every one of them to skip
-- unanswered rows.
create table if not exists private.package_team_invites (
  package_id uuid not null,
  member_id uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  constraint package_team_invites_pkey primary key (package_id, member_id),
  constraint package_team_invites_package_id_fkey foreign key (package_id)
    references private.slot_packages(id) on delete cascade,
  constraint package_team_invites_member_id_fkey foreign key (member_id)
    references auth.users(id) on delete cascade
);
alter table private.package_team_invites owner to postgres;
alter table private.package_team_invites enable row level security;
revoke all on private.package_team_invites from public, anon, authenticated, service_role;
create index if not exists package_team_invites_member_idx on private.package_team_invites (member_id);

-- The invitation email's outbox kind.
alter table private.outbox_events drop constraint if exists outbox_events_kind_check;
alter table private.outbox_events add constraint outbox_events_kind_check check (kind = any (array['payment_completed',
  'payment_reversed','payment_reconciliation_required','trial_started','post_expired','post_expiry_reminder',
  'draft_deletion_warning','post_deleted','verification_phone_confirmed','identity_accepted','enquiry_received',
  'account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update',
  'post_sold','post_kept','verification_returned','slot_renewal_reminder','term_ending_notice',
  'free_credit_reminder','staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder',
  'invoice_issued','package_team_invite']));

-- ------------------------------------------------------- 2. package renewal

-- The end of the owner's running package while its next term can be bought:
-- from 14 days before that end, while no renewal is bought (an active grant
-- of the package starting at or after it). Null otherwise.
CREATE OR REPLACE FUNCTION internal.slot_package_renewal_end(p_owner uuid, p_package uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select n.ends_at from internal.slot_package_now(p_owner) n
  where n.package_id = p_package and n.ends_at <= statement_timestamp() + interval '14 days'
    and not exists(select 1 from private.entitlements e where e.package_id = p_package
      and e.status = 'active' and e.starts_at >= n.ends_at);
$function$;
alter function internal.slot_package_renewal_end(uuid,uuid) owner to postgres;
revoke all on function internal.slot_package_renewal_end(uuid,uuid) from public;

-- A renewal can be sent to Ozow or delivered: packages on sale, an accepted
-- ID review, 5 to 250 slots and the package can still be renewed.
CREATE OR REPLACE FUNCTION internal.slot_package_renewal_ok(p_owner uuid, p_package uuid, p_slots integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.slot_packages_on_sale() and internal.current_verified_identity(p_owner) is not null
    and coalesce(p_slots between 5 and 250, false)
    and internal.slot_package_renewal_end(p_owner, p_package) is not null;
$function$;
alter function internal.slot_package_renewal_ok(uuid,uuid,integer) owner to postgres;
revoke all on function internal.slot_package_renewal_ok(uuid,uuid,integer) from public;

-- Renew a running package online: the next full term at the term's price per
-- slot, starting when the current term ends. The number of slots may change
-- (5 to 100 online); p_keep_post_ids are the posts in the package to keep
-- first when the new term has fewer places (the newest fill the rest).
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
      -- Open at Ozow: the member continues, checks or cancels it first.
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

CREATE OR REPLACE FUNCTION api.start_package_renewal_checkout(p_package_id uuid, p_slots integer, p_keep_post_ids uuid[], p_expected_total_cents bigint, p_cooling_off_consent boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.start_package_renewal_checkout(p_package_id, p_slots, p_keep_post_ids, p_expected_total_cents,
    p_cooling_off_consent);
$function$;
alter function api.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) owner to postgres;
revoke all on function api.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) from public;
grant execute on function api.start_package_renewal_checkout(uuid,integer,uuid[],bigint,boolean) to authenticated;

-- The owner asks to cancel a renewal before it starts. Staff then refund it in
-- full (api.record_staff_refund, reason renewal_cancelled_before_start); the
-- request is listed on the staff Packages page until the refund ends the grant.
CREATE OR REPLACE FUNCTION internal.cancel_my_package_renewal(p_package_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); n integer;
begin
  if p_package_id is null then
    raise exception 'package required' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||actor::text, 707));
  update private.entitlements e set renewal_cancel_requested_at = coalesce(e.renewal_cancel_requested_at, statement_timestamp())
    where e.package_id = p_package_id and e.owner_id = actor and e.status = 'active'
      and e.starts_at > statement_timestamp();
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'no renewal of this package is waiting to start' using errcode='PT409',
      detail='package_renewal_not_waiting';
  end if;
  perform internal.price_draft_actor();
  return jsonb_build_object('success', true);
end;
$function$;
alter function internal.cancel_my_package_renewal(uuid) owner to postgres;
revoke all on function internal.cancel_my_package_renewal(uuid) from public;
grant execute on function internal.cancel_my_package_renewal(uuid) to authenticated;

CREATE OR REPLACE FUNCTION api.cancel_my_package_renewal(p_package_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.cancel_my_package_renewal(p_package_id);
$function$;
alter function api.cancel_my_package_renewal(uuid) owner to postgres;
revoke all on function api.cancel_my_package_renewal(uuid) from public;
grant execute on function api.cancel_my_package_renewal(uuid) to authenticated;

-- The package card's team and renewal (parts 1 and 2), beside
-- api.get_my_slot_package (which the live website reads strictly, so it is
-- not changed): the owner's running package with its team, whether it can be
-- renewed, at what price per slot, and the renewal bought; and the packages
-- the member posts in as part of a team.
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
      from private.package_team_invites i join private.slot_packages k on k.id = i.package_id
        cross join lateral internal.slot_package_now(k.owner_id) n
        left join private.profiles pr on pr.account_id = k.owner_id
      where i.member_id = actor and n.package_id = k.id), '[]'::jsonb));
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.get_my_package_options() owner to postgres;
revoke all on function internal.get_my_package_options() from public;
grant execute on function internal.get_my_package_options() to authenticated;

CREATE OR REPLACE FUNCTION api.get_my_package_options()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.get_my_package_options();
$function$;
alter function api.get_my_package_options() owner to postgres;
revoke all on function api.get_my_package_options() from public;
grant execute on function api.get_my_package_options() to authenticated;

-- A refund for a renewal whose days have not started (reason
-- renewal_cancelled_before_start) now also covers a package's next term (B4).
CREATE OR REPLACE FUNCTION internal.refund_renewal_not_started(p_payment_id uuid, p_line_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Every slot this refund covers is a renewal whose days have not started
  -- (the reason 'renewal_cancelled_before_start'): an Individual slot's
  -- renewal, or a package's next term (B4: a package grant starting later,
  -- which only a renewal is; it counts from when the owner asked to cancel
  -- it, so staff acting later still refund it in full). p_line_id null: the
  -- whole payment.
  select coalesce((select bool_and((e.renews_entitlement_id is not null or e.package_id is not null)
      and e.starts_at > coalesce(e.renewal_cancel_requested_at, statement_timestamp()))
    from private.entitlements e
    where e.payment_id = p_payment_id and (p_line_id is null or e.payment_line_id = p_line_id)), false);
$function$;
alter function internal.refund_renewal_not_started(uuid,uuid) owner to postgres;
revoke all on function internal.refund_renewal_not_started(uuid,uuid) from public;

-- --------------------------------------------------------- 3. bulk actions

-- Pause, reactivate, mark sold or send for review up to 50 of the caller's own
-- posts. Each post goes through api.execute_my_frontend_post_action's own
-- rules and receipts: its request ID is derived from p_request and the post,
-- so repeating the same request returns each post's first answer. One post
-- that fails does not stop the others; each result says why.
CREATE OR REPLACE FUNCTION internal.run_my_post_bulk_action(p_request uuid, p_action text, p_posts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); item jsonb; post private.posts; results jsonb := '[]'::jsonb;
  answer jsonb; v_action text; v_post uuid; v_code text; v_reason text;
begin
  if p_request is null or p_action is null or p_action not in ('pause', 'reactivate', 'mark_sold', 'send_for_review')
      or jsonb_typeof(p_posts) is distinct from 'array' or jsonb_array_length(p_posts) not between 1 and 50
      or exists(select 1 from jsonb_array_elements(p_posts) i where jsonb_typeof(i) <> 'object'
        or coalesce(i->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or jsonb_typeof(i->'revision') is distinct from 'number')
      or (select count(distinct i->>'id') from jsonb_array_elements(p_posts) i) <> jsonb_array_length(p_posts) then
    raise exception 'bounded bulk action required' using errcode='22023';
  end if;
  v_action := case p_action when 'pause' then 'deactivate' when 'send_for_review' then 'resubmit' else p_action end;
  for item in select i from jsonb_array_elements(p_posts) i loop
    v_post := (item->>'id')::uuid;
    begin
      select p.* into post from private.posts p where p.id = v_post and p.owner_id = actor and p.edit_of is null;
      if not found then
        raise exception 'owned post unavailable' using errcode='42501';
      end if;
      answer := internal.execute_my_frontend_post_action(md5(p_request::text || ':' || v_post::text)::uuid,
        v_post, (item->>'revision')::integer, v_action, post.kind, post.area);
      results := results || jsonb_build_array(jsonb_build_object('id', v_post, 'ok', true, 'result', answer));
    exception when others then
      get stacked diagnostics v_code = returned_sqlstate, v_reason = pg_exception_detail;
      results := results || jsonb_build_array(jsonb_build_object('id', v_post, 'ok', false, 'code', v_code,
        'reason', nullif(v_reason, '')));
    end;
  end loop;
  perform internal.price_draft_actor();
  return jsonb_build_object('action', p_action, 'results', results);
end;
$function$;
alter function internal.run_my_post_bulk_action(uuid,text,jsonb) owner to postgres;
revoke all on function internal.run_my_post_bulk_action(uuid,text,jsonb) from public;
grant execute on function internal.run_my_post_bulk_action(uuid,text,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION api.run_my_post_bulk_action(p_request uuid, p_action text, p_posts jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.run_my_post_bulk_action(p_request, p_action, p_posts);
$function$;
alter function api.run_my_post_bulk_action(uuid,text,jsonb) owner to postgres;
revoke all on function api.run_my_post_bulk_action(uuid,text,jsonb) from public;
grant execute on function api.run_my_post_bulk_action(uuid,text,jsonb) to authenticated;

-- ---------------------------------------------------- 4. spreadsheet upload

-- Turn up to 100 spreadsheet rows into private Mzansi Market drafts. The
-- website checks each row with the post form's rules and stages it as a
-- single-post form command (api.stage_frontend_post_command, the website's
-- server only); this saves each staged row exactly as the post form does
-- (internal.apply_frontend_post_command), but keeps it a draft. Only for an
-- account that posts into a running Multi-listing package (its owner or a
-- team member). A row that fails is reported and does not stop the others;
-- repeating a row's request returns its first answer.
CREATE OR REPLACE FUNCTION internal.import_my_listing_drafts(p_requests uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); r uuid; results jsonb := '[]'::jsonb; answer jsonb;
  v_code text; v_reason text;
begin
  if p_requests is null or coalesce(array_ndims(p_requests), 0) <> 1 or cardinality(p_requests) not between 1 and 100
      or array_position(p_requests, null) is not null
      or (select count(distinct x) from unnest(p_requests) x) <> cardinality(p_requests) then
    raise exception 'between 1 and 100 rows required' using errcode='22023';
  end if;
  if not exists(select 1 from internal.slot_package_now(actor))
      and not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id = m.entitlement_id
        where m.member_id = actor and e.package_id is not null and e.status = 'active'
          and e.starts_at <= statement_timestamp() and e.ends_at > statement_timestamp()
          and exists(select 1 from internal.slot_package_now(e.owner_id) n where n.package_id = e.package_id)) then
    raise exception 'spreadsheet upload needs a running Multi-listing package' using errcode='PT402',
      detail='package_required';
  end if;
  foreach r in array p_requests loop
    begin
      if not exists(select 1 from private.frontend_post_commands c where c.owner_id = actor and c.request_id = r
          and (c.result is not null or (c.payload->>'target_id' is null
            and c.payload->'context'->>'kind' = 'listing' and c.payload->'context'->>'area' = 'market'))) then
        raise exception 'a checked Mzansi Market row is required' using errcode='22023';
      end if;
      answer := internal.apply_frontend_post_command(r, false);
      results := results || jsonb_build_array(jsonb_build_object('request_id', r, 'ok', true,
        'id', answer->>'original_id', 'status', answer->>'status', 'revision', answer->'revision'));
    exception when others then
      get stacked diagnostics v_code = returned_sqlstate, v_reason = pg_exception_detail;
      results := results || jsonb_build_array(jsonb_build_object('request_id', r, 'ok', false, 'code', v_code,
        'reason', nullif(v_reason, '')));
    end;
  end loop;
  perform internal.price_draft_actor();
  return jsonb_build_object('results', results);
end;
$function$;
alter function internal.import_my_listing_drafts(uuid[]) owner to postgres;
revoke all on function internal.import_my_listing_drafts(uuid[]) from public;
grant execute on function internal.import_my_listing_drafts(uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION api.import_my_listing_drafts(p_requests uuid[])
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.import_my_listing_drafts(p_requests);
$function$;
alter function api.import_my_listing_drafts(uuid[]) owner to postgres;
revoke all on function api.import_my_listing_drafts(uuid[]) from public;
grant execute on function api.import_my_listing_drafts(uuid[]) to authenticated;

-- ------------------------------------------------ 5. staff Packages page

-- Every package, newest first (at most 200), those with a problem first: its
-- owner, slots, term dates, team, purchase lines and problems (an unpaid
-- package invoice, a post move that keeps failing, a renewal the owner asked
-- to cancel that is not refunded yet). Actions stay with the existing invoice
-- and refund tools.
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
      'problems', to_jsonb(array_remove(array[
        case when internal.package_invoice_blocking(k.owner_id, null) is not null then 'invoice_unpaid' end,
        case when exists(select 1 from private.slot_package_move_failures f where f.package_id = k.id
          and f.last_failed_at >= statement_timestamp() - interval '15 minutes') then 'post_move_failing' end,
        case when exists(select 1 from private.entitlements e where e.package_id = k.id and e.status = 'active'
          and e.renewal_cancel_requested_at is not null) then 'renewal_refund_waiting' end], null))) as item
    from (select p.* from private.slot_packages p order by p.created_at desc, p.id limit 200) k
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

CREATE OR REPLACE FUNCTION api.get_staff_packages()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.get_staff_packages();
$function$;
alter function api.get_staff_packages() owner to postgres;
revoke all on function api.get_staff_packages() from public;
grant execute on function api.get_staff_packages() to authenticated;

-- ------------------------------------------------- replaced functions
-- (full bodies; each change is marked B4)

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

CREATE OR REPLACE FUNCTION internal.manage_plan_member(p_entitlement_id uuid, p_action text, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); ent private.entitlements; pkg private.slot_packages; target uuid;
  r record; moved integer:=0;
begin
  if p_action not in ('add','remove','accept','decline','leave')
      or (p_action in ('add','remove') and length(btrim(coalesce(p_email,''))) not between 3 and 254) then
    raise exception 'invalid member command' using errcode='22023'; end if;
  if p_action in ('accept','decline','leave') then
    -- B4: the invited account answers, or a member leaves; p_entitlement_id
    -- names the package (api.get_my_package_options).
    select k.* into pkg from private.slot_packages k where k.id=p_entitlement_id;
    target:=actor;
  else
    select * into ent from private.entitlements e where e.id=p_entitlement_id and e.owner_id=actor for update;
    select k.* into pkg from private.slot_packages k where k.id=ent.package_id;
  end if;
  if pkg.id is not null then
    -- B4: a Multi-listing package's team, one kind of member. The owner of the
    -- running package invites an account by its email (the member's own ID
    -- review is checked when they post); it joins only when it accepts. At
    -- most 10 members and invitations. A member sits on every grant of the
    -- package that has not ended (a later grant copies the team when it is
    -- issued), so every check that reads the team by grant sees it.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||pkg.owner_id::text, 707));
    if not exists(select 1 from internal.slot_package_now(pkg.owner_id) n where n.package_id=pkg.id)
      or (p_action in ('add','remove') and internal.current_verified_identity(actor) is null) then
      raise exception 'package team unavailable' using errcode='42501'; end if;
    if p_action='add' then
      select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
        and u.email_confirmed_at is not null and not u.is_anonymous and u.id<>actor
        and exists(select 1 from private.current_account_access a where a.id=u.id);
      if target is null then
        raise exception 'no account can join with this email' using errcode='22023', detail='package_member_unavailable'; end if;
      if not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id=m.entitlement_id
          where e.package_id=pkg.id and m.member_id=target) then
        if not exists(select 1 from private.package_team_invites i where i.package_id=pkg.id and i.member_id=target)
          and (select count(distinct m.member_id) from private.entitlement_members m
            join private.entitlements e on e.id=m.entitlement_id where e.package_id=pkg.id)
          + (select count(*) from private.package_team_invites i where i.package_id=pkg.id)>=10 then
          raise exception 'a package team has at most 10 members' using errcode='PT409', detail='package_team_full'; end if;
        insert into private.package_team_invites(package_id,member_id) values(pkg.id,target) on conflict do nothing;
        if found then
          insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
            values('package_team_invite',pkg.id,target,'package_team_invite:'||pkg.id||':'||target||':'
              ||floor(extract(epoch from statement_timestamp()))::bigint)
            on conflict (dedupe_key) do nothing;
        end if;
      end if;
    elsif p_action in ('accept','decline') then
      delete from private.package_team_invites i where i.package_id=pkg.id and i.member_id=actor;
      if not found then
        raise exception 'no invitation to this package team is waiting' using errcode='PT409',
          detail='package_invite_unavailable'; end if;
      if p_action='accept' then
        insert into private.entitlement_members(entitlement_id,member_id,added_by)
          select e.id,actor,pkg.owner_id from private.entitlements e
          where e.package_id=pkg.id and e.status='active' and e.ends_at>statement_timestamp()
          on conflict do nothing;
      end if;
    else
      if p_action='remove' then
        -- An invitation not answered yet is withdrawn.
        delete from private.package_team_invites i using auth.users u
          where i.package_id=pkg.id and u.id=i.member_id and lower(u.email)=lower(btrim(p_email));
        if found then
          perform internal.price_draft_actor();
          return jsonb_build_object('success',true,'posts_moved',0);
        end if;
        select m.member_id into target from private.entitlement_members m
          join private.entitlements e on e.id=m.entitlement_id join auth.users u on u.id=m.member_id
          where e.package_id=pkg.id and lower(u.email)=lower(btrim(p_email)) limit 1;
      end if;
      if target is null or not exists(select 1 from private.entitlement_members m
          join private.entitlements e on e.id=m.entitlement_id where e.package_id=pkg.id and m.member_id=target) then
        raise exception 'not a member of this package' using errcode='22023', detail='package_member_unavailable'; end if;
      -- The posts the member holds in the package move to the owner and stay
      -- in the same place (decision 2), with their waiting edits and files
      -- (without their upload fingerprint: the owner may hold the same file);
      -- a post under a staff hold stays with the member and ends with its
      -- funding.
      perform pg_catalog.set_config('vm.post_owner_move', target::text||':'||pkg.owner_id::text, true);
      for r in
        select p.id from private.posts p
        where p.owner_id=target and p.edit_of is null
          and exists(select 1 from private.post_activations a join private.entitlements e on e.id=a.entitlement_id
            where a.post_id=p.id and a.released_at is null and e.package_id=pkg.id)
          and not exists(select 1 from private.frontend_content_holds h where h.post_id=p.id and h.released_at is null)
        order by p.id for update of p
      loop
        update private.posts set owner_id=pkg.owner_id where edit_of=r.id and owner_id=target;
        update private.posts set owner_id=pkg.owner_id where id=r.id;
        update private.post_activations set owner_id=pkg.owner_id where post_id=r.id and released_at is null;
        update private.media_objects m set owner_id=pkg.owner_id, upload_digest=null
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
        where e.id=m.entitlement_id and e.package_id=pkg.id and m.member_id=target;
    end if;
    perform internal.price_draft_actor();
    return jsonb_build_object('success',true,'posts_moved',moved);
  end if;
  if ent.id is null or ent.slot_capacity<2 or ent.source<>'retail_paid' or ent.status<>'active' or ent.ends_at<=clock_timestamp()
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

CREATE OR REPLACE FUNCTION internal.core_identity_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- B4: a member removed from a package team hands the posts they hold in the
  -- package to its owner (internal.manage_plan_member sets vm.post_owner_move
  -- to '<member>:<owner>' for that move only); nothing else may change.
  if new.owner_id is distinct from old.owner_id
      and coalesce(pg_catalog.current_setting('vm.post_owner_move', true), '') = old.owner_id::text||':'||new.owner_id::text
      and (new.id,new.kind,new.area) is not distinct from (old.id,old.kind,old.area) then
    return new;
  end if;
  if (new.id,new.owner_id,new.kind,new.area) is distinct from (old.id,old.owner_id,old.kind,old.area) then
    raise exception 'post identity is immutable' using errcode='23514';
  end if;
  return new;
end;
$function$;
alter function internal.core_identity_guard() owner to postgres;
revoke all on function internal.core_identity_guard() from public;

CREATE OR REPLACE FUNCTION internal.media_object_transition_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- B4: the files of posts a removed package member hands to the package's
  -- owner move with them (vm.post_owner_move, see internal.core_identity_guard).
  if (new.id, new.owner_id, new.kind, new.object_key, new.declared_bytes) is distinct from
     (old.id, old.owner_id, old.kind, old.object_key, old.declared_bytes)
     and not ((new.id, new.kind, new.object_key, new.declared_bytes)
         is not distinct from (old.id, old.kind, old.object_key, old.declared_bytes)
       and coalesce(pg_catalog.current_setting('vm.post_owner_move', true), '')
         = old.owner_id::text||':'||new.owner_id::text) then
    raise exception 'media identity is immutable' using errcode = '23514';
  end if;
  if new.state <> old.state and not (
      (old.state = 'intent' and new.state in ('ready', 'rejected', 'cleanup_required'))
      or (old.state in ('ready', 'rejected') and new.state = 'cleanup_required')
      or (old.state = 'cleanup_required' and new.state = 'deleted')) then
    raise exception 'invalid media transition % -> %', old.state, new.state using errcode = '23514';
  end if;
  if old.sha256 is not null and new.sha256 is distinct from old.sha256 then
    raise exception 'media digest is immutable' using errcode = '23514';
  end if;
  -- A video's stored length is set once (at or after completion) and kept.
  if old.duration_ms is not null and new.duration_ms is distinct from old.duration_ms then
    raise exception 'video length is immutable' using errcode = '23514';
  end if;
  -- So are its upload facts.
  if old.video_facts is not null and new.video_facts is distinct from old.video_facts then
    raise exception 'video facts are immutable' using errcode = '23514';
  end if;
  new.state_changed_at := case when new.state <> old.state then statement_timestamp() else old.state_changed_at end;
  return new;
end;
$function$;
alter function internal.media_object_transition_guard() owner to postgres;
revoke all on function internal.media_object_transition_guard() from public;

CREATE OR REPLACE FUNCTION internal.issue_slot_line_entitlements(p_payment_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments; snap jsonb; line private.payment_lines; target private.entitlements;
  tail private.entitlements; chain uuid; starts timestamptz; made integer := 0; pkg uuid; add_end timestamptz;
  issued uuid;
begin
  select * into pay from private.payments p where p.id=p_payment_id;
  snap := pay.snapshot;
  for line in select * from private.payment_lines l where l.payment_id=pay.id and l.status='open' order by l.line_number loop
    starts := statement_timestamp();
    chain := null;
    tail := null;
    pkg := null;
    add_end := null;
    if snap->>'category' = 'slot_package_add' then
      -- Slots added part-way (P4b): a further grant of the buyer's running
      -- package holding every added slot, from payment to the package's end.
      pkg := (snap->>'package_id')::uuid;
      if line.slot_count is distinct from (snap->>'slot_capacity')::integer
          or not exists(select 1 from private.plan_versions v where v.id=line.plan_version_id
            and internal.slot_package_plan(v.plan_code))
          or not exists(select 1 from private.slot_packages k where k.id=pkg and k.owner_id=pay.owner_id) then
        raise exception 'an added-slots line holds the slots it was sold with, for the buyer''s package' using errcode='23514';
      end if;
      select max(e.ends_at) into add_end from private.entitlements e
        where e.package_id=pkg and e.owner_id=pay.owner_id and e.status='active'
          and e.starts_at<=statement_timestamp() and e.ends_at>statement_timestamp();
      if add_end is null then
        raise exception 'the package these slots were added to has ended' using errcode='PT409', detail='package_ended';
      end if;
    elsif snap->>'category' = 'slot_package_renewal' then
      -- The next term of a package (B4): a further grant of the package
      -- holding every slot of the renewal, from the end of its running term
      -- for one full term.
      pkg := (snap->>'package_id')::uuid;
      if line.slot_count is distinct from (snap->>'slot_capacity')::integer
          or not exists(select 1 from private.plan_versions v where v.id=line.plan_version_id
            and internal.slot_package_plan(v.plan_code))
          or not exists(select 1 from private.slot_packages k where k.id=pkg and k.owner_id=pay.owner_id) then
        raise exception 'a renewal line holds the slots it was sold with, for the buyer''s package' using errcode='23514';
      end if;
      starts := internal.slot_package_renewal_end(pay.owner_id, pkg);
      if starts is null then
        raise exception 'this package can no longer be renewed' using errcode='PT409', detail='package_renewal_closed';
      end if;
    elsif exists(select 1 from private.plan_versions v where v.id=line.plan_version_id
        and internal.slot_package_plan(v.plan_code)) then
      -- A Multi-listing package (20261114154823): its one line holds every
      -- slot it was sold with and opens the package; its grant carries them
      -- all (and 4 posts going live per slot per 30 days).
      if line.slot_count is distinct from (snap->>'slot_capacity')::integer then
        raise exception 'a package line holds the slots it was sold with' using errcode='23514';
      end if;
      insert into private.slot_packages (owner_id, term_days, slot_count)
        values (pay.owner_id, (snap->>'duration_days')::integer, line.slot_count)
        returning id into pkg;
    elsif line.renews_entitlement_id is not null then
      select * into target from private.entitlements e where e.id=line.renews_entitlement_id;
      if target.owner_id is distinct from pay.owner_id then
        raise exception 'a renewal must renew a slot of the account that paid' using errcode='23514';
      end if;
      chain := coalesce(target.slot_id, target.id);
      perform 1 from private.entitlements e where e.id=chain or e.slot_id=chain order by e.id for update;
      select * into tail from private.entitlements e where (e.id=chain or e.slot_id=chain) and e.status='active'
        order by e.ends_at desc, e.id desc limit 1;
      if tail.id is not null then
        starts := greatest(tail.ends_at, statement_timestamp());
      end if;
    end if;
    insert into private.entitlements (owner_id, source, area, payment_id, payment_line_id, slot_capacity,
      activations_per_period, activation_period_days, max_photos, max_videos, starts_at, ends_at, addon_capabilities,
      renews_entitlement_id, slot_id, package_id)
    values (pay.owner_id, 'retail_paid', snap->>'area', pay.id, line.id, (snap->>'slot_capacity')::integer,
      (snap->>'activations_per_period')::integer, (snap->>'activation_period_days')::integer,
      (snap->>'max_photos')::integer, (snap->>'max_videos')::integer, starts,
      coalesce(add_end, starts + make_interval(days => (snap->>'duration_days')::integer)),
      array(select jsonb_array_elements_text(coalesce(snap->'addon_capabilities','[]'::jsonb))),
      case when chain is not null then coalesce(tail.id, target.id) end, chain, pkg)
    returning id into issued;
    -- B4: a further grant of a package (added slots, a renewal) carries the
    -- package's team, so every check that reads private.entitlement_members
    -- by grant sees the team on every grant of the package.
    insert into private.entitlement_members (entitlement_id, member_id, added_by)
      select distinct issued, m.member_id, pay.owner_id from private.entitlement_members m
        join private.entitlements e on e.id = m.entitlement_id
      where e.package_id = pkg and e.id <> issued;
    made := made + 1;
    if chain is not null then
      perform internal.refresh_slot_chain_documents(chain);
    end if;
    -- A package touches no post here (no post check may stop a payment being
    -- recorded): the minute sweep moves the search documents of the posts it
    -- takes (internal.refresh_package_documents).
  end loop;
  return made;
end;
$function$;
alter function internal.issue_slot_line_entitlements(uuid) owner to postgres;
revoke all on function internal.issue_slot_line_entitlements(uuid) from public;

CREATE OR REPLACE FUNCTION internal.claim_checkout_request(p_payment_id uuid, p_owner_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments;
begin
  perform internal.payment_invoice_config();
  select * into pay from private.payments where id=p_payment_id and owner_id=p_owner_id for update;
  if not found or pay.status<>'pending' or not exists(select 1 from private.current_account_access a where a.id=p_owner_id) then
    raise exception 'pending checkout unavailable' using errcode='PT409'; end if;
  if pay.checkout_url is null and pay.checkout_claim_until>clock_timestamp() then
    raise exception 'checkout is being created' using errcode='PT409'; end if;
  -- A Multi-listing package (20261114154823) reaches Ozow only while packages
  -- are on sale and the member's ID review is still accepted; and
  -- (20261119151152) never while the account has a package that has not
  -- ended, or a package invoice that is unpaid and that this payment is not
  -- an attempt of: a checkout started before that invoice was paid by bank
  -- transfer could otherwise be paid beside the package. The checks run under
  -- the account's package lock, which a bank transfer's confirmation, Pay now
  -- and a package delivery hold while they work, taken without waiting (this
  -- already holds the payment, which a delivery locks before that lock): while
  -- one of them runs, the member is asked to try again in a moment. These
  -- three apply only to a payment not sent to Ozow yet: one already open there
  -- keeps the member's choice to continue, check or cancel it.
  if exists(select 1 from private.plan_versions v where v.id=pay.plan_version_id
      and internal.slot_package_plan(v.plan_code)) then
    if pay.checkout_url is null and not pg_catalog.pg_try_advisory_xact_lock(
        pg_catalog.hashtextextended('slot-package:'||pay.owner_id::text, 707)) then
      raise exception 'your package is being updated; try again in a moment' using errcode='PT409', detail='package_busy';
    end if;
    if not internal.slot_packages_on_sale() then
      raise exception 'Multi-listing packages are not on sale' using errcode='PT403', detail='packages_not_on_sale';
    end if;
    if internal.current_verified_identity(pay.owner_id) is null then
      raise exception 'your ID review must be accepted before you buy a package' using errcode='PT412';
    end if;
    if pay.snapshot->>'category' = 'slot_package_add' then
      -- Slots added part-way (20261120045404): sent only for the running
      -- package they were priced for, with room. An online order holds its
      -- price 30 minutes and needs 7 or more whole days left; an invoice's
      -- Pay now keeps the invoice's price.
      if pay.checkout_url is null then
        if not internal.slot_package_add_ok(pay.owner_id, (pay.snapshot->>'package_id')::uuid,
            (pay.snapshot->>'slot_capacity')::integer) then
          raise exception 'the package these slots were for has ended' using errcode='PT409', detail='package_ended';
        end if;
        if pay.snapshot->>'customer_invoice_id' is null then
          if pay.created_at <= clock_timestamp() - interval '30 minutes' then
            raise exception 'the price of these slots was held for 30 minutes; start again'
              using errcode='PT409', detail='package_add_price_expired';
          end if;
          if coalesce((select q.days_left from internal.slot_package_add_quote(pay.owner_id) q), 0) < 7 then
            raise exception 'slots can be added while 7 or more days of the package are left'
              using errcode='PT409', detail='package_add_too_late';
          end if;
        end if;
      end if;
    elsif pay.snapshot->>'category' = 'slot_package_renewal' then
      -- The next term of a running package (B4): sent only while that package
      -- can still be renewed; the price holds 30 minutes.
      if pay.checkout_url is null then
        if not internal.slot_package_renewal_ok(pay.owner_id, (pay.snapshot->>'package_id')::uuid,
            (pay.snapshot->>'slot_capacity')::integer) then
          raise exception 'this package can no longer be renewed' using errcode='PT409', detail='package_renewal_closed';
        end if;
        if pay.created_at <= clock_timestamp() - interval '30 minutes' then
          raise exception 'the price of this renewal was held for 30 minutes; start again'
            using errcode='PT409', detail='package_add_price_expired';
        end if;
      end if;
    elsif pay.checkout_url is null and internal.slot_package_open(pay.owner_id) then
      raise exception 'this account already has a Multi-listing package' using errcode='PT409', detail='package_active';
    end if;
    -- (20261120045404: an added-slots invoice of an ended package blocks nothing.)
    if pay.checkout_url is null and internal.package_invoice_blocking(pay.owner_id, pay.id) is not null then
      raise exception 'your package invoice is not paid yet; pay it, or ask us to cancel it first'
        using errcode='PT409', detail='package_invoice_unpaid';
    end if;
  end if;
  -- Final guard (20261117082020): a new Ozow request is never created above
  -- the most Ozow accepts in one payment; every checkout refuses first.
  if pay.checkout_url is null and pay.amount_cents > internal.online_payment_max_cents() then
    raise exception 'this payment is above the online payment limit of % cents', internal.online_payment_max_cents()
      using errcode='PT413', detail='online_payment_above_limit';
  end if;
  if pay.checkout_url is null then
    -- No request is attached, so every earlier attempt ended before Ozow's
    -- page reached the member. Each attempt gets a fresh 30-minute window;
    -- after an earlier lease, also a new idempotency key (Ozow must not see a
    -- key it already answered with another expiry).
    update private.payments set checkout_claim_token=pg_catalog.gen_random_uuid(),
      checkout_claim_until=clock_timestamp()+interval '2 minutes',
      checkout_expires_at=clock_timestamp()+interval '30 minutes',
      provider_idempotency_key=case when checkout_claim_token is null then provider_idempotency_key
        else pg_catalog.gen_random_uuid() end
      where id=pay.id returning * into pay;
  end if;
  return internal.billing_payment_dto(pay)||jsonb_build_object('claim_token',pay.checkout_claim_token,
    'idempotency_key',pay.provider_idempotency_key,'correlation_id',pay.provider_correlation_id);
end;
$function$;
alter function internal.claim_checkout_request(uuid,uuid) owner to postgres;
revoke all on function internal.claim_checkout_request(uuid,uuid) from public;
grant execute on function internal.claim_checkout_request(uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION internal.apply_provider_event(p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  ev jsonb := p_event;
  pay private.payments;
  snap jsonb;
  outcome text;
  window_start timestamptz;
  vat bigint;
  payment_owner uuid;
  prior private.provider_events;
  target private.posts;
  fulfillable boolean;
  line_count integer := 0;
  fingerprint text;
  renewing uuid[];
begin
  if jsonb_typeof(ev) <> 'object' or not (array(select jsonb_object_keys(ev)) <@ array['payload_sha256',
      'merchant_reference', 'provider_request_id', 'provider_transaction_id', 'status', 'amount_cents', 'currency'])
    or ev->>'payload_sha256' !~ '^[a-f0-9]{64}$' or jsonb_typeof(ev->'amount_cents') <> 'number'
    or ev->>'status' not in ('complete', 'cancelled', 'error', 'abandoned', 'pending')
    or nullif(ev->>'merchant_reference', '') is null or nullif(ev->>'provider_request_id', '') is null then
    raise exception 'invalid provider event' using errcode = '22023';
  end if;
  -- Serialize identical payloads, including unknown references. Then acquire
  -- the immutable owner's fence before any payment/post row lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('provider_event:'||(ev->>'payload_sha256'),707));
  select * into prior from private.provider_events e where e.provider='ozow' and e.payload_sha256=ev->>'payload_sha256';
  if found then
    return jsonb_build_object('outcome','duplicate_event','original_outcome',prior.outcome,'payment_id',prior.payment_id);
  end if;
  select p.owner_id into payment_owner from private.payments p where p.merchant_reference=ev->>'merchant_reference';
  if payment_owner is not null then perform internal.lock_evidence_subject(payment_owner); end if;
  select * into pay from private.payments p where p.merchant_reference = ev->>'merchant_reference' for update;
  if not found then
    outcome := 'unknown_reference';
  elsif pay.provider_request_id is distinct from ev->>'provider_request_id' then
    outcome := 'request_mismatch';
  elsif (ev->>'amount_cents')::bigint is distinct from pay.amount_cents or ev->>'currency' is distinct from pay.currency then
    outcome := 'amount_mismatch';
  elsif pay.status = 'complete' then
    outcome := case when ev->>'status' <> 'complete' then 'late_status_ignored'
      when pay.provider_transaction_id = ev->>'provider_transaction_id' then 'already_complete'
      else 'conflicting_transaction' end;
  elsif pay.status in ('refunded', 'chargeback') then
    outcome := 'reversed_ignored';
  elsif ev->>'status' <> 'complete' then
    -- A late failure never undoes a completion; a pending payment records the final state.
    if pay.status = 'pending' and ev->>'status' in ('cancelled', 'error', 'abandoned') then
      update private.payments set status = case ev->>'status' when 'cancelled' then 'cancelled' else 'failed' end,
        status_changed_at = statement_timestamp() where id = pay.id;
      outcome := 'not_paid';
    else
      outcome := 'no_change';
    end if;
  elsif nullif(ev->>'provider_transaction_id', '') is null then
    outcome := 'missing_transaction';
  elsif exists (select 1 from private.payments p where p.provider_transaction_id = ev->>'provider_transaction_id') then
    outcome := 'transaction_reused';
  else
    -- Failed/expired checkouts may still fulfill on verified late payment.
    -- Explicit cancellation never reactivates benefits: retain receipt and
    -- route it to reconciliation, independently of current target eligibility.
    snap := pay.snapshot;
    -- An invoice attempt whose invoice another payment already paid (or that
    -- was voided) is kept but not delivered: staff refund it.
    fulfillable := pay.status<>'cancelled'
      and exists(select 1 from private.current_account_access u where u.id=pay.owner_id)
      and not internal.customer_invoice_settled_elsewhere(pay.id);
    if pay.product_kind='addon' then
      select * into target from private.posts p where p.id=pay.target_post_id for update;
      fulfillable := fulfillable and found and target.owner_id=pay.owner_id
        and target.owner_id::text=snap->>'target_owner_id'
        and target.kind=snap->>'target_kind' and target.area=snap->>'target_area'
        and (snap->>'addon'='urgent' or target.kind='event')
        and target.published_at<=clock_timestamp() and target.visible_until>clock_timestamp()
        and exists(select 1 from private.public_eligible_posts p where p.id=target.id)
        and exists(select 1 from internal.post_funding(target.id) f where f.funded_until>clock_timestamp());
      if fulfillable then
        fulfillable:=coalesce((snap->'addon_capabilities') ? (snap->>'addon'),false)
          and internal.addon_purchase_entitlement(pay.owner_id,target.id,snap->>'addon') is not null;
      end if;
    else
      select count(*) into line_count from private.payment_lines l where l.payment_id = pay.id and l.status = 'open';
      if line_count > 0 and fulfillable and exists(select 1 from private.plan_versions v
          where v.id = pay.plan_version_id and internal.slot_package_plan(v.plan_code)) then
        -- A Multi-listing package (20261114154823): one package per account at
        -- a time, only while packages are on sale and the member's ID review
        -- is still accepted. Otherwise the money goes to reconciliation:
        -- staff refund it (or activate it once it can be delivered).
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||pay.owner_id::text, 707));
        if snap->>'category' = 'slot_package_add' then
          -- Slots added part-way (P4b): only to the package they were bought
          -- for while it still runs and has room; otherwise reconciliation,
          -- and staff refund it in full.
          fulfillable := internal.slot_package_add_ok(pay.owner_id, (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1));
        elsif snap->>'category' = 'slot_package_renewal' then
          -- The next term of a package (B4): only while the package it renews
          -- can still be renewed; otherwise reconciliation, and staff refund
          -- it in full.
          fulfillable := internal.slot_package_renewal_ok(pay.owner_id, (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1));
        else
          fulfillable := not internal.slot_package_open(pay.owner_id) and internal.slot_packages_on_sale()
            and internal.current_verified_identity(pay.owner_id) is not null;
        end if;
      elsif line_count > 0 and fulfillable then
        -- Slots are delivered only within the person's limit (every account
        -- of the identity, each slot once); otherwise the money goes to
        -- reconciliation. A renewal of a held slot adds no slot (so it is
        -- delivered even to a person now over their limit), but the slots
        -- renewed ahead stay within the limit.
        fingerprint := internal.individual_slot_identity(pay.owner_id);
        if fingerprint is not null then
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('individual-slots:'||fingerprint, 707));
        end if;
        renewing := internal.slot_lines_renewing(pay.id);
        fulfillable := (internal.slot_lines_adding(pay.id) = 0
            or (internal.individual_slots_counted(fingerprint, pay.owner_id, pay.id)->>'held')::integer
              + internal.slot_lines_adding(pay.id) <= internal.individual_slot_limit(fingerprint))
          and (cardinality(renewing) = 0
            or internal.individual_renewals_allowed(fingerprint, pay.owner_id, pay.id, renewing))
          -- E3 (20261114154823): no Individual slot or renewal is delivered
          -- while the person's package runs (until its last 7 days), even
          -- from a checkout opened before it: reconciliation, then a refund.
          and not internal.slot_package_blocks_individual(fingerprint, pay.owner_id);
      end if;
    end if;
    fulfillable := coalesce(fulfillable,false);
    update private.payments set status = 'complete', completed_at = statement_timestamp(),
      provider_transaction_id = ev->>'provider_transaction_id', status_changed_at = statement_timestamp(),
      fulfillment_status=case when fulfillable then 'fulfilled' else 'needs_reconciliation' end
    where id = pay.id;
    if not fulfillable then
      -- Receipt of verified funds is a financial fact. Never roll it back just
      -- because the old target/account disappeared or became ineligible.
      insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
      values('payment_reconciliation_required',pay.id,pay.owner_id,'payment_reconciliation_required:'||pay.id);
    elsif pay.product_kind = 'plan' and line_count > 0 then
      -- One entitlement per slot, each with its own line (and so its own
      -- refund); a renewal starts when its slot's last period ends.
      perform internal.issue_slot_line_entitlements(pay.id);
    elsif pay.product_kind = 'plan' then
      -- A plan payment made before slot lines existed: one entitlement.
      insert into private.entitlements (owner_id, source, area, payment_id, slot_capacity, activations_per_period,
        activation_period_days, max_photos, max_videos, starts_at, ends_at, addon_capabilities)
      values (pay.owner_id, 'retail_paid', snap->>'area', pay.id, (snap->>'slot_capacity')::integer,
        (snap->>'activations_per_period')::integer, (snap->>'activation_period_days')::integer,
        (snap->>'max_photos')::integer, (snap->>'max_videos')::integer, statement_timestamp(),
        statement_timestamp() + make_interval(days => (snap->>'duration_days')::integer),
        array(select jsonb_array_elements_text(coalesce(snap->'addon_capabilities','[]'::jsonb))));
    else
      -- Stacking: a new window starts when the member's current window of that kind ends.
      select greatest(statement_timestamp(), coalesce(max(w.ends_at), statement_timestamp())) into window_start
      from private.post_addon_windows w
      where w.post_id = pay.target_post_id and w.kind = snap->>'addon' and w.revoked_at is null;
      insert into private.post_addon_windows (post_id, kind, payment_id, starts_at, ends_at)
      values (pay.target_post_id, snap->>'addon', pay.id, window_start,
        window_start + make_interval(days => (snap->>'days')::integer));
    end if;
    vat := internal.payment_invoice_vat(pay);
    insert into private.invoices (payment_id, invoice_number, amount_ex_vat_cents, vat_cents, total_cents, description)
    values (pay.id, 'INV-' || to_char(statement_timestamp() at time zone 'Africa/Johannesburg', 'YYYYMMDD') || '-'
        || upper(left(replace(pay.id::text, '-', ''), 10)),
      pay.amount_cents - vat, vat, pay.amount_cents,
      coalesce(snap->>'invoice_description', snap->>'label', initcap(snap->>'addon') || ' ' || (snap->>'days') || ' days'));
    insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    values ('payment_completed', pay.id, pay.owner_id, 'payment_completed:' || pay.id);
    outcome := case when fulfillable then 'completed' else 'complete_unfulfillable_target' end;
  end if;
  insert into private.provider_events (provider, payload_sha256, merchant_reference, provider_request_id,
    provider_transaction_id, reported_status, amount_cents, currency, payment_id, outcome)
  values ('ozow', ev->>'payload_sha256', ev->>'merchant_reference', ev->>'provider_request_id',
    nullif(ev->>'provider_transaction_id', ''), ev->>'status', (ev->>'amount_cents')::bigint,
    coalesce(ev->>'currency', ''), pay.id, outcome);
  return jsonb_build_object('outcome', outcome, 'payment_id', pay.id,
    'fulfillment_status',(select p.fulfillment_status from private.payments p where p.id=pay.id));
end;
$function$;
alter function internal.apply_provider_event(jsonb) owner to postgres;
revoke all on function internal.apply_provider_event(jsonb) from public;
grant execute on function internal.apply_provider_event(jsonb) to service_role;

CREATE OR REPLACE FUNCTION internal.activate_staff_paid_payment(p_payment_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; buyer uuid; pay private.payments; snap jsonb; prior private.payment_activations;
  target private.posts; line_count integer := 0; made integer := 0; window_start timestamptz;
  fingerprint text; commissions integer := 0; has_lines boolean; renewing uuid[];
begin
  actor := internal.staff_actor('payments:refund');
  if p_payment_id is null or not coalesce(internal.plain_text_valid(p_reason,5,500,true),false) then
    raise exception 'payment and audit reason required' using errcode='22023';
  end if;
  select p.owner_id into buyer from private.payments p where p.id = p_payment_id;
  if buyer is null then raise exception 'payment not found' using errcode='22023'; end if;
  perform internal.assert_staff_payment_actor(actor, buyer);
  perform internal.lock_evidence_subject(buyer);
  select * into pay from private.payments p where p.id = p_payment_id for update;
  perform internal.staff_actor('payments:refund'); -- authority after any lock wait
  perform internal.assert_staff_payment_actor(actor, buyer);
  select * into prior from private.payment_activations a where a.payment_id = pay.id;
  if found then
    if prior.actor_id = actor and prior.reason = btrim(p_reason) then
      return jsonb_build_object('payment_id', pay.id, 'fulfillment_status', pay.fulfillment_status,
        'entitlements', prior.entitlements, 'addon_window', prior.addon_window, 'commissions', prior.commissions,
        'repeated', true);
    end if;
    raise exception 'this payment was already activated' using errcode='PT409', detail='payment_already_activated';
  end if;
  if pay.status <> 'complete' or pay.fulfillment_status <> 'needs_reconciliation' then
    raise exception 'only a paid payment that was not delivered can be activated' using errcode='PT409', detail='payment_not_awaiting_activation';
  end if;
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.status = 'awaiting_approval') then
    raise exception 'a refund of this payment is waiting for approval' using errcode='PT409', detail='refund_awaiting_approval';
  end if;
  if not exists(select 1 from private.current_account_access u where u.id = pay.owner_id) then
    raise exception 'the account that paid cannot use it now; refund instead' using errcode='PT409', detail='payment_account_unavailable';
  end if;
  if internal.customer_invoice_settled_elsewhere(pay.id) then
    raise exception 'another payment already paid this invoice (or it was voided); refund this one instead'
      using errcode='PT409', detail='invoice_paid_elsewhere';
  end if;
  snap := pay.snapshot;
  if pay.product_kind = 'addon' then
    select * into target from private.posts p where p.id = pay.target_post_id for update;
    if not (found and target.owner_id = pay.owner_id
        and target.owner_id::text = snap->>'target_owner_id'
        and target.kind = snap->>'target_kind' and target.area = snap->>'target_area'
        and (snap->>'addon' = 'urgent' or target.kind = 'event')
        and target.published_at <= clock_timestamp() and target.visible_until > clock_timestamp()
        and exists(select 1 from private.public_eligible_posts p where p.id = target.id)
        and exists(select 1 from internal.post_funding(target.id) f where f.funded_until > clock_timestamp())
        and coalesce((snap->'addon_capabilities') ? (snap->>'addon'), false)
        and internal.addon_purchase_entitlement(pay.owner_id, target.id, snap->>'addon') is not null) then
      raise exception 'the post can no longer carry this add-on; refund instead' using errcode='PT409', detail='addon_target_ineligible';
    end if;
    select greatest(statement_timestamp(), coalesce(max(w.ends_at), statement_timestamp())) into window_start
    from private.post_addon_windows w
    where w.post_id = pay.target_post_id and w.kind = snap->>'addon' and w.revoked_at is null;
    insert into private.post_addon_windows (post_id, kind, payment_id, starts_at, ends_at)
    values (pay.target_post_id, snap->>'addon', pay.id, window_start,
      window_start + make_interval(days => (snap->>'days')::integer));
  else
    has_lines := exists(select 1 from private.payment_lines l where l.payment_id = pay.id);
    if exists(select 1 from private.entitlements e where e.payment_id = pay.id) then
      raise exception 'this payment already has a slot; check it before activating' using errcode='PT409', detail='payment_slot_exists';
    end if;
    if has_lines then
      select count(*) into line_count from private.payment_lines l where l.payment_id = pay.id and l.status = 'open';
      if line_count = 0 then
        raise exception 'every slot of this payment was refunded' using errcode='PT409', detail='payment_slots_refunded';
      end if;
      if exists(select 1 from private.plan_versions v
          where v.id = pay.plan_version_id and internal.slot_package_plan(v.plan_code)) then
        -- A Multi-listing package (20261114154823): one package per account
        -- at a time.
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||pay.owner_id::text, 707));
        if coalesce(snap->>'category', '') not in ('slot_package_add', 'slot_package_renewal')
            and internal.slot_package_open(pay.owner_id) then
          raise exception 'the account already has a package; refund this payment, or activate it once that package has ended'
            using errcode='PT409', detail='package_active';
        end if;
        if not internal.slot_packages_on_sale() then
          raise exception 'Multi-listing packages are not on sale; refund this payment' using errcode='PT403',
            detail='packages_not_on_sale';
        end if;
        if internal.current_verified_identity(pay.owner_id) is null then
          raise exception 'the member''s ID review is not accepted; refund this payment' using errcode='PT412';
        end if;
        -- Slots added part-way (P4b): only to the package they were bought for
        -- while it still runs and has room.
        if snap->>'category' = 'slot_package_add' and not internal.slot_package_add_ok(pay.owner_id,
            (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1)) then
          raise exception 'the package these slots were added to has ended or has no room; refund this payment in full'
            using errcode='PT409', detail='package_ended';
        end if;
        -- The next term of a package (B4): only while that package can still
        -- be renewed.
        if snap->>'category' = 'slot_package_renewal' and not internal.slot_package_renewal_ok(pay.owner_id,
            (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1)) then
          raise exception 'the package this renewal was for has ended or is already renewed; refund this payment in full'
            using errcode='PT409', detail='package_renewal_closed';
        end if;
      else
        -- Within the person's Individual slot limit (every account of the
        -- identity, each slot once; a renewal of a held slot adds none, and
        -- the slots renewed ahead stay within the limit).
        fingerprint := internal.individual_slot_identity(pay.owner_id);
        if fingerprint is not null then
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('individual-slots:'||fingerprint, 707));
        end if;
        renewing := internal.slot_lines_renewing(pay.id);
        if (internal.slot_lines_adding(pay.id) > 0
            and (internal.individual_slots_counted(fingerprint, pay.owner_id, pay.id)->>'held')::integer
              + internal.slot_lines_adding(pay.id) > internal.individual_slot_limit(fingerprint))
          or (cardinality(renewing) > 0
            and not internal.individual_renewals_allowed(fingerprint, pay.owner_id, pay.id, renewing)) then
          raise exception 'more slots than the person''s limit; raise the limit or refund' using errcode='PT429', detail='slot_limit_reached';
        end if;
        -- E3: never while the person's package runs (until its last 7 days).
        if internal.slot_package_blocks_individual(fingerprint, pay.owner_id) then
          raise exception 'the person''s Multi-listing package runs; refund this payment' using errcode='PT409',
            detail='package_active';
        end if;
      end if;
      made := internal.issue_slot_line_entitlements(pay.id);
    else
      insert into private.entitlements (owner_id, source, area, payment_id, slot_capacity, activations_per_period,
        activation_period_days, max_photos, max_videos, starts_at, ends_at, addon_capabilities)
      values (pay.owner_id, 'retail_paid', snap->>'area', pay.id, (snap->>'slot_capacity')::integer,
        (snap->>'activations_per_period')::integer, (snap->>'activation_period_days')::integer,
        (snap->>'max_photos')::integer, (snap->>'max_videos')::integer, statement_timestamp(),
        statement_timestamp() + make_interval(days => (snap->>'duration_days')::integer),
        array(select jsonb_array_elements_text(coalesce(snap->'addon_capabilities','[]'::jsonb))));
      get diagnostics made = row_count;
    end if;
  end if;
  -- The status stays complete, so the commission trigger does not fire: the
  -- delivered purchase earns its commission here.
  update private.payments set fulfillment_status = 'fulfilled' where id = pay.id;
  commissions := internal.payment_delivery_commission(pay.id);
  perform internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, buyer);
  insert into private.payment_activations (payment_id, actor_id, reason, entitlements, addon_window, commissions)
    values (pay.id, actor, btrim(p_reason), made, pay.product_kind = 'addon', commissions);
  return jsonb_build_object('payment_id', pay.id, 'fulfillment_status', 'fulfilled', 'entitlements', made,
    'addon_window', pay.product_kind = 'addon', 'commissions', commissions, 'repeated', false);
end;
$function$;
alter function internal.activate_staff_paid_payment(uuid,text) owner to postgres;
revoke all on function internal.activate_staff_paid_payment(uuid,text) from public;
grant execute on function internal.activate_staff_paid_payment(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.run_slot_renewals(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare n_moved integer := 0; n_reminders integer := 0; r record; post private.posts; next_grant private.entitlements;
  activation private.post_activations; used integer; n_package_moved integer := 0; n_documents integer := 0;
  waiting record; held_back integer; places integer; n_downsized integer := 0; n_skipped integer := 0;
  package_ends timestamptz; target record; moved boolean; n_paused integer := 0; seen uuid[]; failed uuid[];
  stuck jsonb; stuck_count integer; keep uuid[]; n_renewed integer := 0; n_package_reminders integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023';
  end if;
  -- Locks: the sweep never waits for a lock it takes. The owner's fence is
  -- tried, posts are skipped when another transaction holds them, and slots,
  -- a package's grants and row and search documents are taken without
  -- waiting; whatever is busy is left to the next run (every minute). So it
  -- cannot take part in a deadlock with api.activate_post (post, then slots,
  -- then the package), a payment or reversal, or the lifecycle job (post, then
  -- search document). It writes no post row (the lifecycle job brings a post's
  -- own end date up to its funding), so no post check can stop it; the one
  -- exception, putting a paused post's end date back (step 1b), changes each
  -- post on its own and skips one that fails or is busy.
  -- 1. Hand-over (housekeeping only: posts are funded through their slot at
  -- read time). A post whose period has ended moves to the slot's period that
  -- follows on from it without a break and covers now. Only posts that can
  -- move are picked (the next period may carry the post and has room), so
  -- posts that cannot move (an owner who lost access, for example) never
  -- crowd out the rest. Read from the renewals that have not ended
  -- (entitlements_renewals_current_idx, against the statement's time) and
  -- the posts still in an earlier period of their slot; the checks that call
  -- functions run only on those. Candidates are unlocked: take the owner's
  -- fence, then lock and recheck.
  for r in
    select w.activation_id, w.post_id, w.owner_id, w.next_id from (
      select a.id as activation_id, a.post_id, a.owner_id, n.id as next_id, n.ends_at as next_ends,
        n.slot_id as next_slot, n.slot_capacity as next_capacity, g.id as grant_id, g.ends_at as grant_ends
      from private.entitlements n
        join private.entitlements g on (g.id=n.slot_id or g.slot_id=n.slot_id) and g.id<>n.id
        join private.post_activations a on a.entitlement_id=g.id and a.released_at is null
      where n.slot_id is not null and n.status='active' and n.ends_at>statement_timestamp()
        and n.starts_at<=statement_timestamp() and a.post_id is not null and g.status='active'
        and g.ends_at<=statement_timestamp() and n.starts_at>g.starts_at
      offset 0
    ) w
    where w.next_ends<=internal.slot_chain_end(w.grant_id)
      and internal.entitlement_for_post_eligible(w.next_id, w.post_id, w.owner_id)
      and (select count(*) from private.post_activations o where o.released_at is null and o.id<>w.activation_id
        and o.entitlement_id in (select c.id from private.entitlements c
          where c.id=w.next_slot or c.slot_id=w.next_slot)) < w.next_capacity
    order by w.grant_ends, w.activation_id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    select * into post from private.posts p where p.id=r.post_id for update skip locked;
    if not found then continue; end if;
    select * into activation from private.post_activations a where a.id=r.activation_id and a.released_at is null
      and a.post_id=post.id;
    if not found then continue; end if;
    select * into next_grant from private.entitlements e where e.id=r.next_id for update skip locked;
    -- Recheck under the locks: the next period still follows on, covers now,
    -- may carry this post and has room for it.
    continue when not found or next_grant.status<>'active' or next_grant.starts_at>clock_timestamp()
      or next_grant.ends_at<=clock_timestamp()
      or next_grant.ends_at>internal.slot_chain_end(activation.entitlement_id)
      or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id);
    select count(*) into used from private.post_activations a where a.released_at is null and a.id<>activation.id
      and a.entitlement_id in (select c.id from private.entitlements c
        where c.id=coalesce(next_grant.slot_id, next_grant.id) or c.slot_id=coalesce(next_grant.slot_id, next_grant.id));
    continue when used + 1 > next_grant.slot_capacity;
    update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
      where id=activation.id;
    insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
      values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
    n_moved := n_moved + 1;
  end loop;
  -- 1b. Multi-listing packages (20261114154823, E3). Housekeeping only: a
  -- package takes the post of its owner's ended Individual slot at read time
  -- (internal.slot_chain_end). Read from the packages that have not reached
  -- their end (entitlements_package_ends_idx; refunded ones too) whose owner
  -- still holds a post in a paid Individual slot that has ended, however long
  -- ago, or ends in the next 2 minutes (post_activations_owner_held_idx); the
  -- most recent slot end first, at most p_limit packages a run. For each: the
  -- search documents (internal.refresh_package_documents: those of the posts
  -- it takes, or will take in the next 2 minutes, end with it; those of posts
  -- no package takes go back to their own dates) and the paused posts no
  -- package takes (internal.slot_package_release_paused, 20261119151152: their
  -- own end dates go back too); then, while it runs, the posts it takes move
  -- in, in the order they take its free places: the old activation released
  -- as entitlement_ended, the new one continued (not a post going live) and
  -- the search document moved to the package's end. A post that cannot move
  -- now keeps its place in the order (it stays funded at read time), so no
  -- post behind it moves into a place it needs. Each post moves in its own
  -- subtransaction: one that fails, or that another transaction holds, is
  -- counted (package_skipped), recorded in private.slot_package_move_failures
  -- (20261119151152) and left to the next run, and the others go on. A
  -- recorded failure goes when the post moves or no longer waits.
  for r in
    select k.package_id, k.owner_id from (
      select distinct e.package_id, e.owner_id from private.entitlements e
      where e.package_id is not null and e.ends_at > statement_timestamp()
    ) k
      cross join lateral (
        select max(x.ends_at) as last_end
        from private.post_activations a join private.entitlements x on x.id = a.entitlement_id
        where a.owner_id = k.owner_id and a.released_at is null and a.post_id is not null
          and x.package_id is null and x.source = 'retail_paid' and x.status = 'active'
          and x.ends_at <= statement_timestamp() + interval '2 minutes'
      ) h
    where h.last_end is not null
    order by h.last_end desc, k.package_id
    limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    n_documents := n_documents + internal.refresh_package_documents(r.package_id);
    n_paused := n_paused + internal.slot_package_release_paused(r.owner_id);
    continue when n_package_moved >= p_limit;
    if not exists(select 1 from internal.slot_package_waiting(r.package_id)) then
      -- Nothing waits: no move into this package can be failing.
      delete from private.slot_package_move_failures f
        where f.package_id = r.package_id and f.direction = 'into_package';
      continue;
    end if;
    -- The package's places are shared by its grants: its grants and its row,
    -- as api.activate_post takes them, without waiting.
    begin
      perform 1 from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
        order by e.ends_at, e.id for update nowait;
      perform 1 from private.slot_packages k where k.id = r.package_id for update nowait;
    exception when lock_not_available then
      n_skipped := n_skipped + 1;
      perform internal.slot_package_move_failed(r.package_id, null, 'into_package', sqlstate);
      continue;
    end;
    delete from private.slot_package_move_failures f
      where f.package_id = r.package_id and f.post_id is null and f.direction = 'into_package';
    select n.places into places from internal.slot_package_now(r.owner_id) n where n.package_id = r.package_id;
    continue when places is null;
    select * into next_grant from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
      and e.starts_at <= clock_timestamp() and e.ends_at > clock_timestamp() order by e.ends_at desc, e.id limit 1;
    continue when not found;
    held_back := 0;
    seen := '{}';
    failed := '{}';
    for waiting in select x.activation_id, x.post_id from internal.slot_package_waiting(r.package_id) x
        order by x.place_rank loop
      exit when n_package_moved >= p_limit or internal.slot_package_posts(r.package_id) + held_back >= places;
      seen := seen || waiting.post_id;
      begin
        select * into post from private.posts p where p.id = waiting.post_id for update skip locked;
        if not found then
          -- Another transaction holds the post: busy, tried again next run.
          held_back := held_back + 1;
          n_skipped := n_skipped + 1;
          failed := failed || waiting.post_id;
          perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'into_package', '55P03');
          continue;
        end if;
        select * into activation from private.post_activations a where a.id = waiting.activation_id
          and a.released_at is null and a.post_id = post.id;
        -- Recheck under the locks: the slot's paid run has ended (no renewal
        -- followed on) and the package may carry the post.
        if not found or coalesce(internal.slot_chain_paid_end(activation.entitlement_id) > clock_timestamp(), false)
            or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id) then
          held_back := held_back + 1;
          continue;
        end if;
        perform 1 from private.post_search_documents s where s.post_id = post.id for update nowait;
        update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
          where id=activation.id;
        insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
          values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
        update private.post_search_documents set visible_until = next_grant.ends_at
          where post_id = post.id and kind <> 'event' and visible_until < next_grant.ends_at;
        n_package_moved := n_package_moved + 1;
      exception when others then
        held_back := held_back + 1;
        n_skipped := n_skipped + 1;
        failed := failed || waiting.post_id;
        perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'into_package', sqlstate);
      end;
    end loop;
    -- Posts that moved, can no longer move, or (when the run was not cut short
    -- by its limit) no longer wait for a place have nothing failing.
    delete from private.slot_package_move_failures f
      where f.package_id = r.package_id and f.direction = 'into_package' and f.post_id is not null
        and not (f.post_id = any(failed)) and (n_package_moved < p_limit or f.post_id = any(seen));
  end loop;
  -- 1c. Going below 5 (decision 11): in a package's last 7 days its posts move
  -- into free places of the same owner's paid Individual slots whose run lasts
  -- beyond the package's end (internal.individual_free_places), the most
  -- recently approved first (internal.slot_package_leaving), so at the
  -- package's end they are already in their Individual slots instead of the
  -- 3-day grace. A post a slot cannot carry (another area, more photos) tries
  -- the owner's other slots, the longest-running first, at most 20. Read by
  -- date: the packages ending within 7 days (entitlements_package_ends_idx), at
  -- most p_limit a run. A move is not a post going live (continued); the post's
  -- search document moves to the slot's end. Each post moves in its own
  -- subtransaction, as in 1b; a failure, or a post another transaction holds,
  -- is counted and recorded as in 1b (20261119151152).
  for r in
    select distinct e.package_id, e.owner_id from private.entitlements e
    where e.package_id is not null and e.status = 'active' and e.ends_at > statement_timestamp()
      and e.ends_at <= statement_timestamp() + interval '7 days' and e.starts_at <= statement_timestamp()
      -- B4: a renewed package keeps its posts (step 1d moves them into its next term).
      and not exists(select 1 from private.entitlements x where x.package_id = e.package_id
        and x.status = 'active' and x.starts_at > statement_timestamp())
    limit p_limit
  loop
    exit when n_package_moved >= p_limit;
    select n.ends_at into package_ends from internal.slot_package_now(r.owner_id) n where n.package_id = r.package_id;
    continue when package_ends is null;
    if not exists(select 1 from internal.individual_free_places(r.owner_id) f where f.runs_until > package_ends) then
      -- No free place to move into: no move out of this package can be
      -- failing (its record is cleared under the owner's fence).
      if exists(select 1 from private.slot_package_move_failures f
            where f.package_id = r.package_id and f.direction = 'out_of_package')
          and pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then
        delete from private.slot_package_move_failures f
          where f.package_id = r.package_id and f.direction = 'out_of_package';
      end if;
      continue;
    end if;
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    seen := '{}';
    failed := '{}';
    for waiting in select x.activation_id, x.post_id from internal.slot_package_leaving(r.package_id) x
        order by x.place_rank loop
      exit when n_package_moved >= p_limit;
      seen := seen || waiting.post_id;
      moved := false;
      for target in select f.entitlement_id, f.runs_until from internal.individual_free_places(r.owner_id) f
          where f.runs_until > package_ends order by f.runs_until desc, f.entitlement_id limit 20 loop
        begin
          select * into post from private.posts p where p.id = waiting.post_id for update skip locked;
          if not found then
            -- Another transaction holds the post: busy, tried again next run.
            n_skipped := n_skipped + 1;
            failed := failed || waiting.post_id;
            perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'out_of_package', '55P03');
            exit;
          end if;
          select * into activation from private.post_activations a where a.id = waiting.activation_id
            and a.released_at is null and a.post_id = post.id;
          exit when not found;
          select * into next_grant from private.entitlements e where e.id = target.entitlement_id for update skip locked;
          -- Recheck under the locks: the place is still free and may carry the post.
          continue when not found or internal.slot_posts_held(next_grant.id) >= next_grant.slot_capacity
            or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id);
          perform 1 from private.post_search_documents s where s.post_id = post.id for update nowait;
          update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
            where id=activation.id;
          insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
            values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
          update private.post_search_documents set visible_until = target.runs_until
            where post_id = post.id and kind <> 'event' and visible_until < target.runs_until;
          moved := true;
        exception when others then
          n_skipped := n_skipped + 1;
          failed := failed || waiting.post_id;
          perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'out_of_package', sqlstate);
          exit;
        end;
        exit when moved;
      end loop;
      if moved then
        n_downsized := n_downsized + 1;
        n_package_moved := n_package_moved + 1;
      end if;
    end loop;
    delete from private.slot_package_move_failures f
      where f.package_id = r.package_id and f.direction = 'out_of_package' and f.post_id is not null
        and not (f.post_id = any(failed)) and (n_package_moved < p_limit or f.post_id = any(seen));
  end loop;
  -- 1d. A renewed package (B4). Housekeeping when the new term has a place
  -- for every post (they are funded into it at read time,
  -- internal.slot_chain_end); with fewer places it chooses the posts that
  -- stay. When its next term starts, the posts still in the grants of the
  -- term that ended move into it, up to its places: first
  -- the posts the owner chose when renewing (in their order), then the most
  -- recently approved. The old activation is released as entitlement_ended,
  -- the new one is continued (not a post going live) and the search document
  -- moves to the new end. A post that does not fit is left in the ended grant
  -- and ends normally (the lifecycle job, which runs after this sweep, hides
  -- it with the 3-day grace). Read from the package grants that have not
  -- ended (entitlements_package_ends_idx), at most p_limit packages a run;
  -- locks are tried without waiting, as in 1b, and a busy post keeps its
  -- place for the next run.
  for r in
    select distinct x.package_id, x.owner_id from private.entitlements x
    where x.package_id is not null and x.status = 'active' and x.ends_at > statement_timestamp()
      and x.starts_at <= statement_timestamp()
      and exists(select 1 from private.entitlements g join private.post_activations a on a.entitlement_id = g.id
        where g.package_id = x.package_id and g.ends_at <= statement_timestamp() and g.ends_at >= x.starts_at
          and a.released_at is null and a.post_id is not null)
    limit p_limit
  loop
    exit when n_package_moved >= p_limit;
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    begin
      perform 1 from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
        order by e.ends_at, e.id for update nowait;
      perform 1 from private.slot_packages k where k.id = r.package_id for update nowait;
    exception when lock_not_available then
      n_skipped := n_skipped + 1;
      continue;
    end;
    select n.places into places from internal.slot_package_now(r.owner_id) n where n.package_id = r.package_id;
    continue when places is null;
    select * into next_grant from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
      and e.starts_at <= clock_timestamp() and e.ends_at > clock_timestamp()
      order by e.ends_at desc, e.slot_capacity desc, e.id limit 1;
    continue when not found;
    -- The posts the owner chose to keep, from the renewal's order.
    keep := coalesce((select array(select jsonb_array_elements_text(pay.snapshot->'keep_post_ids')::uuid)
      from private.entitlements e join private.payments pay on pay.id = e.payment_id
      where e.package_id = r.package_id and e.status = 'active' and e.starts_at <= clock_timestamp()
        and e.ends_at > clock_timestamp() and pay.snapshot->>'category' = 'slot_package_renewal'
        and jsonb_typeof(pay.snapshot->'keep_post_ids') = 'array'
      order by e.starts_at desc, e.id limit 1), '{}');
    select count(*)::integer into held_back from private.post_activations a
      join private.entitlements c on c.id = a.entitlement_id
      where a.released_at is null and c.package_id = r.package_id and c.ends_at > clock_timestamp();
    for waiting in
      select a.id as activation_id, a.post_id from private.post_activations a
        join private.entitlements g on g.id = a.entitlement_id
        join private.posts p on p.id = a.post_id
      where g.package_id = r.package_id and g.ends_at <= clock_timestamp() and a.released_at is null
      order by coalesce(array_position(keep, a.post_id), 2147483647), p.published_at desc nulls last, a.id
    loop
      exit when n_package_moved >= p_limit or held_back >= places;
      begin
        select * into post from private.posts p where p.id = waiting.post_id for update skip locked;
        if not found then
          -- Another transaction holds the post: it keeps its place, tried again next run.
          held_back := held_back + 1;
          n_skipped := n_skipped + 1;
          continue;
        end if;
        select * into activation from private.post_activations a where a.id = waiting.activation_id
          and a.released_at is null and a.post_id = post.id;
        continue when not found
          or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id);
        perform 1 from private.post_search_documents s where s.post_id = post.id for update nowait;
        update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
          where id=activation.id;
        insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
          values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
        update private.post_search_documents set visible_until = next_grant.ends_at
          where post_id = post.id and kind <> 'event' and visible_until < next_grant.ends_at;
        held_back := held_back + 1;
        n_package_moved := n_package_moved + 1;
        n_renewed := n_renewed + 1;
      exception when others then
        held_back := held_back + 1;
        n_skipped := n_skipped + 1;
      end;
    end loop;
  end loop;
  -- 2. Reminders: one per grant (so one per slot end, whatever the retries),
  -- for an Individual slot ending within 3 days with no renewal following it.
  with due as (
    select g.id, g.owner_id from private.entitlements g
      join private.payment_lines l on l.id=g.payment_line_id
      join private.plan_versions v on v.id=l.plan_version_id
    where g.source='retail_paid' and g.status='active' and internal.individual_slot_plan(v.plan_code)
      and g.ends_at>statement_timestamp() and g.ends_at<=statement_timestamp()+interval '3 days'
      and internal.slot_renewal_due(g.id, g.owner_id)
      and not exists(select 1 from private.outbox_events o where o.dedupe_key='slot_renewal_reminder:'||g.id)
    order by g.ends_at, g.id limit p_limit
  )
  insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    select 'slot_renewal_reminder', d.id, d.owner_id, 'slot_renewal_reminder:'||d.id from due d
    on conflict (dedupe_key) do nothing;
  get diagnostics n_reminders = row_count;
  -- 2b. Package renewal reminders (B4): 14 days and 3 days before a running
  -- package ends while it can still be renewed (nothing renews
  -- automatically), one per package, end and mark. Same kind as the
  -- Individual slot reminder; its subject is the package's grant that ends
  -- last, which the claim reads as a package reminder.
  with due as (
    select g.id, g.owner_id, 'package_renewal_reminder:'||g.package_id||':'
        ||floor(extract(epoch from g.ends_at))::bigint||':'
        ||case when g.ends_at <= statement_timestamp() + interval '3 days' then '3d' else '14d' end as dedupe_key
    from (select distinct on (e.package_id) e.id, e.owner_id, e.package_id, e.ends_at from private.entitlements e
        where e.package_id is not null and e.status = 'active' and e.starts_at <= statement_timestamp()
          and e.ends_at > statement_timestamp() and e.ends_at <= statement_timestamp() + interval '14 days'
        order by e.package_id, e.ends_at desc, e.id) g
    where internal.slot_packages_on_sale()
      and internal.slot_package_renewal_end(g.owner_id, g.package_id) = g.ends_at
      and exists(select 1 from private.current_account_access a where a.id = g.owner_id)
  )
  insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    select 'slot_renewal_reminder', d.id, d.owner_id, d.dedupe_key from due d
    where not exists(select 1 from private.outbox_events o where o.dedupe_key = d.dedupe_key)
    order by d.dedupe_key limit p_limit
    on conflict (dedupe_key) do nothing;
  get diagnostics n_package_reminders = row_count;
  n_reminders := n_reminders + n_package_reminders;
  -- 3. Recorded failures (20261119151152): those last seen 7 days ago of a
  -- package that ended over a day ago go (slot_package_move_failures_last_idx,
  -- at most p_limit a run); no step above can still write them, and rows
  -- another transaction holds are skipped. The current ones that are stuck
  -- (internal.slot_package_move_stuck) are counted, and each is reported once
  -- for an alert (alerted_at; a new failure run after 15 quiet minutes may be
  -- reported again): the oldest 20 not reported yet, with their package, post,
  -- direction, tries, first failure and reason, marked under the owner's
  -- fence (tried, never waited for; a busy owner's row is reported next run).
  delete from private.slot_package_move_failures f where f.id in (select x.id
    from private.slot_package_move_failures x where x.last_failed_at < statement_timestamp() - interval '7 days'
      and not exists(select 1 from private.entitlements e where e.package_id = x.package_id
        and e.ends_at > statement_timestamp() - interval '1 day')
    order by x.last_failed_at limit p_limit for update skip locked);
  stuck := '[]'::jsonb;
  stuck_count := 0;
  for target in
    select f.id, f.package_id, f.post_id, f.direction, f.tries, f.first_failed_at, f.reason, f.alerted_at,
      k.owner_id
    from private.slot_package_move_failures f
      left join private.slot_packages k on k.id = f.package_id
    where f.last_failed_at >= statement_timestamp() - interval '15 minutes'
      and internal.slot_package_move_stuck(f.first_failed_at, (select max(e.ends_at) from private.entitlements e
        where e.package_id = f.package_id and e.status = 'active'), f.tries, f.reason)
    order by f.first_failed_at, f.id
  loop
    stuck_count := stuck_count + 1;
    continue when target.alerted_at is not null or jsonb_array_length(stuck) >= 20 or target.owner_id is null
      or not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(target.owner_id::text,2408));
    update private.slot_package_move_failures set alerted_at = clock_timestamp() where id = target.id;
    stuck := stuck || jsonb_build_array(jsonb_build_object('package_id', target.package_id,
      'post_id', target.post_id, 'direction', target.direction, 'tries', target.tries,
      'first_failed_at', target.first_failed_at, 'reason', target.reason));
  end loop;
  return jsonb_build_object('moved', n_moved, 'reminders', n_reminders, 'package_moved', n_package_moved,
    'package_documents', n_documents, 'package_downsized', n_downsized, 'package_skipped', n_skipped,
    'package_paused_released', n_paused, 'package_stuck', stuck_count, 'package_stuck_moves', stuck,
    'package_renewed', n_renewed);
end;
$function$;
alter function internal.run_slot_renewals(integer) owner to postgres;
revoke all on function internal.run_slot_renewals(integer) from public;
grant execute on function internal.run_slot_renewals(integer) to service_role;

CREATE OR REPLACE FUNCTION internal.claim_supported_notification_outbox(p_supported_kinds text[], p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  -- Each kind once; 29 kinds since the package team invitation (B4).
  if p_supported_kinds is null or cardinality(p_supported_kinds) not between 1 and 29 or coalesce(array_ndims(p_supported_kinds),0)<>1
    or (select count(distinct coalesce(k,'')) from unnest(p_supported_kinds) k)<>cardinality(p_supported_kinds) then raise exception 'supported mail kinds required' using errcode='22023';end if;
  if exists(select 1 from unnest(p_supported_kinds) k where k is null or k not in('payment_completed','payment_reversed','payment_reconciliation_required','trial_started','post_expired','post_expiry_reminder','draft_deletion_warning','post_deleted','verification_phone_confirmed','identity_accepted','enquiry_received','account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update','post_sold','post_kept','verification_returned','slot_renewal_reminder','term_ending_notice','free_credit_reminder','staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder','invoice_issued','package_team_invite')) then raise exception 'unsupported mail kind' using errcode='22023';end if;
  if p_limit is null or p_limit not between 1 and 50 then raise exception 'invalid limit' using errcode='22023'; end if;
  with due as (select id from private.outbox_events where kind=any(p_supported_kinds) and processed_at is null
    and delivery_attempts<8 and delivery_after<=statement_timestamp()
    and (delivery_until is null or delivery_until<statement_timestamp())
    order by created_at,id for update skip locked limit p_limit), claimed as (
    update private.outbox_events o set delivery_attempts=o.delivery_attempts+1,
      delivery_claim=pg_catalog.gen_random_uuid(),delivery_until=statement_timestamp()+interval '90 seconds'
    from due where o.id=due.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'kind',o.kind,'subject_id',o.subject_id,
    'owner_id',o.owner_id,'claim_token',o.delivery_claim,'locked_until',o.delivery_until,
    'attempts',o.delivery_attempts,'recipient',case when u.email_confirmed_at is not null and not u.is_anonymous and (o.kind not in('account_warning','content_hidden','account_suspended','account_banned','appeal_decided','business_check_update','verification_returned','invoice_issued') or not exists(select 1 from private.account_closures c where c.user_id=u.id))
      and (o.kind<>'slot_renewal_reminder' or internal.slot_renewal_due(o.subject_id,o.owner_id)
        -- B4: a package's renewal reminder, while the package can still be renewed.
        or (sg.package_id is not null and internal.slot_package_renewal_end(o.owner_id,sg.package_id) is not null))
      and (o.kind<>'term_ending_notice' or internal.term_ending_notice_due(o.subject_id,o.owner_id))
      -- B4: a package team invitation, while it waits for an answer.
      and (o.kind<>'package_team_invite' or exists(select 1 from private.package_team_invites i
        where i.package_id=o.subject_id and i.member_id=o.owner_id))
      and (o.kind<>'free_credit_reminder' or o.dedupe_key=internal.free_credit_reminder_key(o.subject_id,o.owner_id))
      and (o.kind not in('staff_privacy_request','staff_appeal','staff_report') or internal.staff_email_due(o.kind,o.subject_id,o.owner_id))
      and (o.kind<>'sticker_renewal_reminder' or o.dedupe_key=internal.sticker_renewal_reminder_key(o.subject_id,o.owner_id)) then u.email end,
    'post_title',p.title,'post_id',p.id,'created_at',o.created_at,'notice_reason',case when o.kind='account_warning' then (select r.reason from private.frontend_report_action_receipts r join private.frontend_account_warnings w on w.receipt_id=r.id where r.id=o.subject_id and w.account_id=o.owner_id) end,
    'deletes_at',p.deletes_at,
    'holds_slot',case when p.id is not null then exists(select 1 from private.post_activations a where a.post_id=p.id and a.released_at is null) end,
    'trial_ends_at',tr.ends_at,
    'trial_funds_post',case when tr.id is not null then exists(select 1 from private.post_activations a
      join private.posts fp on fp.id=a.post_id where a.entitlement_id=tr.id and a.released_at is null and fp.status='live') end,
    -- The renewal reminder: when the slot ends, and whether more than one of
    -- the member's slots ends unrenewed within 7 days ("Renew all").
    'slot_ends_at',sg.ends_at,
    'renewal_kind',case when sg.package_id is not null then 'package' when sg.id is not null then 'individual' end,
    'slot_renew_all',case when sg.id is not null and sg.package_id is null then (select count(*)>1 from private.entitlements x
      where x.owner_id=o.owner_id and x.status='active' and x.ends_at<=statement_timestamp()+interval '7 days'
        and internal.slot_renewal_due(x.id,o.owner_id)) end,
    -- The term-ending notice: when the term ends, what it is, whether the
    -- member can sign in now (not while banned or suspended) and, for an
    -- Individual slot, whether the Multi-listing package its post moves into
    -- when it ends (internal.slot_package_now) runs past that end.
    'term_ends_at',tg.ends_at,
    'term_has_access',case when tg.id is not null then exists(select 1 from private.current_account_access a where a.id=o.owner_id) end,
    'term_kind',case when tg.id is null then null when tg.package_id is not null then 'package'
      when exists(select 1 from private.payment_lines l join private.plan_versions v on v.id=l.plan_version_id
        where l.id=tg.payment_line_id and internal.individual_slot_plan(v.plan_code)) then 'individual'
      else 'other' end,
    'term_package_continues',case when tg.id is not null and tg.package_id is null
      and exists(select 1 from private.payment_lines l join private.plan_versions v on v.id=l.plan_version_id
        where l.id=tg.payment_line_id and internal.individual_slot_plan(v.plan_code))
      then exists(select 1 from internal.slot_package_now(o.owner_id) n where n.ends_at>tg.ends_at) end,
    -- The free credit reminder: when the gift ends.
    'credit_ends_at',fc.ends_at,
    -- The staff deadline emails: the request type, appeal kind or report
    -- reason, the report's severity, when it was received and its deadline
    -- (an appeal 3 and a report 2 business days after it was received).
    'staff_item_type',case o.kind when 'staff_privacy_request' then sp.type when 'staff_appeal' then sa.kind
      when 'staff_report' then coalesce(sr.frontend_reason,sr.category) end,
    'staff_severity',sr.severity,
    'staff_received_at',coalesce(sp.received_at,sa.created_at,sr.created_at),
    'staff_due_at',case o.kind when 'staff_privacy_request' then sp.effective_due_at
      when 'staff_appeal' then internal.staff_due_after(sa.created_at,3)
      when 'staff_report' then internal.staff_due_after(sr.created_at,2) end,
    -- The sticker renewal reminder: which sticker, when it ends and its
    -- business (the email links to that business's verification page).
    'sticker_kind',sc.kind,
    'sticker_expires_at',sc.expires_at,
    'sticker_business_id',sc.business_id,
    -- The package team invitation (B4): who invited the member.
    'team_owner_name',case when o.kind='package_team_invite' then coalesce((select internal.profile_public_name(pr.display_name)
      from private.slot_packages k join private.profiles pr on pr.account_id=k.owner_id where k.id=o.subject_id),'A member') end)
    order by o.created_at,o.id),'[]'::jsonb)
    into result from claimed o left join auth.users u on u.id=o.owner_id
    left join private.enquiries e on o.kind='enquiry_received' and e.id=o.subject_id
    left join private.posts p on o.kind not in('staff_privacy_request','staff_appeal','staff_report','sticker_renewal_reminder','invoice_issued','package_team_invite')
      and p.id=case when o.kind='enquiry_received' then e.post_id else o.subject_id end
    left join private.entitlements tr on o.kind='trial_started' and tr.id=o.subject_id and tr.source='intro_trial'
      and tr.owner_id=o.owner_id and tr.status='active'
    left join private.entitlements sg on o.kind='slot_renewal_reminder' and sg.id=o.subject_id and sg.owner_id=o.owner_id
    left join private.entitlements tg on o.kind='term_ending_notice' and tg.id=o.subject_id and tg.owner_id=o.owner_id
    left join private.entitlements fc on o.kind='free_credit_reminder' and fc.id=o.subject_id and fc.owner_id=o.owner_id
      and fc.source='free_credit'
    left join private.privacy_requests sp on o.kind='staff_privacy_request' and sp.id=o.subject_id
    left join private.frontend_appeals sa on o.kind='staff_appeal' and sa.id=o.subject_id
    left join private.reports sr on o.kind='staff_report' and sr.id=o.subject_id
    left join private.frontend_business_checks sc on o.kind='sticker_renewal_reminder' and sc.id=o.subject_id
      and sc.owner_id=o.owner_id and sc.kind in('cipc','seen');
  return result;
end;
$function$;
alter function internal.claim_supported_notification_outbox(text[],integer) owner to postgres;
revoke all on function internal.claim_supported_notification_outbox(text[],integer) from public;
grant execute on function internal.claim_supported_notification_outbox(text[],integer) to service_role;

CREATE OR REPLACE FUNCTION internal.apply_frontend_post_command(p_request uuid, p_submit boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); command private.frontend_post_commands; input jsonb;
  post private.posts; created jsonb; changed jsonb; terms jsonb; answer jsonb; rev integer; target uuid; wants_edit boolean:=false;original_status text;
begin
  perform internal.lock_verification_subject(actor);
  perform internal.price_draft_actor();
  select * into command from private.frontend_post_commands where owner_id=actor and request_id=p_request for update;
  if not found then raise exception 'validated owner form required' using errcode='42501'; end if;
  if command.result is not null then return command.result; end if;
  if command.expires_at<=clock_timestamp() then raise exception 'form request expired' using errcode='PT409'; end if;
  input:=command.payload;
  if input->'presentation'->>'business_id' is not null and not exists(select 1 from private.posts b
    where b.id=(input->'presentation'->>'business_id')::uuid and b.kind='business' and b.owner_id=actor and b.edit_of is null) then
    raise exception 'linked business must belong to the current member' using errcode='42501'; end if;
  if input->>'target_id' is null then
      if input->>'terms_accepted' is distinct from 'true' then raise exception 'explicit posting consent required' using errcode='22023'; end if;
      perform internal.accept_posting_terms(input->'terms'->>'version',input->'terms'->>'document_hash');
    else
      if not exists(select 1 from private.posting_terms_current c join private.posting_terms_versions v on v.version=c.version
        join private.posting_terms_acceptances a on a.owner_id=actor and a.version=v.version and a.document_hash=v.document_hash
        where v.version=input->'terms'->>'version' and v.document_hash=input->'terms'->>'document_hash') then
        raise exception 'review and accept the current posting terms before editing' using errcode='PT409',detail='posting_terms_required'; end if;
    end if;
  target:=(input->>'target_id')::uuid;
  if target is not null then
    select * into post from private.posts where id=target and owner_id=actor for update;
    if not found or post.kind is distinct from input->'context'->>'kind' or post.area is distinct from input->'context'->>'area'
      or post.edit_of is not null then raise exception 'owned post unavailable' using errcode='42501'; end if;
    if post.revision is distinct from (input->>'expected_revision')::integer then raise exception 'post changed; reload before saving' using errcode='PT409'; end if;
    original_status:=post.status; if post.status='live' then
      created:=internal.create_post_edit(post.id,post.revision);target:=(created->>'id')::uuid;wants_edit:=true;
    elsif post.status in('expired','sold') then update private.posts set status='paused',revision=revision+1 where id=post.id returning * into post;
     elsif post.status not in('draft','rejected','paused') then
      raise exception 'post cannot be edited now' using errcode='PT409'; end if;
  else
    created:=internal.create_core_draft(input->'context'->>'kind',input->'context'->>'area',input->'context'->>'category',input->'detail',input->'context'->>'activity');
    target:=(created->>'id')::uuid;
  end if;
  select * into post from private.posts where id=target and owner_id=actor for update;
  if (post.category_key,post.activity_key) is distinct from (input->'context'->>'category',input->'context'->>'activity') then
    if not exists(select 1 from private.categories c where c.key=input->'context'->>'category' and c.kind=post.kind and c.area=post.area)
      or (input->'context'->>'activity' is not null and not exists(select 1 from private.category_activities a where a.category_key=input->'context'->>'category' and a.key=input->'context'->>'activity')) then
      raise exception 'category or activity unavailable' using errcode='22023'; end if;
    update private.posts set category_key=input->'context'->>'category',activity_key=input->'context'->>'activity',revision=revision+1 where id=post.id returning * into post;
  end if;
  changed:=internal.save_post_content(post.id,post.revision,input->'content');rev:=(changed->>'revision')::integer;
  if post.kind='listing' then
    terms:=internal.validated_listing_terms(post.category_key,input->'listing_terms');
    update private.listing_details set price_mode=terms->>'price_mode',price_cents=(terms->>'price_cents')::bigint,
      price_negotiable=(terms->>'price_negotiable')::boolean where post_id=post.id;
    update private.posts set revision=revision+1 where id=post.id returning revision into rev;
    changed:=internal.save_listing_attributes(post.id,rev,input->'attributes');rev:=(changed->>'revision')::integer;
  elsif post.kind='business' then
    changed:=internal.save_business_event_context(post.id,rev,jsonb_build_object('business_type',input->'business_type'));
    rev:=(changed->>'revision')::integer;
  elsif input ? 'target_id' then
    changed:=internal.save_business_event_context(post.id,rev,jsonb_build_object('event_window',(input->'detail')-'contact_channels'));
    rev:=(changed->>'revision')::integer;
  end if;
  if post.kind in('listing','event') then
    changed:=internal.set_post_contacts(post.id,rev,input->'detail'->'contact_channels');rev:=(changed->>'revision')::integer;
  end if;
  -- All references are journalled before submission. Extra venue/logo/poster
  -- images have separate bounded slots and do not consume gallery places.
  perform internal.save_frontend_post_presentation(post.id,input->'presentation',coalesce(input->'contacts','{}'::jsonb),input->'presentation_media');
  changed:=internal.set_post_media(post.id,rev,input->'media');rev:=(changed->>'revision')::integer;
  if input->>'target_id' is not null and not wants_edit then
       if original_status in('expired','sold') then update private.posts set status=original_status,revision=revision+1 where id=post.id returning revision into rev;end if;
       answer:=jsonb_build_object('id',post.id,'status',original_status,'revision',rev);
     elsif not p_submit then
       -- B4: a new post kept as a private draft (spreadsheet upload); it is
       -- sent for review later like any draft.
       answer:=jsonb_build_object('id',post.id,'status',post.status,'revision',rev);
     else begin
    answer:=internal.submit_post(post.id,rev);
  exception when sqlstate 'PT402' then
    -- internal.submit_post queues an eligible member's free week itself; a
    -- PT402 here means no plan covers the post and no free week is left.
    if post.kind='event' or wants_edit or input->>'trial_days' is null then raise; end if;
    raise exception 'an active posting plan is required' using errcode='PT402';
  end;
  end if; answer:=answer||jsonb_build_object('original_id',coalesce(post.edit_of,post.id),'edit_of',post.edit_of);
  update private.frontend_post_commands set result=answer,payload=null where owner_id=actor and request_id=p_request;
  perform internal.price_draft_actor();
  return answer;
end$function$;
alter function internal.apply_frontend_post_command(uuid,boolean) owner to postgres;
revoke all on function internal.apply_frontend_post_command(uuid,boolean) from public;

-- The single-post form keeps its behaviour: save, then send for review.
CREATE OR REPLACE FUNCTION internal.consume_frontend_post_command(p_request uuid)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.apply_frontend_post_command(p_request, true);
$function$;
alter function internal.consume_frontend_post_command(uuid) owner to postgres;
revoke all on function internal.consume_frontend_post_command(uuid) from public;
grant execute on function internal.consume_frontend_post_command(uuid) to authenticated;

commit;
