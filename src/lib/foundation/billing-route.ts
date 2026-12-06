import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { foundationArea, restoredAreaSchema } from "./areas";
import { PLAN_SALES_PAUSED_CODE, PLAN_SALES_PAUSED_MESSAGE } from "../billing/plan-sales";
import { createFoundationRouteContext } from "./request-route";
import { readFoundationRuntimeConnection } from "./runtime-connection";
import { FoundationSessionError } from "./request-api";
import { enforceMutationRequest } from "../utils/mutation-guard";
import { parseJsonRequest } from "../utils/api";
import { checkRateLimit, getClientRateLimitIdentity } from "../utils/rate-limit";
import { createLogger } from "../utils/logger";
import { createFoundationPublicApi } from "./public-api";
import { readFoundationBillingCatalogue } from "./billing-catalogue";
import { selectFoundationBillingPlan } from "./billing-plan-selection";
import { toFoundationPaymentStatusView } from "../payments/status-view";
import { readPostingAllowance } from "./posting-allowance";
import { readFoundationSlotPackageOffer } from "./slot-package-offer";
import { createFoundationServiceApi } from "./service-api";
import { isPackageTerm, packageTotalCents } from "../billing/slot-packages";
import {
  cancelFoundationPackageRenewal,
  cancelFoundationPendingPayment,
  FoundationBillingError,
  FoundationPendingPaymentError,
  manageFoundationPlanMember,
  readFoundationBilling,
  readFoundationPackageOptions,
  paymentCheckFailureReason,
  readFoundationPayment,
  reconcileFoundationPayment,
  startFoundationPackageAddCheckout,
  startFoundationPackageCheckout,
  startFoundationPackageRenewalCheckout,
  startFoundationSlotCheckout,
  startFoundationSlotRenewalCheckout,
} from "./billing-runtime";

type Operation =
  | "checkout"
  | "package-checkout"
  | "package-add-checkout"
  | "package-options"
  | "package-renewal-checkout"
  | "package-renewal-cancel"
  | "payment-status"
  | "cancel-pending"
  | "overview"
  | "manage-member"
  | "retired"
  | "allowance";
