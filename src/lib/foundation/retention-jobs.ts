import "server-only";
import { z } from "zod";
import { createFoundationServiceApi, type FoundationServiceApi } from "./service-api";
import { deleteFromR2, deleteManyFromR2, R2_DELETE_BATCH_LIMIT } from "../services/storage";
import { privateBucket, publicBucket } from "../services/bucket-names";
import { VARIANT_WIDTHS, variantKeyFor } from "../media/variant-keys";
import { videoCopyKeys } from "../media/video-copies";
import { deleteDiditSession, diditConfig } from "./didit-client";
import { createLogger } from "../utils/logger";

const log = createLogger("RetentionJobs");

/**
 * Limits for one run: one cron-triggered request to the app Worker
 * (wrangler.retention-cleanup.toml, every 5 minutes).
 *
 * - subrequests: every database call and every R2 S3-API call is one Worker
 *   subrequest; cleanup storage calls make no SDK retries, so the count is
 *   exact. This deployment runs with Workers Paid limits (1,000 per
 *   invocation; Free allows 50). 40 is deliberately conservative and fits
 *   either plan, leaving room for error reporting and the framework.
 * - mediaClaimPerRound: 100 objects x 4 keys = 400 keys, so one round needs
 *   one R2 batch request (limit 1,000 keys). With 40 subrequests a run
 *   reaches 27 to 35 objects; the cap matters only if the budget is raised.
 * - runMs: no new round starts after 20 s.
 * - deadlineMs: every database and storage call shares one 40 s deadline, so
 *   the run answers before the cron Worker gives up on it at 45 s.
 * - leaseMarginMs: claims hold a 5-minute lease. A row with less than a
 *   minute left is not touched; it is claimed again after the lease ends.
 * - slowClaimMs: a slower media claim is reported and ends the run's claims.
 */
type CleanupLimits = Record<
  | "subrequests"
  | "evidenceClaim"
  | "identityCheckClaim"
  | "mediaClaimPerRound"
  | "rounds"
  | "runMs"
  | "deadlineMs"
  | "leaseMarginMs"
  | "slowClaimMs",
  number
>;
export const CLEANUP_LIMITS: Readonly<CleanupLimits> = Object.freeze({
  subrequests: 40,
  evidenceClaim: 4,
  identityCheckClaim: 4,
  mediaClaimPerRound: 100,
  rounds: 8,
  runMs: 20_000,
  deadlineMs: 40_000,
  leaseMarginMs: 60_000,
  slowClaimMs: 2_000,
});

/** The original, its display variants and its video's light copy
 * (src/lib/media/video-copies.ts): deleted together, acknowledged once. The
 * edge purge covers them by prefix (the light copy also by name). */
const MEDIA_KEYS_PER_OBJECT = 1 + VARIANT_WIDTHS.length + 1;
/** Plus the private bucket's copies: a held video (an upload kept private
 * until the video copies job converted it, src/lib/foundation/media-upload.ts)
 * and a withheld video with its light copy (moved there while its post was
 * taken down, src/lib/foundation/video-copy-jobs.ts moveWithheldVideos); a
 * missing one is harmless. */
const privateKeys = (row: { object_key: string }) => [
  row.object_key,
  ...videoCopyKeys(row.object_key),
];
const PRIVATE_KEYS_PER_OBJECT = 2;
const MEDIA_DELETES_PER_OBJECT = MEDIA_KEYS_PER_OBJECT + PRIVATE_KEYS_PER_OBJECT;

function checkedLimits(override: Partial<CleanupLimits>): CleanupLimits {
  const limits = { ...CLEANUP_LIMITS, ...override };
  if (
    !Object.values(limits).every((value) => Number.isSafeInteger(value) && value > 0) ||
    limits.mediaClaimPerRound * MEDIA_KEYS_PER_OBJECT > R2_DELETE_BATCH_LIMIT ||
    limits.evidenceClaim > 100 ||
    limits.identityCheckClaim > 100 ||
    limits.mediaClaimPerRound > 500 ||
    limits.runMs >= limits.deadlineMs
  )
    throw new Error("Invalid storage cleanup limits");
  return limits;
}

