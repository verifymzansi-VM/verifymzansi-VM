-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.post_social_share_events (
  id uuid default gen_random_uuid() not null,
  post_id uuid not null,
  account_id uuid not null,
  granted boolean not null,
  wording_version text not null,
  terms_version text not null,
  source text not null,
  recorded_at timestamp with time zone default clock_timestamp() not null,
  constraint post_social_share_events_account_id_fkey FOREIGN KEY (account_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint post_social_share_events_pkey PRIMARY KEY (id),
  constraint post_social_share_events_source_check CHECK (source = ANY (ARRAY['create_form'::text, 'copy_form'::text, 'dashboard'::text])),
  constraint post_social_share_events_terms_version_check CHECK (terms_version ~ '^[a-z0-9][a-z0-9-]{0,63}$'::text),
  constraint post_social_share_events_wording_version_check CHECK (wording_version ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text)
);
alter table private.post_social_share_events owner to postgres;
alter table private.post_social_share_events enable row level security;
CREATE INDEX post_social_share_events_account_idx ON private.post_social_share_events USING btree (account_id);
CREATE INDEX post_social_share_events_post_idx ON private.post_social_share_events USING btree (post_id, recorded_at DESC);
CREATE TRIGGER post_social_share_events_immutable BEFORE DELETE OR UPDATE ON private.post_social_share_events FOR EACH ROW EXECUTE FUNCTION internal.guard_consent_record();
CREATE TRIGGER post_social_share_events_no_truncate BEFORE TRUNCATE ON private.post_social_share_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.post_social_share_events from public;
comment on table private.post_social_share_events is 'Social media sharing choices (20261205214500_post_social_share_choice.sql): every answer a poster gave for an original post, with the wording and posting terms versions and where it was given. Append-only; the latest row is the current answer; deleted 30 days after the account closes (retention) and by erasure.';
