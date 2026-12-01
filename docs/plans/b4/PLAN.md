# B4 plan: packages (approved by the owner, 1 Dec 2026)

Checklist items 15, 19, 17 (database part), 18, 26 and the last part of item 1.
Owner's rule: no feature we don't need; simplest code that meets the requirement;
reuse existing functions; every NEW table, command, function, trigger or file must
say why an existing one cannot do it.

Shipping: ONE pull request, ONE database update file (apply-first), one review,
one apply with the owner's yes. Live as soon as it merges: no hidden switches.
Screens approved in words here (lean workflow, no picture sign-off); record
frontend changes in the frontend change ledger marked "approved by plan 1 Dec".

## 1. Package teams (item 15)
- Package owner adds a member by email (must already have an account) and removes them.
- A member must pass ID review before posting (existing verified-poster checks in activate/submit).
- Reuse `private.entitlement_members` / `api.manage_plan_member`, extended to package grants
  (today `internal.manage_plan_member` refuses packages "P4c"). Members of a package can post into
  the package's places like the owner, and edit only their own posts.
- Up to 10 members per package (decision 1).
- On removal, the member's posts in the package move to the package owner and stay live in the
  same slot (decision 2).
- Old plan administrators (non-package grants) can be removed the same way (existing 'remove').
- Cut: roles and permission levels. One kind of member.

## 2. Renew a whole package (item 19)
- From 14 days before the package ends the owner sees "Renew". They pay the next term up front
  (existing Ozow checkout or invoice paths); it starts the day the current term ends, as grants
  that start at its end.
- Can change the slot count at renewal. If fewer slots, the owner picks the posts that stay;
  if they pick none, the newest posts stay (decision 4). Unkept posts follow the normal end
  (hidden, 3-day grace).
- Reminder emails 14 and 3 days before the end, via the existing outbox pattern
  (copy `free_credit_reminder` / `slot_renewal_reminder`; dedupe key per package per day-mark).
- Never automatic (decision 3). Not renewed = normal end.
- Cancel before the renewal starts = full refund, done by staff with the existing
  `api.record_staff_refund` (shown as a problem on the staff Packages page).
- Legal: settled answer applied; add a line to the legal review pack (coordinator does this).

## 3. Bulk actions (item 17, database part)
- One command: owner (or package member, for own posts) ticks posts and runs Pause, Reactivate,
  Mark sold or Send for review on up to 50 posts. Each post goes through the existing single-post
  path (`execute_my_frontend_post_action` / `submit_post` internals); per-post results returned;
  one failure does not stop the others; repeating the same request ID returns the same result
  (reuse the existing request-dedupe mechanism used by other `p_request` commands).
- UI: selection checkboxes + a bar in My posts.

## 4. Spreadsheet upload (item 18)
Follows docs/plans/spreadsheet-upload/PLAN.md on PR #308 (branch of that PR) with D1–D22 as
recommended, EXCEPT these simplifications (decision 6):
- D3: one button only, on the package card on My slots.
- D8: row errors shown on screen; the owner fixes their own sheet and re-uploads. No "download
  error rows" file.
- D14: no database daily ceiling; draft allowance + existing rate limiter are enough.
- D16: no "From a spreadsheet" note for staff.
- D20: no hidden switch; live on merge.
- No `private.post_imports` / `private.post_import_rows` tables. One new command
  `api.import_my_listing_drafts` creates up to 100 drafts, returns the draft id per row; the browser
  keeps the row→photo-file-name mapping and uploads photos with the existing media path.
  Sending uses the bulk "Send for review" from part 3 (no separate submit command).
- Libraries: `read-excel-file` + `papaparse`, browser only, loaded only on the upload page; must pass
  the `.npmrc` 7-day release age and licence rules.

## 5. Staff Packages page (item 26 + item 1's last part)
- One admin page listing every package: owner, slots, term dates, team, purchase lines, problems
  (unpaid package invoices, stuck post moves, renewal cancellations waiting for a refund).
- One new staff read command for the list/detail; actions reuse the existing invoice request and
  per-line refund tools (link/embed existing components, incl. `package-move-attention.tsx`).
- Cut: transfers (Terms say packages cannot be transferred) (decision 5).