const shared = {
  object_key: z.string(),
  claim_token: z.uuid(),
  lease_until: z.iso.datetime({ offset: true }),
};
const mediaRow = z.strictObject({
  ...shared,
  object_id: z.uuid(),
  object_key: z.string().regex(/^media\/[a-f0-9-]{36}$/),
});
const evidenceRow = z.strictObject({
  ...shared,
  artifact_id: z.uuid(),
  object_key: z.string().regex(/^evidence\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/),
});
type MediaRow = z.infer<typeof mediaRow>;
const identityCheckRow = z.strictObject({ check_id: z.uuid(), session_id: z.uuid() });

/** Deletes one automatic ID check session at the partner (one subrequest). */
export type IdentityCheckSessions = {
  delete(sessionId: string, signal: AbortSignal): Promise<void>;
};
function partnerSessions(): IdentityCheckSessions | null {
  const config = diditConfig();
  return config
    ? { delete: (sessionId, signal) => deleteDiditSession(config, sessionId, signal) }
    : null;
}

/**
 * Storage calls the cleanup makes; each is exactly one Worker subrequest and
 * honours the run's deadline. An error with `retryLater: true` means storage
 * is busy or did not answer: send nothing more this run.
 */
export type CleanupStorage = {
  deleteOne(bucket: string, key: string, signal: AbortSignal): Promise<void>;
  /** Returns the keys storage did not confirm as deleted. */
  deleteMany(bucket: string, keys: string[], signal: AbortSignal): Promise<string[]>;
};
const r2Storage: CleanupStorage = {
  deleteOne: (bucket, key, signal) =>
    deleteFromR2(bucket, key, { attempts: "single-attempt", signal }),
  deleteMany: (bucket, keys, signal) => deleteManyFromR2(bucket, keys, { signal }),
};

/**
 * Purges removed media from Cloudflare's edge cache: one request per round,
 * by prefix, so every cached copy of an object goes (copies made for requests
 * with other headers, and the photo display copies beside it).
 */
export type EdgePurge = {
  purge(objectKeys: string[], signal: AbortSignal): Promise<void>;
};
const MEDIA_HOSTS = new Set(["media.verifymzansi.com", "media-staging.verifymzansi.com"]);
/** Cloudflare accepts at most 100 prefixes in one purge request. */
const PURGE_PREFIX_LIMIT = 100;
/** Prefixes purged per object: its key, and its video copies by name. */
const purgedKeys = (row: { object_key: string }) => [
  row.object_key,
  ...videoCopyKeys(row.object_key),
];
/** Objects one purge request covers (each takes its key and its light copy's). */
const PURGE_OBJECT_LIMIT = Math.floor(PURGE_PREFIX_LIMIT / 2);
/**
 * Purge requests one round may send (each is one subrequest, reserved before
 * the claim). After that many failures, or one setup error, the round's
 * deletions are acknowledged anyway: the stored objects are gone and a
 * cached copy expires with its cache lifetime, while unacknowledged rows
 * would be claimed again first on every run and stop all media cleanup.
 */
const PURGE_ATTEMPTS = 3;
/** Waits before the second and third purge requests. */
const PURGE_RETRY_DELAYS_MS = [1_000, 3_000];
/** One purge request (a hanging request ends here). */
const PURGE_ATTEMPT_TIMEOUT_MS = 5_000;
/** Time kept after the last purge request for the round's acknowledgements. */
const PURGE_ACK_MARGIN_MS = 5_000;

