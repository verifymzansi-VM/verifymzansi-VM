import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import {
  OperationJobsIncompleteError,
  runFoundationOperationJobs,
} from "@/lib/foundation/operation-jobs";
import { createLogger } from "@/lib/utils/logger";
import { withExcludedApiSecurityHeaders } from "@/lib/utils/api-security-headers";

const log = createLogger("OpsJobsWebhook");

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
 * Called every minute by the verifymzansi-ops-jobs worker to run due
 * operation jobs (timed sweeps and queued emails). Authenticated with
 * OPS_JOBS_SECRET; refuses to run if the secret is not configured. Answers
 * 500 when any step failed, after every other step has run.
 */
export async function POST(request: Request) {
  if (!authorized(request)) {
    return withExcludedApiSecurityHeaders(
      NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    );
  }
  try {
    // The answer keeps its earlier shape; lost emails and failed steps are logged.
    const { claimed, succeeded, retrying } = await runFoundationOperationJobs();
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
