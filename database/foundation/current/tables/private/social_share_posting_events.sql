-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.social_share_posting_events (
  id uuid default gen_random_uuid() not null,
  post_id uuid not null,
  platform text not null,
  action text not null,
  staff_id uuid not null,
  recorded_at timestamp with time zone default clock_timestamp() not null,
  constraint social_share_posting_events_action_check CHECK (action = ANY (ARRAY['posted'::text, 'removed'::text])),
  constraint social_share_posting_events_pkey PRIMARY KEY (id),
  constraint social_share_posting_events_platform_check CHECK (platform = ANY (ARRAY['facebook'::text, 'instagram'::text, 'tiktok'::text, 'youtube'::text]))
);
alter table private.social_share_posting_events owner to postgres;
alter table private.social_share_posting_events enable row level security;
CREATE INDEX social_share_posting_events_post_idx ON private.social_share_posting_events USING btree (post_id, platform, recorded_at DESC, id DESC);
CREATE INDEX social_share_posting_events_recorded_idx ON private.social_share_posting_events USING btree (recorded_at);
CREATE INDEX social_share_posting_events_staff_idx ON private.social_share_posting_events USING btree (staff_id);
CREATE TRIGGER social_share_posting_events_append_only BEFORE DELETE OR UPDATE ON private.social_share_posting_events FOR EACH ROW EXECUTE FUNCTION internal.append_only_guard();
CREATE TRIGGER social_share_posting_events_no_truncate BEFORE TRUNCATE ON private.social_share_posting_events FOR EACH STATEMENT EXECUTE FUNCTION internal.append_only_guard();
revoke all on private.social_share_posting_events from public;
comment on table private.social_share_posting_events is 'Where staff posted shared posts on our social media accounts (20261206092356_social_share_postings.sql): one row per mark (posted) or cleared mark (removed), with the staff member and when. Append-only; the latest row per post and account is the current state; retention deletes a removal and the earlier rows for its post and account 12 months after the removal, never a current posted mark.';
