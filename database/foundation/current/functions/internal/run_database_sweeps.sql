-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.run_database_sweeps(p_hourly boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_results jsonb := '{}'::jsonb;
  v_failed text[] := '{}'::text[];
  v_row record;
begin
  -- The sweeps that only change data, run by pg_cron (database sweeps every
  -- 5 minutes, clean-ups hourly) instead of the ops-jobs and retention
  -- Workers. Each api command records its own run for the operations page
  -- (internal.note_scheduled_job_run); one that fails is rolled back on its
  -- own, logged, and shows as late there, and the others still run. One run
  -- of each schedule at a time: pg_cron never starts a job while its last run
  -- is going, and this lock also covers a run started by hand.
  if not pg_try_advisory_xact_lock(hashtext('internal.run_database_sweeps'), case when p_hourly then 1 else 0 end) then
    return jsonb_build_object('skipped', true);
  end if;
  if p_hourly then
    begin
      v_results := v_results || jsonb_build_object('inbox_purge', to_jsonb(api.purge_expired_inbox(1200)));
    exception when others then
      v_failed := v_failed || 'inbox_purge'::text;
      raise warning 'database sweep % failed (%)', 'inbox_purge', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('engagement_purge', to_jsonb(api.purge_post_engagement()));
    exception when others then
      v_failed := v_failed || 'engagement_purge'::text;
      raise warning 'database sweep % failed (%)', 'engagement_purge', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('retention', to_jsonb(api.run_retention(1200)));
    exception when others then
      v_failed := v_failed || 'retention'::text;
      raise warning 'database sweep % failed (%)', 'retention', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('form_drafts', to_jsonb(api.purge_frontend_form_drafts(1000)));
    exception when others then
      v_failed := v_failed || 'form_drafts'::text;
      raise warning 'database sweep % failed (%)', 'form_drafts', sqlstate;
    end;
  else
    begin
      v_results := v_results || jsonb_build_object('post_lifecycle', to_jsonb(api.run_post_lifecycle(100)));
    exception when others then
      v_failed := v_failed || 'post_lifecycle'::text;
      raise warning 'database sweep % failed (%)', 'post_lifecycle', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('sponsorships', to_jsonb(api.sweep_sponsorships(100)));
    exception when others then
      v_failed := v_failed || 'sponsorships'::text;
      raise warning 'database sweep % failed (%)', 'sponsorships', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('intro_trials', to_jsonb(api.reconcile_intro_trials(20)));
    exception when others then
      v_failed := v_failed || 'intro_trials'::text;
      raise warning 'database sweep % failed (%)', 'intro_trials', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('commissions', to_jsonb(api.approve_due_commissions(20)));
    exception when others then
      v_failed := v_failed || 'commissions'::text;
      raise warning 'database sweep % failed (%)', 'commissions', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('bank_transfer_expiry', to_jsonb(api.expire_waiting_bank_transfers(50)));
    exception when others then
      v_failed := v_failed || 'bank_transfer_expiry'::text;
      raise warning 'database sweep % failed (%)', 'bank_transfer_expiry', sqlstate;
    end;
    begin
      v_results := v_results || jsonb_build_object('package_add_invoices', to_jsonb(api.void_ended_package_add_invoices(50)));
    exception when others then
      v_failed := v_failed || 'package_add_invoices'::text;
      raise warning 'database sweep % failed (%)', 'package_add_invoices', sqlstate;
    end;
  end if;
  -- Rows a sweep could not change are tried again next run; say so.
  for v_row in select key, value from jsonb_each(v_results) loop
    if jsonb_typeof(v_row.value) = 'object' and coalesce((v_row.value->>'failed')::integer, 0) > 0 then
      raise warning 'database sweep % left % rows it could not change', v_row.key, v_row.value->>'failed';
    end if;
    -- Account erasures that failed wait for staff (operations page).
    if coalesce((v_row.value #>> '{accounts,stuck}')::integer, 0) > 0 then
      raise warning 'database sweep % has % account erasures waiting for staff', v_row.key, v_row.value #>> '{accounts,stuck}';
    end if;
  end loop;
  return jsonb_build_object('failed', to_jsonb(v_failed));
end
$function$;
alter function internal.run_database_sweeps(boolean) owner to postgres;
revoke all on function internal.run_database_sweeps(boolean) from public;
