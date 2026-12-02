-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.import_my_listing_drafts(p_requests uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); r uuid; results jsonb := '[]'::jsonb; answer jsonb;
  v_code text; v_reason text;
begin
  if p_requests is null or coalesce(array_ndims(p_requests), 0) <> 1 or cardinality(p_requests) not between 1 and 100
      or array_position(p_requests, null) is not null
      or (select count(distinct x) from unnest(p_requests) x) <> cardinality(p_requests) then
    raise exception 'between 1 and 100 rows required' using errcode='22023';
  end if;
  if not exists(select 1 from internal.slot_package_now(actor))
      and not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id = m.entitlement_id
        where m.member_id = actor and e.package_id is not null and e.status = 'active'
          and e.starts_at <= statement_timestamp() and e.ends_at > statement_timestamp()
          and exists(select 1 from internal.slot_package_now(e.owner_id) n where n.package_id = e.package_id)) then
    raise exception 'spreadsheet upload needs a running Multi-listing package' using errcode='PT402',
      detail='package_required';
  end if;
  foreach r in array p_requests loop
    begin
      if not exists(select 1 from private.frontend_post_commands c where c.owner_id = actor and c.request_id = r
          and (c.result is not null or (c.payload->>'target_id' is null
            and c.payload->'context'->>'kind' = 'listing' and c.payload->'context'->>'area' = 'market'))) then
        raise exception 'a checked Mzansi Market row is required' using errcode='22023';
      end if;
      answer := internal.apply_frontend_post_command(r, false);
      results := results || jsonb_build_array(jsonb_build_object('request_id', r, 'ok', true,
        'id', answer->>'original_id', 'status', answer->>'status', 'revision', answer->'revision'));
    exception when others then
      get stacked diagnostics v_code = returned_sqlstate, v_reason = pg_exception_detail;
      results := results || jsonb_build_array(jsonb_build_object('request_id', r, 'ok', false, 'code', v_code,
        'reason', nullif(v_reason, '')));
    end;
  end loop;
  perform internal.price_draft_actor();
  return jsonb_build_object('results', results);
end;
$function$;
alter function internal.import_my_listing_drafts(uuid[]) owner to postgres;
revoke all on function internal.import_my_listing_drafts(uuid[]) from public;
grant execute on function internal.import_my_listing_drafts(uuid[]) to authenticated;
