-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.viewing_lines (
  phone text not null,
  verifier uuid,
  added_at timestamp with time zone default statement_timestamp() not null,
  constraint viewing_lines_phone_check CHECK (phone ~ '^[+]27[1-9][0-9]{8}$'::text),
  constraint viewing_lines_pkey PRIMARY KEY (phone),
  constraint viewing_lines_verifier_fkey FOREIGN KEY (verifier) REFERENCES auth.users(id) ON DELETE SET NULL
);
alter table private.viewing_lines owner to postgres;
alter table private.viewing_lines enable row level security;
revoke all on private.viewing_lines from public;
