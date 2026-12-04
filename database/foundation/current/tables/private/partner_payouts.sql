-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.partner_payouts (
  id uuid default gen_random_uuid() not null,
  partner_id uuid not null,
  amount_cents bigint not null,
  commission_cents bigint not null,
  clawback_cents bigint not null,
  reference text not null,
  reason text not null,
  paid_by uuid not null,
  request_id uuid not null,
  created_at timestamp with time zone default statement_timestamp() not null,
  constraint partner_payouts_amount_check CHECK (amount_cents >= 10000 AND clawback_cents >= 0 AND amount_cents = (commission_cents - clawback_cents)),
  constraint partner_payouts_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES private.partners(id) ON DELETE RESTRICT,
  constraint partner_payouts_pkey PRIMARY KEY (id),
  constraint partner_payouts_reason_check CHECK (internal.plain_text_valid(reason, 5, 500, true)),
  constraint partner_payouts_reference_check CHECK (internal.plain_text_valid(reference, 3, 120, false)),
  constraint partner_payouts_request_key UNIQUE (paid_by, request_id)
);
alter table private.partner_payouts owner to postgres;
alter table private.partner_payouts enable row level security;
CREATE INDEX partner_payouts_created_idx ON private.partner_payouts USING btree (created_at);
CREATE INDEX partner_payouts_partner_idx ON private.partner_payouts USING btree (partner_id, created_at DESC, id DESC);
CREATE TRIGGER partner_payouts_append_only BEFORE UPDATE ON private.partner_payouts FOR EACH ROW EXECUTE FUNCTION internal.organisation_events_append_only();
revoke all on private.partner_payouts from public;
