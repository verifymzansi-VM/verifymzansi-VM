import { timingSafeEqual } from "./timing-safe-equal";

/**
 * Cloudflare Worker – OTP Rate Limiter
 *
 * Uses a Durable Object for atomic counter increments, eliminating the
 * TOCTOU race condition that existed in the previous KV-based approach.
 *
 * Bindings required in wrangler.toml:
 *   [durable_objects]
 *   bindings = [{ name = "RATE_LIMITER_DO", class_name = "RateLimiterDO" }]
 *
 *   [[kv_namespaces]]
 *   binding = "OTP_RATE_LIMITS"
 *   id     = "<your-kv-namespace-id>"
 *   # KV kept as fallback if DO is unavailable during migration
 */

import { z } from "zod";

// Cloudflare Workers KV type (provided by @cloudflare/workers-types at runtime)
declare interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

declare interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
}

declare interface DurableObjectId {
  toString(): string;
}

declare interface DurableObjectStub {
  fetch(input: RequestInfo, init?: RequestInit): Promise<Response>;
}

declare interface DurableObjectState {
  storage: DurableObjectStorage;
}

declare interface DurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  get<T = unknown>(keys: string[]): Promise<Map<string, T>>;
  put(key: string, value: unknown): Promise<void>;
  put(entries: Record<string, unknown>): Promise<void>;
  setAlarm(scheduledTime: number | Date): Promise<void>;
  deleteAll(): Promise<void>;
}

interface Env {
  OTP_RATE_LIMITS: KVNamespace;
  RATE_LIMITER_DO: DurableObjectNamespace;
  WORKER_API_KEY: string;
  /** Optional, short overlap while the app and this Worker rotate separately. */
  WORKER_API_KEY_NEXT?: string;
  WORKER_API_KEY_NEXT_EXPIRES_AT?: string;
}

interface RateCheck {
  key: string;
  limit: number;
  /** Time-to-live in seconds */
  ttl: number;
}

function buildTieredCounterKey(baseKey: string, ttl: number): string {
  return `${baseKey}:${ttl}`;
}

/**
 * Action-specific rate limit configurations.
 * Used for generic (non-OTP) rate limiting via the same DO infrastructure.
 *
 * Every action sent by the app MUST be listed here. Unknown actions do NOT
 * fall through to the OTP path — they silently get the conservative default
 * of { limit: 30, ttl: 60 } (30 per minute), which is wrong for both strict
 * auth/payment flows and lenient read endpoints. Keep this list in sync with
 * the `checkRateLimit({ action: ... })` call sites under `src/`.
 *
 * Things only a signed-in member can do are counted per account, because many
 * members share one mobile network address. Their `<action>:address` ceiling is
 * ten times wider (reports five times) and only stops floods
 * (src/lib/foundation/member-limits.ts lists them).
 */
