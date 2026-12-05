# VerifyMzansi social media plan: revision 12, for implementation (owner-approved, updated 5 December 2026)

Revision 9 brought the plan up to date with `main` at `80bb8f9b` (28 November 2026). Revisions 10 to 12 add the reviewers' final checks and the owner's decisions of 28 November and 5 December. The history is in section 10.

## 0. For the implementing agent

You are building this plan. It was reviewed against `main` at `80bb8f9b` over several rounds and is approved by the owner.

1. **Read `AGENTS.md` and `FRONTEND-RESTORE.md` first.** Their rules win over anything here. `AGENTS.md` changed on 5 December 2026:
   - **No picture sign-off.** Anything new or redesigned is approved by the owner in words at the plan stage, and this plan is that approval. Where this plan says "owner pictures first", treat it as covered.
   - **Checks:** run `pnpm check:push` and the tests for the changed files before the first push. CI runs the full suites once. Open pull requests as Ready for review.
   - Follow the "Testing and CI" rules for failures.
2. **Models (owner's rule):** write code with Opus 5.5 at medium effort. Review every pull request with an independent, read-only reviewer on Fable 5.2 at high effort, until it reports no open blocker.
3. **Re-check before you build.** `main` moves fast. If a file, line number or function named here no longer matches, follow the code as it is now and note the difference in your pull request.
4. **Build section 5 in order, one pull request per step,** each started from the latest `main` on your own branch. Never push to `main`; the owner (or the coordinator) merges.
5. **Before starting each step, and again before asking for review,** list the open pull requests and check them for shared files. If another agent is changing the same files, wait or tell the owner.
6. **Frontend:** add a `FRONTEND-CHANGES.md` row for every frontend change.
7. **Database:** write new update files only. Never run SQL against production; the owner applies updates in the order section 5 gives.
8. **Ask the owner** only about the open items in section 8.3. Everything else is decided.

The owner's reference picture for the "Follow us" block is `docs/social/social-follow-us-reference.png`.

---

## 1. Background and the owner's decisions

VerifyMzansi (verifymzansi.com) is a South African platform for posts by ID-reviewed posters: businesses, products, services, stays, tourism and events. Sign-up is by invitation until launch, and the platform goes live together with this plan.

**Official accounts** (these four only; no X or LinkedIn link anywhere public):

| Platform | Handle | URL |
|---|---|---|
| Facebook | VerifyMzansi | https://www.facebook.com/profile.php?id=61578385445302 (no username yet) |
| Instagram | verify.mzansi | https://www.instagram.com/verify.mzansi/ |
| TikTok | verifymzansi | https://www.tiktok.com/@verifymzansi |
| YouTube | @VerifyMzansi | https://www.youtube.com/@verifymzansi |

**What the owner decided:**
1. Link the accounts from the footer, the Contact page, the "launching soon" pop-up and the Advertise page.
2. Invite people to follow, for launch news and updates.
3. The accounts promote customers: businesses, products, services, stays, tourism, events and markets.
4. **Channels:**
   - **YouTube:** presenter-led interviews about clients, their products and services, programmes on tourism, business, events and markets, and platform topics.
   - **Facebook, Instagram and TikTok:** short-form promotion of customers' posts.
5. **The Terms say posts may be used on our social media, but only when the poster says yes.** Posters choose yes or no when they submit (opt in or opt out). Nothing is preselected.
6. The `/social/social-media-export` page becomes the internal social media kit.
7. Every recommendation in section 8 is approved.
8. Bug fixes found while planning ship with the plan.
9. There is no lawyer: section 8.2 holds research-based recommendations (not legal advice), which the owner has accepted.

**Owner's decisions of 28 November 2026:**

10. **All existing accounts are test accounts.** There is no notice period for posting-v7 and no emails to send. The site is new, so the Terms can be updated at any time before launch.
11. **The pop-up row (WP3) is built.** The pop-up is temporary, but while it shows it must carry the launch message and the four social media links, so people follow us.
12. posting-v7 is approved as written in 6.1a and 6.1b.

**Owner's decision of 5 December 2026 (the look of the follow block):**

13. **Each account shows its original, full-colour platform logo with our account name right next to it,** as on the owner's own social media post (`docs/social/social-follow-us-reference.png`). The block is titled "Follow us":
    - Facebook logo, "VerifyMzansi";
    - Instagram logo, "@verify.mzansi";
    - TikTok logo, "@verifymzansi";
    - YouTube logo, "@VerifyMzansi".

    This replaces the text pills everywhere the links show: the footer, the Contact page, the pop-up and the Advertise page. WP1 and WP2 are built together as one pull request, and it is the first thing to build.

**Wording.** The website and the Terms say "**share on our social media**", matching posting-v6's "show and share your posts". (The paid "Featured" add-on was retired in `updates/20261125044115_retire_paid_addons.sql`.)

---

## 2. Rules that apply (from `AGENTS.md`; read it in full)

- **Frontend:** the restored frontend is preserved. Every frontend change gets a row in `FRONTEND-CHANGES.md`.
- **One filled main button per screen** (ledger group 66), enforced by `e2e/foundation/one-main-button.spec.ts`. Every new control in this plan is outlined, tinted or a text link.
- **Don't hide planned features** (`AGENTS.md`, frontend rule 2). The one off-switch in this plan (WP4) is owner-approved; add it to `STILL_OFF` in `src/lib/launch-config.test.ts`.
- **Backend:**
  - Foundation only; every read and write goes through `api.*` functions.
  - New update files in `database/foundation/updates/`, with apply-first or website-first stated.
  - New SQL limits go in `docs/testing/limits-register.json` (`pnpm check:limits-register`).
- **Releasing:** a merge to `main` deploys to production. One change per pull request. An apply-first update is applied before merge, with the owner's approval.
- **Checks:** `pnpm check:push` and the tests for the changed files before the first push. For a database change, also run its own database behaviour test file. CI runs everything else.

---

## 3. Current state (checked at `80bb8f9b`; re-check before building)

### 3.1 Social links
- **Platform list:** `src/lib/official-social-links.ts` lists Facebook, YouTube, X, TikTok and LinkedIn. There is no Instagram.
- **Display:** `OfficialSocialLinks` (`src/components/shared/official-social-links.tsx`) shows text pills, and nothing when no links are set.
  - Used in `footer.tsx` (around line 166), `contact/page.tsx` (around line 432) and `src/app/page.tsx` (`sameAs`).
- **Configuration:** `src/lib/public-runtime-config.ts` reads `NEXT_PUBLIC_VERIFYMZANSI_*_URL`. These reach the production build only from `wrangler.toml` `[env.production.vars]`, and none is set, so the live site shows no links and `"sameAs":[]`.
- **Single-colour icons** for Facebook, Instagram, X, TikTok, WhatsApp and YouTube exist in `src/components/icons/social-icons.tsx`.
- **Tests that mention X and LinkedIn:** `official-social-links.test.ts`, `public-runtime-config.test.ts` and `footer.test.tsx`. Other tests pass `officialSocialLinks: {}`.

### 3.2 The "launching soon" pop-up
- **Where it lives:** `src/components/layout/prelaunch-banner.tsx`, switched by `PRELAUNCH_BANNER_ENABLED` (`src/lib/prelaunch-banner.ts`, via `LAUNCH_VALUES`).
- **When it shows:** until sign-up opens. It skips `/post/`, `/dashboard` and `/admin`, and steps aside during a "not a robot" check.
- There are no social links in it.

### 3.3 Advertise and Tourism & Events
- **Advertise page:** `src/app/advertise/page.tsx`, with sections hero, video, why, packages, areas, checks, sponsor report, steps, FAQ and final band.
  - Its one filled button is "Post for free".
  - It says "Not included: guaranteed views, enquiries or sales".
- **Tourism & Events:** `src/app/tourism-events/page.tsx` re-exports `src/app/(marketplace)/promotions/page.tsx`; the client part is `promotions/client.tsx`.

### 3.4 Terms of Service
- **Versions:** `src/lib/legal/terms-documents/posting-v1..v6.json`, with `active_version` posting-v6. The database decides which version is current, and posters accept it before submitting or editing.
- **Precedent:** `20261123225900_posting_terms_v6.sql` publishes and switches in **one website-first file**, applied after the deploy.
- **posting-v6 `promotion-rights` already licenses sharing:** "By posting, you give VerifyMzansi a non-exclusive, royalty-free licence to host, copy, resize, show and share your posts … to run and promote the Platform." **Without a change, a No answer would mean nothing.** posting-v7 must exclude our social media accounts from this licence (6.1a).
- **posting-v6 `posting-obligations`** allows an identifiable child in a post with a parent's or guardian's consent. Social sharing stays stricter (6.1b).
- **Where v6 is pinned:**
  - `terms-text.ts:1` and `published-posting-terms.ts`;
  - `src/lib/legal/posting-v6.test.ts` and `src/__tests__/site-matches-terms.test.tsx`;
  - `scripts/test-foundation-posting-terms-v4.mjs`, `scripts/test-foundation-posting-terms-v6.mjs`;
  - `scripts/test-foundation-online-payment-limit.mjs`, `scripts/test-foundation-posting-terms-switch.mjs`;
  - `scripts/foundation-api-contracts.test.mjs`.

### 3.5 Privacy page and data export
- **Privacy page:** `src/app/privacy/page.tsx` has no social media section. It has an Information Officer address, a date line, a list of what account closure deletes, and a "Third parties" section.
- **No social tracking:** the CSP (`src/lib/middleware/security-headers.ts`) allows no social hosts. The static kit page is outside the CSP.
- **Data export:** the route accepts **42 or more** datasets, and the database returns 45 (`scripts/test-foundation-lifecycle-guards.mjs`). `private.intro_trial_requests` (`post_id`, `owner_id`, `requested_at`) is not exported.

### 3.6 Posting, editing, copying and the dashboard
- **Create forms:** `create-listing`, `create-business` and `create-tourism` share `PostingTermsConsent` (`src/components/post/posting-terms-consent.tsx`) and route errors by step (`src/app/post/_lib/post-field-steps.ts`).
- **Edit forms** show the Terms tick when the current version is not yet accepted.
- **`usePostTransport`** (`src/hooks/use-post-transport.ts`) returns `needsTerms`, `acceptTerms()` and `renewRequest`. It GETs `/api/foundation/posting-terms` on mount; that route is limited to 30 requests a minute (`workers/rate-limiter.ts`).
- **Copies:** `create-listing?copy=<id>` opens a copy made by `api.copy_my_post`. The copy is a new original post, recorded in `private.post_copies`, saved through the **edit** route and submitted through the **resubmit** route (`src/app/post/create-listing/listing-copy.ts`).
- **Submission:**
  - `src/lib/foundation/restored-post-route.ts` → `stage_frontend_post_command` / `consume_frontend_post_command`.
  - The envelope is built in `restored-post-input.ts`.
  - Specific 22023 reasons are mapped in `restored-post-route.ts`.
- **Strict readers:** owner and staff reads are parsed strictly, so **adding a field to an existing read breaks the live site**. New data goes through new commands.
- **Dashboard:** there is one list page, `src/app/dashboard/listings/page.tsx` (server-rendered). `/dashboard/businesses` and `/dashboard/tourism-events` redirect to it.
- **Restricted and banned members cannot reach the dashboard or its API routes** (`src/lib/foundation/page-access.ts`); only `/appeals`, `/dsar` and two POST routes stay reachable.
- **Capabilities:** precedents for adding one are `member:invite` and `free_credit:view`. Retention runs through `internal.run_retention`, which calls one function per area.

### 3.7 Measurement
- **Sign-ups** are counted by first touch (`src/lib/analytics/acquisition.ts`).
- **Post views by source** come from the referrer only (`src/lib/analytics/commercial-events.ts`).
- **Both classifiers miss YouTube.**

### 3.8 The social kit page
- **Where it lives:** `public/social/social-media-export.html` is part of the baseline frontend, static, outside the CSP, and loads Google Fonts and JSZip.
- **Indexing:** it is public and indexable; `public/_headers` has no `/social/` rule.
- **Its wording is old,** it includes X and LinkedIn, and it has no TikTok or Instagram sizes.
- **Watermarks:** the YouTube watermark PNGs beside it are generated and tested; do not move them.

### 3.9 The live profiles' current bios
- **TikTok:** "ID reviewed".
- **Instagram:** "…verified South African businesses…", with an empty Website field.
- **Facebook:** "…trusted … verified businesses…", and a cover reading "CIPC certificate checked*".
- **YouTube:** "Poster ID reviewed".

---

## 4. Work packages

### WP0: the owner's changes on the platforms
- Change "verified businesses" to "businesses from ID-reviewed posters", drop "trusted" as a claim, and change "CIPC certificate checked*" to "CIPC registered (optional, for registered companies)".
- Add `verifymzansi.com` to Instagram's Website field. Set a Facebook username when convenient.
- Pin on each platform: "VerifyMzansi will never ask you for payment or ID documents in messages."
- **Interim rule until the staff page is live:** share a customer's post only with their written consent.

### WP1: official links and the YouTube referrer fix (one pull request with WP2)
1. **Links** in `src/lib/official-social-links.ts`:
   - Add `instagram`, and remove `x` and `linkedin`.
   - Order: Facebook, Instagram, TikTok, YouTube.
   - Add a `handle` (our account name) beside each `label`.
   - Export `OFFICIAL_SOCIAL_LINK_DEFAULTS` with the four URLs from section 1.
2. **Runtime config** in `src/lib/public-runtime-config.ts`:
   - Use the defaults, overridden only by values that are actually set.
   - Add Instagram to the env and data-attribute readers, and to `src/components/providers/public-runtime-config.tsx`.
   - Remove the X and LinkedIn readers and update `.env.example`.
   - No `wrangler.toml` change is needed.
3. **Google:** the home page's `sameAs` now lists the four URLs.
4. **YouTube referrer (WP-BF3):** add `youtube` and `youtu\.be` to both referrer patterns (`acquisition.ts` and `commercial-events.ts`), with unit tests.
5. **Privacy page:** add the first paragraph of 6.2 and update the date line.
6. **Tests:** `official-social-links.test.ts`, `public-runtime-config.test.ts`, `footer.test.tsx` and the analytics tests.
7. **Visual baselines and ledger:** the footer change alters the full-page baselines; follow `e2e/foundation/VISUAL-BASELINES.md`, and add ledger rows for the changed frontend files.

### WP2: the "Follow us" block, with original logos and account names (built with WP1)
- **Look (owner decision 13):** the title "Follow us", then the four accounts, each as the platform's original full-colour logo followed by our account name. On a wide area they sit two per row, as in the reference picture; in a narrow column they stack.
- **Logos:** new full-colour icon components, for example `src/components/icons/social-brand-icons.tsx`, drawn as inline SVG:
  - Facebook: blue circle with the white "f";
  - Instagram: the gradient square with the white camera;
  - TikTok: the black square with the note in white, cyan and red;
  - YouTube: the red rounded rectangle with the white play triangle.

  Do not recolour or restyle the logos. The existing single-colour icons stay for other uses.
- **Each link:**
  - opens in a new tab (`target="_blank" rel="noopener noreferrer"`);
  - has the accessible name "<account name> on <platform> (opens in a new tab)", with the last part visually hidden;
  - is at least 44 px tall, with a visible focus ring;
  - is never styled as a filled button.
- **Footer** (`src/components/layout/footer.tsx`, dark background): the block spans the full row on phones and tablets (two accounts per row) and takes its own column on desktop. Account names are white.
- **Contact page** (`src/app/contact/page.tsx`): the same block inside its existing card, with the normal text colour.

### WP3: follow row in the "launching soon" pop-up
- **What it adds:** under "Explore the site", the line "Follow us for launch news and updates" and the four accounts.
  - The links use the same full-colour logos as WP2. In the pop-up they are logo-only, each with an `aria-label` ("VerifyMzansi on Instagram (opens in a new tab)") and `focus-visible:ring-white`. If there is room, add the account names too.
  - They are never styled as a filled button.
- **Behaviour:** a link leaves the pop-up open. Tab order: Explore, the links, Close.
- **Small screens:** at 320×568, "Explore the site" stays visible without scrolling. If it doesn't, hide the text line under 640 px of height.
- **Tests:** `prelaunch-banner.test.tsx`.
- **Lifespan:** the pop-up shows only until sign-up opens; the owner has confirmed it is built anyway (decision 11).

### WP4: Advertise and Tourism & Events sections (after the sharing release and the staff page)
- **Advertise:** a section titled "Get seen on our social media too", after "areas" and before "checks". It contains:
  - "With your permission, we share posts on our Facebook, Instagram, TikTok and YouTube: businesses, products and services, stays, tourism, events and markets."
  - "You choose yes or no when you submit your post, and you can change it in your dashboard."
  - "Sharing is our editorial choice and isn't guaranteed."
  - The "Follow us" block.
  - A **text link** "Interviews and proposals: contact us" to `/contact?topic=organisation_proposal`.
  - **The YouTube line** ("our presenter interviews clients … programmes on tourism, business, events and markets") shows only once interviews are published (owner decision 8.1 item 11). It is switched by `SHOW_ADVERTISE_YOUTUBE_LINE: boolean = false` in `src/lib/hidden-features.ts`, added to `STILL_OFF` in `src/lib/launch-config.test.ts`. Do not touch `LAUNCH_VALUES`. Update the "stay off" count in the comments of `hidden-features.ts` and `launch-config.ts`.
  - **No filled button.**
- **FAQ:** add "Will you share my post on social media?"
- **Tourism & Events:** one line plus the "Follow us" block.

### WP5: the poster's choice (database and website)

WP5 and WP6 ship in **one pull request (the sharing release)** with **two database updates**. The feature is gated on the current Terms version, so it switches on when update 2 makes posting-v7 current, a few minutes after the deploy.

**Table:** `private.post_social_share_events`, append-only:
- **Columns:** `id`, `post_id`, `account_id`, `granted boolean`, `wording_version`, `terms_version`, `source` (`create_form` / `copy_form` / `dashboard`, always set by the database) and `recorded_at`.
- **`post_id`:** the original post (`coalesce(edit_of, id)`), with no cascading key, so the record survives edit copies and deletion.
- **`account_id`:** references `auth.users` on delete cascade, so `internal.guard_consent_record` applies.
- **Indexes:** `(account_id)` and `(post_id, recorded_at desc)`. Append-only and no-truncate triggers, as `communication_choice_events` has.
- **The current answer is the latest row.** No row means not answered, which counts as no.

**Database functions (update 1):**
- **`internal.social_share_terms_versions()`**, STABLE, returns `array['posting-v7']`. The precedent is `internal.online_payment_max_cents()`.
  - A database behaviour test asserts it equals the catalogue versions that have a `social-share` section.
  - A later Terms version that keeps the section replaces this function, and `SOCIAL_SHARE_TERMS_VERSIONS`, in the file that publishes and switches that version, or in an earlier apply-first update. Otherwise Yes is refused after its switch.
- **`internal.consume_frontend_post_command`** (full replacement):
  - On a **create**, it records a row from `input->'social_share'` (`{granted, wording_version}`), with `terms_version` taken from `input->'terms'->>'version'`.
  - A malformed `social_share` raises 22023 `social_share_invalid`.
  - `social_share` present when the version is not in the list raises 22023 `social_share_unavailable`, checked after `accept_posting_terms`.
  - `social_share` on an edit raises 22023 `social_share_not_on_edit`.
  - Its result is unchanged.
- **`api.list_my_post_social_share_choices()`** (`consent_actor`):
  - the current answer per post;
  - `available` (the current version is in the list);
  - `terms_accepted` (an acceptance row for the current version and hash).
- **`api.set_my_post_social_share_choice(p_post, p_granted, p_wording_version)`:**
  - **The database sets `source` itself:** `copy_form` when the post has a `private.post_copies` row and no earlier answer, otherwise `dashboard`. There is no source argument.
  - Uses `consent_actor`, is not revision-locked, and accepts only the caller's own original post (`edit_of is null`), answering 42501 otherwise.
  - **Yes** needs:
    - the current version in the list; otherwise PT409 `social_share_unavailable`;
    - an acceptance row for the current version and hash; otherwise PT409 `social_share_terms_required`;
    - an active account (`price_draft_actor()`).

    It reads `private.posting_terms_current` `for share`, and records the accepted version as `terms_version`.
  - **Daily cap:** only `dashboard` Yes rows count, 200 per 24 hours, with a per-account advisory lock.
  - **No is never refused or capped.**
- **`api.list_shareable_posts(p_limit)`** (bounded), the staff read:
  - live, approved posts whose answer is Yes, excluding restricted or banned accounts and posts with an open report;
  - plus `withdrawn_recently` (Yes changed to No in the last 30 days).
  - Fields: post id, kind, area, title, public URL, the time of the Yes, and `withdrawn_at`. No owner contact details.
- **Capability:** `social:share`, admin only, `requires_recent_mfa = false`.
- **Retention:** add `internal.retention_social_share(p_limit)`, which deletes rows of accounts closed more than 30 days ago (legal holds excepted). Replace only `internal.run_retention` to add `'social_share'`, and replace `internal.erase_closed_account` to delete the rows.
- **Export:** add two datasets to `frontend_privacy_export_data`:
  - `social_share_choices`;
  - `intro_trial_requests` (WP-BF2): `select post_id, requested_at from private.intro_trial_requests where owner_id=$1 order by requested_at, post_id`.

  The route accepts 42 or more datasets, so no website step is needed first. Change the dataset count in `test-foundation-lifecycle-guards.mjs` from 45 to 47.
- **Unchanged:** `frontend_owner_post`, the `_v2` reads and the staff moderation queue.
- **Update 1 does not publish posting-v7,** and contains no `update private.posting_terms_current`, not even in comments.

**Website:**
- **Shared constant:** `SOCIAL_SHARE_TERMS_VERSIONS = ["posting-v7"]`, with a unit test that it equals the catalogue versions that have a `social-share` section.
- **The question (6.3):** one shared component in the three create forms.
  - A radio group with a legend, nothing preselected, and a linked error.
  - It shows only when the loaded Terms version is in the list. `usePostTransport` exposes the loaded `version`.
  - **Do not add fields to the `/api/foundation/posting-terms` reply:** open tabs parse it strictly and could no longer submit.
  - It is registered in `post-field-steps.ts` (next to `termsAccepted`) and in each form's field-id and label maps.
  - It is never saved in drafts or templates.
- **The server** (`buildRestoredPostInput`) requires `socialShare` on create when the version is in the list. It refuses it on edits, and when the version is not in the list. The new 22023 details are mapped in `restored-post-route.ts`.
- **Copies** (`create-listing?copy=`):
  - The question shows, and a copy never inherits the original's answer.
  - In `submitListingCopy`, after the save succeeds and **before** the resubmit, the form saves the answer through the new route, calling `acceptTerms()` first if needed.
  - If saving the answer fails, the copy is not submitted, and the form shows the route's message.
- **Edit forms:** they show the Terms tick when needed, and never the sharing question.
- **Dashboard** (`src/app/dashboard/listings/page.tsx`): a small client control per post card, "Shared on social: Yes / No / Not answered", with "Change".
  - **The server page calls `api.list_my_post_social_share_choices()` once** and passes each card its answer, plus `available` and `terms_accepted`.
  - **A new route handles only the change (POST).** It uses `handleFoundationOwnerRoute` without `readFoundationAccountContext`.
  - **`usePostTransport()` is called once, at page level,** and only after the member chooses Yes. It is never called on page load or once per card, because of the rate limit.
  - The whole line is hidden while `available` is false.
  - The control repeats the 6.3 legend, help text and link, and sends `SOCIAL_SHARE_WORDING_VERSION`.
  - When `available && !terms_accepted`, a Yes first shows `PostingTermsConsent` (unticked), then uses that page-level `acceptTerms()`.
  - No needs no Terms step.
  - The control is never a filled button.
- **Restricted or banned members** cannot reach the dashboard. Their posts drop out of `list_shareable_posts`, staff remove their shares at the next twice-weekly check, and they can object through `/dsar`.
- **Wording version:** `SOCIAL_SHARE_WORDING_VERSION`, plus a SHA-256 test, as in `communication-choices.ts`.
- **`error-reasons.ts`:** regenerate it with `node scripts/check-foundation-error-reasons.mjs --write`.
- **Ledger rows:** the new question component, the three create pages, `use-post-transport.ts`, `dashboard/listings/page.tsx` and its card control, and the privacy page.
- **Staff page:** lists shareable and recently withdrawn posts, behind `social:share`. It is its own pull request after the sharing release.

**Publication log** (manual at first; see WP7): post id, platform, URL, date published and date removed. It has no account id, and entries are deleted 12 months after the share is removed.

**Every update ships with:**
- a preflight `.check.sql` and a rollback `.down.sql`;
- its own `scripts/test-foundation-*.mjs` in `db:foundation:lifecycle-test`;
- a README section and a `pending` register line, plus `fingerprint.json` `pendingApplication`;
- regenerated contracts;
- **limits-register entries** for the 200-a-day Yes cap, the `p_limit` bound, the 30-day `withdrawn_recently` window and the new routes' body caps;
- staging, once it exists.

**Database behaviour tests:**
- storage, history and the null-as-no rule;
- Yes refused while unavailable, and Yes refused without acceptance of the current Terms;
- No never capped or refused, and the cap counting only dashboard Yes;
- a restricted member's Yes refused (42501) and their No recorded;
- create, copy and edit paths, including `social_share_not_on_edit`, and `copy_form` set only for a copy's first answer;
- retention, erasure and the export (47 datasets);
- the `social:share` gate, `withdrawn_recently` and the exclusions.

### WP6: Terms posting-v7 and the Privacy section (same pull request as WP5)
- **`posting-v7.json`:** posting-v6 with two changes:
  - the `promotion-rights` licence paragraph replaced (6.1a);
  - a new section `social-share` (6.1b).
- **Catalogue and pins:**
  - `catalogue.json` gains `posting-v7`, and `active_version` becomes `posting-v7`.
  - Move `published-posting-terms.ts`, `terms-text.ts` and `site-matches-terms.test.tsx` to v7.
  - Add a `posting-v7.test.ts` for the active version.
- **Tests that pin v6:**
  - `test-foundation-posting-terms-v6.mjs`: "posting-v6 or later".
  - `test-foundation-online-payment-limit.mjs` and `test-foundation-posting-terms-switch.mjs`: accept the active version through `CATALOGUE.versions[...]`.
  - `test-foundation-posting-terms-v4.mjs`: add `posting-v7` to its allow-list.
  - `foundation-api-contracts.test.mjs`: add the posting-v7 file, a "posting-v7 is not published" case and a `publishV7Only` case.
- **Browser tests:** the end-to-end specs that post straight to the create APIs send `socialShare` (`staff-review`, `checkout-fulfilment`, `showroom-contact`, `member-post-publish`). `posting-forms.spec.ts` expects the question, and `a11y.spec.ts` covers the radio group.
- **Privacy page:** add the sharing paragraphs of 6.2 and update the date line.
- **Notice:** none (owner decision 10).

**Release order** (filename order equals application order):
1. **Update 1** (`<ts1>_post_social_share_choice.sql`, **apply-first**): the table, the functions, the capability, retention, erasure and the two export datasets. Applied before merge, with the owner's approval.
2. **Merge and deploy.** posting-v6 stays current, so the feature stays hidden.
3. **Update 2** (`<ts2>_posting_terms_v7.sql`, **website-first**, straight after the deploy): publishes posting-v7 and makes it current in one transaction, as the v6 file does. It refuses (55000) unless posting-v6 or posting-v7 is current, posting-v7 is absent or has the catalogue hash, and `internal.social_share_terms_versions()` exists.
4. **The staff page** pull request. Then sharing begins (video only after the Film and Publication Board registration).

**Rollback:** never revert the sharing release while posting-v7 is current; roll back update 2 first.

**Timestamps:** rename update 2 if another update is recorded first with a later timestamp. Update 1 cannot be renamed once applied.

### WP7: internal social media guide (`docs/social-media-guide.md`, documentation only)

**Channels**
- **Facebook:** customer posts, stays, tourism, events and markets, plus launch and platform updates, and a pinned intro post.
- **Instagram:** the same, as Reels and carousels, with the bio link to the site.
- **TikTok:** 15–60 second vertical clips.
- **YouTube:** presenter-led interviews with clients about their businesses, products and services; programmes and updates on tourism, business, events and markets; platform topics (how the checks work, safe trading, scams); important updates; Shorts cut from interviews.

**Content pillars**
1. Customer posts.
2. Stays and tourism.
3. Events and markets.
4. Interviews and programmes.
5. How VerifyMzansi works.
6. Safe trading and scams.
7. Platform and launch updates.
8. Community stories.

**Consent rules**
- Share only posts whose answer is Yes and that are live and approved. Check `api.list_shareable_posts` on the day.
- Never add a phone number, email, ID, selfie, home address or special personal information.
- **Check every photo and every video frame** for phone numbers, ID documents, number plates and home addresses. The posting form asks posters to show their number on screen in videos. Crop, blur or skip.
- **Children:** never share content in which a child can be identified.
- **Objections:** if anyone shown objects, remove the share at once and log it.
- **Interviews:** a signed release from everyone who appears (template in the guide).
- **Music:** only the platforms' licensed libraries.

**Wording**
- Use "from ID-reviewed posters", "ID reviewed", "CIPC registered (optional)" and "Seen by VerifyMzansi".
- Never use "verified", "trusted", "guaranteed" or "safe" about a business.
- Every customer share says "Listed on VerifyMzansi".
- **Prices:** "Price as at [date]", or leave them out.
- **Labels:** add "#ad" or the platform's paid-partnership label whenever the customer paid anything for that share, interview or programme. If in doubt, add "#ad".
- **Video:** none on any account until the Film and Publication Board registration is done.

**Publication log**
- Record the post id, platform, URL, date published and date removed. No account id.
- Delete entries 12 months after the share is removed.
- For a data request, search the log by the member's post ids.

**Removals**
- When a poster switches to No, asks for removal, the post ends or the account closes, remove the share within 5 working days and log it.
- **Twice a week**, compare the log with `api.list_shareable_posts`, remove anything no longer listed, and act on every `withdrawn_recently` entry.

**Links and measurement**
- Tag links: `?utm_source=<platform>&utm_medium=social&utm_campaign=<name>`.

**Comments and direct messages**
- Point account and payment questions to support.
- VerifyMzansi never asks for payment or ID in direct messages.
- Report scam comments.

### WP8: the social kit
1. **Now:** add `X-Robots-Tag: noindex, nofollow` for `/social/*` in `public/_headers`, and a `noindex` meta tag in the HTML. Do not add a `robots.txt` disallow, and leave the watermark PNGs where they are.
2. **Later:**
   - Refresh the wording to the WP0 bios and the WP7 rules, and remove X and LinkedIn.
   - Add TikTok and Instagram profile sizes, plus banner and cover sizes (YouTube 2560×1440 with a 1546×423 safe area).
   - Add the pillars, caption templates and UTM format.
   - Rename it "VerifyMzansi Social Media Kit".

### WP-BF: bugs found while planning
- **BF1, the export count:** done on `main`.
- **BF2, `intro_trial_requests` missing from the export:** fixed in update 1 (WP5).
- **BF3, YouTube not counted as social:** fixed in WP1.
- **BF4, the kit page indexed by Google:** fixed in WP8 step 1.

---

## 5. Order of pull requests

1. **WP0:** the owner, on the platforms.
2. **WP1 + WP2:** the "Follow us" block with original logos and account names (footer and Contact page), the links, Instagram, the YouTube referrer fix, and the Privacy accounts paragraph.
3. **WP3:** the pop-up row with the message and the four accounts.
4. **WP8 step 1:** hide the kit from search.
5. **WP7:** the guide.
6. **The sharing release (WP5 + WP6 + BF2):** update 1, then merge and deploy, then update 2.
7. **The staff page.** Then sharing starts; video waits for the Film and Publication Board registration.
8. **WP4:** the Advertise and Tourism & Events sections.
9. **WP8 step 2:** the kit refresh.

---

## 6. Wording (research-based, not legal advice)

### 6.1a posting-v7 `promotion-rights`, paragraph 2 (replaces posting-v6's)
"You keep ownership of what you post. By posting, you give VerifyMzansi a non-exclusive, royalty-free licence to host, copy, resize, show and share your posts (text, photos and videos) on the Platform, including the preview shown when anyone shares a link to them, to run and promote the Platform. This licence does not let us publish your post, or a link to it, on our own social media accounts: we do that only if you choose yes for that post (see Sharing your post on our social media). The licence ends when the post is deleted, except for copies in backups and copies we keep while a report is reviewed or a legal hold applies."

Paragraphs 1 and 3 stay as they are.

### 6.1b posting-v7, new section `social-share`: "Sharing your post on our social media"
These are plain strings, with one level of "•" bullets.

- **Your choice.** When you submit a post, you choose yes or no: may VerifyMzansi publish it on our official social media accounts (Facebook, Instagram, TikTok and YouTube)? If you have not chosen, the answer is no. You can change it at any time in your dashboard.
- **If you say yes.** Your licence under Promotion & distribution rights then also covers publishing that post's photos, videos, text, business name, logo, price, and town and province on those accounts, with cropping, shortening and captions. This applies worldwide, until you change to no, the post ends or your account closes.
  - We will not change the meaning of your post, and you agree not to object to reasonable edits that keep its meaning.
  - We credit your post by business name where there is one, otherwise by linking to it; we do not name individual sellers.
  - Those platforms store content outside South Africa under their own terms. By choosing yes you agree to that transfer, and your permission covers what they need to show it.
- **What we leave out.** We do not add your phone number, email address, ID or passport, selfie or home address to what we publish. If your photos or videos show them, we crop or blur them, or we do not use that photo or video. If we show a price, we show the date it applied.
- **People in your media.** You confirm that every adult who can be seen or heard in that post's photos and videos agreed to it being shared on our social media accounts, and that whoever made the photos and videos agrees to this use and these edits. Even where a parent or guardian agreed to a child appearing in your post (Account posting obligations), we do not share photos or videos in which a child can be identified.
- **Saying no, or changing to no.** If you choose no, we will not share that post. If you change to no, we stop sharing it and remove what we have published on our accounts within 5 working days. We also remove it when your post ends or your account closes. We cannot control copies that others have shared, downloaded or reposted.
- **No guarantee or endorsement.** Sharing is our editorial choice: saying yes does not mean your post will be shared. Sharing is free. A share is not an endorsement or a guarantee, and "What our checks mean" still applies.
- **Interviews.** Interviews and recordings for our YouTube channel are arranged separately, with the written consent of everyone who appears.

### 6.2 Privacy page, "Our social media"
- **Ships with WP1:** "We run official accounts on Facebook, Instagram, TikTok and YouTube. Links to them open those platforms, whose own privacy policies apply. Our website does not use their tracking pixels or embedded feeds."
- **Ships with the sharing release:**
  - "Those platforms are not our service providers: we publish there only when you choose yes for a post. Then we publish its public parts, and those platforms store them outside South Africa under their own terms."
  - "We record your choice, when you made it and the wording you saw, and we keep a log of what we published and when we removed it. We keep your choices while your account exists and delete them 30 days after it closes, unless a legal hold applies. We delete log entries 12 months after a share is removed."
  - "You can change your choice in your dashboard; a change to no also starts removal. To ask about a share, contact our Information Officer at [the address the page already shows]."
  - **Also:** add "…and your social media sharing choices" to the list of what account closure deletes.

### 6.3 The question on the create forms (and in copy mode)
- **Legend:** "Share this post on our social media?"
- **Help text:** "We may share this post's photos, videos and details on VerifyMzansi's Facebook, Instagram, TikTok and YouTube to help more people find you. We never add your phone number, ID or home address. These platforms store content outside South Africa. Say yes only if everyone shown in your photos and videos has agreed. You can change this later in your dashboard."
- **Options:** "Yes, you may share it" / "No, keep it on VerifyMzansi only".
- **Error:** "Choose yes or no to continue."
- **Link:** "How sharing works (opens in a new tab)", to `/terms#social-share`, opening in a new tab.

### 6.4 Pop-up line
"Follow us for launch news and updates", then the four accounts.

### 6.5 YouTube channel description (for the owner)
"VerifyMzansi connects South Africans with businesses, products, services, stays, tourism and events from ID-reviewed posters. Watch our presenter's interviews with businesses on our platform, and our programmes and updates on tourism, business, events and markets across Mzansi. Launching soon: verifymzansi.com"

---

## 7. Acceptance criteria

- **Links:** the footer, the Contact page and the pop-up show the four official accounts with their original logos and account names, each with an accessible name and opening in a new tab. The home page's `sameAs` lists them. There is no official X or LinkedIn link.
- **YouTube visits** count as social, in both sign-up and post-view sources.
- **Before update 2 (posting-v6 current):** the forms and the dashboard show nothing new, and the database refuses Yes.
- **After update 2:**
  - the three create forms and copy mode require an answer;
  - edit forms never ask;
  - each answer is recorded with wording version, Terms version, source and time;
  - a missing answer reads as no.
- **Dashboard:** shows and changes the answer. Yes needs an active account and acceptance of the current Terms, and a change to No is never capped.
- **Restricted members:** their shares are removed by staff within 5 working days.
- **Staff** with `social:share` can list shareable and recently withdrawn posts.
- **Export and retention:** the export has 47 datasets, and retention and erasure cover the new table.
- **Terms and Privacy:** `/terms` shows the new `promotion-rights` paragraph and "Sharing your post on our social media", and the Privacy page has the 6.2 text.
- **The kit:** `/social/*` responses carry `X-Robots-Tag: noindex, nofollow`.
- **Checks:** CI passes, including `one-main-button.spec.ts`, `check:limits-register` and the visual baselines. Every frontend change has a ledger row.

---

## 8. Decisions and legal recommendations

### 8.1 Owner decisions
1. The question is required, with nothing preselected.
2. Removal is within 5 working days, starting automatically on No.
3. Existing posts count as not answered (no), with no prompt.
4. Paid social sharing is out of scope.
5. Interviews use the `organisation_proposal` contact topic.
6. The kit is hidden from search now.
7. There is no notice period and there are no emails (all accounts are test accounts).
8. The Facebook username is not blocking.
9. Shares are removed when a post ends or an account closes.
10. Only admins hold `social:share`.
11. The YouTube line on the Advertise page shows only once interviews exist.
12. Bug fixes ship with the plan.

### 8.2 Legal recommendations (research, not legal advice)
1. **Notice:** all existing accounts are test accounts, so posting-v7 switches without notice. After launch, material changes follow the 14-day clause.
2. **Consent (POPIA section 11):** the unticked yes/no question is voluntary, specific and informed, No is always one tap, and the append-only record proves consent. Restricted members object through `/dsar`.
3. **Storage abroad (POPIA section 72):** consent is a lawful ground, and 6.1b and 6.3 state the transfer.
4. **Children (POPIA sections 34–35; *Wells v Atoll Media*, 2009):** never share content in which a child can be identified.
5. **Adults shown:** the poster confirms they agreed, staff remove a share on objection, and interviews need a signed release.
6. **Moral rights (Copyright Act section 20):** posting-v7 adds cropping, shortening and captions, credits the business, promises not to change the meaning, and confirms the maker's agreement.
7. **Consumer Protection Act section 41:** no misleading claims, and dated prices.
8. **Advertising Regulatory Board, Appendix K:** every share says "Listed on VerifyMzansi", plus "#ad" when the customer paid.
9. **Films and Publications Amendment Act:** register with the Film and Publication Board before the first video on any account. The R150 000 fine figure comes from secondary sources; recheck it.
10. **Sharing questions** go to the Information Officer.

### 8.3 Still open with the owner (none blocks steps 2 to 6)
1. **Where the publication log lives,** for example a shared spreadsheet that only admins can open. It is needed before step 7.
2. **Who holds the admin role** and does the sharing.
3. **The interview release form:** the owner reviews the template in the guide before the first interview.
4. **Film and Publication Board registration** before the first video. Only the owner can do this.
5. **The owner's own tasks (WP0).**

---

## 9. What a reviewer should check
- Each pull request against its step in this plan and against `AGENTS.md`.
- The copy-mode flow and the edit-route refusal.
- The two-update order against the update-order check, the catalogue checks, the contract tests and the deploy preflight.
- The limits-register entries.
- Anything an implementer would trip over.

---

## 10. History
- **Revisions 1–8 (20 November 2026):** review rounds with Fable 5.2 and Opus 5.5, and the owner's decisions of 20 November.
- **Revision 9 (28 November 2026):** re-checked against `main` at `80bb8f9b`. Main changes:
  - posting-v7, with a licence carve-out;
  - one website-first Terms update;
  - copy mode;
  - one dashboard page;
  - restricted members handled by staff removal;
  - the limits register.
- **Revision 10:** the reviewers' final check:
  - the dashboard rate limit;
  - the copy-mode order and the database-set `source`;
  - `can_share` dropped.
- **Revision 11:** the owner's decisions of 28 November (test accounts only, no notice, the pop-up row confirmed, posting-v7 approved).
- **Revision 12 (5 December 2026):**
  - the "Follow us" block with original logos and account names, so WP1 and WP2 become one pull request;
  - the model rule (write with Opus 5.5 medium, review with Fable 5.2 high);
  - the `AGENTS.md` changes of 5 December (no picture sign-off, and the new checks rule);
  - the plan and the reference picture saved in `docs/social/`.
