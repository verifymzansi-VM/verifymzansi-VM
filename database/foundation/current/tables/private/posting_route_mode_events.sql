-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_mode_events (
  id uuid default gen_random_uuid() not null,
  route text not null,
  from_mode text,
  to_mode text not null,
  changed_by uuid not null,
  reason text not null,
  changed_at timestamp with time zone default statement_timestamp() not null,
  constraint posting_route_mode_events_change_check CHECK (from_mode IS DISTINCT FROM to_mode),
  constraint posting_route_mode_events_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_mode_events_from_mode_check CHECK (from_mode IS NULL OR from_mode = 'off'::text),
  constraint posting_route_mode_events_pkey PRIMARY KEY (id),
  constraint posting_route_mode_events_reason_check CHECK (char_length(reason) >= 5 AND char_length(reason) <= 500),
  constraint posting_route_mode_events_route_check CHECK (route = ANY (ARRAY['shop_visit'::text, 'company'::text])),
  constraint posting_route_mode_events_text_check CHECK (reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'::text),
  constraint posting_route_mode_events_to_mode_check CHECK (to_mode = 'off'::text)
);
alter table private.posting_route_mode_events owner to postgres;
alter table private.posting_route_mode_events enable row level security;
CREATE INDEX posting_route_mode_events_changed_at_idx ON private.posting_route_mode_events USING btree (changed_at DESC, id DESC);
CREATE INDEX posting_route_mode_events_changed_by_idx ON private.posting_route_mode_events USING btree (changed_by);
CREATE TRIGGER posting_route_mode_events_append_only BEFORE DELETE OR UPDATE ON private.posting_route_mode_events FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard();
CREATE TRIGGER posting_route_mode_events_no_truncate BEFORE TRUNCATE ON private.posting_route_mode_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.posting_route_mode_events from public;
comment on table private.posting_route_mode_events is 'Posting routes: append-only log of setting changes (route, from, to, who, why, when). from_mode is null when no setting was stored.';
