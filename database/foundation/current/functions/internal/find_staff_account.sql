-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.find_staff_account(p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('account:restore'); query text := lower(btrim(p_query));
  found_id uuid; answer jsonb;
begin
  if query is null or length(query) not between 3 and 254 then
    raise exception 'an exact email address or account number is required' using errcode = '22023',
      detail = 'account_query_invalid';
  end if;
  if query ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select u.id into found_id from auth.users u where u.id = query::uuid and not u.is_anonymous;
  elsif position('@' in query) > 1 then
    select u.id into found_id from auth.users u where lower(u.email) = query and not u.is_anonymous;
  else
    raise exception 'an exact email address or account number is required' using errcode = '22023',
      detail = 'account_query_invalid';
  end if;
  insert into private.staff_account_lookups (staff_id, account_id) values (actor, found_id);
  if found_id is not null then
    select jsonb_build_object('id', u.id,
        'name', internal.profile_public_name(p.display_name),
        'joined_at', u.created_at,
        'closed_at', e.closed_at, 'erase_after', e.erase_after, 'erased_at', e.erased_at,
        'id_check', case when internal.frontend_business_identity_reviewed(u.id) then 'accepted'
          when exists (select 1 from private.evidence_cases c where c.subject_id = u.id and c.kind = 'kyc'
            and c.status = 'open' and (
              exists(select from private.identity_checks k where k.case_id=c.id and k.status='started'
                and k.expires_at>statement_timestamp())
              or exists(select from private.verification_current_submissions v where v.case_id=c.id
                and internal.identity_submission_waiting(v.submission_id)))) then 'pending' else 'none' end,
        'restrictions', (select count(*) from private.frontend_account_restrictions x where x.account_id = u.id
          and x.lifted_at is null and x.starts_at <= statement_timestamp()
          and (x.ends_at is null or x.ends_at > statement_timestamp())))
      into answer
      from auth.users u left join private.profiles p on p.account_id = u.id
      left join private.account_erasures e on e.user_id = u.id
      where u.id = found_id;
  end if;
  perform internal.staff_actor('account:restore');
  return jsonb_build_object('account', answer);
end;
$function$;
alter function internal.find_staff_account(text) owner to postgres;
revoke all on function internal.find_staff_account(text) from public;
grant execute on function internal.find_staff_account(text) to authenticated;
