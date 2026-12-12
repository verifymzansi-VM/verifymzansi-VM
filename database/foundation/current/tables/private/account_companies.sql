-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.account_companies (
  owner_id uuid not null,
  registration_number text not null,
  check_id uuid not null,
  business_id uuid not null,
  registered_name text not null,
  accepted_role text not null,
  position_title text,
  decided_at timestamp with time zone not null,
  expires_at timestamp with time zone not null,
  constraint account_companies_check_id_key UNIQUE (check_id),
  constraint account_companies_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint account_companies_pkey PRIMARY KEY (owner_id, registration_number)
);
alter table private.account_companies owner to postgres;
alter table private.account_companies enable row level security;
CREATE INDEX account_companies_registration ON private.account_companies USING btree (registration_number);
revoke all on private.account_companies from public;
