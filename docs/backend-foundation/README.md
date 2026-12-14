# Backend foundation implementation

> **Status update (December 2026):** The London foundation backend is now live
> in production (`AGENTS.md`), and the old source backend is retired. Its
> canonical SQL lives in `database/foundation/candidate.sql` and
> `database/foundation/updates/`. The notes below are preserved for historical
> context on the prototype and fixture tooling in this folder.

The public folder contains implementation prototypes, local fixture tools and
API contracts. The structural schema/source inventories derived from repository
code are generated snapshots of the retired source backend and live in
database/source-inventory/. They contain no user rows and do not attest security
or release readiness. Detailed security findings, provider/account reports,
recovery notes, validation runs and operational handoffs remain local and are
excluded from Git.

Use the installed Supabase CLI and isolated local fixture scripts for
verification. The fixture uses synthetic accounts and metadata. Never link it to
a hosted source project or run destructive fixtures against a shared
environment. Upload bytes, provider integration, complete UI workflows and
recovery require separate proof.

The clean candidate and its generated contracts live in database/foundation. Its
migration deliberately raises an exception until rollout gates are satisfied. Do
not remove that guard to force deployment. See database/foundation/README.md.

The source inventories and post-field-proposals.json support structural tooling
tests only; their proposal and pending labels must never be interpreted as
accepted field contracts. Local native evidence is generated under evidence/ but
is intentionally ignored.
