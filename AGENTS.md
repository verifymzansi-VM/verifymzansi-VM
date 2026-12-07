# Preserve the selected frontend

The owner selected Cloudflare version `6356f78f-e39a-496f-900d-7a1829c59bf6`
(source commit `0b562f42f96b5390c62244cb9e97b219da1471f4`) as the frontend
baseline. Read `FRONTEND-RESTORE.md` before continuing integration work.

- Preserve its pages, layouts, styling, navigation, forms, and user flows.
- Adapt backend services and data adapters to these existing interfaces.
- Do not replace the frontend with foundation-specific screens or simplify it to
  fit the replacement database. Ask before making intentional design changes.
- The replacement backend code is retained at the owner's explicit request. Its
  presence does not establish compatibility with the restored frontend.
- Historical handoffs in `tmp/` describe earlier work and do not override this
  restoration request. Do not resume an earlier frontend replacement plan.

## The live backend

- **Production runs the foundation backend**: the London Supabase project
  (`FOUNDATION_PROJECT_REF` in `wrangler.toml`), the only backend the code
  supports: the `NEXT_PUBLIC_DATA_BACKEND` switch is gone, and `next.config.js`
  refuses a build that sets it to anything other than `foundation`. Browsers
  have no table access: every read and write goes through `api.*` database
  functions, called from server code in `src/lib/foundation/`.
- **Its SQL lives in `database/foundation/`**: `candidate.sql` is the reviewed
  baseline and `updates/` holds every later change. Generated contracts
  (`runtime-api-manifest.json`, `runtime-api-types.ts`, `api.types.ts`) live
  beside them.
- **The source backend is retired.** It has no data in production. That covers
  `supabase/migrations/`, tables in schema `public`, table calls through
  `@/lib/supabase/{admin,server,client}`, and code branches taken when the data
  backend is `source`. Do not extend it; when a restored page still calls it,
  give that page a foundation adapter instead.

## Database changes

1. Write a new file in `database/foundation/updates/`, named
   `<UTC timestamp>_<what_it_does>.sql`, using full `create or replace`
   definitions. Never edit `candidate.sql` or an update that has been applied.
2. Expand, then contract: add new pieces first, switch the code, remove old
   pieces in a later change, so code and database never disagree. Removing or
   renaming an API command or argument needs a new entry in
   `database/foundation/contract-steps.json` naming the earlier expand update,
   which `main` must already record as applied; CI
   (`scripts/check-foundation-update-order.mjs`) enforces it.
3. Prove it in CI: open the pull request as Ready for review (a draft skips the
   database behaviour lane) and let CI's database behaviour, replay and contract
   lanes run once. Before the first push, run locally only
   `node scripts/check-foundation-api-contracts.mjs` and regenerate the
   generated contract files. See "Testing and CI" below.
4. The change travels in the same pull request as the code that needs it. The
   owner approves the update before either step, and its pull request states its
   order: **apply-first** (the default: apply in production, then merge) or
   **website-first** (merge and deploy, then apply straight after), used when
   the live website's strict readers would reject what the update adds. Merging
   deploys automatically, so the order matters. The new file starts as `pending`
   in the applied register at the end of `database/foundation/updates/README.md`
   (and in `fingerprint.json` `pendingApplication`). Recording the application
   later changes the register line to `applied YYYY-MM-DD HH:MM UTC` together
   with the fingerprint capture in `fingerprint.json` `productionCheck`, in
   filename order. Once staging exists, updates reach it before merge. The order
   is written out in that README under "Safe order for a database change".
5. Ask the owner's explicit permission before running SQL against the production
   database from an agent session, and only run read-only preflight/fingerprint
   checks or reviewed, CI-proven files from `database/foundation/updates/` (run
   the preflight before and after). Never replay `supabase/migrations/` on any
   foundation project.

## Releasing

- **A merge into `main` is a production release.** CI runs on `main` and
  `.github/workflows/deploy.yml` deploys automatically when it passes.
- Never push to `main`. Work on a branch, one change per pull request
  (`docs/branch-protection.md`).
