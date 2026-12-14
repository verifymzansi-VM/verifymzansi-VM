/**
 * Generic rate-limit check against the Cloudflare rate-limiter worker.
 *
 * When the worker is down or slow: reads go ahead (`open`), writes use a local
 * fallback (`local`) or are refused (`block`), and one alert goes out.
 */

import { createLogger } from "@/lib/utils/logger";
import { recordSecurityEvent } from "@/lib/security/security-events";
import { scheduleBackgroundTask } from "@/lib/utils/background-task";

const logger = createLogger("rate-limit");

/** The longest a read waits for the shared limiter before going ahead. The
 * limiter's Durable Object can sit far from the Smart-Placed app Worker, and
 * a few calls a day took longer than the earlier 500 ms. */
const READ_TIMEOUT_MS = 1_000;
/** At most one limiter-down alert per isolate in this time (Sentry groups
 * them into one issue; the deep health check also turns 503 for the uptime
 * monitor, which emails once per outage). */
const LIMITER_ALERT_INTERVAL_MS = 15 * 60_000;
let lastLimiterAlertAt = Number.NEGATIVE_INFINITY;

function alertLimiterUnavailable(action: string, reason: string): void {
  const now = Date.now();
  if (now - lastLimiterAlertAt < LIMITER_ALERT_INTERVAL_MS) return;
  lastLimiterAlertAt = now;
  logger.error("ALERT shared rate limiter unavailable", { action, reason });
  scheduleBackgroundTask(
    import("@sentry/nextjs").then((Sentry) =>
      Sentry.captureMessage("Shared rate limiter unavailable", {
        level: "error",
        tags: { limiter_action: action, limiter_reason: reason },
      })
    ),
    "rate limiter alert"
  );
}

type RateLimiterBinding = { fetch(input: string, init?: RequestInit): Promise<Response> };

function isRateLimiterBinding(value: unknown): value is RateLimiterBinding {
  return !!value && typeof (value as { fetch?: unknown }).fetch === "function";
}

function inCloudflareWorker(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

/**
 * Returns the internal RATE_LIMITER Service Binding when running inside
 * Cloudflare Workers (eliminating public DNS/TLS hops to workers.dev), or null
 * outside Workers so local dev, tests, and E2E use OTP_RATE_LIMITER_URL.
 */
export async function getRateLimiterBinding(): Promise<RateLimiterBinding | null> {
  if (!inCloudflareWorker()) return null;
  const cfContext = (globalThis as Record<PropertyKey, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env?: Record<string, unknown> } | undefined;
  if (cfContext?.env && isRateLimiterBinding(cfContext.env.RATE_LIMITER)) {
    return cfContext.env.RATE_LIMITER;
  }
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const env = (await getCloudflareContext({ async: true })).env as Record<string, unknown>;
    return isRateLimiterBinding(env.RATE_LIMITER) ? env.RATE_LIMITER : null;
  } catch {
    return null;
  }
}

// ── In-memory fallback rate limiter ─────────────────────────
// Used when the Cloudflare rate-limiter worker is unreachable.
// Provides degraded but functional protection against abuse.
interface LocalBucket {
  count: number;
  expiresAt: number;
}
const LOCAL_BUCKETS = new Map<string, LocalBucket>();
const LOCAL_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 60_000;
const LOCAL_MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 20;
const LOCAL_MAX_BUCKETS = 5000; // cap memory usage

/** Periodically purge expired buckets to prevent memory bloat. */
let _lastCleanup = Date.now();
const CLEANUP_INTERVAL_MS = 120_000; // 2 minutes

function cleanupExpiredBuckets(): void {
  const now = Date.now();
  if (now - _lastCleanup < CLEANUP_INTERVAL_MS) return;
  _lastCleanup = now;

  // Collect keys first to avoid mutating Map during iteration
  const expiredKeys: string[] = [];
  for (const [key, bucket] of LOCAL_BUCKETS) {
    if (bucket.expiresAt <= now) {
      expiredKeys.push(key);
    }
  }
  for (const key of expiredKeys) {
    LOCAL_BUCKETS.delete(key);
  }
}

/**
 * In-memory rate limiter for use when the external worker is unavailable
 * or for endpoints that don't need external rate limiting (e.g. admin routes).
 */
export function checkLocalRateLimit(
  key: string,
  action: string,
  maxRequests: number = LOCAL_MAX_REQUESTS,
  windowMs: number = LOCAL_WINDOW_MS
): { limited: boolean; retryAfter?: number } {
  cleanupExpiredBuckets();

  const bucketKey = `${action}:${key}`;
  const now = Date.now();
  const existing = LOCAL_BUCKETS.get(bucketKey);

  if (existing && existing.expiresAt > now) {
    existing.count++;
    // LRU: move to end of Map insertion order by re-inserting
    LOCAL_BUCKETS.delete(bucketKey);
    LOCAL_BUCKETS.set(bucketKey, existing);
    if (existing.count > maxRequests) {
      const retryAfter = Math.max(1, Math.ceil((existing.expiresAt - now) / 1000));
      return { limited: true, retryAfter };
    }
    return { limited: false };
  }

  // Evict least-recently-used entries if at capacity
  if (LOCAL_BUCKETS.size >= LOCAL_MAX_BUCKETS) {
    const firstKey = LOCAL_BUCKETS.keys().next().value;
    if (firstKey !== undefined) LOCAL_BUCKETS.delete(firstKey);
  }

  LOCAL_BUCKETS.set(bucketKey, { count: 1, expiresAt: now + windowMs });
  return { limited: false };
}