/** A refused purge request; `status` is null when no reply came. */
class EdgePurgeError extends Error {
  override name = "EdgePurgeError";
  constructor(readonly status: number | null) {
    super(`Edge cache purge refused (HTTP ${status ?? "none"})`);
  }
}
/** HTTP status of a failed purge; null for a network error or timeout. */
function purgeStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}
/** The token or zone is wrong or revoked: retrying cannot help. */
function purgeSetupError(status: number | null) {
  return status === 400 || status === 401 || status === 403;
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

/**
 * The edge purge for the media host, or null until the owner has set the
 * Worker secret MEDIA_CACHE_PURGE_TOKEN (an API token with only Zone > Cache
 * Purge > Purge on verifymzansi.com) beside MEDIA_CACHE_ZONE_ID. Without it
 * the cleanup deletes and acknowledges as before and its run line says
 * `edgePurge: "off"`.
 */
export function cloudflareEdgePurge(env = process.env): EdgePurge | null {
  const token = env.MEDIA_CACHE_PURGE_TOKEN;
  const zone = env.MEDIA_CACHE_ZONE_ID;
  let host: string;
  try {
    host = new URL(
      env.NEXT_PUBLIC_MEDIA_URL || env.R2_PUBLIC_URL || "https://media.verifymzansi.com"
    ).host;
  } catch {
    return null;
  }
  if (!token || !zone || !/^[0-9a-f]{32}$/.test(zone) || !MEDIA_HOSTS.has(host)) return null;
  return {
    async purge(objectKeys, signal) {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: objectKeys.map((key) => `${host}/${key}`) }),
          signal,
        }
      );
      const body = (await response.json().catch(() => null)) as { success?: unknown } | null;
      if (!response.ok || body?.success !== true) throw new EdgePurgeError(response.status);
    },
  };
}

function retryLater(error: unknown) {
  return (error as { retryLater?: unknown } | null)?.retryLater === true;
}

function createBudget(limit: number) {
  let used = 0;
  return {
    get remaining() {
      return limit - used;
    },
    get used() {
      return used;
    },
    /** Callers size their work first; going over is a bug, so it throws. */
    take(count: number) {
      if (count > limit - used) throw new Error("Cleanup subrequest budget exceeded");
      used += count;
    },
  };
}
type Budget = ReturnType<typeof createBudget>;

/** The original, its photo display copies and its video copies (missing ones are harmless). */
function mediaKeys(row: MediaRow) {
  return [
    row.object_key,
    ...VARIANT_WIDTHS.map((width) => variantKeyFor(row.object_key, width)),
    ...videoCopyKeys(row.object_key),
  ];
}

type RunContext = {
  service: FoundationServiceApi;
  storage: CleanupStorage;
  limits: CleanupLimits;
  budget: Budget;
  /** Aborts every database and storage call at the run's deadline. */
  signal: AbortSignal;
  /** The edge cache purge for deleted media; null when it is not set up. */
  edgePurge: EdgePurge | null;
  /** False when a claim lease is too close to its end to start deleting. */
  leaseUsable(leaseUntil: string): boolean;
  elapsed(): number;
  /** Waits between purge requests (ends early at the deadline). */
  pause(ms: number, signal: AbortSignal): Promise<void>;
};

/**
 * One scheduled run: the bounded retention sweeps, then storage cleanup.
 * Storage cleanup runs even when a sweep fails. Anything that failed is
 * reported (log line at warn level, then an error, so the route answers 503)
 * after all the work that could be done is done.
 */