const ACTION_LIMITS: Record<string, { limit: number; ttl: number }[]> = {
  "admin:evidence:view": [
    { limit: 20, ttl: 60 },
    { limit: 200, ttl: 3600 },
  ],
  "admin:evidence:metadata": [
    { limit: 20, ttl: 60 },
    { limit: 200, ttl: 3600 },
  ],
  // ── Auth ─────────────────────────────────────────────
  // Per address. Many members can share one mobile network address, so this
  // only stops floods; wrong passwords are limited by "auth:login:email".
  "auth:login": [
    { limit: 60, ttl: 60 }, // 60 per minute
    { limit: 300, ttl: 3600 }, // 300 per hour
  ],
  // Returns from Google and from emailed links, per address. Each carries a
  // one-time code only Auth can accept. Counted apart from "auth:login", so a
  // Google sign-in does not use up two of the network's sign-ins.
  "auth:callback": [
    { limit: 60, ttl: 60 }, // 60 per minute
    { limit: 600, ttl: 3600 }, // 600 per hour
  ],
  // Refused passwords for one email address from one network. Other networks
  // are counted apart, so nobody elsewhere can lock a member out.
  "auth:login:email": [
    { limit: 10, ttl: 600 }, // 10 per 10 minutes
    { limit: 20, ttl: 3600 }, // 20 per hour
    { limit: 50, ttl: 86400 }, // 50 per day
  ],
  "appeals:submit": [
    { limit: 3, ttl: 3600 }, // 3 per hour
    { limit: 10, ttl: 86400 }, // 10 per day
  ],
  "appeals:submit:address": [
    { limit: 30, ttl: 3600 },
    { limit: 100, ttl: 86400 },
  ],
  // Sign-up attempts that carry a CAPTCHA token, keyed by IPv4 address or
  // IPv6 /64 (clientSignupKeys); this limits how many accounts one address
  // can try to create, alongside the CAPTCHA itself. Many people can share one
  // mobile network address, so there is room for a busy one.
  "auth:register": [
    { limit: 50, ttl: 600 }, // 50 per 10 minutes
    { limit: 150, ttl: 3600 }, // 150 per hour
    { limit: 500, ttl: 86400 }, // 500 per day
  ],
  // The same attempts keyed by IPv6 /48, twice as loose, so one host cannot
  // rotate through the /64s of its block.
  "auth:register:network": [
    { limit: 100, ttl: 600 },
    { limit: 300, ttl: 3600 },
    { limit: 1000, ttl: 86400 },
  ],
  // Changing a password and saving a new one from a reset link: per account.
  // The address, which many people on one mobile network share, has the wider
  // ceiling; a reset also needs the emailed link.
  "auth:change-password": [
    { limit: 5, ttl: 60 }, // 5 per minute
    { limit: 10, ttl: 3600 }, // 10 per hour
  ],
  "auth:change-password:address": [
    { limit: 50, ttl: 60 },
    { limit: 100, ttl: 3600 },
  ],
  // Each server-side check of the current password when a signed-in member
  // changes it (a sign-in without CAPTCHA), per account.
  "auth:change-password:verify": [
    { limit: 5, ttl: 3600 }, // 5 per hour per account
    { limit: 10, ttl: 86400 }, // 10 per day per account
  ],
  "auth:reset-password": [
    { limit: 5, ttl: 60 }, // 5 per minute
    { limit: 10, ttl: 3600 }, // 10 per hour
  ],
  // Twice the reset links one address can ask for in an hour, because an
  // account with an authenticator sends the form again after its code.
  "auth:reset-password:address": [
    { limit: 50, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],
  // Per address, with room for a busy mobile network. The guards for one
  // person are the CAPTCHA and the per-email limits below.
  "auth:forgot-password": [
    { limit: 50, ttl: 600 }, // 50 per 10 minutes
    { limit: 150, ttl: 3600 }, // 150 per hour
  ],
  "auth:forgot-password-email": [
    { limit: 3, ttl: 600 }, // 3 per 10 minutes per email
    { limit: 5, ttl: 3600 }, // 5 per hour per email
  ],
  // Password setup emails for signed-in members without a password (no
  // CAPTCHA): per account, plus a platform-wide budget like the logins above.
  "auth:password-setup": [
    { limit: 3, ttl: 3600 }, // 3 per hour per account
    { limit: 5, ttl: 86400 }, // 5 per day per account
  ],
  "auth:password-setup:global": [
    { limit: 30, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],
  "auth:resend-confirmation": [
    { limit: 50, ttl: 600 }, // 50 per 10 minutes
    { limit: 150, ttl: 3600 }, // 150 per hour
  ],
  "auth:resend-confirmation-email": [
    { limit: 3, ttl: 600 }, // 3 per 10 minutes per email
    { limit: 5, ttl: 3600 }, // 5 per hour per email
  ],

  // ── Sensitive staff actions (fail closed when the limiter is down) ──
  "admin:role:assign": [
    { limit: 5, ttl: 60 },
    { limit: 20, ttl: 3600 },
  ],
  "admin:governance:decide": [
    { limit: 10, ttl: 60 },
    { limit: 60, ttl: 3600 },
  ],
  "admin:dsar:export": [
    { limit: 10, ttl: 60 },
    { limit: 50, ttl: 3600 },
  ],

  // ── OTP ──────────────────────────────────────────────
  // The app always sends action "otp:send" (keyed by `${user.id}:${phone}`)
  // — mirror the dedicated OTP tier cadence below so it does not fall back
  // to the 30/minute default.
  "otp:send": [
    { limit: 1, ttl: 60 }, // 1 per 60 s
    { limit: 5, ttl: 3600 }, // 5 per hour
    { limit: 10, ttl: 86400 }, // 10 per day
  ],
  // Per account across every number it stages. Without an entry this fell
  // back to the 30/minute default, which allowed SMS pumping by rotating
  // target numbers.
  "otp:send:user": [
    { limit: 5, ttl: 3600 }, // 5 per hour
    { limit: 10, ttl: 86400 }, // 10 per day
  ],
  // Per address. Many members can share one mobile network address, so these
  // sit well above the account and phone limits and only stop floods; the
  // database's site-wide daily limit on codes caps the SMS cost.
  "otp:send:ip": [
    { limit: 100, ttl: 3600 }, // 100 per hour per address
    { limit: 150, ttl: 86400 }, // 150 per day: under a third of the site-wide 500
  ],
  "otp:verify": [
    { limit: 60, ttl: 60 }, // 60 per minute per address
    { limit: 600, ttl: 3600 }, // 600 per hour per address
  ],
  "otp:verify:user": [
    { limit: 10, ttl: 600 }, // 10 per 10 minutes per account
    { limit: 30, ttl: 86400 }, // 30 per day per account
  ],

  // ── Public reads (generous — browsing with filters/pagination) ──
  "businesses:read": [{ limit: 120, ttl: 60 }], // 120 per minute

  // ── Profile ──────────────────────────────────────────
  "profile:update": [{ limit: 10, ttl: 60 }],
  "profile:update:address": [{ limit: 100, ttl: 60 }],
  "profile:avatar": [
    { limit: 5, ttl: 60 },
    { limit: 30, ttl: 86400 },
  ],
  "profile:avatar:address": [
    { limit: 50, ttl: 60 },
    { limit: 300, ttl: 86400 },
  ],
  // The signed-in owner's own photo, shown in the top bar on every page.
  "profile:avatar:read": [{ limit: 120, ttl: 60 }],
  "profile:avatar:read:address": [{ limit: 1200, ttl: 60 }],

  // ── Verification ─────────────────────────────────────
  // Many members can share one mobile network address, so each action below is
  // kept strict per account and has an ":address" ceiling well above it that
  // only stops floods: room for about 50 people a minute behind one address.
  "verification:upload": [
    { limit: 10, ttl: 60 },
    // Every photo uses the monthly photo conversion allowance.
    { limit: 40, ttl: 86400 },
  ],
  "verification:upload:address": [{ limit: 120, ttl: 60 }],
  "verification:session-start": [
    { limit: 20, ttl: 600 }, // 20 per 10 minutes
    { limit: 60, ttl: 3600 }, // 60 per hour
  ],
  "verification:status": [{ limit: 30, ttl: 60 }], // polling-friendly
  "verification:status:address": [{ limit: 600, ttl: 60 }],
  // Continue on your phone: the database also allows 5 links an hour per account.
  "verification:handoff": [
    { limit: 10, ttl: 600 },
    { limit: 30, ttl: 3600 },
  ],
  "verification:handoff:address": [
    { limit: 200, ttl: 600 },
    { limit: 600, ttl: 3600 },
  ],
  "verification:handoff-open": [{ limit: 20, ttl: 600 }],
  "verification:handoff-open:address": [{ limit: 400, ttl: 600 }],
  // One token per camera start (ID photo, selfie, retakes).
  "verification:capture-token": [{ limit: 30, ttl: 600 }],
  "verification:capture-token:address": [{ limit: 1200, ttl: 600 }],
  // Automatic ID check: start (or resume) and "ask a person". The database
  // also allows 3 checks per member in 7 days and 60 a day site-wide.
  // Looking again at a check still unfinished after 10 minutes: once per
  // check every 2 minutes, however often the page asks.
  "verification:identity-check-look": [{ limit: 1, ttl: 120 }],
  "verification:identity-check": [
    { limit: 10, ttl: 600 },
    { limit: 30, ttl: 86400 },
  ],
  "verification:manual-location": [{ limit: 10, ttl: 60 }],
  "verification:manual-location:address": [{ limit: 120, ttl: 60 }],
  // "Detect province and city": a suggestion only, kept apart from manual saving.
  "verification:location-detect": [{ limit: 10, ttl: 60 }],
  "verification:location-detect:address": [{ limit: 120, ttl: 60 }],
  // Business verification (CIPC / Seen stickers). Submissions are keyed per
  // account + business: five a day is ample for honest retries.
  // The preview says whether a file looks like an original CIPC download; a
  // daily cap stops it being used to tune a forged file by trial and error.
  "business-verification:preview": [
    { limit: 10, ttl: 60 },
    { limit: 40, ttl: 3600 },
    { limit: 60, ttl: 86400 },
  ],
  "business-verification:preview:address": [
    { limit: 100, ttl: 60 },
    { limit: 400, ttl: 3600 },
    { limit: 600, ttl: 86400 },
  ],
  // One budget per sticker, so failed CIPC attempts never block booking a check.
  "business-verification:cipc": [{ limit: 5, ttl: 86400 }],
  "business-verification:cipc:address": [{ limit: 50, ttl: 86400 }],
  "business-verification:renew": [{ limit: 5, ttl: 86400 }],
  "business-verification:renew:address": [{ limit: 50, ttl: 86400 }],
  "business-verification:seen": [{ limit: 3, ttl: 86400 }],
  "business-verification:seen:address": [{ limit: 30, ttl: 86400 }],
  "business-verification:settings": [{ limit: 20, ttl: 3600 }],
  "business-verification:settings:address": [{ limit: 200, ttl: 3600 }],
  "business-verification:message": [
    { limit: 10, ttl: 600 },
    { limit: 40, ttl: 86400 },
  ],
  "business-verification:message:address": [
    { limit: 100, ttl: 600 },
    { limit: 400, ttl: 86400 },
  ],

  // ── Account ──────────────────────────────────────────
  "account:posting-terms": [
    { limit: 30, ttl: 60 },
    { limit: 1000, ttl: 86400 },
  ],
  "account:posting-terms:address": [
    { limit: 300, ttl: 60 },
    { limit: 10000, ttl: 86400 },
  ],
  // The dashboard's and copy form's social media sharing answer (the
  // database also caps dashboard yeses at 200 a day).
  "account:social-share": [
    { limit: 30, ttl: 60 },
    { limit: 500, ttl: 86400 },
  ],
  "account:social-share:address": [
    { limit: 300, ttl: 60 },
    { limit: 5000, ttl: 86400 },
  ],
  "account:delete": [
    { limit: 3, ttl: 60 }, // 3 per minute
    { limit: 5, ttl: 3600 }, // 5 per hour
  ],
  "account:delete:address": [
    { limit: 30, ttl: 60 },
    { limit: 50, ttl: 3600 },
  ],
  // Per network address, which many members share; the budgets for one member
  // and one new address are below.
  "account:email-change": [
    { limit: 30, ttl: 60 },
    { limit: 50, ttl: 3600 },
  ],
  // Foundation email changes (each sends two emails, no CAPTCHA): per
  // account, per account and new address, per new address and platform-wide.
  // Address keys are SHA-256 digests (src/lib/foundation/limiter-key.ts).
  "account:email-change:account": [
    // One request per 120 s: longer than Auth's own minimum interval between
    // emails to one account (hosted default 60 s) plus the request's own
    // duration, so Auth's interval never answers a request the website sends.
    // Raise this with that Auth setting.
    { limit: 1, ttl: 120 },
    { limit: 3, ttl: 3600 }, // 3 per hour per account
    { limit: 5, ttl: 86400 }, // 5 per day per account
  ],
  "account:email-change:recipient": [
    { limit: 3, ttl: 3600 }, // 3 per hour per account and new address
  ],
  "account:email-change:address": [
    { limit: 10, ttl: 86400 }, // 10 per day per new address, from all accounts
  ],
  "account:email-change:global": [
    { limit: 30, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],

  // ── Billing / webhooks ───────────────────────────────
  "billing:checkout": [{ limit: 10, ttl: 60 }],
  "billing:checkout:address": [{ limit: 100, ttl: 60 }],
  "billing:read": [{ limit: 60, ttl: 60 }],
  "reports:create": [
    { limit: 5, ttl: 60 },
    { limit: 20, ttl: 3600 },
  ],
  "reports:create:address": [
    { limit: 25, ttl: 60 },
    { limit: 100, ttl: 3600 },
  ],
  // Payment notices: a refused one waits for the provider to send it again.
  "webhook:ozow": [{ limit: 600, ttl: 60 }],
  "webhook:ozow-refunds": [{ limit: 600, ttl: 60 }],
  "webhook:didit": [{ limit: 100, ttl: 60 }],

  // ── Media ────────────────────────────────────────────
  // Sized for a 100-row Multi-listing package photo attach; DB storage
  // allowance still caps total bytes per account.
  "media:upload": [
    { limit: 120, ttl: 60 },
    { limit: 600, ttl: 3600 },
  ],
  "media:upload:address": [
    { limit: 1200, ttl: 60 },
    { limit: 6000, ttl: 3600 },
  ],
  // Photos, not requests (one request holds up to ten), per account: each one
  // is processed before it is stored. Room for a full 100-post package with ten
  // photos a post, and half as many again for retries and changes.
  "media:photo": [{ limit: 1500, ttl: 86400 }],

  // ── Contact ──────────────────────────────────────────
  // Tap-to-reveal of a poster's number: enough for real buyers, too slow to harvest.
  // Per address, which many buyers on one mobile network share; every tap also
  // needs a solved CAPTCHA.
  "contact:reveal": [
    { limit: 30, ttl: 60 },
    { limit: 200, ttl: 3600 },
    { limit: 1000, ttl: 86400 },
  ],
  // An organisation's administrator opening an applicant's number: no CAPTCHA,
  // so per account, with a wider ceiling for the shared address.
  "organisation:contact": [
    { limit: 10, ttl: 60 },
    { limit: 40, ttl: 3600 },
    { limit: 120, ttl: 86400 },
  ],
  "organisation:contact:address": [
    { limit: 30, ttl: 60 },
    { limit: 200, ttl: 3600 },
    { limit: 1000, ttl: 86400 },
  ],
  // Per signed-in sender. Signed-out senders share their address's ceiling; the
  // database also allows 10 an hour per buyer email.
  "contact:send": [
    { limit: 5, ttl: 60 },
    { limit: 15, ttl: 3600 },
  ],
  "contact:send:address": [
    { limit: 20, ttl: 60 },
    { limit: 100, ttl: 3600 },
  ],
  // The support form: per address, and per sender's email.
  "contact:general": [
    { limit: 10, ttl: 60 },
    { limit: 60, ttl: 3600 },
  ],
  "contact:general:email": [
    { limit: 5, ttl: 60 },
    { limit: 15, ttl: 3600 },
  ],
  // Post views and likes (src/app/api/engagement/*), keyed by IPv4 address or
  // IPv6 /48 network. A view request counts at most 3 posts, each once its
  // page has been on screen for 2 seconds; the database dedupes per browser.
  // At these limits one address can add at most 9,000 view marks a day.
  "engagement:view": [
    { limit: 30, ttl: 60 },
    { limit: 600, ttl: 3600 },
    { limit: 3000, ttl: 86400 },
  ],
  // Per address and post: counted views of one post from one address a day.
  "engagement:view:post": [{ limit: 500, ttl: 86400 }],
  // New signed browser identifiers (a new visitor, a cleared cookie), each
  // only after a Turnstile check (src/app/api/engagement/viewer/route.ts),
  // which is the main gate; spent only by a successful issue. Generous, for
  // carrier-grade NAT where many people share one address or /48.
  "engagement:viewer": [
    { limit: 300, ttl: 3600 },
    { limit: 3000, ttl: 86400 },
  ],
  // Performance page events (src/app/api/analytics/events): a beacon of at
  // most 50 card appearances, page opens, contact taps and shares every few
  // seconds while someone browses. The database keeps daily counts per post.
  "engagement:activity": [
    { limit: 30, ttl: 60 },
    { limit: 600, ttl: 3600 },
    { limit: 3000, ttl: 86400 },
  ],
  // Per address and post: requests with a post's page events (detail views,
  // contact taps, shares) a day; card appearances are not checked against it
  // (showroom appearances have their own action below). Far above what one
  // person reaches; room for a shared carrier address.
  "engagement:activity:post": [{ limit: 200, ttl: 86400 }],
  // Per address and post: requests with a post's showroom appearance a day
  // (they move its place in the fair showroom). The carousel sends each card
  // once per page load and the database counts each browser once a day, so
  // this only bounds a flood from one address; room for a shared carrier.
  "engagement:activity:showroom": [{ limit: 200, ttl: 86400 }],
  "engagement:like": [
    { limit: 30, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],
  // Per address and post: new likes of one post from one address a day.
  "engagement:like:post": [{ limit: 100, ttl: 86400 }],
  // Owner enquiry inbox and notifications. Realtime signals replace polling,
  // so reads stay modest per client.
  "inbox:read": [{ limit: 60, ttl: 60 }],
  "inbox:read:address": [{ limit: 600, ttl: 60 }],
  "inbox:update": [{ limit: 30, ttl: 60 }],
  "inbox:update:address": [{ limit: 300, ttl: 60 }],
  // Owner post actions (delete, resubmit, deactivate, mark sold, bulk): their
  // own bucket, so reading leads and notifications never blocks them.
  "posts:action": [{ limit: 30, ttl: 60 }],
  "posts:action:address": [{ limit: 300, ttl: 60 }],

  // ── Organisations ────────────────────────────────────
  "organisation:public": [{ limit: 120, ttl: 60 }],
  "organisation:read": [{ limit: 60, ttl: 60 }],
  "organisation:read:address": [{ limit: 600, ttl: 60 }],
  "organisation:apply": [
    { limit: 5, ttl: 60 },
    { limit: 20, ttl: 86400 },
  ],
  "organisation:apply:address": [
    { limit: 50, ttl: 60 },
    { limit: 200, ttl: 86400 },
  ],
  "organisation:manage": [{ limit: 30, ttl: 60 }],
  "organisation:manage:address": [{ limit: 300, ttl: 60 }],
  "organisation:invite": [
    { limit: 5, ttl: 60 },
    { limit: 20, ttl: 3600 },
  ],
  "organisation:invite:address": [
    { limit: 50, ttl: 60 },
    { limit: 200, ttl: 3600 },
  ],
  "partner:attribution": [{ limit: 10, ttl: 3600 }],
  "partner:code": [
    { limit: 5, ttl: 60 },
    { limit: 20, ttl: 86400 },
  ],
  "partner:code:address": [
    { limit: 50, ttl: 60 },
    { limit: 200, ttl: 86400 },
  ],
  "partner:agreement": [{ limit: 10, ttl: 3600 }],

  // ── Listings ─────────────────────────────────────────
  // NOTE: the app sends these with UNDERSCORES (src/lib/foundation/
  // restored-post-route.ts sends "listing_create" / "listing_update") — the
  // strings must match exactly.
  listing_create: [
    { limit: 10, ttl: 60 },
    { limit: 30, ttl: 3600 },
  ],
  "listing_create:address": [
    { limit: 100, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],
  listing_update: [
    { limit: 120, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],
  "listing_update:address": [
    { limit: 1200, ttl: 60 },
    { limit: 3000, ttl: 3600 },
  ],
  business_create: [
    { limit: 10, ttl: 60 },
    { limit: 30, ttl: 3600 },
  ],
  "business_create:address": [
    { limit: 100, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],
  post_templates: [{ limit: 60, ttl: 60 }],
  "post_templates:address": [{ limit: 600, ttl: 60 }],

  // ── Promotions creation ──────────────────────────────
  "promotion:create": [
    { limit: 10, ttl: 60 },
    { limit: 30, ttl: 3600 },
  ],
  "promotion:create:address": [
    { limit: 100, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],

  // ── Profile, drafts, DSAR & share previews ───────────
  "profile:read": [{ limit: 120, ttl: 60 }],
  "profile:read:address": [{ limit: 1200, ttl: 60 }],
  "drafts:sync": [{ limit: 60, ttl: 60 }],
  "drafts:sync:address": [{ limit: 600, ttl: 60 }],
  "dsar:submit": [
    { limit: 3, ttl: 3600 },
    { limit: 10, ttl: 86400 },
  ],
  "dsar:submit:address": [
    { limit: 30, ttl: 3600 },
    { limit: 100, ttl: 86400 },
  ],
  "share-preview:render": [{ limit: 120, ttl: 60 }],

  // ── Business verification ────────────────────────────
  "business-verification:read": [{ limit: 60, ttl: 60 }],
  "business-verification:read:address": [{ limit: 600, ttl: 60 }],
  // The verification hub: every business check of the owner in one read.
  "verification-summary:read": [{ limit: 30, ttl: 60 }],
  "verification-summary:read:address": [{ limit: 300, ttl: 60 }],
  "business-verification:withdraw": [
    { limit: 10, ttl: 60 },
    { limit: 30, ttl: 3600 },
  ],
  "business-verification:withdraw:address": [
    { limit: 100, ttl: 60 },
    { limit: 300, ttl: 3600 },
  ],
  "business-verification:decide": [{ limit: 30, ttl: 60 }],
  "business-verification:visit": [{ limit: 30, ttl: 60 }],
  "business-verification:visit-photo": [
    { limit: 20, ttl: 60 },
    { limit: 200, ttl: 3600 },
  ],
  "business-verification:admin-copy": [
    { limit: 20, ttl: 60 },
    { limit: 200, ttl: 3600 },
  ],
  "business-verification:representative": [{ limit: 30, ttl: 60 }],
  "business-verification:office": [{ limit: 30, ttl: 60 }],

  // ── Admin & governance ───────────────────────────────
  "admin:accounts:find": [{ limit: 60, ttl: 60 }],
  "admin:authority-requests": [{ limit: 30, ttl: 60 }],
  "admin:commercial": [{ limit: 30, ttl: 60 }],
  "admin:content:decide": [{ limit: 30, ttl: 60 }],
  "admin:dsar:intake": [{ limit: 20, ttl: 60 }],
  "admin:dsar:case": [{ limit: 30, ttl: 60 }],
  "admin:dsar:decide": [{ limit: 20, ttl: 60 }],
  "admin:dsar:complete": [{ limit: 20, ttl: 60 }],
  "admin:dsar:deletion": [{ limit: 10, ttl: 60 }],
  // Per-address limit of the staff export route; "admin:dsar:export" above
  // also limits each staff account.
  "admin:dsar:export:local": [{ limit: 10, ttl: 60 }],
  "admin:feature-flags:toggle": [{ limit: 20, ttl: 60 }],
  "admin:flagging:action": [{ limit: 30, ttl: 60 }],
  "admin:free-credits": [{ limit: 20, ttl: 60 }],
  "admin:governance:appeal": [{ limit: 20, ttl: 60 }],
  "admin:governance:lift": [{ limit: 20, ttl: 60 }],
  "admin:governance:phone-release": [{ limit: 10, ttl: 60 }],
  "admin:identity-check-settings": [{ limit: 20, ttl: 60 }],
  "admin:member-invitations": [{ limit: 20, ttl: 60 }],
  "admin:ozow-refunds": [{ limit: 20, ttl: 60 }],
  "admin:queue": [{ limit: 60, ttl: 60 }],
  "admin:role:review": [{ limit: 20, ttl: 60 }],
  // Marking a post as posted on, or removed from, one of our social media accounts.
  "admin:social-sharing": [{ limit: 60, ttl: 60 }],
  "admin:support:update": [{ limit: 30, ttl: 60 }],
  "admin:verification:decide": [{ limit: 30, ttl: 60 }],
};

interface CounterEntry {
  count: number;
  expiresAt: number;
}

const rateLimitCheckSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, "Rate limit key is required")
    .max(160, "Rate limit key is too long"),
  limit: z.number().int().min(1, "Rate limit limit must be at least 1").max(10_000),
  ttl: z.number().int().min(1, "Rate limit ttl must be at least 1").max(31_536_000),
});

const durableObjectPayloadSchema = z.object({
  checks: z.array(rateLimitCheckSchema).min(1, "At least one rate limit check is required").max(10),
  readOnly: z.boolean().optional(),
});

const externalWorkerPayloadSchema = z.object({
  key: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }, z.string().max(160, "key is too long").optional()),
  phone: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }, z.string().max(32, "phone is too long").optional()),
  deviceId: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }, z.string().max(160, "deviceId is too long").optional()),
  action: z.preprocess(
    (value) => {
      if (typeof value !== "string") return value;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    },
    z
      .string()
      .max(64, "action is too long")
      .regex(/^[a-z0-9:_-]+$/i, "action contains invalid characters")
      .optional()
  ),
  readOnly: z.boolean().optional(),
});

