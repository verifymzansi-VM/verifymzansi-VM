import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import {
  OperationJobsIncompleteError,
  runFoundationOperationJobs,
  type OperationJobScope,
} from "@/lib/foundation/operation-jobs";
import { createLogger } from "@/lib/utils/logger";
import { withExcludedApiSecurityHeaders } from "@/lib/utils/api-security-headers";

const log = createLogger("OpsJobsWebhook");
const VALID_SCOPES: ReadonlySet<OperationJobScope> = new Set(["all", "emails", "sweeps", "hourly"]);

function readScope(request: Request): OperationJobScope | null | "invalid" {
  const raw = request.headers.get("x-ops-jobs-scope")?.trim();
  if (!raw) return null;
  return VALID_SCOPES.has(raw as OperationJobScope) ? (raw as OperationJobScope) : "invalid";
}

function authorized(request: Request): boolean {
  const expected = process.env.OPS_JOBS_SECRET;
  if (!expected || expected.length < 32) return false;
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/webhooks/ops-jobs
 *
 * Called on schedule by the verifymzansi-ops-jobs worker to run due operation
 * jobs (per-minute queued emails, staggered 5-minute sweeps and hourly
 * clean-ups, or all steps when X-Ops-Jobs-Scope is omitted). Authenticated with OPS_JOBS_SECRET;
 * refuses to run if the secret is not configured. Answers 500 when any step
 * failed, after every other step has run.
 */
export async function POST(request: Request) {
  if (!authorized(request)) {
    return withExcludedApiSecurityHeaders(
      NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    );
  }
  const scope = readScope(request);
  if (scope === "invalid") {
    return withExcludedApiSecurityHeaders(
      NextResponse.json({ error: "Invalid scope" }, { status: 400 })
    );
  }
  try {
    // The answer keeps its earlier shape; lost emails and failed steps are logged.
    const { claimed, succeeded, retrying } = scope
      ? await runFoundationOperationJobs(undefined, undefined, { scope })
      : await runFoundationOperationJobs();
    return withExcludedApiSecurityHeaders(NextResponse.json({ claimed, succeeded, retrying }));
  } catch (err) {
    // Every step has already run; name the failed ones for the logs.
    log.error("Operation job run failed", {
      error:
        err instanceof OperationJobsIncompleteError
          ? err.message
          : err instanceof Error
            ? err.name
            : "unknown",
      ...(err instanceof OperationJobsIncompleteError
        ? { failed: err.failed, lost: err.summary.lost }
        : {}),
    });
    return withExcludedApiSecurityHeaders(
      NextResponse.json({ error: "Run failed" }, { status: 500 })
    );
  }
}