export async function runFoundationRetention(
  service: FoundationServiceApi = createFoundationServiceApi(),
  storage: CleanupStorage = r2Storage,
  options: {
    now?: () => number;
    limits?: Partial<CleanupLimits>;
    /** The partner's session deletion; null (no partner key) skips that step. */
    identityChecks?: IdentityCheckSessions | null;
    /** The edge cache purge; null (no purge token) skips that step. */
    edgePurge?: EdgePurge | null;
    /** Waits between purge requests (tests skip the wait). */
    pause?: (ms: number, signal: AbortSignal) => Promise<void>;
  } = {}
) {
  const now = options.now ?? Date.now;
  const limits = checkedLimits(options.limits ?? {});
  const started = now();
  const signal = AbortSignal.timeout(limits.deadlineMs);
  const budget = createBudget(limits.subrequests);
  budget.take(2);
  const [swept, drafts] = await Promise.allSettled([
    service.rpc("run_retention", { p_limit: 100 }).abortSignal(signal),
    service.rpc("purge_frontend_form_drafts", { p_limit: 500 }).abortSignal(signal),
  ]);
  const failures: string[] = [];
  if (swept.status === "rejected" || swept.value.error) failures.push("retention_sweep");
  if (drafts.status === "rejected" || drafts.value.error) failures.push("draft_purge");
  // Account erasures that failed and wait for staff (the sweep records the
  // error code; 20261116175757_close_and_erase_account.sql): an alert, not a
  // failed run, so storage cleanup and the other sweeps carry on.
  const stuckErasures =
    swept.status === "fulfilled" && !swept.value.error ? erasureErrors(swept.value.data) : 0;

  const context: RunContext = {
    service,
    storage,
    limits,
    budget,
    signal,
    edgePurge: options.edgePurge === undefined ? cloudflareEdgePurge() : options.edgePurge,
    leaseUsable: (leaseUntil) => Date.parse(leaseUntil) - now() >= limits.leaseMarginMs,
    elapsed: () => now() - started,
    pause: options.pause ?? pause,
  };
  const evidence = await cleanEvidence(context);
  // Before media: its rounds may use the rest of the budget.
  const sessions = await deleteIdentityCheckSessions(
    context,
    options.identityChecks === undefined ? partnerSessions() : options.identityChecks
  );
  const media = await cleanMedia(context);
  if (evidence.claimFailed) failures.push("evidence_claim");
  if (media.claimFailed) failures.push("media_claim");
  if (sessions.claimFailed) failures.push("identity_check_claim");
  if (media.purgeFailed) failures.push("edge_purge");

  // Counts only: no keys, identifiers or account data. Warn level whenever
  // the owner should look: failures, slow claims, storage trouble, retries.
  const alerts = [
    ...failures,
    ...(media.claimMs > limits.slowClaimMs ? ["slow_claim"] : []),
    ...(media.batchFallback ? ["batch_fallback"] : []),
    ...(media.storageBusy ? ["storage_busy"] : []),
    ...(media.failed + evidence.failed + sessions.failed > 0 ? ["objects_retrying"] : []),
    ...(stuckErasures > 0 ? ["account_erasure_errors"] : []),
  ];
  (alerts.length > 0 ? log.warn : log.info)("Storage cleanup run", {
    alerts,
    media: {
      claimed: media.claimed,
      deleted: media.deleted,
      failed: media.failed,
      deferred: media.deferred,
      rounds: media.rounds,
      backlog: media.drained ? "drained" : "remaining",
      batchFallback: media.batchFallback,
      claimMs: media.claimMs,
      edgePurge: !context.edgePurge
        ? "off"
        : media.purgeFailed
          ? "failed"
          : media.purged
            ? "purged"
            : "idle",
      // The last failed purge's HTTP status ("none": no reply); never the token.
      ...(media.purgeFailed ? { edgePurgeStatus: media.purgeStatus ?? "none" } : {}),
      ...(media.unpurged ? { unpurged: media.unpurged } : {}),
    },
    evidence: { claimed: evidence.claimed, deleted: evidence.deleted, failed: evidence.failed },
    identityCheckSessions: {
      claimed: sessions.claimed,
      deleted: sessions.deleted,
      failed: sessions.failed,
      ...(sessions.skipped ? { skipped: sessions.skipped } : {}),
    },
    accountErasureErrors: stuckErasures,
    subrequests: budget.used,
    durationMs: now() - started,
  });
  if (failures.length > 0) throw new Error("Storage cleanup run was incomplete");
  return {
    claimed: media.claimed + evidence.claimed,
    deleted: media.deleted + evidence.deleted,
    retrying: media.failed + media.deferred + evidence.failed,
    backlog: media.drained ? ("drained" as const) : ("remaining" as const),
  };
}

/**
 * The partner's copies of automatic ID checks that are due for deletion
 * (api.claim_identity_check_deletions: unfinished checks at once, declined
 * ones 5 days after the decline unless a person was asked, checks a person
 * sent back or closed without accepting 5 days after, and accepted ones 30
 * days after the acceptance; holds skip them). One claim, then a partner
 * deletion and an acknowledgement per session. A failed deletion keeps its
 * claim and is tried again after 5 minutes.
 */
