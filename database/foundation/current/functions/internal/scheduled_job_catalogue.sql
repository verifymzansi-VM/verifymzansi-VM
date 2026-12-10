-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.scheduled_job_catalogue()
 RETURNS TABLE(job text, every text, late_after interval, ord integer)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- The schedules: pg_cron runs the database-only sweeps every 5 minutes and
  -- the database clean-ups hourly (internal.run_database_sweeps); the timed
  -- Workers run the rest: wrangler.ops-jobs.toml (queued emails, slot
  -- renewals, payment alerts and privacy notices every 5 minutes; requests
  -- that queue emails also send them straight away),
  -- wrangler.retention-cleanup.toml (storage clean-ups hourly) and
  -- wrangler.payment-cleanup.toml (every 10 minutes; the refund check daily).
  select v.job, v.every, v.late_after, v.ord from (values
    (1, 'slot_renewals', '5_minutes', interval '10 minutes'),
    (2, 'post_lifecycle', '5_minutes', interval '10 minutes'),
    (3, 'sponsorships', '5_minutes', interval '10 minutes'),
    (4, 'inbox_purge', 'hour', interval '2 hours'),
    (5, 'intro_trials', '5_minutes', interval '10 minutes'),
    (6, 'commissions', '5_minutes', interval '10 minutes'),
    (7, 'bank_transfer_expiry', '5_minutes', interval '10 minutes'),
    (8, 'package_add_invoices', '5_minutes', interval '10 minutes'),
    (9, 'email_delivery', '5_minutes', interval '10 minutes'),
    (10, 'payment_alerts', '5_minutes', interval '10 minutes'),
    (11, 'privacy_notices', '5_minutes', interval '10 minutes'),
    (12, 'retention', 'hour', interval '2 hours'),
    (13, 'form_drafts', 'hour', interval '2 hours'),
    (14, 'evidence_cleanup', 'hour', interval '2 hours'),
    (15, 'media_cleanup', 'hour', interval '2 hours'),
    (16, 'payment_checks', '10_minutes', interval '40 minutes'),
    (17, 'refund_check', 'day', interval '26 hours'),
    (18, 'engagement_purge', 'hour', interval '2 hours')
  ) v(ord, job, every, late_after)
$function$;
alter function internal.scheduled_job_catalogue() owner to postgres;
revoke all on function internal.scheduled_job_catalogue() from public;
