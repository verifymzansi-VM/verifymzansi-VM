-- Posting routes, the base (26 December 2026): settings and permission records
-- for two further ways to be allowed to post, "shop_visit" and "company".
-- Both are off, and with this update the database can store no other value.
--
-- New, and used by nothing that exists today:
-- 1. private.posting_route_settings: one row per route. No row means off. The
--    mode is "off", "existing_only" (no new applications; accounts already
--    approved may post) or "on". Until the update that opens a route replaces
--    their checks, this table and its history accept only "off".
-- 2. private.posting_route_mode_events: append-only history (from, to, who,
--    why, when). "from" is empty when no setting was stored before.
-- 3. private.posting_route_permissions: one approval of one account on one
--    route, with the details that were checked, a random key, the people who
--    gathered and approved it (never the same person, never the owner), an
--    expiry, and the states paused, stopped by staff and ended. An approval
--    that was stopped keeps stopped_at when it ends, so a normal end is an
--    ended one without stopped_at. No command writes to it in this update.
-- 4. private.posting_route_permission_events: append-only history of those
--    approvals.
-- 5. internal.posting_route_mode(route): the stored mode, or off.
-- 6. internal.posting_permission_key(owner, post): the key of the owner's
--    accepted ID review, exactly as internal.current_verified_identity gives
--    it; only without one, the key of a running route approval while its route
--    is open. Nothing calls it yet, so who may post does not change.
-- 7. api.get_posting_route_settings() and
--    api.set_posting_route_mode(route, mode, reason): admins, with an
--    authenticator code from the last 15 minutes. Any mode but off is refused
--    (PT409 posting_route_not_ready).
-- 8. Capabilities: posting_route:configure (admins, recent code), and for later
--    updates posting_route:review (every staff role) and posting_route:decide
--    (governors and admins, recent code).
--
-- Expand only: no existing table, function, result or grant changes. Browsers
-- have no access to the tables; the two internal readers have no grant at all.
-- ORDER: apply first, then merge. The live website works with it unchanged.
-- It refuses with 55000 unless its objects are all absent or all present and
-- the two guards it relies on have their reviewed bodies; the preflight also
-- checks internal.current_verified_identity, which this update only calls. It
-- may be run again, but not over a later change: it then also needs its own six
-- function bodies, mode check and capabilities as this file sets them.
-- Read-only preflight: ../preflight/20261226024500_posting_route_base.check.sql.
-- Rollback: ../rollback/20261226024500_posting_route_base.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare present integer; body record;
begin
  select count(*) into present from (values
      (to_regclass('private.posting_route_settings')::oid),
      (to_regclass('private.posting_route_mode_events')::oid),
      (to_regclass('private.posting_route_permissions')::oid),
      (to_regclass('private.posting_route_permission_events')::oid),
      (to_regprocedure('internal.posting_route_mode(text)')::oid),
      (to_regprocedure('internal.posting_permission_key(uuid,uuid)')::oid),
      (to_regprocedure('internal.get_posting_route_settings()')::oid),
      (to_regprocedure('api.get_posting_route_settings()')::oid),
      (to_regprocedure('internal.set_posting_route_mode(text,text,text)')::oid),
      (to_regprocedure('api.set_posting_route_mode(text,text,text)')::oid)
    ) v(object) where v.object is not null;
  if present not in (0,10) then
    raise exception 'posting route base precondition: % of 10 objects exist',present using errcode='55000'; end if;
  for body in select * from (values
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f'),
      ('internal.append_only_guard()','dfac5657b00f4d86a399e04e44d2ea59')
    ) v(signature,reviewed) loop
    if (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(body.signature))
        is distinct from body.reviewed then
      raise exception 'posting route base precondition: % is not the reviewed body',body.signature using errcode='55000';
    end if;
  end loop;
  -- A repeated run must not meet a route that a later update opened.
  if present=10 then
    if (select pg_get_constraintdef(c.oid) from pg_constraint c
        where c.conrelid='private.posting_route_settings'::regclass and c.conname='posting_route_settings_mode_check')
        is distinct from 'CHECK ((mode = ''off''::text))' then
      raise exception 'posting route base precondition: a later update replaced the mode check' using errcode='55000';
    end if;
    for body in select * from (values
      ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131'),
      ('internal.posting_permission_key(uuid,uuid)','fc183bc653418c022105aee875f664b3'),
      ('internal.get_posting_route_settings()','72a5ef13bf7ceb278e159a79ef885359'),
      ('api.get_posting_route_settings()','7d3f11b38cd99488fe02b39765f0ba98'),
      ('internal.set_posting_route_mode(text,text,text)','274644f8773d0ae8b50e10e1eeaa37f0'),
      ('api.set_posting_route_mode(text,text,text)','5287c82ad8d38516eb9ea7b2453dea08')
      ) v(signature,own) loop
      if (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(body.signature))
          is distinct from body.own then
        raise exception 'posting route base precondition: % has another body than this update gives it',body.signature
          using errcode='55000';
      end if;
    end loop;
  end if;
  -- A capability that exists with another flag, or was removed since the first
  -- run, was changed on purpose: it is not put back.
  for body in select * from (values
      ('admin','posting_route:configure',true),('admin','posting_route:review',false),
      ('governor','posting_route:review',false),('moderator','posting_route:review',false),
      ('admin','posting_route:decide',true),('governor','posting_route:decide',true)
    ) v(role,capability,recent) loop
    if exists(select 1 from private.staff_capabilities c where c.role=body.role and c.capability=body.capability
          and c.requires_recent_mfa<>body.recent)
        or (present=10 and not exists(select 1 from private.staff_capabilities c
          where c.role=body.role and c.capability=body.capability)) then
      raise exception 'posting route base precondition: capability % of % was changed',body.capability,body.role
        using errcode='55000';
    end if;
  end loop;
