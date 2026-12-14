-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.visit_cities (
  city_id text not null,
  changed_by uuid,
  opened_at timestamp with time zone default clock_timestamp() not null,
  constraint visit_cities_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint visit_cities_city_id_fkey FOREIGN KEY (city_id) REFERENCES private.cities(id),
  constraint visit_cities_pkey PRIMARY KEY (city_id)
);
alter table private.visit_cities owner to postgres;
alter table private.visit_cities enable row level security;
CREATE INDEX visit_cities_staff ON private.visit_cities USING btree (changed_by);
revoke all on private.visit_cities from public;
