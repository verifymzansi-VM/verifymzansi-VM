-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.consume_frontend_post_command(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); command private.frontend_post_commands; share jsonb;
  terms_version text; answer jsonb;
begin
  -- The same lock order as internal.apply_frontend_post_command: the member,
  -- then their command.
  perform internal.lock_verification_subject(actor);
  select * into command from private.frontend_post_commands c
    where c.owner_id=actor and c.request_id=p_request for update;
  if found and command.result is null and command.payload ? 'social_share' then
    share:=command.payload->'social_share';
    if command.payload->>'target_id' is not null then
      raise exception 'social media sharing is chosen in the dashboard for a saved post'
        using errcode='22023', detail='social_share_not_on_edit';
    end if;
    if jsonb_typeof(share) is distinct from 'object'
      or (select count(*) from jsonb_object_keys(share))<>2
      or jsonb_typeof(share->'granted') is distinct from 'boolean'
      or coalesce(share->>'wording_version','') !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
      raise exception 'invalid social media sharing answer' using errcode='22023', detail='social_share_invalid';
    end if;
    terms_version:=command.payload->'terms'->>'version';
  end if;
  -- Accepts the posting terms the form showed (refusing terms that are no
  -- longer current) and creates the post.
  answer:=internal.apply_frontend_post_command(p_request,true);
  if share is not null then
    if terms_version is null or not (terms_version = any(internal.social_share_terms_versions())) then
      raise exception 'social media sharing is not offered with these posting terms'
        using errcode='22023', detail='social_share_unavailable';
    end if;
    insert into private.post_social_share_events(post_id,account_id,granted,wording_version,terms_version,source)
      values((answer->>'original_id')::uuid,actor,(share->>'granted')::boolean,share->>'wording_version',
        terms_version,'create_form');
  end if;
  return answer;
end$function$;
alter function internal.consume_frontend_post_command(uuid) owner to postgres;
revoke all on function internal.consume_frontend_post_command(uuid) from public;
grant execute on function internal.consume_frontend_post_command(uuid) to authenticated;
