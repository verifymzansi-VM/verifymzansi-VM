-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.get_frontend_seen_queue(p_tab text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');answer jsonb;
begin
  if p_tab is null or p_tab not in('review','representatives','visits','conflicts','renewals','exceptions','waiting','decided')
    then raise exception 'valid business review queue required' using errcode='22023';end if;
  with cases as (
    select x.*,p.title as business_name,internal.profile_public_name(pr.display_name) as owner_name,
      case when x.status='info_requested' then 'waiting' when x.status='pending' then 'visits' else 'decided' end tab,
      e.claimed_by=actor and e.claim_expires_at>clock_timestamp() as mine
    from private.frontend_business_checks x join private.posts p on p.id=x.business_id
    join private.evidence_cases e on e.id=x.id left join private.profiles pr on pr.account_id=x.owner_id
    where x.kind='seen' and x.owner_id<>actor
  )
  select jsonb_build_object('actor_id',actor,
    'counts',jsonb_build_object('visits',(select count(*) from cases where tab='visits'),
      'waiting',(select count(*) from cases where tab='waiting'),'decided',null,
      'review',0,'representatives',0,'conflicts',0,'renewals',0,'exceptions',0),
    'rows',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'kind','seen','route',null,'status',x.status,
      'businessId',x.business_id,'businessName',coalesce(x.business_name,'Business'),'ownerName',coalesce(x.owner_name,'Member'),
      'method',x.seen_method,'assignedToMe',coalesce(x.assigned_to=actor,false),
      'stage',case when x.visit_report is not null then 'review' when x.proposed_for is not null then 'proposed'
        when x.scheduled_for is not null then 'booked' else 'requested' end,
      'appointment',coalesce(x.scheduled_for,x.proposed_for,case when x.available_slots[1] ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[.]000Z$'
        and pg_input_is_valid(x.available_slots[1],'timestamptz') then x.available_slots[1]::timestamptz end),
      'registrationNumber',null,'red',0,'amber',0,'createdAt',x.created_at,'updatedAt',x.updated_at,
      'exceptionPending',false,'conflict',false,'renewal',false) order by x.sort_at,x.id)
      from (select c.*,case when p_tab='decided' then -extract(epoch from c.decided_at) else extract(epoch from c.created_at) end sort_at
        from cases c where c.tab=p_tab
        order by sort_at,id limit 200)x),'[]'::jsonb)) into answer;
  perform internal.staff_actor('queue:view');return answer;
end$function$;
alter function internal.get_frontend_seen_queue(text) owner to postgres;
revoke all on function internal.get_frontend_seen_queue(text) from public;
