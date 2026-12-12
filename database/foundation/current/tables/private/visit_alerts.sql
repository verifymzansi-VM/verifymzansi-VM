-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.visit_alerts (
  business_id uuid not null,
  owner_id uuid not null,
  city_id text not null,
  constraint visit_alerts_business_id_fkey FOREIGN KEY (business_id) REFERENCES private.posts(id) ON DELETE CASCADE,
  constraint visit_alerts_city_id_fkey FOREIGN KEY (city_id) REFERENCES private.cities(id),
  constraint visit_alerts_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint visit_alerts_pkey PRIMARY KEY (business_id)
);
alter table private.visit_alerts owner to postgres;
alter table private.visit_alerts enable row level security;
CREATE INDEX visit_alerts_city ON private.visit_alerts USING btree (city_id);
CREATE INDEX visit_alerts_owner ON private.visit_alerts USING btree (owner_id);
revoke all on private.visit_alerts from public;
