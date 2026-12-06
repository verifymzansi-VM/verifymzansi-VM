-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.identity_check_consent_required()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='UPDATE' then
    if (new.consent_version,new.consented_at) is distinct from (old.consent_version,old.consented_at) then
      raise exception 'identity check consent cannot change' using errcode='55000',detail='identity_check_consent_fixed';
    end if;
    return new;
  end if;
  if new.consented_at is null or new.consent_version is null
    or new.consent_version not in (internal.identity_check_consent_version(), 'identity-check-consent-v1') then
    raise exception 'identity check consent required' using errcode='PT409',detail='identity_check_consent_required';
  end if;
  return new;
end$function$;
alter function internal.identity_check_consent_required() owner to postgres;
revoke all on function internal.identity_check_consent_required() from public;
