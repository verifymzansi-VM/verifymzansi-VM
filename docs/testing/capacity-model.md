# Capacity model, data-volume test and speed budgets

Checklist item 58. The owner's planning figures, tested at 5 times:

| Point     | Visitors a day | Posts a day | Sign-ups a day | At 5x: visitors | posts | sign-ups |
| --------- | -------------- | ----------- | -------------- | --------------- | ----- | -------- |
| Launch    | 300            | 10          | 30             | 1,500           | 50    | 150      |
| 6 months  | 2,500          | 50          | 30             | 12,500          | 250   | 150      |
| 12 months | 8,000          | 150         | 30             | 40,000          | 750   | 150      |

Between the points the figures follow a straight line. The figures, the working
assumptions and the speed budgets live in one file,
[journey-budgets.json](journey-budgets.json), which the data-volume test reads.

## Limits recorded in the repository

| Limit                           | Value                    | Where it is recorded                                           |
| ------------------------------- | ------------------------ | -------------------------------------------------------------- |
| Emails (Resend free plan)       | 100 a day                | `docs/RUNBOOK.md` "Free-plan cost alerts"; alert at 80         |
| Photo transformations (Images)  | 5,000 a month            | `src/lib/media/images-allowance.ts`; copies stop at 3,000      |
| SMS codes (site-wide cap)       | 500 a day                | `private.cost_allowances` `sms_codes_day` (owner can raise it) |
| Website requests (Workers free) | 100,000 a day            | `private.cost_allowances` `worker_requests_day`                |
| Database size (Supabase free)   | 500 MB                   | `private.cost_allowances` `database_bytes`                     |
| Database egress (Supabase free) | 5 GB a month             | `private.cost_allowances` `database_egress_month`              |
| Monthly active users (Auth)     | 50,000                   | `private.cost_allowances` `monthly_active_users`               |
| Stored files (R2 free)          | 10 GB                    | `private.cost_allowances` `object_storage_bytes`               |
| File writes (R2 Class A)        | 1,000,000 a month        | `private.cost_allowances` `object_writes_month`                |
| Worker CPU per request          | 30 s                     | `wrangler.toml` `[limits] cpu_ms`                              |
| Database compute size, IO, CPU  | not recorded             | -                                                              |
| Workers plan (free or paid)     | not recorded (see below) | `cpu_ms = 30000` is only accepted on the paid plan             |
| Concurrent database connections | not recorded             | -                                                              |

The cost allowances are the free-plan figures written into the database at
launch. `wrangler.toml` sets a 30 s CPU limit, which only the Workers paid plan
accepts, so the 100,000 requests a day may no longer apply; the owner should
confirm the plan.

## The model at 5x

Working assumptions (not owner figures, kept in `journey-budgets.json` or stated
here): 5 pages a visit; 4 Worker requests a page (the page and its data calls;
static files come from the cache); the busiest hour carries 10% of the day and
its busiest seconds twice the hour's average; every post has 3 photos, each one
re-encode plus one phone-sized copy; 2% of visitors send an enquiry; each visit
reads about 65 KB from the database (the home page 8 KB, two search pages 13.5
KB each, two posts with their similar posts 15 KB each: the measured reply sizes
below) with no cache hits; emails are one per sign-up, one per enquiry and two
per post (receipt and review outcome); 1.5 SMS codes per sign-up; a stored photo
and its copy take 0.4 MB; a slot runs 30 days and an ended post is deleted 3
days later (`internal.post_lifecycle_clock`), taking its photos and enquiries
with it.

| At 5x                                 | Launch     | 6 months | 12 months | Limit        |
| ------------------------------------- | ---------- | -------- | --------- | ------------ |
| Website requests a day                | 30,000     | 251,500  | 800,000   | 100,000/day  |
| Requests a second, busiest moments    | 1.7        | 14       | 44        | not recorded |
| Emails a day                          | 280        | 904      | 2,450     | 100/day      |
| SMS codes a day                       | 225        | 225      | 225       | 500/day      |
| Photo transformations a month         | 9,000      | 45,200   | 135,000   | 5,000/month  |
| ... with ID photos of every sign-up   | 18,000     | 54,200   | 144,000   | 5,000/month  |
| Photos stored (live posts)            | under 1 GB | 8.2 GB   | 24.9 GB   | 10 GB        |
| File writes a month                   | 9,000      | 45,200   | 135,000   | 1,000,000    |
| Members (all sign-ups so far)         | 150        | 27,450   | 54,750    | 50,000 MAU   |
| Database size (measured, see Results) | 37 MB      | 115 MB   | 305 MB    | 500 MB       |
| Database egress a month (no caching)  | 2.9 GB     | 24.5 GB  | 78 GB     | 5 GB/month   |

