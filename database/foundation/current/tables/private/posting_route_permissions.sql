-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_permissions (
  id uuid default gen_random_uuid() not null,
  owner_id uuid not null,
  route text not null,
  route_key text default rtrim(translate(encode(decode(replace(((gen_random_uuid())::text || (gen_random_uuid())::text), '-'::text, ''::text), 'hex'::text), 'base64'::text), '+/'::text, '-_'::text), '='::text) not null,
  approved_name text not null,
  phone text not null,
  sign_in_email text,
  city_id text not null,
  address_text text,
  address_key text generated always as (btrim(regexp_replace(lower(regexp_replace(NORMALIZE(address_text, NFKD), '[\u0300-\u036F]'::text, ''::text, 'g'::text)), '[^a-z0-9]+'::text, ' '::text, 'g'::text))) stored,
  registration_number text,
  gathered_by uuid not null,
  approved_by uuid not null,
  granted_at timestamp with time zone default statement_timestamp() not null,
  expires_at timestamp with time zone not null,
  paused_at timestamp with time zone,
  pause_reason text,
  stopped_at timestamp with time zone,
  stop_reason text,
  ended_at timestamp with time zone,
  end_reason text,
  constraint posting_route_permissions_address_check CHECK (address_text IS NULL OR address_text = btrim(address_text) AND char_length(address_text) >= 5 AND char_length(address_text) <= 300 AND address_text !~ '[[:cntrl:]]'::text AND char_length(address_key) >= 5),
  constraint posting_route_permissions_address_text_check CHECK (address_text IS NULL OR address_text !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'::text AND regexp_replace(NORMALIZE(address_text, NFKD), '[\u0300-\u036F]'::text, ''::text, 'g'::text) !~ '[^ -~\u02BC\u2010\u2013\u2014\u2018\u2019\u201C\u201D\u2044]'::text),
  constraint posting_route_permissions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_permissions_city_id_fkey FOREIGN KEY (city_id) REFERENCES private.cities(id),
  constraint posting_route_permissions_details_check CHECK (
CASE route
    WHEN 'shop_visit'::text THEN address_text IS NOT NULL AND registration_number IS NULL AND sign_in_email IS NULL
    ELSE registration_number IS NOT NULL AND sign_in_email IS NOT NULL AND address_text IS NULL
END),
  constraint posting_route_permissions_email_check CHECK (sign_in_email IS NULL OR sign_in_email = lower(btrim(sign_in_email)) AND char_length(sign_in_email) >= 3 AND char_length(sign_in_email) <= 254 AND sign_in_email ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+[.][^@[:space:][:cntrl:]]+$'::text),
  constraint posting_route_permissions_end_check CHECK ((ended_at IS NULL) = (end_reason IS NULL) AND (end_reason IS NULL OR char_length(end_reason) >= 5 AND char_length(end_reason) <= 500)),
  constraint posting_route_permissions_end_text_check CHECK (end_reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'::text),
  constraint posting_route_permissions_expiry_check CHECK (isfinite(granted_at) AND isfinite(expires_at) AND expires_at > granted_at),
  constraint posting_route_permissions_gathered_by_fkey FOREIGN KEY (gathered_by) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_permissions_name_check CHECK (approved_name = btrim(approved_name) AND char_length(approved_name) >= 2 AND char_length(approved_name) <= 120 AND approved_name !~ '[[:cntrl:]]'::text),
  constraint posting_route_permissions_name_text_check CHECK (approved_name !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'::text),
  constraint posting_route_permissions_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_permissions_pause_check CHECK ((paused_at IS NULL) = (pause_reason IS NULL) AND (pause_reason IS NULL OR char_length(pause_reason) >= 5 AND char_length(pause_reason) <= 500)),
  constraint posting_route_permissions_pause_text_check CHECK (pause_reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'::text),
  constraint posting_route_permissions_people_check CHECK (gathered_by <> approved_by AND gathered_by <> owner_id AND approved_by <> owner_id),
  constraint posting_route_permissions_phone_check CHECK (phone ~ '^\+27[0-9]{9}$'::text),
  constraint posting_route_permissions_pkey PRIMARY KEY (id),
  constraint posting_route_permissions_registration_check CHECK (registration_number IS NULL OR registration_number ~ '^[0-9]{4}/[0-9]{6}/[0-9]{2}$'::text),
  constraint posting_route_permissions_route_check CHECK (route = ANY (ARRAY['shop_visit'::text, 'company'::text])),
  constraint posting_route_permissions_route_key_check CHECK (route_key ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'::text),
  constraint posting_route_permissions_route_key_key UNIQUE (route_key),
  constraint posting_route_permissions_stop_check CHECK ((stopped_at IS NULL) = (stop_reason IS NULL) AND (stop_reason IS NULL OR char_length(stop_reason) >= 5 AND char_length(stop_reason) <= 500)),
  constraint posting_route_permissions_stop_text_check CHECK (stop_reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'::text),
  constraint posting_route_permissions_term_check CHECK ((expires_at AT TIME ZONE 'UTC'::text) <= ((granted_at AT TIME ZONE 'UTC'::text) + '1 year 7 days'::interval)),
  constraint posting_route_permissions_times_check CHECK ((paused_at IS NULL OR isfinite(paused_at) AND paused_at >= granted_at) AND (stopped_at IS NULL OR isfinite(stopped_at) AND stopped_at >= granted_at) AND (ended_at IS NULL OR isfinite(ended_at) AND ended_at >= granted_at))
);
alter table private.posting_route_permissions owner to postgres;
alter table private.posting_route_permissions enable row level security;
CREATE UNIQUE INDEX posting_route_permissions_address_open_idx ON private.posting_route_permissions USING btree (city_id, address_key) WHERE ((ended_at IS NULL) AND (address_key IS NOT NULL));
CREATE INDEX posting_route_permissions_approved_by_idx ON private.posting_route_permissions USING btree (approved_by);
CREATE INDEX posting_route_permissions_city_id_idx ON private.posting_route_permissions USING btree (city_id);
CREATE UNIQUE INDEX posting_route_permissions_company_open_idx ON private.posting_route_permissions USING btree (registration_number) WHERE ((ended_at IS NULL) AND (registration_number IS NOT NULL));
CREATE INDEX posting_route_permissions_gathered_by_idx ON private.posting_route_permissions USING btree (gathered_by);
CREATE INDEX posting_route_permissions_owner_id_idx ON private.posting_route_permissions USING btree (owner_id);
CREATE UNIQUE INDEX posting_route_permissions_owner_open_idx ON private.posting_route_permissions USING btree (owner_id) WHERE (ended_at IS NULL);
revoke all on private.posting_route_permissions from public;
comment on table private.posting_route_permissions is 'Posting routes: approvals of an account on a route, with the details checked. Never an accepted ID review.';
comment on column private.posting_route_permissions.route_key is 'Random; says nothing about the address, company or person.';
comment on column private.posting_route_permissions.approved_name is 'The public business name that was approved.';
comment on column private.posting_route_permissions.stopped_at is 'Stopped by staff. Kept when the approval then ends; an ended approval without it ended normally.';