function validationError(message: string): Response {
  return Response.json({ error: message }, { status: 400 });
}

/** Build standard rate-limit response headers (RFC 6585 + draft-ietf-httpapi-ratelimit-headers). */
function rateLimitHeaders(
  limit: number,
  remaining: number,
  resetEpochSec: number,
  retryAfterSec?: number
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(limit),
    "X-RateLimit-Remaining": String(Math.max(0, remaining)),
    "X-RateLimit-Reset": String(resetEpochSec),
  };
  if (retryAfterSec !== undefined) {
    headers["Retry-After"] = String(Math.max(1, retryAfterSec));
  }
  return headers;
}

/**
 * Normalize a South African phone number to E.164 format (+27...).
 * Prevents bypass by submitting the same number in different formats.
 */
function normalizePhone(phone: string): string {
  const digits = phone.replace(/[^0-9+]/g, "");
  if (digits.startsWith("+27")) return digits;
  if (digits.startsWith("27") && digits.length >= 11) return `+${digits}`;
  if (digits.startsWith("0") && digits.length >= 10) return `+27${digits.slice(1)}`;
  return digits; // fallback: use as-is
}

/**
 * Constant-time shared-secret comparison. workerd has no node:crypto
 * `timingSafeEqual`, so use a length-normalized XOR loop instead.
 */

