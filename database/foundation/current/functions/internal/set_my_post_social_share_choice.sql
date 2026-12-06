-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.set_my_post_social_share_choice(p_post uuid, p_granted boolean, p_wording_version text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.consent_actor(); prior private.post_social_share_events; terms_version text;
  terms_hash text; answer_source text; recent integer; saved private.post_social_share_events;
begin
  if p_post is null or p_granted is null or p_wording_version is null
    or p_wording_version !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
    raise exception 'invalid social media sharing answer' using errcode='22023', detail='social_share_invalid';
  end if;
  -- One change at a time per account, then the caller check again after the wait.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('social-share:'||actor::text, 1709));
  perform internal.consent_actor();
  if not exists(select 1 from private.posts p where p.id = p_post and p.owner_id = actor and p.edit_of is null) then
    raise exception 'own original post required' using errcode='42501';
  end if;
  -- The current terms cannot change until this answer is recorded.
  select c.version, v.document_hash into terms_version, terms_hash
    from private.posting_terms_current c join private.posting_terms_versions v on v.version = c.version
    where c.singleton for share of c;
  if p_granted then
    if terms_version is null or not (terms_version = any(internal.social_share_terms_versions())) then
      raise exception 'social media sharing is not offered with the current posting terms'
        using errcode='PT409', detail='social_share_unavailable';
    end if;
    if not exists(select 1 from private.posting_terms_acceptances a
        where a.owner_id = actor and a.version = terms_version and a.document_hash = terms_hash) then
      raise exception 'accept the current posting terms first' using errcode='PT409', detail='social_share_terms_required';
    end if;
    -- Saying yes needs an active account; saying no never does.
    perform internal.price_draft_actor();
  end if;
  select * into prior from private.post_social_share_events e
    where e.post_id = p_post and e.account_id = actor order by e.recorded_at desc, e.id desc limit 1;
  if found and prior.granted = p_granted and prior.wording_version = p_wording_version
      and (not p_granted or prior.terms_version = terms_version) then
    return jsonb_build_object('post_id', prior.post_id, 'granted', prior.granted, 'recorded_at', prior.recorded_at);
  end if;
  answer_source := case when prior.id is null and exists(select 1 from private.post_copies c where c.post_id = p_post)
    then 'copy_form' else 'dashboard' end;
  if p_granted and answer_source = 'dashboard' then
    select count(*) into recent from private.post_social_share_events e
      where e.account_id = actor and e.granted and e.source = 'dashboard'
        and e.recorded_at > statement_timestamp() - interval '24 hours';
    if recent >= 200 then
      raise exception 'too many changes today; try again tomorrow' using errcode='PT429', detail='social_share_limit';
    end if;
  end if;
  insert into private.post_social_share_events(post_id, account_id, granted, wording_version, terms_version, source)
    values (p_post, actor, p_granted, p_wording_version, terms_version, answer_source)
    returning * into saved;
  return jsonb_build_object('post_id', saved.post_id, 'granted', saved.granted, 'recorded_at', saved.recorded_at);
end;
$function$;
alter function internal.set_my_post_social_share_choice(uuid,boolean,text) owner to postgres;
revoke all on function internal.set_my_post_social_share_choice(uuid,boolean,text) from public;
grant execute on function internal.set_my_post_social_share_choice(uuid,boolean,text) to authenticated;
