-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.staff_account_lookups (
  id uuid default gen_random_uuid() not null,
  staff_id uuid not null,
  account_id uuid,
  looked_up_at timestamp with time zone default statement_timestamp() not null,
  constraint staff_account_lookups_account_id_fkey FOREIGN KEY (account_id) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint staff_account_lookups_pkey PRIMARY KEY (id),
  constraint staff_account_lookups_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES auth.users(id) ON DELETE RESTRICT
);
alter table private.staff_account_lookups owner to postgres;
alter table private.staff_account_lookups enable row level security;
CREATE INDEX staff_account_lookups_account_idx ON private.staff_account_lookups USING btree (account_id) WHERE (account_id IS NOT NULL);
CREATE INDEX staff_account_lookups_staff_idx ON private.staff_account_lookups USING btree (staff_id);
CREATE TRIGGER staff_account_lookups_append_only BEFORE DELETE OR UPDATE OF staff_id, looked_up_at ON private.staff_account_lookups FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.staff_account_lookups from public;