/** Parse a KV counter, treating missing or corrupted (NaN) values as 0. */
function parseKvCounter(value: string | null): number {
  const parsed = parseInt(value ?? "0", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

// ── Durable Object: Atomic Rate Limiter ─────────────────────────────────────
// Each phone number gets its own DO instance, ensuring all counter reads
// and writes are serialized — no TOCTOU race conditions.

export class RateLimiterDO {
  private state: DurableObjectState;
  private alarmAt = 0;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405 });
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return validationError("Invalid JSON body");
    }

    const parsedPayload = durableObjectPayloadSchema.safeParse(payload);
    if (!parsedPayload.success) {
      return validationError(parsedPayload.error.issues[0]?.message ?? "Invalid rate limit checks");
    }

    const { checks, readOnly } = parsedPayload.data;
    const now = Date.now();

    // Track the tightest remaining quota across all checks for response headers
    let tightestLimit = 0;
    let tightestRemaining = Infinity;
    let tightestResetEpoch = 0;

    // All reads and writes happen within a single DO — fully serialized.
    // Batch-read every tier key in a single storage.get(keys) call.
    const storedMap = await this.state.storage.get<CounterEntry>(checks.map((c) => c.key));
    const entries: Array<CounterEntry | undefined> = [];
    for (const check of checks) {
      const entry = storedMap.get(check.key);
      entries.push(entry);
      const current = entry && entry.expiresAt > now ? entry.count : 0;
      const resetEpoch = Math.ceil((entry?.expiresAt ?? now + check.ttl * 1000) / 1000);

      if (current >= check.limit) {
        const retryAfter = entry ? Math.ceil((entry.expiresAt - now) / 1000) : check.ttl;
        return Response.json(
          { error: "rate_limited", retryAfter },
          { status: 429, headers: rateLimitHeaders(check.limit, 0, resetEpoch, retryAfter) }
        );
      }

      const remaining = check.limit - current;
      if (remaining < tightestRemaining) {
        tightestRemaining = remaining;
        tightestLimit = check.limit;
        tightestResetEpoch = resetEpoch;
      }
    }

    // readOnly: check the limits without counting this request
    if (readOnly) {
      return Response.json(
        { ok: true },
        { headers: rateLimitHeaders(tightestLimit, tightestRemaining, tightestResetEpoch) }
      );
    }

    // Atomically increment all counters in one batched storage.put(entries) call.
    const now2 = Date.now();
    const updates: Record<string, CounterEntry> = {};
    let maxExpiresAt = 0;
    for (let i = 0; i < checks.length; i++) {
      const check = checks[i]!;
      const entry = entries[i];
      const current = entry && entry.expiresAt > now2 ? entry.count : 0;
      const expiresAt = entry && entry.expiresAt > now2 ? entry.expiresAt : now2 + check.ttl * 1000;
      if (expiresAt > maxExpiresAt) maxExpiresAt = expiresAt;

      updates[check.key] = {
        count: current + 1,
        expiresAt,
      };
    }
    await this.state.storage.put(updates);

    // Schedule alarm to clean up expired entries (self-gc), memoized so hot DOs
    // only write the alarm once per hour/day instead of on every increment.
    if (this.alarmAt < maxExpiresAt || this.alarmAt <= now2 + 3_600_000) {
      const nextAlarm = Math.max(now2 + 86_400_000, maxExpiresAt + 3_600_000);
      await this.state.storage.setAlarm(nextAlarm);
      this.alarmAt = nextAlarm;
    }

    // After increment, remaining = tightestRemaining - 1
    return Response.json(
      { ok: true },
      { headers: rateLimitHeaders(tightestLimit, tightestRemaining - 1, tightestResetEpoch) }
    );
  }

  /** Periodic cleanup of expired counters. */
  async alarm(): Promise<void> {
    this.alarmAt = 0;
    await this.state.storage.deleteAll();
  }
}

