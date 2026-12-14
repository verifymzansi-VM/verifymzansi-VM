-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.business_check_notices (
  event_id uuid not null,
  check_id uuid not null,
  outcome text not null,
  visit_at timestamp with time zone,
  created_at timestamp with time zone default statement_timestamp() not null,
  caller_phone text,
  constraint business_check_notices_check_id_fkey FOREIGN KEY (check_id) REFERENCES private.frontend_business_checks(id) ON DELETE CASCADE,
  constraint business_check_notices_outcome_check CHECK (outcome = ANY (ARRAY['approved'::text, 'not_approved'::text, 'removed'::text, 'message'::text, 'visit_booked'::text, 'visit_cancelled'::text])),
  constraint business_check_notices_pkey PRIMARY KEY (event_id),
  constraint business_check_notices_visit_check CHECK ((outcome = 'visit_booked'::text) = (visit_at IS NOT NULL))
);
alter table private.business_check_notices owner to postgres;
alter table private.business_check_notices enable row level security;
CREATE INDEX business_check_notices_check_idx ON private.business_check_notices USING btree (check_id);
revoke all on private.business_check_notices from public;
