-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.run_my_post_bulk_action(p_request uuid, p_action text, p_posts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.price_draft_actor(); item jsonb; post private.posts; results jsonb := '[]'::jsonb;
  answer jsonb; v_action text; v_post uuid; v_code text; v_reason text;
begin
  if p_request is null or p_action is null or p_action not in ('pause', 'reactivate', 'mark_sold', 'send_for_review')
      or jsonb_typeof(p_posts) is distinct from 'array' or jsonb_array_length(p_posts) not between 1 and 50
      or exists(select 1 from jsonb_array_elements(p_posts) i where jsonb_typeof(i) <> 'object'
        or coalesce(i->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or jsonb_typeof(i->'revision') is distinct from 'number')
      or (select count(distinct i->>'id') from jsonb_array_elements(p_posts) i) <> jsonb_array_length(p_posts) then
    raise exception 'bounded bulk action required' using errcode='22023';
  end if;
  v_action := case p_action when 'pause' then 'deactivate' when 'send_for_review' then 'resubmit' else p_action end;
  for item in select i from jsonb_array_elements(p_posts) i loop
    v_post := (item->>'id')::uuid;
    begin
      select p.* into post from private.posts p where p.id = v_post and p.owner_id = actor and p.edit_of is null;
      if not found then
        raise exception 'owned post unavailable' using errcode='42501';
      end if;
      answer := internal.execute_my_frontend_post_action(md5(p_request::text || ':' || v_post::text)::uuid,
        v_post, (item->>'revision')::integer, v_action, post.kind, post.area);
      results := results || jsonb_build_array(jsonb_build_object('id', v_post, 'ok', true, 'result', answer));
    exception when others then
      get stacked diagnostics v_code = returned_sqlstate, v_reason = pg_exception_detail;
      results := results || jsonb_build_array(jsonb_build_object('id', v_post, 'ok', false, 'code', v_code,
        'reason', nullif(v_reason, '')));
    end;
  end loop;
  perform internal.price_draft_actor();
  return jsonb_build_object('action', p_action, 'results', results);
end;
$function$;
alter function internal.run_my_post_bulk_action(uuid,text,jsonb) owner to postgres;
revoke all on function internal.run_my_post_bulk_action(uuid,text,jsonb) from public;
grant execute on function internal.run_my_post_bulk_action(uuid,text,jsonb) to authenticated;