Database calls per journey (from the commands each page or action calls, so
approximate): home page 1 (`showroom_feed`); browse 1 (`search_post_cards`);
open a post about 5 in parallel (the post, the storefront seller, organisation
tags, similar posts, then the view count); sign up about 3 (sign-up mode, the
Auth insert and its triggers); post an item about 8 (stage and consume the post
command, reserve and complete each photo); pay for a slot about 3 (offer,
checkout, the payment notice); staff review about 3 (queue, claim, decision).

### The first limit that breaks

**At 5x, the Resend free plan's 100 emails a day breaks on launch day** (280 a
day expected), followed in the launch month by the Images allowance (5,000
transformations are used up by about day 17, or day 9 when every sign-up uploads
ID photos) and the database's 5 GB of egress a month (about day 20, if no read
is served from a cache), then the Workers free plan's 100,000 requests a day in
month 2 (if the site is still on it), stored photos past 10 GB in month 7 and,
if every member signed in each month, Auth's 50,000 monthly active users in
month 11. SMS codes stay under their cap all year.

At the owner's figures themselves (1x), the order is photo transformations in
month 2 (month 3 without ID photos), emails in month 3, database egress in month
7 and Workers requests in month 9; storage, database size and active users stay
under their limits for the year.

The database size stays under 500 MB for the year at 5x (305 MB at 12 months,
growing about 30 MB a month in the second half, mostly kept payments and their
slots). The slowest limit is speed, not a plan: see Results.

## Speed budgets per journey

Each journey's budget is the database time of each command it waits on,
benchmarked on Google's guidance (see `benchmarks` in the budget file):

- **Reads, 200 ms**: Google PageSpeed's "server response under 200 ms", applied
  to each database command, so a page can still reach web.dev's "good" time to
  first byte (800 ms) with the Cloudflare-to-London round trip and rendering on
  top.
- **Writes, 1,000 ms**: the 1-second limit for an action the person has just
  asked for.

| Journey      | Kind  | Budget   |
| ------------ | ----- | -------- |
| visit-home   | read  | 200 ms   |
| browse       | read  | 200 ms   |
| open-post    | read  | 200 ms   |
| my-posts     | read  | 200 ms   |
| staff-review | read  | 200 ms   |
| sign-up      | write | 1,000 ms |
| post-item    | write | 1,000 ms |
| send-enquiry | write | 1,000 ms |
| pay-slot     | write | 1,000 ms |

## The data-volume test

```sh
pnpm test:data-volume                # 12 months at 5x (a few minutes)
pnpm test:data-volume -- --month 6   # another point; --runs N changes the 7 timed runs
```

It replays `candidate.sql` and every update into the embedded Postgres of the
replay gate (no Docker, no hosted database), seeds what the database would hold
at that month, times the production API commands each journey waits on (the
median of 7 runs after one warm-up) and exits with an error when a command's
median is over its journey's budget, or when a command returns nothing (the seed
did not reach it). It is not in CI's required lanes or in `pnpm check:push`: run
it by hand after a change to a read command, an index, the planning figures or
the budgets. `scripts/data-volume.test.mjs` (in `pnpm test:tooling`) checks the
budget file and the pass/fail rule without a database.

What it seeds at 12 months: every sign-up of the year (54,750 members), the
posts the database still holds (21,226 live, 1,987 ended in their 3 grace days
and 1,500 waiting for review), 3 photos each, one paid slot for every post of
the year (118,275 payments, which are kept), the enquiries on the current posts
(24,709), 300 ID checks waiting for staff, and one busy owner with 250 live
posts and 1,000 enquiries. Rows are written directly as the database owner with
triggers off, as the limit tests do, because going through the posting and
payment commands for tens of thousands of posts would take hours; the search
documents are then built by the production projection
(`internal.write_post_projection`) and `ANALYZE` gives the planner real
statistics. The write journeys call their real commands. Not seeded: events,
videos, views and likes, sponsorships and organisations.

The embedded Postgres runs in WebAssembly on one thread, so its times are slower
than the hosted database: a pass is a conservative pass, and a command over
budget is a finding to check on the hosted database before changing SQL.

## Results

Measured on 5 December 2026 (embedded Postgres on the development PC, median of
7 runs after one warm-up). Launch is month 0.5 (865 live posts); the 12-month
run is the item's test (`pnpm test:data-volume`), which **fails**.