interface RateLimitOptions {
  /** Unique key identifying the client (IP, phone, user ID, etc.) */
  key: string;
  /** Action being rate-limited (e.g. "auth:login", "otp:send") */
  action: string;
  /** Optional device/session identifier */
  deviceId?: string;
  /**
   * How to behave when the shared rate-limiter worker is unavailable.
   * `local` preserves availability with a per-instance fallback.
   * `block` fails closed for sensitive flows that should not continue without shared abuse controls.
   * `open` is for reads: the request goes ahead, and waits at most READ_TIMEOUT_MS for the limiter.
   */
  degradedMode?: "local" | "block" | "open";
  /** When true, check the counter without incrementing (read-only). */
  readOnly?: boolean;
  /**
   * When true, a limited answer records no security event: for throttles the
   * site's own pages hit in normal use (an expected wait, not abuse).
   */
  quiet?: boolean;
}

interface RateLimitResult {
  limited: boolean;
  retryAfter?: number;
  degraded?: boolean;
}

export interface ClientRateLimitIdentity {
  key: string;
  source: "cf-connecting-ip" | "x-forwarded-for" | "x-real-ip" | "fingerprint" | "unknown";
  ip?: string;
}

/** The answer while the shared limiter is unavailable, by degraded mode. */
function degradedResult(opts: RateLimitOptions): RateLimitResult {
  if (opts.degradedMode === "block") return { limited: true, retryAfter: 60, degraded: true };
  if (opts.degradedMode === "open") return { limited: false, degraded: true };
  return { ...checkLocalRateLimit(opts.key, opts.action), degraded: true };
}

function readHeaderValue(request: Request, headerName: string): string | null {
  const value = request.headers.get(headerName);
  if (!value) {
    return null;
  }

  const normalizedValue =
    headerName === "x-forwarded-for" ? value.split(",")[0]?.trim() : value.trim();

  return normalizedValue && normalizedValue.length > 0 ? normalizedValue : null;
}

function hashFingerprint(value: string): string {
  let hash = 2166136261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}

function buildClientFingerprint(request: Request): string | null {
  const fingerprintParts = [
    readHeaderValue(request, "user-agent"),
    readHeaderValue(request, "accept-language"),
    readHeaderValue(request, "sec-ch-ua"),
    readHeaderValue(request, "sec-ch-ua-platform"),
    readHeaderValue(request, "host"),
  ].filter((value): value is string => Boolean(value));

  if (fingerprintParts.length === 0) {
    return null;
  }

  return `fp:${hashFingerprint(fingerprintParts.join("|"))}`;
}

export function getClientRateLimitIdentity(request: Request): ClientRateLimitIdentity {
  const cfConnectingIp = readHeaderValue(request, "cf-connecting-ip");
  if (cfConnectingIp) {
    return { key: cfConnectingIp, source: "cf-connecting-ip", ip: cfConnectingIp };
  }

  const forwardedIp = readHeaderValue(request, "x-forwarded-for");
  if (forwardedIp) {
    return { key: forwardedIp, source: "x-forwarded-for", ip: forwardedIp };
  }

  const realIp = readHeaderValue(request, "x-real-ip");
  if (realIp) {
    return { key: realIp, source: "x-real-ip", ip: realIp };
  }

  const fingerprint = buildClientFingerprint(request);
  if (fingerprint) {
    return { key: fingerprint, source: "fingerprint" };
  }

  if (typeof console !== "undefined") {
    console.warn(
      "[RateLimit] No client identity available — falling back to shared 'unknown' bucket"
    );
  }
  return { key: "unknown", source: "unknown" };
}

export function getClientRateLimitKey(request: Request): string {
  return getClientRateLimitIdentity(request).key;
}

/** A shared address's ceiling on a public read: this many visitors' allowances. */
export const SHARED_ADDRESS_READ_FACTOR = 10;

/**
 * Per-minute limit of a public read (pages, cards, images), fair to visitors
 * who share one address: mobile networks put many phones behind one IP. Each
 * browser on the address (address plus browser fingerprint) gets `perVisitor`;
 * the address as a whole gets SHARED_ADDRESS_READ_FACTOR times that, so new
 * browser headers cannot lift a scraper past that ceiling. Per server copy,
 * like checkLocalRateLimit. Reads only: writes keep their per-address limits.
 * An address already at its ceiling is refused before any per-browser bucket
 * is made, so new browser ids from it add no buckets.
 */