const noStore = { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" };
/** A package renewal's body names up to 250 posts to keep (plan B4). */
const RENEWAL_BODY = { maxBytes: 16384 };
const log = createLogger("FoundationBilling");

/** This bridge preserves the current website URLs while selecting the new
 * session and SQL command model before any legacy table factory is created. */
export async function handleFoundationBillingRoute(request: NextRequest, operation: Operation) {
  const mutate = !["payment-status", "overview", "allowance", "package-options"].includes(
    operation
  );
  if (mutate) {
    const blocked = enforceMutationRequest(request, log);
    if (blocked) return blocked;
  }
  let context: ReturnType<typeof createFoundationRouteContext> | undefined;
  try {
    const connection = readFoundationRuntimeConnection();
    context = createFoundationRouteContext(connection, request);
    const caller = await context.authenticateCaller();
    const limit = await checkRateLimit({
      key: `${caller.accountId}:${getClientRateLimitIdentity(request).key}`,
      action: mutate ? "billing:checkout" : "billing:read",
      degradedMode: mutate ? "block" : "open",
    });
    if (limit.limited)
      return context.respond(
        NextResponse.json(
          { error: limit.degraded ? "Billing protection is unavailable" : "Too many requests" },
          {
            status: limit.degraded ? 503 : 429,
            headers: { "Retry-After": String(limit.retryAfter ?? 60) },
          }
        )
      );
    if (operation === "retired")
      return context.respond(
        NextResponse.json(
          {
            error:
              "Plans are prepaid for a fixed period and do not renew automatically. Buy another slot from Billing when you need it.",
            code: "LEGACY_PLAN_ROUTE_RETIRED",
          },
          { status: 410 }
        )
      );
    if (operation === "overview")
      return context.respond(
        NextResponse.json({
          account_id: caller.accountId,
          data: await readFoundationBilling(caller.api),
        })
      );
    if (operation === "package-options")
      return context.respond(
        NextResponse.json(await readFoundationPackageOptions(caller.api), { headers: noStore })
      );
    if (operation === "allowance") {
      const area = restoredAreaSchema.parse(request.nextUrl.searchParams.get("area"));
      const [billing, posting, publicCatalogue] = await Promise.all([
        readFoundationBilling(caller.api),
        readPostingAllowance(caller.api, area),
        readFoundationBillingCatalogue(createFoundationPublicApi(connection)),
      ]);
      if (posting.account_id !== caller.accountId) throw new FoundationBillingError(503);
      const entries = billing.entitlements.filter(
        (entry) => entry.area === null || entry.area === foundationArea(area)
      );
      const capacity = entries.reduce((sum, entry) => sum + entry.slot_capacity, 0);
      const used = entries.reduce((sum, entry) => sum + entry.used, 0);
      return context.respond(
        NextResponse.json({
          posting,
          catalogue: publicCatalogue,
          capacity,
          activeUsage: used,
          used,
          hasPaidPlan: entries.some((entry) => entry.source === "retail_paid"),
          maxPhotos: Math.max(0, ...entries.map((entry) => entry.max_photos)),
          maxVideos: Math.max(0, ...entries.map((entry) => entry.max_videos)),
          expiresAt:
            entries
              .map((entry) => entry.ends_at)
              .sort()
              .at(-1) ?? null,
          sources: [...new Set(entries.map((entry) => entry.source))],
        })
      );
    }
    if (operation === "payment-status") {
      const id = request.nextUrl.searchParams.get("payment");
      if (!id)
        return context.respond(
          NextResponse.json({ status: "missing", terminal: true, expired: false })
        );
      z.uuid().parse(id);
      let pay = await readFoundationPayment(caller.api, id);
      if (!pay)
        return context.respond(
          NextResponse.json({ status: "missing", terminal: true, expired: false })
        );
      if (["pending", "failed", "expired"].includes(pay.status) && pay.provider_request_id) {
        try {
          await reconcileFoundationPayment(pay.id);
          pay = (await readFoundationPayment(caller.api, id)) ?? pay;
        } catch (error) {
          // Preserve the stored state during a provider outage.
          log.warn("Payment status check failed", {
            paymentId: pay.id,
            reason: paymentCheckFailureReason(error),
          });
        }
      }
      const status = toFoundationPaymentStatusView(pay);
      return context.respond(
        NextResponse.json({ status, terminal: status !== "pending", expired: status === "expired" })
      );
    }
    // A renewal names up to 250 posts to keep.
    const input = await parseJsonRequest(
      request,
      operation === "package-renewal-checkout" ? RENEWAL_BODY : { maxBytes: 4096 }
    );
    if (operation === "cancel-pending") {
      const value = z.strictObject({ paymentId: z.uuid() }).parse(input);
      return context.respond(
        NextResponse.json(await cancelFoundationPendingPayment(caller.api, value.paymentId))
      );
    }
    if (operation === "manage-member")
      return context.respond(
        NextResponse.json(await manageFoundationPlanMember(caller.api, input))
      );
    if (operation === "package-checkout") {
      // Multi-listing (P4a): only while the owner's sales switch is on; the
      // database checks it again with everything else.
      const offer = await readFoundationSlotPackageOffer(createFoundationServiceApi());
      if (!offer.on_sale)
        throw new FoundationBillingError(
          403,
          "Multi-listing packages are not on sale yet.",
          "PACKAGES_NOT_ON_SALE"
        );
      const value = z
        .strictObject({
          planId: z.uuid(),
          slots: z.number().int().min(5).max(100),
          expectedTotalCents: z.number().int().positive().max(1_000_000),
          coolingOffConsent: z.boolean().optional(),
        })
        .parse(input);
      const plan = offer.plans.find((entry) => entry.id === value.planId);
      if (!plan || !isPackageTerm(plan.term_days))
        throw new FoundationBillingError(400, "This package term is not available");
      if (packageTotalCents(value.slots, plan.term_days) !== value.expectedTotalCents)
        throw new FoundationBillingError(
          409,
          "The price changed. Check the total and try again.",
          "PRICE_CHANGED"
        );
      if (value.coolingOffConsent !== true)
        throw new FoundationBillingError(
          400,
          "Tick the box to confirm that your slots start now.",
          "CONSENT_REQUIRED"
        );
      const result = await startFoundationPackageCheckout(
        caller.api,
        caller.accountId,
        {
          planId: plan.id,
          slots: value.slots,
          expectedTotalCents: value.expectedTotalCents,
          coolingOffConsent: true,
        },
        process.env.NEXT_PUBLIC_APP_URL ?? "https://verifymzansi.com"
      );
      return context.respond(NextResponse.json({ ...result, account_id: caller.accountId }));
    }
    if (operation === "package-add-checkout") {
      // Adding slots part-way (P4b): only while the owner's sales switch is
      // on; the database prices the days left and checks everything again.
      const offer = await readFoundationSlotPackageOffer(createFoundationServiceApi());
      if (!offer.on_sale)
        throw new FoundationBillingError(
          403,
          "Multi-listing packages are not on sale yet.",
          "PACKAGES_NOT_ON_SALE"
        );
      const value = z
        .strictObject({
          packageId: z.uuid(),
          slots: z.number().int().min(1).max(100),
          expectedTotalCents: z.number().int().positive().max(1_000_000),
          coolingOffConsent: z.boolean().optional(),
        })
        .parse(input);
      if (value.coolingOffConsent !== true)
        throw new FoundationBillingError(
          400,
          "Tick the box to confirm that your added slots start now.",
          "CONSENT_REQUIRED"
        );
      const result = await startFoundationPackageAddCheckout(
        caller.api,
        caller.accountId,
        {
          packageId: value.packageId,
          slots: value.slots,
          expectedTotalCents: value.expectedTotalCents,
          coolingOffConsent: true,
        },
        process.env.NEXT_PUBLIC_APP_URL ?? "https://verifymzansi.com"
      );
      return context.respond(NextResponse.json({ ...result, account_id: caller.accountId }));
    }
    if (operation === "package-renewal-cancel") {
      const value = z.strictObject({ packageId: z.uuid() }).parse(input);
      return context.respond(
        NextResponse.json(await cancelFoundationPackageRenewal(caller.api, value.packageId))
      );
    }
    if (operation === "package-renewal-checkout") {
      // Renewing a package (B4): the database checks the sales switch, the
      // 14-day window, the price and the posts to keep again.
      const value = z
        .strictObject({
          packageId: z.uuid(),
          slots: z.number().int().min(5).max(100),
          keepPostIds: z.array(z.uuid()).max(250).optional(),
          expectedTotalCents: z.number().int().positive().max(1_000_000),
          consent: z.boolean().optional(),
        })
        .parse(input);
      if (value.consent !== true)
        throw new FoundationBillingError(
          400,
          "Tick the box to confirm when your renewed term starts.",
          "CONSENT_REQUIRED"
        );
      const result = await startFoundationPackageRenewalCheckout(
        caller.api,
        caller.accountId,
        {
          packageId: value.packageId,
          slots: value.slots,
          keepPostIds: value.keepPostIds ?? [],
          expectedTotalCents: value.expectedTotalCents,
          consent: true,
        },
        process.env.NEXT_PUBLIC_APP_URL ?? "https://verifymzansi.com"
      );
      return context.respond(NextResponse.json({ ...result, account_id: caller.accountId }));
    }
    const catalogue = await readFoundationBillingCatalogue(createFoundationPublicApi(connection));
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://verifymzansi.com";
    // Paid slots are paused while the catalogue lists none (posting-v4).
    if (catalogue.plans.length === 0)
      throw new FoundationBillingError(403, PLAN_SALES_PAUSED_MESSAGE, PLAN_SALES_PAUSED_CODE);
    const value = z
      .strictObject({
        planId: z.uuid(),
        area: restoredAreaSchema.optional(),
        slots: z.number().int().min(1).max(25),
        expectedTotalCents: z.number().int().positive().max(100_000_000),
        coolingOffConsent: z.boolean().optional(),
        // Renewing early (P3): the slots to renew, one line each.
        renewSlotIds: z.array(z.uuid()).min(1).max(25).optional(),
      })
      .parse(input);
    const product = selectFoundationBillingPlan(catalogue, value.planId);
    if (
      !product ||
      (value.area && product.area !== null && product.area !== foundationArea(value.area))
    )
      throw new FoundationBillingError(400, "This plan is not available in the selected section");
    if (value.renewSlotIds) {
      if (
        value.renewSlotIds.length !== value.slots ||
        new Set(value.renewSlotIds).size !== value.slots
      )
        throw new FoundationBillingError(400, "Check the slots to renew");
      // The renewal's own box: the new days start later; the database records it.
      if (value.coolingOffConsent !== true)
        throw new FoundationBillingError(
          400,
          "Tick the box to confirm when your new days start.",
          "CONSENT_REQUIRED"
        );
      const renewed = await startFoundationSlotRenewalCheckout(
        caller.api,
        caller.accountId,
        {
          planId: product.id,
          entitlementIds: value.renewSlotIds,
          expectedTotalCents: value.expectedTotalCents,
          coolingOffConsent: true,
        },
        appUrl
      );
      return context.respond(NextResponse.json({ ...renewed, account_id: caller.accountId }));
    }
    // posting-v4: no payment without the consent; the database records it.
    if (value.coolingOffConsent !== true)
      throw new FoundationBillingError(
        400,
        "Tick the box to confirm that your slot starts now.",
        "CONSENT_REQUIRED"
      );
    const result = await startFoundationSlotCheckout(
      caller.api,
      caller.accountId,
      {
        planId: product.id,
        slots: value.slots,
        expectedTotalCents: value.expectedTotalCents,
        coolingOffConsent: true,
      },
      appUrl
    );
    return context.respond(NextResponse.json({ ...result, account_id: caller.accountId }));
  } catch (error) {
    const status =
      error instanceof FoundationBillingError || error instanceof FoundationSessionError
        ? error.status
        : error instanceof z.ZodError
          ? 400
          : 503;
    const message =
      error instanceof FoundationBillingError
        ? error.message
        : status === 401
          ? "Sign in to continue"
          : status === 400
            ? "Check the billing details"
            : "Billing is temporarily unavailable";
    const code = error instanceof FoundationBillingError ? error.code : undefined;
    // Outages and conflicts are logged by operation and reason code only.
    if (status >= 500)
      log.error("Billing request failed", {
        operation,
        status,
        reason: code ?? paymentCheckFailureReason(error),
      });
    else if (status === 409)
      log.warn("Billing request refused", {
        operation,
        reason: code ?? paymentCheckFailureReason(error),
      });
    // The restored checkout page shows Continue, Check status and Cancel from this.
    const pendingPayment =
      error instanceof FoundationPendingPaymentError ? error.pendingPayment : undefined;
    const response = NextResponse.json(
      code
        ? { error: message, code, ...(pendingPayment && { pendingPayment }) }
        : { error: message },
      { status, headers: noStore }
    );
    return context ? context.respond(response) : response;
  }
}
