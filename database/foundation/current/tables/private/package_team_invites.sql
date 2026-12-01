-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.package_team_invites (
  package_id uuid not null,
  member_id uuid not null,
  created_at timestamp with time zone default statement_timestamp() not null,
  constraint package_team_invites_member_id_fkey FOREIGN KEY (member_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint package_team_invites_package_id_fkey FOREIGN KEY (package_id) REFERENCES private.slot_packages(id) ON DELETE CASCADE,
  constraint package_team_invites_pkey PRIMARY KEY (package_id, member_id)
);
alter table private.package_team_invites owner to postgres;
alter table private.package_team_invites enable row level security;
CREATE INDEX package_team_invites_member_idx ON private.package_team_invites USING btree (member_id);
revoke all on private.package_team_invites from public;