// ── Worker entry point ──────────────────────────────────────────────────────

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Health check endpoint
    if (request.method === "GET") {
      return new Response(
        JSON.stringify({
          worker: "verifymzansi-rate-limiter",
          status: "healthy",
          backend: env.RATE_LIMITER_DO ? "durable-object" : "kv-fallback",
        }),
        { headers: { "Content-Type": "application/json" } }
      );
    }

    // Only accept POST
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Authenticate caller via shared secret (constant-time comparison)
    const authHeader = request.headers.get("Authorization");
    const expectedAuthHeader = env.WORKER_API_KEY ? `Bearer ${env.WORKER_API_KEY}` : "";
    const now = Date.now();
    const overlapExpiry = Date.parse(env.WORKER_API_KEY_NEXT_EXPIRES_AT ?? "");
    const overlapAllowed =
      !!expectedAuthHeader &&
      (env.WORKER_API_KEY_NEXT?.length ?? 0) >= 32 &&
      overlapExpiry > now &&
      overlapExpiry <= now + 2 * 60 * 60 * 1000;
    const currentMatches = timingSafeEqual(authHeader ?? "", expectedAuthHeader);
    const overlapMatches = timingSafeEqual(
      authHeader ?? "",
      overlapAllowed ? `Bearer ${env.WORKER_API_KEY_NEXT}` : ""
    );
    if (!expectedAuthHeader || !(currentMatches || (overlapAllowed && overlapMatches))) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return Response.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsedPayload = externalWorkerPayloadSchema.safeParse(payload);
    if (!parsedPayload.success) {
      return validationError(parsedPayload.error.issues[0]?.message ?? "Invalid request body");
    }

    const { key: rawKey, phone: legacyPhone, deviceId, action, readOnly } = parsedPayload.data;
    const rawPhone = rawKey || legacyPhone;

    // Generic action-based rate limiting
    if (action) {
      // Use configured limits, or a safe default for unknown actions
      // (prevents unknown actions from falling through to OTP limits)
      const limits = ACTION_LIMITS[action] ?? [{ limit: 30, ttl: 60 }];
      const rateKey = rawPhone || "";
      if (!rateKey) {
        return Response.json({ error: "key is required" }, { status: 400 });
      }

      if (env.RATE_LIMITER_DO) {
        try {
          const doId = env.RATE_LIMITER_DO.idFromName(`${action}:${rateKey}`);
          const stub = env.RATE_LIMITER_DO.get(doId);
          const checks: RateCheck[] = limits.map((c) => ({
            key: buildTieredCounterKey(`${action}:${rateKey}`, c.ttl),
            limit: c.limit,
            ttl: c.ttl,
          }));
          return await stub.fetch(
            new Request("https://do.internal/check", {
              method: "POST",
              body: JSON.stringify({ checks, readOnly: !!readOnly }),
            })
          );
        } catch {
          // Fall through to KV fallback
        }
      }

      // KV fallback for generic actions. Snapshot and check every tier
      // FIRST, then increment only when all pass — otherwise a request
      // rejected by a later tier still consumes quota on the earlier tiers.
      let kvTightestLimit = 0;
      let kvTightestRemaining = Infinity;
      let kvTightestReset = 0;
      const kvNow = Date.now();
      const actionKvSnapshots: { key: string; ttl: number; current: number }[] = [];
      for (const c of limits) {
        const k = buildTieredCounterKey(`${action}:${rateKey}`, c.ttl);
        const current = parseKvCounter(await env.OTP_RATE_LIMITS.get(k));
        const resetEpoch = Math.ceil((kvNow + c.ttl * 1000) / 1000);
        if (current >= c.limit) {
          return Response.json(
            { error: "rate_limited", retryAfter: c.ttl },
            { status: 429, headers: rateLimitHeaders(c.limit, 0, resetEpoch, c.ttl) }
          );
        }
        const remaining = c.limit - current - (readOnly ? 0 : 1);
        if (remaining < kvTightestRemaining) {
          kvTightestRemaining = remaining;
          kvTightestLimit = c.limit;
          kvTightestReset = resetEpoch;
        }
        actionKvSnapshots.push({ key: k, ttl: c.ttl, current });
      }
      if (!readOnly) {
        for (const snapshot of actionKvSnapshots) {
          await env.OTP_RATE_LIMITS.put(snapshot.key, String(snapshot.current + 1), {
            expirationTtl: snapshot.ttl,
          });
        }
      }
      return Response.json(
        { ok: true },
        { headers: rateLimitHeaders(kvTightestLimit, kvTightestRemaining, kvTightestReset) }
      );
    }

    // ── OTP-specific rate limiting (default flow) ───────────────────────
    if (!rawPhone) {
      return Response.json({ error: "key is required" }, { status: 400 });
    }

    // Normalize phone to E.164 format to prevent bypass via alternate formats
    const phone = normalizePhone(rawPhone);

    // Define tiered rate limits
    const checks: RateCheck[] = [
      { key: `otp:send:${phone}`, limit: 1, ttl: 60 }, // 1 per 60 s
      { key: `otp:hour:${phone}`, limit: 5, ttl: 3600 }, // 5 per hour
      { key: `otp:day:${phone}`, limit: 10, ttl: 86400 }, // 10 per day
    ];

    if (deviceId) {
      checks.push({ key: `otp:device:${deviceId}`, limit: 20, ttl: 86400 });
    }

    // Use Durable Object for atomic rate limiting (no TOCTOU race)
    if (env.RATE_LIMITER_DO) {
      try {
        const doId = env.RATE_LIMITER_DO.idFromName(phone);
        const stub = env.RATE_LIMITER_DO.get(doId);
        return await stub.fetch(
          new Request("https://do.internal/check", {
            method: "POST",
            body: JSON.stringify({ checks }),
          })
        );
      } catch {
        // Fall through to KV fallback if DO fails
      }
    }

    // KV fallback — kept for backward compatibility during migration.
    // Read-check-increment in a single pass to minimise the TOCTOU window.
    // (True atomicity requires the Durable Object path above.)
    let otpTightestLimit = 0;
    let otpTightestRemaining = Infinity;
    let otpTightestReset = 0;
    const otpNow = Date.now();
    const kvSnapshots: { check: RateCheck; current: number }[] = [];
    for (const check of checks) {
      const current = parseKvCounter(await env.OTP_RATE_LIMITS.get(check.key));
      const resetEpoch = Math.ceil((otpNow + check.ttl * 1000) / 1000);
      if (current >= check.limit) {
        return Response.json(
          { error: "rate_limited", retryAfter: check.ttl },
          { status: 429, headers: rateLimitHeaders(check.limit, 0, resetEpoch, check.ttl) }
        );
      }
      const remaining = check.limit - current - 1;
      if (remaining < otpTightestRemaining) {
        otpTightestRemaining = remaining;
        otpTightestLimit = check.limit;
        otpTightestReset = resetEpoch;
      }
      kvSnapshots.push({ check, current });
    }

    // Increment immediately after all checks pass — no second read pass.
    for (const { check, current } of kvSnapshots) {
      await env.OTP_RATE_LIMITS.put(check.key, String(current + 1), {
        expirationTtl: check.ttl,
      });
    }

    return Response.json(
      { ok: true },
      { headers: rateLimitHeaders(otpTightestLimit, otpTightestRemaining, otpTightestReset) }
    );
  },
};

export default worker;