end$$;

-- 1. Capabilities.
insert into private.staff_capabilities(role,capability,requires_recent_mfa) values
    ('admin','posting_route:configure',true),
    ('moderator','posting_route:review',false),
    ('governor','posting_route:review',false),
    ('admin','posting_route:review',false),
    ('governor','posting_route:decide',true),
    ('admin','posting_route:decide',true)
  on conflict (role,capability) do nothing;

-- The checks named *_text_check refuse text that starts or ends with a space of
-- any kind, or that holds control, direction-changing or invisible characters.

-- 2. The setting of each route and its history.
create table if not exists private.posting_route_settings (
  route text not null,
  mode text not null default 'off',
  changed_at timestamptz not null default statement_timestamp(),
  constraint posting_route_settings_pkey primary key (route),
  constraint posting_route_settings_route_check check (route in ('shop_visit','company')),
  constraint posting_route_settings_mode_check check (mode = 'off')
);
alter table private.posting_route_settings owner to postgres;
alter table private.posting_route_settings enable row level security;
revoke all on private.posting_route_settings from public, anon, authenticated, service_role;
comment on table private.posting_route_settings is 'Posting routes: the admin setting of each route. No row means off. Only off can be stored until the update that opens a route.';

create table if not exists private.posting_route_mode_events (
  id uuid not null default gen_random_uuid(),
  route text not null,
  from_mode text,
  to_mode text not null,
  changed_by uuid not null,
  reason text not null,
  changed_at timestamptz not null default statement_timestamp(),
  constraint posting_route_mode_events_pkey primary key (id),
  constraint posting_route_mode_events_route_check check (route in ('shop_visit','company')),
  constraint posting_route_mode_events_from_mode_check check (from_mode is null or from_mode = 'off'),
  constraint posting_route_mode_events_to_mode_check check (to_mode = 'off'),
  constraint posting_route_mode_events_change_check check (from_mode is distinct from to_mode),
  constraint posting_route_mode_events_changed_by_fkey foreign key (changed_by) references auth.users(id) on delete restrict,
  constraint posting_route_mode_events_reason_check check (char_length(reason) between 5 and 500),
  constraint posting_route_mode_events_text_check check (reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]')
);
alter table private.posting_route_mode_events owner to postgres;
alter table private.posting_route_mode_events enable row level security;
create index if not exists posting_route_mode_events_changed_at_idx on private.posting_route_mode_events (changed_at desc, id desc);
create index if not exists posting_route_mode_events_changed_by_idx on private.posting_route_mode_events (changed_by);
create or replace trigger posting_route_mode_events_append_only before delete or update on private.posting_route_mode_events
  for each row execute function internal.append_only_guard();
create or replace trigger posting_route_mode_events_no_truncate before truncate on private.posting_route_mode_events
  for each statement execute function internal.append_only_guard();
revoke all on private.posting_route_mode_events from public, anon, authenticated, service_role;
comment on table private.posting_route_mode_events is 'Posting routes: append-only log of setting changes (route, from, to, who, why, when). from_mode is null when no setting was stored.';

