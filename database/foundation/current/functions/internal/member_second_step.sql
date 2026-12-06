-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.member_second_step(p_actor uuid, p_claims jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if exists(select 1 from auth.mfa_factors f where f.user_id=p_actor and f.factor_type='totp' and f.status='verified') then
    -- Supabase's pattern: a verified factor means aal2, in the token and in
    -- the live session row (so a token cannot claim a step its session lacks).
    if p_claims->>'aal' is distinct from 'aal2' or not exists(select 1 from auth.sessions s
        where s.id::text=p_claims->>'session_id' and s.user_id=p_actor and s.aal='aal2') then
      raise exception 'second sign-in step required' using errcode='42501', detail='second_step_required';
    end if;
    return;
  end if;
  if exists(select 1 from private.organisation_admins a where a.account_id=p_actor)
    or exists(select 1 from private.frontend_business_checks c where c.owner_id=p_actor and c.status='approved'
      and c.revoked_at is null and c.expires_at>clock_timestamp()) then
    raise exception 'second sign-in step setup required' using errcode='42501', detail='second_step_setup_required';
  end if;
end;
$function$;
alter function internal.member_second_step(uuid,jsonb) owner to postgres;
revoke all on function internal.member_second_step(uuid,jsonb) from public;