export function checkPublicReadLimit(
  request: Request,
  action: string,
  perVisitor: number
): { limited: boolean; retryAfter?: number } {
  const address = getClientRateLimitKey(request);
  const ceiling = perVisitor * SHARED_ADDRESS_READ_FACTOR;
  const shared = LOCAL_BUCKETS.get(`${action}:address:${address}`);
  if (shared && shared.expiresAt > Date.now() && shared.count >= ceiling)
    return checkLocalRateLimit(address, `${action}:address`, ceiling);
  const browser = buildClientFingerprint(request) ?? "fp:none";
  const visitor = checkLocalRateLimit(`${address}|${browser}`, action, perVisitor);
  if (visitor.limited) return visitor;
  return checkLocalRateLimit(address, `${action}:address`, ceiling);
}

/**
 * Check the external rate-limiter worker.
 *
 * Returns `{ limited: true, retryAfter }` if the request should be blocked,
 * or `{ limited: false }` if the request should proceed.
 *
 * Uses the configured degraded mode when the worker is unavailable or errors.
 * A shared-limiter refusal is recorded as a security event (key fingerprinted).
 */
export async function checkRateLimit(opts: RateLimitOptions): Promise<RateLimitResult> {
  const result = await checkSharedRateLimit(opts);
  if (result.limited && !result.degraded && !opts.quiet)
    recordSecurityEvent({
      event: "request.rate_limited",
      rateLimitKey: opts.key,
      reason: opts.action,
    });
  return result;
}

async function checkSharedRateLimit(opts: RateLimitOptions): Promise<RateLimitResult> {
  const binding = await getRateLimiterBinding();
  const url = process.env.OTP_RATE_LIMITER_URL;
  if (!binding && !url) {
    if (opts.degradedMode === "block") {
      // In e2e test mode, fall back to local rate limiter instead of blocking
      // every request — the external worker is intentionally absent.
      if (
        process.env.VERIFYMZANSI_RUNTIME_MODE === "e2e" &&
        process.env.ENVIRONMENT !== "production"
      ) {
        return { ...checkLocalRateLimit(opts.key, opts.action), degraded: true };
      }
      logger.error("Shared rate limiter is not configured for a fail-closed action", {
        action: opts.action,
      });
    }

    // No external rate-limiter configured: in-memory limiter for `local`,
    // refusal for `block`, nothing for reads.
    return degradedResult(opts);
  }

  const configuredTimeout = Number(process.env.OTP_RATE_LIMITER_TIMEOUT_MS) || 2500;
  const timeout =
    opts.degradedMode === "open" ? Math.min(configuredTimeout, READ_TIMEOUT_MS) : configuredTimeout;
  const apiKey = process.env.RATE_LIMITER_API_KEY;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (apiKey) {
        headers["Authorization"] = `Bearer ${apiKey}`;
      }

      const init: RequestInit = {
        method: "POST",
        headers,
        body: JSON.stringify({
          key: opts.key,
          action: opts.action,
          deviceId: opts.deviceId,
          readOnly: opts.readOnly,
        }),
        signal: controller.signal,
      };
      const res = binding
        ? await binding.fetch("https://rate-limiter.internal/", init)
        : await fetch(url!, init);

      if (res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as {
          retryAfter?: number;
        };
        // Keys can be raw email addresses, phone numbers or IPs.
        logger.warn("Rate limited", { action: opts.action });
        return { limited: true, retryAfter: data.retryAfter ?? 60 };
      }

      // Non-429 error responses (5xx, 4xx) should not silently pass — use
      // the same degraded-mode fallback as network errors so protection
      // is never accidentally bypassed.
      if (!res.ok) {
        void res.body?.cancel();
        logger.error("Rate limiter worker returned error status", {
          action: opts.action,
          status: res.status,
        });
        alertLimiterUnavailable(opts.action, `http_${res.status}`);
        return degradedResult(opts);
      }

      void res.body?.cancel();
      return { limited: false };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    // Unreachable or slower than the timeout (the abort lands here).
    logger.error("Rate limiter worker unreachable", {
      action: opts.action,
      degradedMode: opts.degradedMode ?? "local",
      error: err instanceof Error ? err.message : "unknown",
    });
    alertLimiterUnavailable(
      opts.action,
      err instanceof Error && err.name === "AbortError" ? "timeout" : "unreachable"
    );
    return degradedResult(opts);
  }
}

/**
 * Rate limit for sensitive staff actions (role changes, bans and suspensions,
 * KYC overrides, DSAR exports).
 *
 * Applies the route's own per-instance limit first, then the shared limiter
 * with `degradedMode: "block"`: if the shared limiter is unavailable the
 * action is refused rather than continuing with per-instance counters only.
 */
export async function checkSensitiveActionRateLimit(
  userId: string,
  action: string,
  localMaxRequests?: number
): Promise<RateLimitResult> {
  const local = checkLocalRateLimit(userId, action, localMaxRequests);
  if (local.limited) return local;
  return checkRateLimit({ key: userId, action, degradedMode: "block" });
}

/**
 * Extract client IP from request headers.
 * Prefers cf-connecting-ip, falls back to x-forwarded-for, then x-real-ip.
 */
export function getClientIp(request: Request): string {
  return getClientRateLimitIdentity(request).ip ?? "unknown";
}
