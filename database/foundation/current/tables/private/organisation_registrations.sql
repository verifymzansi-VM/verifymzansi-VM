-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.organisation_registrations (
  id uuid default gen_random_uuid() not null,
  applicant_id uuid not null,
  name text not null,
  organisation_type text not null,
  website text,
  official_email text not null,
  letter_case_id uuid,
  letter_artifact_id uuid,
  letter_mime text not null,
  letter_digest text not null,
  status text default 'submitted'::text not null,
  decided_by uuid,
  decided_at timestamp with time zone,
  decision_reason text,
  organisation_id uuid,
  created_at timestamp with time zone default statement_timestamp() not null,
  constraint organisation_registrations_applicant_id_fkey FOREIGN KEY (applicant_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  constraint organisation_registrations_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL,
  constraint organisation_registrations_decision_check CHECK ((status = 'submitted'::text) = (decided_at IS NULL) AND (status <> 'refused'::text OR decision_reason IS NOT NULL) AND (decision_reason IS NULL OR internal.plain_text_valid(decision_reason, 5, 500, true)) AND (status = 'approved'::text OR organisation_id IS NULL)),
  constraint organisation_registrations_digest_check CHECK (letter_digest ~ '^[a-f0-9]{64}$'::text),
  constraint organisation_registrations_email_check CHECK (internal.enquiry_email_valid(official_email)),
  constraint organisation_registrations_letter_artifact_id_fkey FOREIGN KEY (letter_artifact_id) REFERENCES private.evidence_artifacts(id) ON DELETE SET NULL,
  constraint organisation_registrations_letter_case_id_fkey FOREIGN KEY (letter_case_id) REFERENCES private.evidence_cases(id) ON DELETE SET NULL,
  constraint organisation_registrations_mime_check CHECK (letter_mime = ANY (ARRAY['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text])),
  constraint organisation_registrations_name_check CHECK (internal.plain_text_valid(name, 2, 160, false)),
  constraint organisation_registrations_organisation_id_fkey FOREIGN KEY (organisation_id) REFERENCES private.organisations(id) ON DELETE SET NULL,
  constraint organisation_registrations_pkey PRIMARY KEY (id),
  constraint organisation_registrations_status_check CHECK (status = ANY (ARRAY['submitted'::text, 'approved'::text, 'refused'::text])),
  constraint organisation_registrations_type_check CHECK (organisation_type = ANY (ARRAY['chamber_of_commerce'::text, 'professional_body'::text, 'business_association'::text, 'tourism_association'::text])),
  constraint organisation_registrations_website_check CHECK (website IS NULL OR char_length(website) <= 300 AND website ~ '^https://[a-z0-9-]+([.][a-z0-9-]+)+(/[^ ]*)?$'::text)
);
alter table private.organisation_registrations owner to postgres;
alter table private.organisation_registrations enable row level security;
CREATE INDEX organisation_registrations_artifact_idx ON private.organisation_registrations USING btree (letter_artifact_id) WHERE (letter_artifact_id IS NOT NULL);
CREATE INDEX organisation_registrations_case_idx ON private.organisation_registrations USING btree (letter_case_id);
CREATE INDEX organisation_registrations_decided_by_idx ON private.organisation_registrations USING btree (decided_by) WHERE (decided_by IS NOT NULL);
CREATE UNIQUE INDEX organisation_registrations_open_idx ON private.organisation_registrations USING btree (applicant_id) WHERE (status = 'submitted'::text);
CREATE INDEX organisation_registrations_organisation_idx ON private.organisation_registrations USING btree (organisation_id) WHERE (organisation_id IS NOT NULL);
CREATE INDEX organisation_registrations_waiting_idx ON private.organisation_registrations USING btree (created_at) WHERE (status = 'submitted'::text);
revoke all on private.organisation_registrations from public;