async function deleteIdentityCheckSessions(
  { service, limits, budget, signal }: RunContext,
  sessions: IdentityCheckSessions | null
) {
  const result = {
    claimed: 0,
    deleted: 0,
    failed: 0,
    claimFailed: false,
    /** Why nothing was claimed, when that is a setting (for the run log). */
    skipped: undefined as "didit_delete_skipped_no_key" | undefined,
  };
  // Without the partner key nothing can be deleted there: said in the run log
  // (an info line; on the manual setting no check needs deleting).
  if (!sessions) return { ...result, skipped: "didit_delete_skipped_no_key" as const };
  const limit = Math.min(limits.identityCheckClaim, Math.floor((budget.remaining - 1) / 2));
  if (limit < 1 || signal.aborted) return result;
  budget.take(1);
  let claimed;
  try {
    claimed = await service
      .rpc("claim_identity_check_deletions", { p_limit: limit })
      .abortSignal(signal);
  } catch {
    claimed = null;
  }
  const parsed = z.array(identityCheckRow).max(limit).safeParse(claimed?.data);
  if (!claimed || claimed.error || !parsed.success) {
    result.claimFailed = true;
    return result;
  }
  result.claimed = parsed.data.length;
  budget.take(parsed.data.length * 2);
  await Promise.all(
    parsed.data.map(async (row) => {
      try {
        await sessions.delete(row.session_id, signal);
        const marked = await service
          .rpc("mark_identity_check_provider_deleted", { p_check: row.check_id })
          .abortSignal(signal);
        if (marked.error) result.failed++;
        else result.deleted++;
      } catch {
        result.failed++;
      }
    })
  );
  return result;
}

/** Erasures recorded as failed, from the retention sweep's result (0 when the
 * database does not report them yet). */
function erasureErrors(data: unknown) {
  const parsed = z
    .object({ accounts: z.object({ stuck: z.number().int().nonnegative() }) })
    .safeParse(data);
  return parsed.success ? parsed.data.accounts.stuck : 0;
}

async function cleanEvidence({
  service,
  storage,
  limits,
  budget,
  signal,
  leaseUsable,
}: RunContext) {
  const result = { claimed: 0, deleted: 0, failed: 0, claimFailed: false };
  // One claim, then a delete and an acknowledgement per artifact.
  const limit = Math.min(limits.evidenceClaim, Math.floor((budget.remaining - 1) / 2));
  if (limit < 1 || signal.aborted) return result;
  budget.take(1);
  let claimed;
  try {
    claimed = await service.rpc("claim_evidence_cleanup", { p_limit: limit }).abortSignal(signal);
  } catch {
    claimed = null;
  }
  // Strict and complete before any deletion: one unexpected row stops it.
  const parsed = z.array(evidenceRow).max(limit).safeParse(claimed?.data);
  if (!claimed || claimed.error || !parsed.success) {
    result.claimFailed = true;
    return result;
  }
  const rows = parsed.data;
  result.claimed = rows.length;
  const usable = rows.filter((row) => leaseUsable(row.lease_until));
  result.failed += rows.length - usable.length;
  budget.take(usable.length * 2);
  await Promise.all(
    usable.map(async (row) => {
      try {
        await storage.deleteOne(privateBucket(), row.object_key, signal);
        const marked = await service
          .rpc("mark_evidence_deleted", {
            p_artifact: row.artifact_id,
            p_claim_token: row.claim_token,
          })
          .abortSignal(signal);
        if (marked.error || marked.data !== true) result.failed++;
        else result.deleted++;
      } catch {
        result.failed++;
      }
    })
  );
  return result;
}