-- 3. The approvals. The address is compared in a tidied form the database
-- works out itself: compatible forms and accented letters become their plain
-- letters and digits, in small letters with single spaces. So other capitals,
-- punctuation, accents or full-width digits are the same address. Characters
-- without a plain form (other alphabets, invisible ones) are refused, because
-- the tidied form would lose them.
create table if not exists private.posting_route_permissions (
  id uuid not null default gen_random_uuid(),
  owner_id uuid not null,
  route text not null,
  route_key text not null default rtrim(translate(encode(decode(
    replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '+/', '-_'), '='),
  approved_name text not null,
  phone text not null,
  sign_in_email text,
  city_id text not null,
  address_text text,
  address_key text generated always as (btrim(regexp_replace(lower(
    regexp_replace(normalize(address_text, NFKD), '[\u0300-\u036F]', '', 'g')), '[^a-z0-9]+', ' ', 'g'))) stored,
  registration_number text,
  gathered_by uuid not null,
  approved_by uuid not null,
  granted_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  paused_at timestamptz,
  pause_reason text,
  stopped_at timestamptz,
  stop_reason text,
  ended_at timestamptz,
  end_reason text,
  constraint posting_route_permissions_pkey primary key (id),
  constraint posting_route_permissions_route_key_key unique (route_key),
  constraint posting_route_permissions_owner_id_fkey foreign key (owner_id) references auth.users(id) on delete restrict,
  constraint posting_route_permissions_city_id_fkey foreign key (city_id) references private.cities(id),
  constraint posting_route_permissions_gathered_by_fkey foreign key (gathered_by) references auth.users(id) on delete restrict,
  constraint posting_route_permissions_approved_by_fkey foreign key (approved_by) references auth.users(id) on delete restrict,
  constraint posting_route_permissions_route_check check (route in ('shop_visit','company')),
  constraint posting_route_permissions_route_key_check check (route_key ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  constraint posting_route_permissions_people_check check (gathered_by <> approved_by
    and gathered_by <> owner_id and approved_by <> owner_id),
  constraint posting_route_permissions_name_check check (approved_name = btrim(approved_name)
    and char_length(approved_name) between 2 and 120 and approved_name !~ '[[:cntrl:]]'),
  constraint posting_route_permissions_name_text_check check (approved_name !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'),
  constraint posting_route_permissions_phone_check check (phone ~ '^\+27[0-9]{9}$'),
  constraint posting_route_permissions_email_check check (sign_in_email is null
    or (sign_in_email = lower(btrim(sign_in_email)) and char_length(sign_in_email) between 3 and 254
      and sign_in_email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+[.][^@[:space:][:cntrl:]]+$')),
  constraint posting_route_permissions_address_check check (address_text is null
    or (address_text = btrim(address_text) and char_length(address_text) between 5 and 300
      and address_text !~ '[[:cntrl:]]' and char_length(address_key) >= 5)),
  constraint posting_route_permissions_address_text_check check (address_text is null
    or (address_text !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'
      and regexp_replace(normalize(address_text, NFKD), '[\u0300-\u036F]', '', 'g') !~ '[^ -~\u02BC\u2010\u2013\u2014\u2018\u2019\u201C\u201D\u2044]')),
  constraint posting_route_permissions_registration_check check (registration_number is null
    or registration_number ~ '^[0-9]{4}/[0-9]{6}/[0-9]{2}$'),
  constraint posting_route_permissions_details_check check (case route
    when 'shop_visit' then address_text is not null and registration_number is null and sign_in_email is null
    else registration_number is not null and sign_in_email is not null and address_text is null end),
  constraint posting_route_permissions_expiry_check check (isfinite(granted_at) and isfinite(expires_at)
    and expires_at > granted_at),
  -- Twelve months, and a week for the work around it. Compared in UTC, so the
  -- answer does not depend on the session's time zone.
  constraint posting_route_permissions_term_check check ((expires_at at time zone 'UTC')
    <= (granted_at at time zone 'UTC') + interval '12 months 7 days'),
  constraint posting_route_permissions_times_check check (
    (paused_at is null or (isfinite(paused_at) and paused_at >= granted_at))
    and (stopped_at is null or (isfinite(stopped_at) and stopped_at >= granted_at))
    and (ended_at is null or (isfinite(ended_at) and ended_at >= granted_at))),
  constraint posting_route_permissions_pause_check check ((paused_at is null) = (pause_reason is null)
    and (pause_reason is null or char_length(pause_reason) between 5 and 500)),
  constraint posting_route_permissions_stop_check check ((stopped_at is null) = (stop_reason is null)
    and (stop_reason is null or char_length(stop_reason) between 5 and 500)),
  constraint posting_route_permissions_end_check check ((ended_at is null) = (end_reason is null)
    and (end_reason is null or char_length(end_reason) between 5 and 500)),
  constraint posting_route_permissions_pause_text_check check (pause_reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'),
  constraint posting_route_permissions_stop_text_check check (stop_reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'),
  constraint posting_route_permissions_end_text_check check (end_reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]')
);
alter table private.posting_route_permissions owner to postgres;
alter table private.posting_route_permissions enable row level security;
-- One approval that has not ended per account, per address and per company.
create unique index if not exists posting_route_permissions_owner_open_idx on private.posting_route_permissions (owner_id)
  where ended_at is null;
create unique index if not exists posting_route_permissions_address_open_idx on private.posting_route_permissions (city_id, address_key)
  where ended_at is null and address_key is not null;
create unique index if not exists posting_route_permissions_company_open_idx on private.posting_route_permissions (registration_number)
  where ended_at is null and registration_number is not null;
create index if not exists posting_route_permissions_owner_id_idx on private.posting_route_permissions (owner_id);
create index if not exists posting_route_permissions_city_id_idx on private.posting_route_permissions (city_id);
create index if not exists posting_route_permissions_gathered_by_idx on private.posting_route_permissions (gathered_by);
create index if not exists posting_route_permissions_approved_by_idx on private.posting_route_permissions (approved_by);
revoke all on private.posting_route_permissions from public, anon, authenticated, service_role;
comment on table private.posting_route_permissions is 'Posting routes: approvals of an account on a route, with the details checked. Never an accepted ID review.';
comment on column private.posting_route_permissions.route_key is 'Random; says nothing about the address, company or person.';
comment on column private.posting_route_permissions.approved_name is 'The public business name that was approved.';
comment on column private.posting_route_permissions.stopped_at is 'Stopped by staff. Kept when the approval then ends; an ended approval without it ended normally.';

create table if not exists private.posting_route_permission_events (
  id uuid not null default gen_random_uuid(),
  permission_id uuid not null,
  event text not null,
  actor_id uuid,
  reason text,
  created_at timestamptz not null default statement_timestamp(),
  constraint posting_route_permission_events_pkey primary key (id),
  constraint posting_route_permission_events_permission_id_fkey foreign key (permission_id)
    references private.posting_route_permissions(id) on delete restrict,
  constraint posting_route_permission_events_actor_id_fkey foreign key (actor_id) references auth.users(id) on delete restrict,
  constraint posting_route_permission_events_event_check check (event in
    ('granted','renewed','paused','resumed','stopped','restored','ended')),
  constraint posting_route_permission_events_actor_check check (actor_id is not null or event = 'ended'),
  constraint posting_route_permission_events_reason_check check ((reason is not null or event in ('granted','renewed'))
    and (reason is null or char_length(reason) between 5 and 500)),
  constraint posting_route_permission_events_text_check check (reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]')
);
alter table private.posting_route_permission_events owner to postgres;
alter table private.posting_route_permission_events enable row level security;
create index if not exists posting_route_permission_events_permission_idx on private.posting_route_permission_events (permission_id, created_at);
create index if not exists posting_route_permission_events_actor_id_idx on private.posting_route_permission_events (actor_id);
create or replace trigger posting_route_permission_events_append_only before delete or update on private.posting_route_permission_events
  for each row execute function internal.append_only_guard();
create or replace trigger posting_route_permission_events_no_truncate before truncate on private.posting_route_permission_events
  for each statement execute function internal.append_only_guard();
revoke all on private.posting_route_permission_events from public, anon, authenticated, service_role;
comment on table private.posting_route_permission_events is 'Posting routes: append-only history of each approval. actor_id is null only when the system ended it.';

-- 4. The two readers. Neither has any grant.
CREATE OR REPLACE FUNCTION internal.posting_route_mode(p_route text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select coalesce((select s.mode from private.posting_route_settings s where s.route=p_route),'off');
$function$;
alter function internal.posting_route_mode(text) owner to postgres;
revoke all on function internal.posting_route_mode(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_permission_key(p_owner uuid, p_post uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- An accepted ID review always comes first, whatever the post. Otherwise a
  -- running approval on an open route, while the account, phone, area and (for
  -- a company) sign-in email are still the ones checked. A post must be the
  -- owner's business post in the approved city, and so must the post it edits.
  -- Company posts get no key here.
  select coalesce(internal.current_verified_identity(p_owner),(
    select r.route_key from private.posting_route_permissions r
    where r.owner_id=p_owner and internal.posting_route_mode(r.route) in ('existing_only','on')
      and r.ended_at is null and r.stopped_at is null and r.paused_at is null
      and r.granted_at<=clock_timestamp() and r.expires_at>clock_timestamp()
      and exists(select 1 from private.current_account_access a where a.id=p_owner)
      and exists(select 1 from private.verification_phone_proofs h where h.owner_id=p_owner and h.revoked_at is null
        and h.phone=r.phone)
      and exists(select 1 from private.verification_localities l where l.owner_id=p_owner)
      and (r.route='shop_visit' or exists(select 1 from auth.users u where u.id=p_owner
        and u.email_confirmed_at is not null and lower(u.email)=r.sign_in_email))
      and (p_post is null or (r.route='shop_visit' and exists(select 1 from private.posts p
        left join private.posts o on o.id=p.edit_of
        where p.id=p_post and p.owner_id=p_owner and p.kind='business' and p.city_id=r.city_id
          and (p.edit_of is null or (o.owner_id=p_owner and o.kind='business' and o.city_id=r.city_id)))))));
$function$;
alter function internal.posting_permission_key(uuid,uuid) owner to postgres;
revoke all on function internal.posting_permission_key(uuid,uuid) from public, anon, authenticated, service_role;

-- 5. The admin commands.
CREATE OR REPLACE FUNCTION internal.get_posting_route_settings()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); routes jsonb; changes jsonb;
begin
  select jsonb_agg(jsonb_build_object('route',v.route,'mode',internal.posting_route_mode(v.route),
      'changed_at',s.changed_at) order by v.place) into routes
    from (values(1,'shop_visit'),(2,'company')) v(place,route)
      left join private.posting_route_settings s on s.route=v.route;
  select coalesce(jsonb_agg(jsonb_build_object('route',e.route,'from_mode',e.from_mode,'to_mode',e.to_mode,
      'changed_by',e.changed_by,'reason',e.reason,'changed_at',e.changed_at) order by e.changed_at desc,e.id desc),'[]'::jsonb)
    into changes from (select * from private.posting_route_mode_events x order by x.changed_at desc,x.id desc limit 10) e;
  return jsonb_build_object('account_id',actor,'routes',routes,'recent_changes',changes);
end$function$;
alter function internal.get_posting_route_settings() owner to postgres;
revoke all on function internal.get_posting_route_settings() from public, anon, authenticated, service_role;
grant execute on function internal.get_posting_route_settings() to authenticated;

CREATE OR REPLACE FUNCTION api.get_posting_route_settings()
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.get_posting_route_settings();
$function$;
alter function api.get_posting_route_settings() owner to postgres;
revoke all on function api.get_posting_route_settings() from public, anon, authenticated, service_role;
grant execute on function api.get_posting_route_settings() to authenticated;

CREATE OR REPLACE FUNCTION internal.set_posting_route_mode(p_route text, p_mode text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); clean_reason text:=btrim(p_reason);
  before_mode text;
begin
  if p_route is null or p_route not in('shop_visit','company') then
    raise exception 'posting route required' using errcode='22023'; end if;
  if p_mode is null or p_mode not in('off','existing_only','on') then
    raise exception 'posting route mode required' using errcode='22023'; end if;
  if clean_reason is null or char_length(clean_reason) not between 5 and 500
    or clean_reason ~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]' then
    raise exception 'posting route mode reason required' using errcode='22023'; end if;
  if p_mode<>'off' then
    raise exception 'this posting route is not available yet' using errcode='PT409',
      detail='posting_route_not_ready'; end if;
  insert into private.posting_route_settings(route,mode) values(p_route,p_mode) on conflict (route) do nothing;
  if not found then
    select s.mode into strict before_mode from private.posting_route_settings s where s.route=p_route for update;
  end if;
  if before_mode is distinct from p_mode then
    update private.posting_route_settings set mode=p_mode,changed_at=statement_timestamp() where route=p_route;
    insert into private.posting_route_mode_events(route,from_mode,to_mode,changed_by,reason)
      values(p_route,before_mode,p_mode,actor,clean_reason);
  end if;
  perform internal.staff_actor('posting_route:configure');
  return jsonb_build_object('route',p_route,'mode',p_mode,'changed',before_mode is distinct from p_mode);
end$function$;
alter function internal.set_posting_route_mode(text,text,text) owner to postgres;
revoke all on function internal.set_posting_route_mode(text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.set_posting_route_mode(text,text,text) to authenticated;

CREATE OR REPLACE FUNCTION api.set_posting_route_mode(p_route text, p_mode text, p_reason text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.set_posting_route_mode(p_route,p_mode,p_reason);
$function$;
alter function api.set_posting_route_mode(text,text,text) owner to postgres;
revoke all on function api.set_posting_route_mode(text,text,text) from public, anon, authenticated, service_role;
grant execute on function api.set_posting_route_mode(text,text,text) to authenticated;

commit;
