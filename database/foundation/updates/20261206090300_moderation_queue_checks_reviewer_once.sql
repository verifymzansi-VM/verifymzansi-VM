-- The staff moderation queue asked internal.queue_conflict(actor, post, null)
-- for every waiting post, twice (once for the total, once for the page). That
-- check looks up the reviewer's own accepted ID review and single-administrator
-- mode each time, about 1.2 ms a post on Postgres 17, so the queue took 7 s
-- with 1,500 posts waiting (the data-volume test at 12 months, 5 times the
-- planning figures; docs/testing/capacity-model.md).
--
-- internal.get_frontend_staff_moderation_queue(text,integer) now answers the
-- reviewer's two facts once, before reading the queue, and applies the same
-- rule to each post: a post conflicts when the reviewer has no accepted ID
-- review, or when it is their own post and they are not the single
-- administrator. That is internal.queue_conflict's post branch with the post
-- row in hand (its exists() looks up this same post by id), so the total, the
-- items and their order are unchanged.
--
-- One replaced body; same arguments, reply and grants; no new command,
-- argument, field, table or index. ORDER: apply-first (the default: it adds
-- nothing the live website could reject).
-- It refuses with 55000 unless the function has the body of
-- 20261130230100_staff_tools_and_closure_credit.sql (or this update's).
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text;
begin
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.get_frontend_staff_moderation_queue(text,integer)');
  if body is null or body not in('282716c413455afded61d3a783bd4807','e06008e446c0cba07a84aafd56287ebc') then
    raise exception 'moderation queue precondition: internal.get_frontend_staff_moderation_queue(text,integer) is not the reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.get_frontend_staff_moderation_queue(p_area text DEFAULT NULL::text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('queue:view');r record;rows jsonb:='[]'::jsonb;review jsonb;live jsonb;claim jsonb;total bigint;held bigint;
  unverified boolean;single_admin boolean;
begin
  if p_limit is null or p_limit not between 1 and 50 or (p_area is not null and p_area not in('market','business','tourism_events')) then
    raise exception 'bounded moderation queue required' using errcode='22023';end if;
  -- internal.queue_conflict(actor,post,null) for every post, with the
  -- reviewer's facts read once: no accepted ID review of their own, or their
  -- own post outside single-administrator mode.
  unverified:=internal.current_verified_identity(actor) is null;
  single_admin:=internal.single_administrator(actor);
  select count(*) into total from private.posts p where p.status='pending_moderation'
    and (p_area is null or p.area=p_area) and not (unverified or (p.owner_id=actor and not single_admin));
  select count(*) into held from private.queue_claims q where q.post_id is not null and q.claimed_by=actor and q.claim_expires_at>clock_timestamp();
  for r in
    with ranked as(select p.id,row_number() over(partition by case when p.edit_of is not null then 'edit' else p.kind end order by p.submitted_at,p.id) as n
      from private.posts p where p.status='pending_moderation' and (p_area is null or p.area=p_area)
        and not (unverified or (p.owner_id=actor and not single_admin)))
    select p.*,q.claimed_by,q.claim_generation,q.claim_nonce,q.claim_expires_at from ranked x join private.posts p on p.id=x.id
      left join private.queue_claims q on q.post_id=p.id and q.claim_expires_at>clock_timestamp()
      where x.n<=p_limit or q.claimed_by=actor order by p.submitted_at,p.id
  loop
    review:=null;live:=null;claim:=null;
    if r.claimed_by is not null then
      claim:=jsonb_build_object('mine',r.claimed_by=actor,'holderName',case when r.claimed_by=actor then 'you' else 'another moderator' end,
        'expiresAt',r.claim_expires_at,'generation',case when r.claimed_by=actor then r.claim_generation::text end,
        'nonce',case when r.claimed_by=actor then r.claim_nonce end);
      if r.claimed_by=actor then
        -- This checks capability, fresh TOTP, independence and the exact live
        -- lease before any submitted body, private fields or media are read.
        perform internal.staff_review_post(r.id,r.claim_generation::text,r.claim_nonce);
        review:=internal.frontend_owner_post(r.id,r.owner_id);
        if r.edit_of is not null then live:=internal.frontend_owner_post(r.edit_of,r.owner_id);end if;
      end if;
    end if;
    rows:=rows||jsonb_build_array(jsonb_build_object('id',r.id,'kind',r.kind,'area',r.area,'category',r.category_key,
      'title',r.title,'created_at',r.created_at,'updated_at',r.content_updated_at,'revision',r.revision,'edit_of',r.edit_of,
      'owner_id',case when review is not null then r.owner_id end,
      'owner_name',case when review is not null then (select internal.profile_public_name(s.display_name)
        from private.profiles s where s.account_id=r.owner_id) end,
      'claim',claim,'review',review,'live',live));
  end loop;
  perform internal.staff_actor('queue:view');
  return jsonb_build_object('account_id',actor,'total',total,'my_claims',held,'items',rows);
end$function$;
alter function internal.get_frontend_staff_moderation_queue(text,integer) owner to postgres;
revoke all on function internal.get_frontend_staff_moderation_queue(text,integer) from public;
grant execute on function internal.get_frontend_staff_moderation_queue(text,integer) to authenticated;

commit;