| Command (journey)                                    | Rows at 12 months     | Launch | 6 months | 12 months | Budget | Pass at 12 |
| ---------------------------------------------------- | --------------------- | ------ | -------- | --------- | ------ | ---------- |
| showroom_feed, home (visit-home)                     | 21,226 live posts     | 160 ms | 818 ms   | 2,460 ms  | 200 ms | no         |
| showroom_feed, market in one city (visit-home)       | 21,226 live posts     | 131 ms | 779 ms   | 2,877 ms  | 200 ms | no         |
| search_post_cards, market newest (browse)            | 21,226 live posts     | 136 ms | 817 ms   | 3,156 ms  | 200 ms | no         |
| search_post_cards, category and province (browse)    | 21,226 live posts     | 45 ms  | 196 ms   | 541 ms    | 200 ms | no         |
| search_post_cards, text 'toyota' (browse)            | 21,226 live posts     | 121 ms | 822 ms   | 2,672 ms  | 200 ms | no         |
| search_post_cards, two words in market (browse)      | 21,226 live posts     | 104 ms | 675 ms   | 2,278 ms  | 200 ms | no         |
| search_post_cards, price low to high (browse)        | 21,226 live posts     | 135 ms | 834 ms   | 3,118 ms  | 200 ms | no         |
| search_post_cards, page 100 (browse)                 | 21,226 live posts     | 146 ms | 913 ms   | 3,028 ms  | 200 ms | no         |
| get_public_post (open-post)                          | 21,226 live posts     | 16 ms  | 17 ms    | 17 ms     | 200 ms | yes        |
| list_my_frontend_posts_v2, 250 posts (my-posts)      | 250 own posts         | 290 ms | 295 ms   | 352 ms    | 200 ms | no         |
| list_my_frontend_enquiries (my-posts)                | 24,709 enquiries      | 8 ms   | 12 ms    | 11 ms     | 200 ms | yes        |
| get_my_dashboard, 250 posts (my-posts)               | 250 own posts         | 265 ms | 289 ms   | 402 ms    | 200 ms | no         |
| get_frontend_staff_moderation_queue (staff-review)   | 1,500 posts waiting   | 155 ms | 388 ms   | 1,023 ms  | 200 ms | no         |
| get_frontend_staff_verification_queue (staff-review) | 300 ID checks waiting | 71 ms  | 84 ms    | 107 ms    | 200 ms | yes        |
| new account and its triggers (sign-up)               | 54,750 members        | 3 ms   | 3 ms     | 9 ms      | 1 s    | yes        |
| create_core_draft (post-item)                        | 24,713 posts          | 22 ms  | 65 ms    | 323 ms    | 1 s    | yes        |
| submit_enquiry (send-enquiry)                        | 24,709 enquiries      | 17 ms  | 38 ms    | 18 ms     | 1 s    | yes        |
| start_slot_checkout (pay-slot)                       | 118,275 payments      | 27 ms  | 28 ms    | 39 ms     | 1 s    | yes        |

Database size: 25.7 MB for the empty schema, 114.7 MB at 6 months and 305.0 MB
at 12 months. The largest tables at 12 months: payments 66 MB, entitlements 45
MB, search documents 37 MB, photo records 30 MB, post photos 19 MB, posts 15 MB,
enquiries 14 MB, accounts 8 MB.

### Findings

1. **Every public list read grows with the number of live posts**: the home
   showroom and every search except the narrow category-and-province one take
   about 20 times longer at 21,226 live posts than at 865 (130 to 160 ms at
   launch, 2.3 to 3.2 s at 12 months), so they work through every matching post
   before returning a page of 24. They pass the budget only up to about 1,300
   live posts (month 1 at 5x, about month 5 at the owner's figures) and at 6
   months already take about 0.8 s. Even if the hosted database is 3 times
   faster than this embedded one, they miss the budget before 6 months at 5x.
   This extends the known finding that search sorts every match on disk.
2. **The staff moderation queue** grows with the posts waiting: 1 s with 1,500
   waiting (a 2-day backlog at 5x).
3. **A member's post list and dashboard** take about 0.3 to 0.4 s for an owner
   with 250 posts at every volume: the cost is per own post, not the site's
   size, and the post list reply is 153 KB.
4. **Creating a draft** grows from 22 ms to 323 ms with the number of posts:
   inside its budget, but it grows with the site.
5. Post pages, enquiries, ID checks, sign-up, enquiry sending and checkout stay
   flat.

These are database changes for another item; nothing was tuned here. Check the
slow commands on the hosted database (with `explain analyze`) before changing
them.
