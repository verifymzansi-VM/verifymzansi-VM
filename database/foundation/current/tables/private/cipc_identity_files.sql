-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

create table private.cipc_identity_files (
  check_id uuid not null,
  artifact_id uuid not null,
  kind text not null,
  mime text not null,
  content_digest text not null,
  constraint cipc_identity_files_artifact_id_fkey FOREIGN KEY (artifact_id) REFERENCES private.evidence_artifacts(id) ON DELETE CASCADE,
  constraint cipc_identity_files_check_id_content_digest_key UNIQUE (check_id, content_digest),
  constraint cipc_identity_files_check_id_fkey FOREIGN KEY (check_id) REFERENCES private.frontend_cipc_reviews(check_id) ON DELETE CASCADE,
  constraint cipc_identity_files_check_id_kind_key UNIQUE (check_id, kind),
  constraint cipc_identity_files_content_digest_check CHECK (content_digest ~ '^[0-9a-f]{64}$'::text),
  constraint cipc_identity_files_kind_check CHECK (kind = ANY (ARRAY['applicant_id'::text, 'director_id'::text])),
  constraint cipc_identity_files_mime_check CHECK (mime = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'application/pdf'::text])),
  constraint cipc_identity_files_pkey PRIMARY KEY (artifact_id)
);
alter table private.cipc_identity_files owner to postgres;
alter table private.cipc_identity_files enable row level security;
revoke all on private.cipc_identity_files from public;
