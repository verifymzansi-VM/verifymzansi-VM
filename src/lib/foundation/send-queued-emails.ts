import "server-only";

import { scheduleBackgroundTask } from "../utils/background-task";
import { runFoundationOperationJobs } from "./operation-jobs";

/** At most one background email run per isolate in this window. */
export const SEND_SOON_SPACING_MS = 15_000;
// A time, never a shared promise: a promise or I/O object shared across
// requests can hang a Worker request.
let lastStartedAt = Number.NEGATIVE_INFINITY;

/**
 * Sends the emails a request has just queued, after its answer, instead of
 * waiting for the next timed run (the ops-jobs Worker's 5-minute run stays as
 * the safety net). Called for every successful change answered through a
 * route context (request-route.ts respond), and by the webhook, contact and
 * payment-check routes that answer without one. Claims use leases, so a run
 * beside the timed one is safe. The run fits the request's background time
 * (`afterResponse`). A request within the window of the last run starts none:
 * what it queued goes with the next request's run or the timed run.
 * Returns the response unchanged; does nothing for a refused request.
 */
export function sendQueuedEmailsSoon<T extends Response>(response: T, now = Date.now()): T {
  if (!response.ok || now - lastStartedAt < SEND_SOON_SPACING_MS) return response;
  lastStartedAt = now;
  scheduleBackgroundTask(
    runFoundationOperationJobs(undefined, undefined, { scope: "emails", afterResponse: true }),
    "queued emails"
  );
  return response;
}
