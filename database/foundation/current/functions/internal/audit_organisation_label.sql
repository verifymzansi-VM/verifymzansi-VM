-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.audit_organisation_label(p_entry text, p_organisation uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- "Organisation: subject" for an organisation entry: the business, person's
  -- short name, programme, showcase or invoice it was about. An invitation
  -- names nobody (it would be an email address).
  select left(o.name, 50) || coalesce(': ' || left(coalesce(
      (select p.title from private.organisation_applications a join private.posts p on p.id = a.post_id where a.id = v.subject_id),
      (select coalesce(p.title, internal.profile_public_name(f.display_name)) from private.organisation_affiliations a
        left join private.posts p on p.id = a.post_id left join private.profiles f on f.account_id = a.account_id where a.id = v.subject_id),
      (select p.title from private.organisation_sponsorships s join private.posts p on p.id = s.post_id where s.id = v.subject_id),
      (select g.name from private.organisation_programmes g where g.id = v.subject_id),
      (select s.title from private.programme_showcases s where s.id = v.subject_id),
      (select i.invoice_number from private.customer_invoices i where i.id = v.subject_id),
      (select internal.profile_public_name(f.display_name) from private.organisation_registrations r
        join private.profiles f on f.account_id = r.applicant_id where r.id = v.subject_id),
      (select internal.profile_public_name(f.display_name) from private.profiles f where f.account_id = v.subject_id)
    ), 48), '')
  from private.organisations o
    left join private.organisation_events v on v.organisation_id = o.id 
      and v.id = case when starts_with(p_entry, 'organisation:') then substr(p_entry, 14)::uuid end
  where o.id = p_organisation;
$function$;
alter function internal.audit_organisation_label(text,uuid) owner to postgres;
revoke all on function internal.audit_organisation_label(text,uuid) from public;
