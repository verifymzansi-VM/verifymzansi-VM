import "server-only";

import { scheduleBackgroundTask } from "../utils/background-task";
import { createLogger } from "../utils/logger";

const log = createLogger("FoundationAuthEmailLimit");

/** Auth's fixed text for the project's hourly total; one address asking too
 * often shares the code but gets "you can only request this after N seconds". */
const HOURLY_TOTAL_MESSAGE = "email rate limit exceeded";

/**
 * Whether Auth refused because of its own email limits: one email per address
 * a minute, or the project's hourly total. Callers give the same reply as for
 * any other request. Logged (never the address), because no email was sent:
 * many of these mean the hourly total is too low. The hourly total also tells
 * the support address, once a day, because it refuses people who asked once.
 */
export function reachedAuthEmailLimit(
  error: { code?: string; message?: string },
  email: "recovery" | "registration" | "confirmation"
) {
  if (error.code !== "over_email_send_rate_limit") return false;
  log.warn("Auth email limit reached; no email sent", { email });
  if (error.message === HOURLY_TOTAL_MESSAGE)
    scheduleBackgroundTask(
      Promise.all([import("../monitoring/cost-alerts"), import("../services/email")]).then(
        ([alerts, sender]) =>
          alerts.noteSignInEmailLimit(new Date(), sender.sendStaffOperationsEmail)
      ),
      "sign-in email limit alert"
    );
  return true;
}
