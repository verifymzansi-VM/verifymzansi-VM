# Production safety

## The live backend

- Production runs the foundation backend: the London Supabase project
  (`FOUNDATION_PROJECT_REF` in `wrangler.toml`). Browsers have no table access:
  every read and write goes through `api.*` database functions, called from
  server code in `src/lib/foundation/`.
- Its SQL lives in `database/foundation/`: `candidate.sql` is the baseline and
  `updates/` holds every later change.
- The source backend is retired (`supabase/migrations/`, tables in schema
  `public`, `@/lib/supabase/{admin,server,client}` table calls). Do not extend
  it, and never replay `supabase/migrations/` on a foundation project.

## Database changes

- Add a new file in `database/foundation/updates/` named
  `<UTC timestamp>_<what_it_does>.sql`. Never edit `candidate.sql` or an update
  that has been applied.
- Ask the owner before running any SQL against the production database.

## Releasing

- A merge into `main` is a production release: `.github/workflows/deploy.yml`
  deploys automatically once CI passes.
- Never push to `main`. Work on a branch and open a pull request.
- A pull request that carries a database update merges only after the owner has
  approved it, because merging deploys the code.
- Describe security fixes neutrally: the repository is public.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may
all differ from your training data. Read the relevant guide in
`node_modules/next/dist/docs/` (resolved from this file's directory; in
monorepos the `next` package may not be visible from the repo root) before
writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at
`node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a
diff only re-creates the uncommitted change; committing it with your work keeps
the tree clean.

<!-- END:nextjs-agent-rules -->
