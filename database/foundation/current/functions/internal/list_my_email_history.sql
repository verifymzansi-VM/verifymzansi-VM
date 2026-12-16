-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.list_my_email_history(p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.consent_actor(); items jsonb;
begin
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'invalid limit' using errcode='22023';
  end if;
  -- A message finished without sending (delivery_error 'skipped') is not an
  -- email the member was sent: it is left out.
  -- An email about a post or a business check names it, only when the post is
  -- still the member's own: post_id and post_title, plus check_kind and
  -- check_outcome for a business check update. Each is null when unknown.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'status', x.status, 'at', x.at,
        'post_id', p.id, 'post_title', p.title,
        'check_kind', case when p.id is not null then bc.kind end,
        'check_outcome', case when p.id is not null then bn.outcome end)
      order by x.created_at desc, x.id), '[]'::jsonb)
    into items
  from (select o.id, o.kind, o.created_at, o.subject_id,
      case when o.processed_at is not null then 'sent' else 'failed' end as status,
      coalesce(o.processed_at, o.created_at) as at
    from private.outbox_events o
    where o.owner_id = actor and o.delivery_error is distinct from 'skipped'
      and (o.processed_at is not null
      or (o.delivery_attempts >= 8 and o.delivery_error is distinct from 'outcome_unknown'
        and (o.delivery_until is null or o.delivery_until < statement_timestamp())))
    order by o.created_at desc, o.id
    limit p_limit) x
  left join private.business_check_notices bn on x.kind = 'business_check_update' and bn.event_id = x.subject_id
  left join private.frontend_business_checks bc on bc.id = bn.check_id and bc.owner_id = actor
  left join private.posts p on p.owner_id = actor and p.id = case
      when x.kind = 'business_check_update' then bc.business_id
      when x.kind in ('post_expired', 'post_expiry_reminder', 'draft_deletion_warning', 'post_deleted',
        'post_sold', 'post_kept', 'post_rejected', 'post_changes_rejected', 'event_ended') then x.subject_id end;
  return jsonb_build_object('items', items);
end;
$function$;
alter function internal.list_my_email_history(integer) owner to postgres;
revoke all on function internal.list_my_email_history(integer) from public;
grant execute on function internal.list_my_email_history(integer) to authenticated;