/**
 * Claims, deletes and acknowledges media in rounds until the queue is empty,
 * the budget is spent, the time limit passes or a claim fails or is slow.
 * Each round deletes every claimed key with one batch request. If storage
 * refuses that request, the run switches to one request per key for what is
 * left of its budget (deleting a missing object is harmless) and sizes later
 * claims for that cost. If storage is busy, the run stops sending and leaves
 * the rest for the next run. Once the edge purge is set up, the round's
 * deleted objects are purged from the edge cache (one request) before they
 * are acknowledged. A purge that fails is sent again (at most three requests
 * a round); after a setup error (HTTP 400, 401 or 403) or three failures the
 * deletions are acknowledged anyway with an ALERT log line, so a lasting
 * purge fault cannot stop media cleanup. If the run has no time left to try
 * three times, nothing is acknowledged and the run stops. Rows it cannot
 * finish keep their claim and are claimed again after the lease ends
 * (deleting a missing object again is harmless).
 */
async function cleanMedia({
  service,
  storage,
  limits,
  budget,
  signal,
  edgePurge,
  leaseUsable,
  elapsed,
  pause,
}: RunContext) {
  const bucket = publicBucket();
  const heldBucket = privateBucket();
  const result = {
    claimed: 0,
    deleted: 0,
    /** Tried this run and not finished: retried after the lease. */
    failed: 0,
    /** Claimed but not tried this run (no budget left, or storage busy). */
    deferred: 0,
    rounds: 0,
    drained: false,
    batchFallback: false,
    storageBusy: false,
    claimFailed: false,
    claimMs: 0,
    /** Objects purged from the edge cache this run. */
    purged: 0,
    purgeFailed: false,
    /** HTTP status of the last failed purge; null when no reply came. */
    purgeStatus: null as number | null,
    /** Acknowledged without a purge after the purge kept failing. */
    unpurged: 0,
  };
  const purgeCost = edgePurge ? PURGE_ATTEMPTS : 0;
  while (result.rounds < limits.rounds && elapsed() < limits.runMs && !signal.aborted) {
    // Fixed cost: the claim (+ one batch delete in each bucket) (+ up to three
    // edge purge requests). Per row: the acknowledgement (+ one delete per key
    // once storage has refused the batch request).
    const fixed = (result.batchFallback ? 1 : 3) + purgeCost;
    const perRow = result.batchFallback ? MEDIA_DELETES_PER_OBJECT + 1 : 1;
    const limit = Math.min(
      limits.mediaClaimPerRound,
      // Each object takes three prefixes of the one purge request.
      edgePurge ? PURGE_OBJECT_LIMIT : limits.mediaClaimPerRound,
      Math.floor((budget.remaining - fixed) / perRow)
    );
    if (limit < 1) break;
    result.rounds++;
    budget.take(1);
    const claimStarted = elapsed();
    let claimed;
    try {
      claimed = await service.rpc("claim_media_cleanup", { p_limit: limit }).abortSignal(signal);
    } catch {
      claimed = null;
    }
    // The claim checks every older ready object; its cost grows with live media.
    const claimMs = elapsed() - claimStarted;
    result.claimMs += claimMs;
    // Strict and complete before any deletion: one unexpected row stops the run.
    const parsed = z
      .array(mediaRow)
      .max(limit)
      .refine(
        (list) =>
          new Set(list.map((row) => row.object_id)).size === list.length &&
          new Set(list.map((row) => row.object_key)).size === list.length
      )
      .safeParse(claimed?.data);
    // A failed or timed-out claim ends this run's claims; the next run tries again.
    if (!claimed || claimed.error || !parsed.success) {
      result.claimFailed = true;
      break;
    }
    const rows = parsed.data;
    result.claimed += rows.length;
    if (rows.length < limit) result.drained = true;

    let pending = rows.filter((row) => leaseUsable(row.lease_until));
    result.failed += rows.length - pending.length;
    const deleted: MediaRow[] = [];
    if (!result.batchFallback && pending.length > 0) {
      budget.take(2);
      try {
        const unconfirmed = new Set(
          await storage.deleteMany(bucket, pending.flatMap(mediaKeys), signal)
        );
        const heldLeft = new Set(
          await storage.deleteMany(heldBucket, pending.flatMap(privateKeys), signal)
        );
        for (const row of pending) {
          if (
            mediaKeys(row).some((key) => unconfirmed.has(key)) ||
            privateKeys(row).some((key) => heldLeft.has(key))
          )
            result.failed++;
          else deleted.push(row);
        }
        pending = [];
      } catch (error) {
        if (retryLater(error) || signal.aborted) {
          result.storageBusy = true;
          result.failed += pending.length;
          pending = [];
        } else {
          result.batchFallback = true;
        }
      }
    }
    if (pending.length > 0) {
      // One request per key, and room kept for each row's acknowledgement
      // and for the round's purge requests.
      const affordable: MediaRow[] = [];
      for (const row of pending) {
        if (budget.remaining - affordable.length - purgeCost < MEDIA_DELETES_PER_OBJECT + 1) break;
        budget.take(MEDIA_DELETES_PER_OBJECT);
        affordable.push(row);
      }
      result.deferred += pending.length - affordable.length;
      await Promise.all(
        affordable.map(async (row) => {
          const outcomes = await Promise.allSettled([
            ...mediaKeys(row).map((key) => storage.deleteOne(bucket, key, signal)),
            ...privateKeys(row).map((key) => storage.deleteOne(heldBucket, key, signal)),
          ]);
          if (outcomes.every((outcome) => outcome.status === "fulfilled")) deleted.push(row);
          else {
            result.failed++;
            if (
              outcomes.some(
                (outcome) => outcome.status === "rejected" && retryLater(outcome.reason)
              )
            )
              result.storageBusy = true;
          }
        })
      );
    }

    if (edgePurge && deleted.length > 0) {
      // Defensive: the video copies by name too, so a copy beside the video
      // ('<key>.light.mp4') is purged however the edge matches a prefix.
      const keys = deleted.flatMap(purgedKeys);
      let attempts = 0;
      let purged = false;
      let setupError = false;
      while (attempts < PURGE_ATTEMPTS && !purged && !setupError) {
        if (attempts > 0) {
          const wait = PURGE_RETRY_DELAYS_MS[attempts - 1];
          // Another request only if it and the acknowledgements still fit
          // before the run's deadline (three tries take at most about 19 s).
          if (
            signal.aborted ||
            elapsed() + wait + PURGE_ATTEMPT_TIMEOUT_MS + PURGE_ACK_MARGIN_MS > limits.deadlineMs
          )
            break;
          await pause(wait, signal);
          if (signal.aborted) break;
        }
        budget.take(1);
        attempts++;
        try {
          await edgePurge.purge(
            keys,
            AbortSignal.any([signal, AbortSignal.timeout(PURGE_ATTEMPT_TIMEOUT_MS)])
          );
          purged = true;
        } catch (error) {
          result.purgeStatus = purgeStatus(error);
          setupError = purgeSetupError(result.purgeStatus);
        }
      }
      if (purged) result.purged += deleted.length;
      else {
        result.purgeFailed = true;
        if (setupError || attempts === PURGE_ATTEMPTS) {
          // Acknowledge anyway: the objects are already deleted from storage.
          if (result.unpurged === 0)
            log.error(
              `ALERT edge purge failing (HTTP ${result.purgeStatus ?? "none"}); removed media acknowledged without a purge`,
              { setupError, attempts }
            );
          result.unpurged += deleted.length;
        } else {
          // No time left to try three times: the next run sends them again.
          result.failed += deleted.length;
          deleted.length = 0;
        }
      }
    }

    budget.take(deleted.length);
    await Promise.all(
      deleted.map(async (row) => {
        try {
          const marked = await service
            .rpc("mark_media_deleted", {
              p_object_id: row.object_id,
              p_claim_token: row.claim_token,
            })
            .abortSignal(signal);
          if (marked.error || marked.data !== true) result.failed++;
          else result.deleted++;
        } catch {
          result.failed++;
        }
      })
    );
    if (result.drained || result.storageBusy || result.purgeFailed || claimMs > limits.slowClaimMs)
      break;
  }
  return result;
}
