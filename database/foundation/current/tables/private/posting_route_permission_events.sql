-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_permission_events (
  id uuid default gen_random_uuid() not null,
  permission_id uuid not null,
  event text not null,
  actor_id uuid,
  reason text,
  created_at timestamp with time zone default statement_timestamp() not null,
  constraint posting_route_permission_events_actor_check CHECK (actor_id IS NOT NULL OR event = 'ended'::text),
  constraint posting_route_permission_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE RESTRICT,
  constraint posting_route_permission_events_event_check CHECK (event = ANY (ARRAY['granted'::text, 'renewed'::text, 'paused'::text, 'resumed'::text, 'stopped'::text, 'restored'::text, 'ended'::text])),
  constraint posting_route_permission_events_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES private.posting_route_permissions(id) ON DELETE RESTRICT,
  constraint posting_route_permission_events_pkey PRIMARY KEY (id),
  constraint posting_route_permission_events_reason_check CHECK ((reason IS NOT NULL OR (event = ANY (ARRAY['granted'::text, 'renewed'::text]))) AND (reason IS NULL OR char_length(reason) >= 5 AND char_length(reason) <= 500)),
  constraint posting_route_permission_events_text_check CHECK (reason !~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]'::text)
);
alter table private.posting_route_permission_events owner to postgres;
alter table private.posting_route_permission_events enable row level security;
CREATE INDEX posting_route_permission_events_actor_id_idx ON private.posting_route_permission_events USING btree (actor_id);
CREATE INDEX posting_route_permission_events_permission_idx ON private.posting_route_permission_events USING btree (permission_id, created_at);
CREATE TRIGGER posting_route_permission_events_append_only BEFORE DELETE OR UPDATE ON private.posting_route_permission_events FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard();
CREATE TRIGGER posting_route_permission_events_no_truncate BEFORE TRUNCATE ON private.posting_route_permission_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.posting_route_permission_events from public;
comment on table private.posting_route_permission_events is 'Posting routes: append-only history of each approval. actor_id is null only when the system ended it.';
