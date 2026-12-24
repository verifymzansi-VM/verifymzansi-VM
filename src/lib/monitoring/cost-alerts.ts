import "server-only";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";
import {
  counterStore,
  EMAILS_DAILY_ALERT_AT,
  IMAGES_INCLUDED_MONTHLY_TRANSFORMATIONS,
  IMAGES_MONTHLY_BUDGET,
  PHOTOS_BUDGET_ALERT_AT,
  PHOTOS_MONTHLY_ALERT_AT,
} from "@/lib/monitoring/free-plan-limits";
import type { sendStaffOperationsEmail } from "@/lib/services/email";
import { createLogger } from "@/lib/utils/logger";

/**
 * Cost alerts (owner decision Q6): one staff email, one "ALERT"
 * log line and one Sentry message when
 *
 * - Resend counts 80 emails sent today (free plan: 100 a day). The count is
 *   Resend's own `x-resend-daily-quota` header, which every send answer
 *   carries on the free plan (every send of the account, sign-in emails too
 *   when they go through Resend), so no extra call or token is needed; it is
 *   seen on the site's next send;
 * - 4,000 photo transformations are counted in a UTC month (5,000 are included
 *   in the plan, the rest are billed), and again at 80% of the site's own
 *   monthly budget, from the month's counter (../media/images-allowance.ts);
 * - Supabase Auth refuses an email because of its hourly total.
 *
 * Checked only where the count changes, and only once it has reached the
 * threshold: below it nothing is read or written. Once per day (emails) or
 * month (photos): each server copy remembers it raised the alert, the KV
 * namespace OTP_RATE_LIMITS remembers it across copies (40 days), and the
 * email's key is the day or month, so copies racing within the same minute
 * still deliver one email. Never throws.
 *
 * The caller passes the email service's sendStaffOperationsEmail, so this
 * module does not import the email service, which calls it.
 */

type SendStaffEmail = typeof sendStaffOperationsEmail;

const EMAILS_DAILY_FREE_LIMIT = 100;

const RAISED_TTL_SECONDS = 40 * 24 * 60 * 60;
const log = createLogger("CostAlerts");
const raisedHere = new Set<string>();

type CostAlert = { key: string; subject: string; title: string; intro: string; used: string };

async function raiseOnce(alert: CostAlert, send: SendStaffEmail): Promise<boolean> {
  if (raisedHere.has(alert.key)) return false;
  raisedHere.add(alert.key);
  try {
    const store = await counterStore();
    if (store && (await store.get(alert.key)) !== null) return false;
    await store?.put(alert.key, new Date().toISOString(), { expirationTtl: RAISED_TTL_SECONDS });
  } catch (error) {
    // Without the shared memory the email's key still stops repeats that day.
    log.warn("Cost alert memory unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  log.error(`ALERT ${alert.title}`, { alert: alert.key, used: alert.used });
  void import("@sentry/nextjs")
    .then((Sentry) =>
      Sentry.captureMessage(alert.title, { level: "warning", tags: { cost_alert: alert.key } })
    )
    .catch(() => {
      // Reporting must never affect the caller.
    });
  try {
    const sent = await send({
      to: [SUPPORT_CONTACT_EMAIL],
      idempotencyKey: alert.key,
      subject: alert.subject,
      title: alert.title,
      intro: alert.intro,
      sections: [{ rows: [["Used", alert.used]] }],
      closing: "See docs/RUNBOOK.md, Free-plan cost alerts.",
      reason: "VerifyMzansi sends free-plan cost alerts to the support address.",
      tone: "warning",
    });
    if (!sent.success && !sent.outcomeUnknown) log.error("Cost alert email not sent", alert);
  } catch (error) {
    log.error("Cost alert email not sent", {
      alert: alert.key,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return true;
}

/** After a send: Resend's count of emails sent today (UTC). True when this
 * call raised the day's alert. */
export async function noteEmailsSentToday(
  count: number,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  if (!Number.isSafeInteger(count) || count < EMAILS_DAILY_ALERT_AT) return false;
  return raiseOnce(
    {
      key: `cost-alert/emails/${now.toISOString().slice(0, 10)}`,
      subject: `VerifyMzansi: ${count} of ${EMAILS_DAILY_FREE_LIMIT} free emails sent today`,
      title: "Daily email allowance nearly used",
      intro: `The email provider counts ${count} emails sent today. The email provider's free plan sends ${EMAILS_DAILY_FREE_LIMIT} a day; after that, emails fail until the daily allowance resets, sign-in links and payment receipts included.`,
      used: `${count} of ${EMAILS_DAILY_FREE_LIMIT} today`,
    },
    send
  );
}

/** After the photo counter is saved: this month's (UTC) transformations.
 * True when this call raised one of the month's two alerts. */
export async function notePhotoTransformations(
  count: number,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  if (!Number.isSafeInteger(count) || count < PHOTOS_MONTHLY_ALERT_AT) return false;
  const month = now.toISOString().slice(0, 7);
  const shown = count.toLocaleString("en-ZA");
  const included = IMAGES_INCLUDED_MONTHLY_TRANSFORMATIONS.toLocaleString("en-ZA");
  const budget = IMAGES_MONTHLY_BUDGET.toLocaleString("en-ZA");
  const used = `about ${shown} this month; ${included} included, budget ${budget}`;
  if (count >= PHOTOS_BUDGET_ALERT_AT)
    return raiseOnce(
      {
        key: `cost-alert/photos-budget/${month}`,
        subject: `VerifyMzansi: about ${shown} of ${budget} budgeted photo transformations used this month`,
        title: "Monthly photo budget nearly used",
        intro: `About ${shown} photo transformations are counted this month (UTC). At ${budget} the website stops making small photo copies until the 1st, so new photos load slower on phones. Photo uploads go on, and are still billed.`,
        used,
      },
      send
    );
  return raiseOnce(
    {
      key: `cost-alert/photos/${month}`,
      subject: `VerifyMzansi: about ${shown} photo transformations used this month`,
      title: "Included photo transformations nearly used",
      intro: `About ${shown} photo transformations are counted this month (UTC). The plan includes ${included}; each 1,000 after that costs US$0.50. Check that photo uploads still work after ${included}: if they fail, the Cloudflare Images plan is not a paid one.`,
      used,
    },
    send
  );
}

/** Auth reached its hourly total of sign-in emails and sent none to a person
 * who asked (../foundation/auth-email-limit.ts). True when this call raised
 * the day's alert. */
export async function noteSignInEmailLimit(now: Date, send: SendStaffEmail): Promise<boolean> {
  return raiseOnce(
    {
      key: `cost-alert/sign-in-emails/${now.toISOString().slice(0, 10)}`,
      subject: "VerifyMzansi: the hourly limit of sign-in emails was reached",
      title: "Hourly sign-in email limit reached",
      intro:
        "Supabase sent no email to at least one person who signed up, asked for a new confirmation link or asked to reset a password, because the hourly limit of emails was reached. They were told to try again. If this happens often, raise the limit in Supabase, Authentication, Rate limits, within what the email provider allows.",
      used: "the whole hourly limit",
    },
    send
  );
}

/** Forgets the alerts this server copy raised (unit tests only). */
export function resetCostAlertsForTests() {
  raisedHere.clear();
}
