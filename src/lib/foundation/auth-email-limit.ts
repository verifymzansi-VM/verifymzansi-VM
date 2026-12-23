import "server-only";

import { createLogger } from "../utils/logger";

const log = createLogger("FoundationAuthEmailLimit");

/**
 * Whether Auth refused because of its own email limits: one email per address
 * a minute, or the project's hourly total. Callers give the same reply as for
 * any other request. Logged (never the address), because no email was sent:
 * many of these mean the hourly total is too low.
 */
export function reachedAuthEmailLimit(
  error: { code?: string },
  email: "recovery" | "registration" | "confirmation"
) {
  if (error.code !== "over_email_send_rate_limit") return false;
  log.warn("Auth email limit reached; no email sent", { email });
  return true;
}
