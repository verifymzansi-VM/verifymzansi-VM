-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.posting_route_settings (
  route text not null,
  mode text default 'off'::text not null,
  changed_at timestamp with time zone default statement_timestamp() not null,
  constraint posting_route_settings_mode_check CHECK (mode = 'off'::text),
  constraint posting_route_settings_pkey PRIMARY KEY (route),
  constraint posting_route_settings_route_check CHECK (route = ANY (ARRAY['shop_visit'::text, 'company'::text]))
);
alter table private.posting_route_settings owner to postgres;
alter table private.posting_route_settings enable row level security;
revoke all on private.posting_route_settings from public;
comment on table private.posting_route_settings is 'Posting routes: the admin setting of each route. No row means off. Only off can be stored until the update that opens a route.';