- A pull request merges only when its required checks pass and its independent
  review has no open blocker. The owner merges it, or the coordinator does under
  the owner's standing approval.
- The standing approval does not cover two things. A pull request that carries a
  pending database update merges only after the owner has approved that update,
  and for an apply-first update only after it has been applied in production,
  because merging deploys the code automatically (step 4 of "Database changes").
  A frontend change still needs the owner's sign-off under "Changing the
  frontend" and the frontend change ledger.
- Describe security fixes neutrally: the repository is public.
- To undo a release, revert its pull request. Database updates are not undone by
  a code rollback.

## Changing the frontend (owner's standing rules)

1. You may return a screen to the 27 October baseline (`0b562f42`) unless the
   owner approved the change.
2. Do not hide a feature that is on the owner's plan or mark it "coming soon". A
   feature that is not on the plan is removed only with the owner's agreement.
3. You may split very large files only when CI's visual regression check shows
   no change.
4. Anything new or redesigned is approved by the owner in words at the plan
   stage. There is no picture sign-off.

Every frontend change is recorded in the frontend change ledger.

## Checks before a pull request

- `pnpm check:push` before the first push: the fast checks CI runs, listed in
  `scripts/check-push.ts` (lint, typecheck, tooling tests, API contracts and
  more). It runs every check and names each failure. It runs automatically on
  the first push of a branch (husky `pre-push`). Commit regenerated contract
  files.
- The tests for the files that changed only (for example
  `pnpm exec vitest run <files>`).
- Local production builds need `NODE_OPTIONS=--max-old-space-size=6144`.

## Testing and CI (owner's rule)

The aim is one CI run per pull request, and it passes. Tests are handled by
category: lint and typecheck, unit, contracts, SQL lint, database behaviour,
browser e2e, visual.

- **Before the first push**, run the checks above (`pnpm check:push` runs the
  fast ones, automatically on the first push of a branch), plus the tests that
  cover the change itself: for a database change, its own database behaviour
  test file (one short local Docker run); for a screen change, its own browser
  test file. Do not run the full suites or a production build: CI runs those
  once, and counts only when the pull request is Ready for review (drafts skip
  the slowest lanes). Push finished work.
- **When CI fails**, list every failed job and every skipped or cancelled job,
  and read the full log of each failed job: write down every failure, not only
  the first. If the pull request did not cause it (runner trouble, a known flaky
  test), re-run the failed jobs once without pushing.
- Otherwise, for each **failed category** run that whole category locally until
  it passes, not only the one failed test. Also run locally every category that
  was **skipped or cancelled** because of the failure, since CI never checked
  it. Do not re-run categories that passed in CI. Push once, only when all of
  that passes locally. One local Docker run at a time. Later pushes do not run
  `pnpm check:push` automatically: run it by hand when the fix touches more than
  the failing check.
- **Second failed run on the same pull request:** stop pushing and run every
  category locally until it passes. **Third:** stop and tell the owner what
  failed each time and why.
- **A check that breaks for every pull request:** when a required check turns
  red on pull requests that did not cause it (for example a newly published
  dependency advisory), only the coordinator fixes it, in one pull request.
  Other sessions first look for an open pull request that already fixes it, then
  report it and wait.

## Glossary

- **Foundation**: the live backend described above.
- **Restored**: the frontend from `0b562f42`, and the adapters (`restored-*`
  files) that serve its pages from foundation.
- **Database behaviour suite**: the proof that foundation SQL behaves. The
  `scripts/test-foundation-*.mjs` files listed in
  `pnpm db:foundation:lifecycle-test` replay `candidate.sql` and every update
  (what production runs) into a throwaway local Docker Postgres and call the
  production commands; CI runs them as "Database behaviour (1/2)" and "(2/2)"
  behind the required check `foundation-sql-lint`. The older native suite on the
  October prototype fixture is retired.
- **Source** or **legacy**: the retired backend.
- **Coordinator**: the one agent session the owner designates to coordinate
  work. It may merge pull requests under the owner's standing approval, which
  the owner gave in writing and can withdraw at any time.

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
