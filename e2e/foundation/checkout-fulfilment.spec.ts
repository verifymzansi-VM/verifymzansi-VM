import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import {
  E2E_FIXTURE,
  LOCAL_INTERNAL_JOBS_SECRET,
  LOCAL_OPS_JOBS_SECRET,
} from "../../scripts/lib/foundation-e2e-target.mjs";
import { MOCK_PAYMENT_ORIGIN, MockOzow } from "./support/mock-ozow";
import { endedWithTest } from "./support/route-teardown";
import {
  browserSessionCookies,
  caughtMailFor,
  outboxState,
  queryTestCopy,
  readOutboundAttempts,
  readTestCopy,
  rpc,
  serviceRpc,
  signIn,
  type TestCopy,
} from "./support/test-copy";
import {
  registerUnreviewedMember,
  registerVerifiedMember,
  reviewStaffIdentity,
  type VerifiedMember,
} from "./support/verified-member";

// Critical-flow test (M0.9c): the money journey on the restored website in
// foundation mode against the private test copy. A new verified member per
// run (no plan, no trial) chooses an Individual slot (Pricing v2 P2), ticks the
// cooling-off box, pays through mock Ozow, and the signed notification settles
// it; the slot becomes active and a post uses it; the checkout total equals
// the pricing page for every package, and a two-slot order is one payment with
// one slot per line; a member whose ID review is not accepted cannot pay
// (M3.8); a lost notification is settled by the 10-minute status check; a
// payment declined at the bank can be paid again; a plan with a pending
// payment shows the restored Continue and Cancel controls, and Cancel works; a
// bank attempt cancelled at the provider, whose notice has not arrived, shows
// as not paid instead of "Payment pending"; a failed first attempt to open the
// payment page can be retried later (M3.1); the receipt email arrives; a staff
// invoice is emailed with a payment link, paid from it without signing in, and
// its receipt names it (items 34 and 38). Paid
// add-ons (Urgent, Boost, Featured) were removed from the website (item 37).
//
// The tests share one member and run in order; a failure skips the rest.
//
// The provider is the copy's mock (support/mock-ozow.ts): its payment page is
// served here, paying sends a notice signed with the copy's synthetic secret to
// the website's real notification route (real signature check), and its
// lookup stand-in on 127.0.0.1 answers the status checks. Ozow is never
// contacted: browser requests may only reach the copy's website, its database
// gateway and the mock payment page (anything else is aborted and fails the
// test), and the website's own server runs behind the copy's outbound fence,
// whose log must show no new request at all.
//
// The member's business post goes to the website route its form posts to
// (POST /api/businesses, as in member-post-publish.spec.ts: the form page
// cannot open until M1.1), and a moderator approves it through the production
// commands (the staff screens are M0.9d).

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The restored checkout page's notice for a plan with a pending payment. */
const PENDING_NOTICE =
  "You already have a pending payment for this area. Continue the payment or cancel it before choosing another plan.";

// A service worker could fetch outside page routing; the allowlist must see every request.
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

type Plan = { id: string; code: string; label: string; price_cents: string };
type Reply = { method: string; path: string; status: number; body: unknown };
type Payment = { id: string; requestId: string; merchantReference: string };

const ozow = new MockOzow();

/** Lets only the copy's website, its gateway and the mock payment page through,
 * serves the mock payment page, and records the website's API replies. */
async function guard(context: BrowserContext) {
  const outside: string[] = [];
  const failures: string[] = [];
  const replies: Reply[] = [];
  // Playwright's WebKit cannot fulfil a routed request with a redirect status;
  // there the mock page returns the member with a meta refresh instead.
  const redirect = context.browser()?.browserType().name() !== "webkit";
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === MOCK_PAYMENT_ORIGIN) {
      let served;
      try {
        served = await ozow.handle(url, { redirect });
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
        return route.fulfill({ status: 500, body: "Mock provider failure" });
      }
      return route.fulfill(served);
    }
    if (url.origin !== APP_ORIGIN && url.origin !== API_ORIGIN) {
      outside.push(url.origin);
      return route.abort("blockedbyclient");
    }
    if (
      url.origin !== APP_ORIGIN ||
      !url.pathname.startsWith("/api/") ||
      request.method() === "GET"
    )
      return route.continue();
    let response;
    let bytes: Buffer;
    try {
      response = await route.fetch({ maxRedirects: 0 });
      bytes = await response.body();
    } catch (error) {
      // The test already ended (its page closed mid-request); nothing to record.
      if (endedWithTest(error)) return;
      // Recorded, not thrown: every step checks `failures`, and an error in a
      // route handler would otherwise fail a marked test outside its pin.
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${request.method()} ${url.pathname}: ${message.slice(0, 200)}`);
      return route.abort("failed").catch(() => undefined);
    }
    let body: unknown = `${bytes.length} bytes`;
    if (/json/i.test(response.headers()["content-type"] ?? ""))
      try {
        body = JSON.parse(bytes.toString("utf8"));
      } catch {
        // Malformed JSON; keep the size only.
      }
    replies.push({ method: request.method(), path: url.pathname, status: response.status(), body });
    return route.fulfill({ response, body: bytes });
  });
  const reply = (pathname: string) => replies.filter((entry) => entry.path === pathname);
  return { outside, failures, reply };
}

/** The website's server tried nothing off this machine since `mark` (the
 * copy's outbound fence records every such attempt, by origin). */
function expectNoOutboundSince(mark: number) {
  expect(readOutboundAttempts().slice(mark)).toEqual([]);
}

async function signInBrowser(context: BrowserContext, person: VerifiedMember) {
  const session = await browserSessionCookies(readTestCopy(), person);
  expect(session.accountId).toBe(person.id);
  await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

function paymentRow(id: string) {
  const [status, fulfilment, kind, amount, request, transaction] = queryTestCopy(
    "select status, fulfillment_status, product_kind, amount_cents, coalesce(provider_request_id, ''), " +
      `coalesce(provider_transaction_id, '') from private.payments where id = '${id}';`
  ).split("|");
  return { status, fulfilment, kind, amount, request, transaction };
}

/** Every entitlement a payment created: source, area (none: any area),
 * status, slots, days, and its payment line's number. */
function entitlementsOf(paymentId: string) {
  return queryTestCopy(
    "select e.source, coalesce(e.area, 'any'), e.status, e.slot_capacity, " +
      "round(extract(epoch from e.ends_at - e.starts_at) / 86400), l.line_number " +
      "from private.entitlements e join private.payment_lines l on l.id = e.payment_line_id " +
      `where e.payment_id = '${paymentId}' order by l.line_number;`
  )
    .split("\n")
    .filter(Boolean);
}

/** The posting allowance the member's posting forms read. */
async function allowance(page: Page, area: "MZANSI_BUSINESS" | "MZANSI_MARKET") {
  return page.evaluate(async (section) => {
    const response = await fetch(`/api/billing/allowance?area=${section}`, { cache: "no-store" });
    return { status: response.status, body: await response.json() };
  }, area);
}

/** The checkout's cooling-off box (posting-v4): no tick, no payment. */
async function tickCoolingOff(page: Page) {
  await page.getByRole("checkbox", { name: /^My slot starts now/ }).check();
}

/** From the confirmation page to the mock payment page; a new quote each time. */
async function checkoutToMockPage(page: Page, reply: (path: string) => Reply[], plan: Plan) {
  await page.goto(`/billing/checkout?plan=${plan.id}`);
  await expect(page.getByRole("heading", { name: "Confirm your plan" })).toBeVisible();
  await expect(page.getByText(plan.label, { exact: true })).toBeVisible();
  const before = reply("/api/billing/create-checkout").length;
  await tickCoolingOff(page);
  await page.getByRole("button", { name: /^Pay .+ securely$/ }).click();
  await page.waitForURL((url) => url.origin === MOCK_PAYMENT_ORIGIN);
  await expect(page.getByRole("heading", { name: "Mock Ozow test payment" })).toBeVisible();
  const created = reply("/api/billing/create-checkout").slice(before);
  expect(created).toEqual([expect.objectContaining({ status: 200 })]);
  const id = (created[0].body as { paymentId: string }).paymentId;
  expect(id).toMatch(UUID);
  expect(new URL(page.url()).searchParams.get("paymentId")).toBe(id);
  expect(paymentRow(id)).toMatchObject({
    status: "pending",
    kind: "plan",
    amount: plan.price_cents,
    request: `mock-${id}`,
  });
  return paymentOf(id);
}

function paymentOf(id: string): Payment {
  const [requestId, merchantReference] = queryTestCopy(
    `select provider_request_id, merchant_reference from private.payments where id = '${id}';`
  ).split("|");
  return { id, requestId, merchantReference };
}

/** Runs the website's job route once, as the ops-jobs Worker does every minute. */
async function runOpsJob(request: APIRequestContext) {
  const response = await request.post("/api/webhooks/ops-jobs", {
    headers: { Authorization: `Bearer ${LOCAL_OPS_JOBS_SECRET}` },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  return (await response.json()) as { claimed: number; succeeded: number; retrying: number };
}

async function call(copy: TestCopy, name: string, body: unknown, token?: string) {
  const result = await rpc(copy, name, body, token);
  if (result.status !== 200) throw new Error(`Command ${name} answered ${result.status}`);
  return result.data;
}

function postExists(id: string) {
  return queryTestCopy(`select count(*) from private.posts where id = '${id}';`) !== "0";
}

/** Deletes the member's post with the command the website's Delete button uses. */
async function deleteByCommand(id: string) {
  const session = await signIn(copy, member);
  const revision = Number(queryTestCopy(`select revision from private.posts where id = '${id}';`));
  await call(
    copy,
    "execute_my_frontend_post_action",
    {
      p_request: randomUUID(),
      p_post: id,
      p_expected_revision: revision,
      p_action: "delete",
      p_kind: "business",
      p_area: "business",
    },
    session.token
  );
}

// Made in beforeAll, never at import time: listing specs must not touch the copy.
let copy: TestCopy;
let member: VerifiedMember;
let plans: Record<"business" | "market" | "tourism" | "retry" | "pending" | "cancelled", Plan>;
let planPayment: Payment;
let business: { name: string; id: string };

test.describe("checkout to fulfilment", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    copy = readTestCopy();
    const catalogue = await rpc(copy, "billing_catalogue", {});
    expect(catalogue.status).toBe(200);
    const byCode = (code: string) => {
      const plan = (catalogue.data.plans as Plan[]).find((entry) => entry.code === code);
      if (!plan) throw new Error(`The catalogue has no plan ${code}`);
      return plan;
    };
    // One Individual slot works in every section (Pricing v2): the flows use
    // its three terms, one open payment per term at a time.
    plans = {
      business: byCode("individual_30d"),
      market: byCode("individual_30d"),
      tourism: byCode("individual_30d"),
      retry: byCode("individual_90d"),
      pending: byCode("individual_90d"),
      cancelled: byCode("individual_180d"),
    };
    member = await registerVerifiedMember("payer");
    business = { name: `Paid Studio ${member.lastName.slice(-8)}`, id: "" };
    await ozow.start();
  });

  test.afterAll(async () => {
    try {
      // Leave no public post behind when a step failed before the member
      // deleted it: the copy's showroom is shared with the other specs.
      if (business?.id && postExists(business.id)) await deleteByCommand(business.id);
    } finally {
      await ozow.stop();
    }
  });

  test("a member chooses a plan, pays at mock Ozow, and the signed notification activates it", async ({
    context,
    page,
  }) => {
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    await signInBrowser(context, member);
    const shortcut = page
      .getByRole("region", { name: "Shortcuts" })
      .getByRole("link", { name: /Plans and billing/ });
    await page.goto("/dashboard");
    await expect(shortcut).toContainText("No paid plan yet");

    planPayment = await checkoutToMockPage(page, reply, plans.business);
    await page.getByRole("button", { name: "Pay with the test bank" }).click();
    await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${planPayment.id}`);
    await expect(page.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();

    // One signed notice, accepted by the real route and settled in SQL.
    expect(ozow.notifications.filter((entry) => entry.paymentId === planPayment.id)).toEqual([
      {
        paymentId: planPayment.id,
        transactionId: expect.stringMatching(UUID),
        status: 200,
        body: {
          success: true,
          result: {
            outcome: "completed",
            payment_id: planPayment.id,
            fulfillment_status: "fulfilled",
          },
        },
      },
    ]);
    const { transactionId } = ozow.notifications.at(-1)!;
    expect(paymentRow(planPayment.id)).toEqual({
      status: "complete",
      fulfilment: "fulfilled",
      kind: "plan",
      amount: plans.business.price_cents,
      request: planPayment.requestId,
      transaction: transactionId,
    });
    expect(entitlementsOf(planPayment.id)).toEqual(["retail_paid|any|active|1|30|1"]);

    // The plan is active for the member: dashboard shortcut and posting allowance.
    await page.goto("/dashboard");
    await expect(shortcut).toContainText(plans.business.label);
    expect(await allowance(page, "MZANSI_BUSINESS")).toMatchObject({
      status: 200,
      body: { capacity: 1, used: 0, hasPaidPlan: true, sources: ["retail_paid"] },
    });

    // The real signature check: a replayed notice changes nothing, a notice
    // signed with another secret is refused.
    const notice = ozow.lastNotice!;
    expect(await ozow.post(notice)).toMatchObject({
      status: 200,
      body: { success: true, result: { outcome: "duplicate_event", payment_id: planPayment.id } },
    });
    const forged = await ozow.notify(
      JSON.parse(notice.body).data,
      `whsec_${Buffer.from("not the copy's notification secret").toString("base64")}`
    );
    expect(forged).toEqual({ status: 401, body: { error: "Invalid webhook signature" } });
    expect(entitlementsOf(planPayment.id)).toHaveLength(1);

    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a business post uses the paid plan's slot and goes live after review", async ({
    context,
    page,
  }) => {
    const mark = readOutboundAttempts().length;
    const { outside, failures } = await guard(context);
    await signInBrowser(context, member);
    // Any member page gives the browser the CSRF cookie the form would use.
    await page.goto("/dashboard");
    const submitted = await page.evaluate(
      async ({ name, slug }) => {
        const token = document.cookie.match(/(?:^|; )vm_csrf=([a-f0-9]{64})/)?.[1] ?? "";
        const terms = await fetch("/api/foundation/posting-terms", { cache: "no-store" }).then(
          (response) => response.json()
        );
        const response = await fetch("/api/businesses", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "x-csrf-token": token },
          body: JSON.stringify({
            postRequestId: crypto.randomUUID(),
            postingTerms: { version: terms.version, document_hash: terms.document_hash },
            business_name: name,
            slug,
            business_type: "online_only",
            category: "general_other",
            description: "Hand-printed posters and frames, ordered online and delivered.",
            location_province: "KwaZulu-Natal",
            location_city: "Richards Bay",
            contact_methods: ["form"],
            category_details: {
              customer_access: { version: 2, methods: ["online"], publishAddress: false },
            },
            termsAccepted: true,
          }),
        });
        return { status: response.status, body: await response.json() };
      },
      { name: business.name, slug: `paid-studio-${member.lastName.slice(-8)}` }
    );
    expect(submitted).toMatchObject({
      status: 200,
      body: { success: true, pendingReview: true, status: "pending_moderation" },
    });
    business.id = (submitted.body as { id: string }).id;
    expect(business.id).toMatch(UUID);

    // The submission took the paid plan's slot (the member has nothing else).
    expect(
      queryTestCopy(
        "select e.source, e.payment_id from private.post_activations a " +
          "join private.entitlements e on e.id = a.entitlement_id " +
          `where a.post_id = '${business.id}' and a.released_at is null;`
      )
    ).toBe(`retail_paid|${planPayment.id}`);
    expect(await allowance(page, "MZANSI_BUSINESS")).toMatchObject({
      status: 200,
      body: { capacity: 1, used: 1, hasPaidPlan: true },
    });

    // A moderator approves it (production commands; the staff screens are M0.9d).
    const moderator = await signIn(copy, "moderator");
    const revision = Number(
      queryTestCopy(`select revision from private.posts where id = '${business.id}';`)
    );
    const lease = await call(
      copy,
      "claim_queue_item",
      { p_subject: "post", p_id: business.id },
      moderator.token
    );
    await call(
      copy,
      "moderate_post",
      {
        p_post_id: business.id,
        p_expected_revision: revision,
        p_decision: "approve",
        p_reason: null,
        p_claim_generation: lease.claim_generation,
        p_claim_nonce: lease.claim_nonce,
      },
      moderator.token
    );
    expect(queryTestCopy(`select status from private.posts where id = '${business.id}';`)).toBe(
      "live"
    );
    await context.clearCookies();
    await page.goto(`/mzansi-business/${business.id}`);
    await expect(page.getByText(business.name).filter({ visible: true }).first()).toBeVisible();
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a payment whose notification is lost is settled by the 10-minute status check", async ({
    context,
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    await signInBrowser(context, member);
    const lost = await checkoutToMockPage(page, reply, plans.market);
    // The member pays; neither the notice nor the member comes back.
    ozow.sendNotifications = false;
    ozow.memberReturns = false;
    try {
      await page.getByRole("button", { name: "Pay with the test bank" }).click();
      await expect(
        page.getByRole("heading", { name: "Payment made at the test bank" })
      ).toBeVisible();
    } finally {
      ozow.sendNotifications = true;
      ozow.memberReturns = true;
    }
    await page.close();
    expect(ozow.notifications.filter((entry) => entry.paymentId === lost.id)).toEqual([]);
    expect(paymentRow(lost.id).status).toBe("pending");
    expect(entitlementsOf(lost.id)).toEqual([]);

    // The status check: the payment-cleanup Worker calls this route every 10
    // minutes with the job secret. Without it the route refuses.
    const job = (secret: string) =>
      request.post("/api/internal/payments/reconcile", {
        headers: { Authorization: `Bearer ${secret}` },
        maxRedirects: 0,
      });
    expect((await job("not-the-job-secret")).status()).toBe(401);
    const lookups = ozow.lookups.length;
    // Each run checks up to 20 payments, the never-checked first (oldest
    // first), so earlier runs' leftovers can take a run or two.
    for (let run = 0; run < 5 && paymentRow(lost.id).status === "pending"; run++) {
      const response = await job(LOCAL_INTERNAL_JOBS_SECRET);
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({ failures: 0 });
    }
    const made = ozow.made.filter((entry) => entry.paymentId === lost.id);
    expect(made).toEqual([
      { paymentId: lost.id, transactionId: expect.stringMatching(UUID), status: "Successful" },
    ]);
    expect(paymentRow(lost.id)).toEqual({
      status: "complete",
      fulfilment: "fulfilled",
      kind: "plan",
      amount: plans.market.price_cents,
      request: lost.requestId,
      transaction: made[0].transactionId,
    });
    expect(entitlementsOf(lost.id)).toEqual(["retail_paid|any|active|1|30|1"]);
    // It asked the copy's stand-in about exactly this request, with no
    // credentials, and never Ozow (the fence saw nothing).
    const asked = ozow.lookups
      .slice(lookups)
      .filter((entry) => entry.path === `/v1/payments/${lost.requestId}/transactions`);
    expect(asked).toEqual([
      {
        method: "GET",
        path: `/v1/payments/${lost.requestId}/transactions`,
        query: expect.stringMatching(
          /^\?fromDate=\d{4}-\d{2}-\d{2}&toDate=\d{4}-\d{2}-\d{2}&limit=50&offset=0$/
        ),
        credentials: false,
      },
    ]);
    expect(ozow.lookups.filter((entry) => entry.credentials)).toEqual([]);

    // The member comes back later and sees it confirmed.
    const later = await context.newPage();
    await later.goto(`/billing/success?payment=${lost.id}`);
    await expect(later.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a payment declined at the bank can be paid again", async ({ context, page }) => {
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    await signInBrowser(context, member);
    const declined = await checkoutToMockPage(page, reply, plans.tourism);
    await page.getByRole("button", { name: "Decline at the test bank" }).click();
    await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${declined.id}`);
    await expect(page.getByRole("heading", { name: "Payment didn't go through" })).toBeVisible();
    expect(ozow.notifications.at(-1)).toMatchObject({
      paymentId: declined.id,
      status: 200,
      body: { success: true, result: { outcome: "not_paid", payment_id: declined.id } },
    });
    expect(paymentRow(declined.id).status).toBe("failed");
    expect(entitlementsOf(declined.id)).toEqual([]);

    // Again: a new quote, paid this time.
    const paid = await checkoutToMockPage(page, reply, plans.tourism);
    expect(paid.id).not.toBe(declined.id);
    await page.getByRole("button", { name: "Pay with the test bank" }).click();
    await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${paid.id}`);
    await expect(page.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();
    expect(paymentRow(paid.id)).toMatchObject({ status: "complete", fulfilment: "fulfilled" });
    expect(entitlementsOf(paid.id)).toEqual(["retail_paid|any|active|1|30|1"]);
    expect(paymentRow(declined.id).status).toBe("failed");
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a plan with a pending payment offers the restored Continue and Cancel, and Cancel works", async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    await signInBrowser(context, member);
    const open = await checkoutToMockPage(page, reply, plans.pending);
    const checkoutUrl = queryTestCopy(
      `select checkout_url from private.payments where id = '${open.id}';`
    );
    expect(new URL(checkoutUrl).origin).toBe(MOCK_PAYMENT_ORIGIN);

    // The member comes back to the confirmation page and pays again.
    const tryAgain = async () => {
      await page.goto(`/billing/checkout?plan=${plans.pending.id}`);
      await expect(page.getByRole("heading", { name: "Confirm your plan" })).toBeVisible();
      const before = reply("/api/billing/create-checkout").length;
      await tickCoolingOff(page);
      await page.getByRole("button", { name: /^Pay .+ securely$/ }).click();
      // The reply for an open payment asks the database and the provider; on a
      // busy test machine it took just over the 5-second default once.
      await expect
        .poll(() => reply("/api/billing/create-checkout").length, { timeout: 20_000 })
        .toBe(before + 1);
      return reply("/api/billing/create-checkout").at(-1) as Reply;
    };
    const answered = await tryAgain();
    expect(answered).toEqual({
      method: "POST",
      path: "/api/billing/create-checkout",
      status: 409,
      body: {
        error: PENDING_NOTICE,
        code: "PENDING_PAYMENT_EXISTS",
        pendingPayment: {
          id: open.id,
          checkoutUrl,
          statusUrl: `${APP_ORIGIN}/billing/success?payment=${open.id}`,
          canCancel: true,
          slots: 1,
          amountCents: Number(plans.pending.price_cents),
        },
      },
    });
    // The restored controls (src/app/billing/checkout/checkout-confirm.tsx),
    // unchanged from the selected frontend.
    await expect(page.getByRole("alert").filter({ hasText: PENDING_NOTICE })).toBeVisible();
    // Which order is unpaid: its slots and total.
    await expect(page.getByTestId("unpaid-order")).toHaveText(
      `Unpaid order: 1 slot, R${Number(plans.pending.price_cents) / 100}`
    );
    const resume = page.getByRole("link", { name: "Continue payment" });
    await expect(resume).toHaveAttribute("href", checkoutUrl);
    await expect(page.getByRole("link", { name: "Check status" })).toHaveAttribute(
      "href",
      `${APP_ORIGIN}/billing/success?payment=${open.id}`
    );
    const cancel = page.getByRole("button", { name: "Cancel pending payment" });
    await expect(cancel).toBeEnabled();
    await expect(page.getByRole("button", { name: /^Pay .+ securely$/ })).toBeEnabled();
    expect(paymentRow(open.id).status).toBe("pending");
    // No second payment and no second request at the provider.
    expect(
      queryTestCopy(
        `select count(*) from private.payments where owner_id = '${member.id}' and plan_version_id = '${plans.pending.id}';`
      )
    ).toBe("1");

    // Continue goes back to the same payment page.
    await resume.click();
    await page.waitForURL((url) => url.origin === MOCK_PAYMENT_ORIGIN);
    expect(new URL(page.url()).searchParams.get("paymentId")).toBe(open.id);
    await expect(page.getByRole("heading", { name: "Mock Ozow test payment" })).toBeVisible();

    // Cancel closes it at the provider and here.
    await tryAgain();
    const lookups = ozow.lookups.length;
    await page.getByRole("button", { name: "Cancel pending payment" }).click();
    await expect(page.getByRole("button", { name: "Cancel pending payment" })).toBeHidden();
    await expect(page.getByRole("link", { name: "Continue payment" })).toBeHidden();
    await expect(page.getByText(PENDING_NOTICE)).toBeHidden();
    expect(reply("/api/billing/cancel-pending")).toEqual([
      {
        method: "POST",
        path: "/api/billing/cancel-pending",
        status: 200,
        body: { success: true },
      },
    ]);
    expect(paymentRow(open.id)).toMatchObject({ status: "cancelled", request: open.requestId });
    expect(entitlementsOf(open.id)).toEqual([]);
    expect(ozow.cancelled.has(open.requestId)).toBe(true);
    expect(
      ozow.lookups
        .slice(lookups)
        .filter((entry) => entry.path === `/v1/payments/${open.requestId}/cancel`)
    ).toEqual([
      {
        method: "POST",
        path: `/v1/payments/${open.requestId}/cancel`,
        query: "",
        credentials: false,
      },
    ]);
    expect(ozow.lookups.filter((entry) => entry.credentials)).toEqual([]);

    // Paying again starts a new payment.
    await page.getByRole("button", { name: /^Pay .+ securely$/ }).click();
    await page.waitForURL((url) => url.origin === MOCK_PAYMENT_ORIGIN);
    const next = (reply("/api/billing/create-checkout").at(-1)?.body as { paymentId: string })
      .paymentId;
    expect(next).toMatch(UUID);
    expect(next).not.toBe(open.id);
    // Close it so it holds nothing for the later steps.
    await page.getByRole("button", { name: "Decline at the test bank" }).click();
    await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${next}`);
    expect(paymentRow(next).status).toBe("failed");
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a bank attempt cancelled at the provider shows as not paid, not as pending", async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    await signInBrowser(context, member);
    const cancelled = await checkoutToMockPage(page, reply, plans.cancelled);
    // The member cancels at the provider and is sent back; the provider's
    // notice has not arrived.
    ozow.sendNotifications = false;
    try {
      await page.getByRole("button", { name: "Cancel at the test bank" }).click();
      await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${cancelled.id}`);
    } finally {
      ozow.sendNotifications = true;
    }
    expect(ozow.notifications.filter((entry) => entry.paymentId === cancelled.id)).toEqual([]);
    // The page's status check asks the provider and records the attempt.
    await expect(page.getByRole("heading", { name: "Payment didn't go through" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("heading", { name: "Payment pending" })).toBeHidden();
    const made = ozow.made.filter((entry) => entry.paymentId === cancelled.id);
    expect(made).toEqual([
      { paymentId: cancelled.id, transactionId: expect.stringMatching(UUID), status: "Error" },
    ]);
    expect(paymentRow(cancelled.id)).toMatchObject({
      status: "failed",
      fulfilment: "unfulfilled",
      request: cancelled.requestId,
      transaction: "",
    });
    expect(entitlementsOf(cancelled.id)).toEqual([]);
    expect(
      queryTestCopy(
        "select outcome || '|' || reported_status from private.provider_events " +
          `where payment_id = '${cancelled.id}';`
      )
    ).toBe("not_paid|error");
    // The member can pay for the plan again.
    const again = await checkoutToMockPage(page, reply, plans.cancelled);
    expect(again.id).not.toBe(cancelled.id);
    await page.getByRole("button", { name: "Decline at the test bank" }).click();
    await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${again.id}`);
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a failed first attempt to open the payment page can be retried later", async ({
    context,
    page,
  }) => {
    test.setTimeout(180_000);
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    // Arranged (trusted local step): the state a failed first attempt leaves.
    // The website's own two commands ran (the member's quote, the server's
    // claim) and then the provider call failed, so no request was stored.
    const session = await signIn(copy, member);
    const quote = await call(
      copy,
      "start_slot_checkout",
      {
        p_plan_id: plans.retry.id,
        p_slots: 1,
        p_expected_total_cents: Number(plans.retry.price_cents),
        p_cooling_off_consent: true,
      },
      session.token
    );
    const failedId = String(quote.payment_id);
    const claimed = await serviceRpc("claim_checkout_request", {
      p_payment_id: failedId,
      p_owner_id: member.id,
    });
    expect(claimed).toMatchObject({
      status: 200,
      data: { status: "pending", provider_request_id: null, checkout_url: null },
    });
    const failedKey = String(claimed.data.idempotency_key);
    expect(failedKey).toMatch(UUID);
    // 31 minutes later (the stored times move back; nothing else changes).
    queryTestCopy(
      "update private.payments set checkout_claim_until = checkout_claim_until - interval '31 minutes', " +
        "checkout_expires_at = checkout_expires_at - interval '31 minutes' " +
        `where id = '${failedId}' and status = 'pending' and provider_request_id is null;`
    );

    // The member tries again: the same payment, a fresh window and a new key.
    await signInBrowser(context, member);
    await page.goto(`/billing/checkout?plan=${plans.retry.id}`);
    await expect(page.getByRole("heading", { name: "Confirm your plan" })).toBeVisible();
    await tickCoolingOff(page);
    await page.getByRole("button", { name: /^Pay .+ securely$/ }).click();
    await expect.poll(() => reply("/api/billing/create-checkout").length).toBe(1);
    const [created] = reply("/api/billing/create-checkout");
    expect(created.status).toBe(200);
    await page.waitForURL((url) => url.origin === MOCK_PAYMENT_ORIGIN);
    const retriedId = (created.body as { paymentId: string }).paymentId;
    expect(retriedId).toBe(failedId);
    const [secondsLeft, key] = queryTestCopy(
      "select floor(extract(epoch from checkout_expires_at - now())), provider_idempotency_key " +
        `from private.payments where id = '${retriedId}';`
    ).split("|");
    expect(Number(secondsLeft)).toBeGreaterThan(25 * 60);
    expect(key).not.toBe(failedKey);
    expect(paymentRow(retriedId)).toMatchObject({
      status: "pending",
      request: `mock-${retriedId}`,
    });
    // Close it so it holds nothing for the later steps.
    await page.getByRole("button", { name: "Decline at the test bank" }).click();
    await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${retriedId}`);
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("the checkout total equals the pricing page for every package", async ({
    context,
    page,
  }) => {
    test.setTimeout(180_000);
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    // Its own member, so its slots do not change the flows above.
    const buyer = await registerVerifiedMember("prices");
    await signInBrowser(context, buyer);
    const offers = [
      { tier: "month", plan: plans.business },
      { tier: "quarter", plan: plans.pending },
      { tier: "half_year", plan: plans.cancelled },
    ];
    for (const [index, { tier, plan }] of offers.entries()) {
      await page.goto("/pricing");
      const card = page.getByTestId(`retail-offer-${tier}`);
      const shown = (await card.getByTestId("retail-offer-price").textContent())?.trim();
      const rand = (cents: number) => `R${cents / 100}`;
      // The pricing page shows the database's price for one slot.
      expect(shown).toBe(rand(Number(plan.price_cents)));
      await card.getByRole("link", { name: /^Choose / }).click();
      await page.waitForURL((url) => url.pathname === "/billing/checkout");
      await expect(page.getByRole("heading", { name: "Confirm your plan" })).toBeVisible();
      await expect(page.getByTestId("checkout-total")).toHaveText(shown!);
      // Two slots: slot price x 2, the same total at the provider.
      await page.getByRole("button", { name: "One slot more" }).click();
      const total = Number(plan.price_cents) * 2;
      await expect(page.getByTestId("checkout-total")).toHaveText(rand(total));
      const before = reply("/api/billing/create-checkout").length;
      await tickCoolingOff(page);
      await page.getByRole("button", { name: `Pay ${rand(total)} securely` }).click();
      await page.waitForURL((url) => url.origin === MOCK_PAYMENT_ORIGIN);
      await expect(page.getByText(`Amount: R ${(total / 100).toFixed(2)}`)).toBeVisible();
      const created = reply("/api/billing/create-checkout").slice(before);
      expect(created).toEqual([expect.objectContaining({ status: 200 })]);
      const id = (created[0].body as { paymentId: string }).paymentId;
      expect(paymentRow(id)).toMatchObject({
        status: "pending",
        kind: "plan",
        amount: String(total),
      });
      expect(
        queryTestCopy(
          `select string_agg(amount_cents::text, ',' order by line_number) from private.payment_lines where payment_id = '${id}';`
        )
      ).toBe(`${plan.price_cents},${plan.price_cents}`);
      if (index < offers.length - 1) {
        await page.getByRole("button", { name: "Cancel at the test bank" }).click();
        await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${id}`);
        continue;
      }
      // The last one is paid: one payment, two slots, each on its own line.
      await page.getByRole("button", { name: "Pay with the test bank" }).click();
      await page.waitForURL(`${APP_ORIGIN}/billing/success?payment=${id}`);
      await expect(page.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();
      expect(paymentRow(id)).toMatchObject({ status: "complete", fulfilment: "fulfilled" });
      expect(entitlementsOf(id)).toEqual([
        "retail_paid|any|active|1|180|1",
        "retail_paid|any|active|1|180|2",
      ]);
      // My slots lists both, empty, with one purchase button for the page.
      await page.goto("/dashboard/slots");
      await expect(page.getByRole("heading", { name: "My slots" })).toBeVisible();
      await expect(page.getByTestId("my-slot")).toHaveCount(2);
      await expect(page.getByText("2 of 4 Individual slots")).toBeVisible();
      await expect(page.getByRole("link", { name: "Buy a slot" })).toBeVisible();
    }
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a member whose ID review is not accepted is told why and cannot pay (M3.8)", async ({
    context,
    page,
  }) => {
    const mark = readOutboundAttempts().length;
    const { outside, failures } = await guard(context);
    const unreviewed = await registerUnreviewedMember("unreviewed");
    await signInBrowser(context, unreviewed);
    await page.goto(`/billing/checkout?plan=${plans.business.id}`);
    await expect(page.getByRole("heading", { name: "Confirm your plan" })).toBeVisible();
    await expect(page.getByTestId("slot-block-id_review")).toContainText(
      "Your ID review must be accepted before you buy a slot"
    );
    await expect(page.getByRole("link", { name: "Go to my ID review" })).toHaveAttribute(
      "href",
      "/verification"
    );
    await expect(page.getByRole("button", { name: /^Pay .+ securely$/ })).toBeDisabled();
    // The server says the same to a direct request, before any payment exists.
    const answered = await page.evaluate(async (planId) => {
      const token = document.cookie.match(/(?:^|; )vm_csrf=([a-f0-9]{64})/)?.[1] ?? "";
      const response = await fetch("/api/billing/create-checkout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "x-csrf-token": token },
        body: JSON.stringify({
          planId,
          slots: 1,
          expectedTotalCents: 6900,
          coolingOffConsent: true,
        }),
      });
      return { status: response.status, body: await response.json() };
    }, plans.business.id);
    expect(answered).toMatchObject({ status: 403, body: { code: "ID_REVIEW_REQUIRED" } });
    expect(
      queryTestCopy(`select count(*) from private.payments where owner_id = '${unreviewed.id}';`)
    ).toBe("0");
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("a banned member cannot pay or send a post for review", async ({ context, page }) => {
    test.setTimeout(150_000);
    const mark = readOutboundAttempts().length;
    const { outside, failures } = await guard(context);
    const banned = await registerVerifiedMember("banned");
    // Signed in, on a member page, before the ban, as a member already
    // using the site would be.
    await signInBrowser(context, banned);
    await page.goto("/dashboard");
    // Trusted local step: an approved account restriction, written as the
    // staff decision commands leave it (the copy has one staff member who may
    // approve, and the restriction needs a second), as the database ban
    // checks do.
    const [admin, moderator] = ["admin", "moderator"].map((role) =>
      queryTestCopy(`select id from auth.users where email = '${role}@verifymzansi.test';`)
    );
    queryTestCopy(
      `set session_replication_role = replica;
      with c as (insert into private.evidence_cases(subject_id, kind, status)
        values ('${banned.id}', 'restriction', 'decided') returning id)
      insert into private.decisions(case_id, action, payload, case_version, reviewed_snapshot,
          proposed_by, proposed_at, approved_by, approved_at, status, scope_kind)
        select c.id, 'restrict_account', '{}'::jsonb, 1, '[]'::jsonb, '${admin}', now(),
          '${moderator}', now(), 'approved', 'native' from c;
      set session_replication_role = origin;`
    );
    const answered = await page.evaluate(async (planId) => {
      const token = document.cookie.match(/(?:^|; )vm_csrf=([a-f0-9]{64})/)?.[1] ?? "";
      const send = async (path: string, body: unknown) => {
        const response = await fetch(path, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", "x-csrf-token": token },
          body: JSON.stringify(body),
        });
        return response.status;
      };
      const terms = await fetch("/api/foundation/posting-terms", { cache: "no-store" }).then(
        (response) => response.json()
      );
      return {
        pay: await send("/api/billing/create-checkout", {
          planId,
          slots: 1,
          expectedTotalCents: 6900,
          coolingOffConsent: true,
        }),
        post: await send("/api/businesses", {
          postRequestId: crypto.randomUUID(),
          postingTerms: { version: terms.version, document_hash: terms.document_hash },
          business_name: "Banned member studio",
          slug: `banned-studio-${crypto.randomUUID().slice(0, 8)}`,
          business_type: "online_only",
          category: "general_other",
          description: "Hand-made prints, ordered online and delivered to your door.",
          location_province: "KwaZulu-Natal",
          location_city: "Richards Bay",
          contact_methods: ["form"],
          category_details: {
            customer_access: { version: 2, methods: ["online"], publishAddress: false },
          },
          trialDays: 7,
          termsAccepted: true,
        }),
      };
    }, plans.business.id);
    // The same session is refused by the server.
    expect(answered.pay).toBeGreaterThanOrEqual(400);
    expect(answered.post).toBeGreaterThanOrEqual(400);
    // The checkout shows the ban, with no way to pay.
    await page.goto(`/billing/checkout?plan=${plans.business.id}`);
    await expect(page.getByRole("heading", { name: "Your account has been banned" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Pay .+ securely$/ })).toHaveCount(0);
    expect(
      queryTestCopy(
        `select (select count(*) from private.payments where owner_id = '${banned.id}') || '|' ||
          (select count(*) from private.posts where owner_id = '${banned.id}' and status <> 'draft');`
      )
    ).toBe("0|0");
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });

  test("the receipt email arrives with the payment details", async ({ request }) => {
    test.setTimeout(180_000);
    const mark = readOutboundAttempts().length;
    const outboxId = queryTestCopy(
      "select id from private.outbox_events where kind = 'payment_completed' " +
        `and subject_id = '${planPayment.id}';`
    );
    expect(outboxId).toMatch(UUID);
    // Each run of the job sends at most one email, oldest first.
    for (let run = 0; run < 20 && !outboxState(outboxId).processed; run++)
      expect((await runOpsJob(request)).retrying).toBe(0);
    expect(outboxState(outboxId)).toEqual({ processed: true, attempts: 1, error: null });
    const mail = await caughtMailFor(member.email, `foundation-outbox/${outboxId}`);
    expect(mail.subject).toBe("Payment received");
    expectNoOutboundSince(mark);

    const [invoiceNumber, issued] = queryTestCopy(
      "select invoice_number, to_char(issued_at at time zone 'Africa/Johannesburg', 'YYYY-MM-DD') " +
        `from private.invoices where payment_id = '${planPayment.id}';`
    ).split("|");
    expect(invoiceNumber).toMatch(/^INV-\d{8}-[0-9A-F]{10}$/);
    const [year, month, day] = issued.split("-").map(Number);
    const monthName = new Date(Date.UTC(year, month - 1, 15)).toLocaleString("en-ZA", {
      month: "long",
      timeZone: "UTC",
    });
    // What a receipt shows (M3.7, PAY-06): amount, date, plan, the reference
    // on the bank statement (the provider reference field, 14 characters) and
    // the invoice number.
    const amount = (Number(plans.business.price_cents) / 100).toFixed(2);
    const shows = (...forms: string[]) => forms.some((form) => mail.text.includes(form));
    const wanted: Record<string, boolean> = {
      amount: shows(`R ${amount}`, `R${amount}`),
      date: shows(issued, `${day} ${monthName} ${year}`, `0${day} ${monthName} ${year}`),
      plan: shows(plans.business.label),
      "bank reference": shows(planPayment.merchantReference.slice(0, 14)),
      "invoice number": shows(invoiceNumber),
    };
    expect(Object.keys(wanted).filter((name) => !wanted[name])).toEqual([]);
    // No page that lists no payments, and nothing about the member beyond the
    // address it went to.
    expect(mail.text).not.toContain("/billing");
    expect(mail.text).not.toContain(member.lastName);
    expect(mail.text).not.toContain(member.id);
  });

  test("an invoice is emailed, paid from its link without signing in, and its receipt names it (items 34, 38)", async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const mark = readOutboundAttempts().length;
    // Staff issue the invoice through the production command: the copy's
    // moderator, reviewed once per copy, may issue invoices for this test only
    // (a staff_capabilities row, removed afterwards; staff-bank-transfer.spec.ts).
    const customer = await registerVerifiedMember("invoicepayer");
    const staffId = queryTestCopy(
      "select id from auth.users where email = 'moderator@verifymzansi.test';"
    );
    await reviewStaffIdentity(copy, "moderator", staffId);
    const granted =
      queryTestCopy(
        "insert into private.staff_capabilities(role, capability, requires_recent_mfa) " +
          "values ('moderator', 'payments:refund', true) on conflict do nothing returning capability;"
      ) === "payments:refund";
    let number = "";
    try {
      const staff = await signIn(copy, "moderator");
      const issued = await call(
        copy,
        "issue_staff_invoice",
        {
          p_account_email: customer.email,
          p_term_days: 30,
          p_slots: 1,
          p_due_days: 7,
          p_reason: "Invoice requested by email (browser test)",
          p_request_id: randomUUID(),
        },
        staff.token
      );
      number = issued.invoice_number;
      expect(number).toMatch(/^VM-\d{4}-\d{6}$/);
    } finally {
      if (granted)
        queryTestCopy(
          "delete from private.staff_capabilities where role = 'moderator' and capability = 'payments:refund';"
        );
    }
    const invoiceId = queryTestCopy(
      `select id from private.customer_invoices where invoice_number = '${number}';`
    );

    // The invoice email goes out with a payment link; only its hash is stored.
    const outboxId = queryTestCopy(
      `select id from private.outbox_events where kind = 'invoice_issued' and subject_id = '${invoiceId}';`
    );
    expect(outboxId).toMatch(UUID);
    for (let run = 0; run < 20 && !outboxState(outboxId).processed; run++)
      expect((await runOpsJob(request)).retrying).toBe(0);
    expect(outboxState(outboxId)).toEqual({ processed: true, attempts: 1, error: null });
    const hash = queryTestCopy(
      `select pay_link_hash from private.customer_invoices where id = '${invoiceId}';`
    );
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const mail = await caughtMailFor(
      customer.email,
      `foundation-outbox/${outboxId}/${hash.slice(0, 16)}`
    );
    expect(mail.subject).toBe(`Invoice ${number} from VerifyMzansi`);
    expect(mail.text).toContain(`Invoice number: ${number}`);
    expect(mail.text).not.toContain(customer.lastName);
    const link = /View and pay invoice: (\S+)/.exec(mail.text)?.[1] ?? "";
    expect(new URL(link).pathname).toBe("/pay-invoice");
    const token = new URL(link).searchParams.get("token") ?? "";
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      queryTestCopy(
        `select count(*) from private.customer_invoices where pay_link_hash = '${token}';`
      )
    ).toBe("0");

    // A browser with no session opens the link, adds billing details and pays.
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      const { outside, failures, reply } = await guard(context);
      const page = await context.newPage();
      await page.goto(`/pay-invoice?token=${token}`);
      await expect(page.getByTestId("invoice-number")).toHaveText(number);
      await page.getByLabel("Business or full name").fill("Invoice Payer Trading");
      await page.getByLabel("Address").fill("1 Example Road, Durban");
      await page.getByRole("button", { name: "Save details" }).click();
      await expect(page.getByRole("button", { name: "Change billing details" })).toBeVisible();
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Pay now" }).click();
      await page.waitForURL((url) => url.origin === MOCK_PAYMENT_ORIGIN);
      await expect(page.getByRole("heading", { name: "Mock Ozow test payment" })).toBeVisible();
      expect(new URL(page.url()).searchParams.get("returnUrl")).toBe(
        `${APP_ORIGIN}/pay-invoice?ozow=back`
      );
      expect(page.url()).not.toContain(token);
      const paid = reply("/api/pay-invoice").at(-1)!;
      expect(paid).toMatchObject({ status: 200 });
      expect(Object.keys(paid.body as object).sort()).toEqual(["checkoutUrl", "success"]);
      await page.getByRole("button", { name: "Pay with the test bank" }).click();
      await page.waitForURL(`${APP_ORIGIN}/pay-invoice?ozow=back`);
      await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();
      await expect
        .poll(() =>
          queryTestCopy(`select status from private.customer_invoices where id = '${invoiceId}';`)
        )
        .toBe("paid");
      // The payment is the invoice account's, for the invoice total.
      expect(
        queryTestCopy(
          "select p.owner_id = i.account_id and p.amount_cents = i.total_cents from private.customer_invoices i " +
            `join private.payments p on p.id = i.payment_id where i.id = '${invoiceId}';`
        )
      ).toBe("t");
      // The link now shows the paid invoice, with nothing left to pay.
      await page.goto(`/pay-invoice?token=${token}`);
      await expect(page.getByTestId("invoice-number")).toHaveText(number);
      await expect(page.getByRole("button", { name: "Pay now" })).toHaveCount(0);
      expect(failures).toEqual([]);
      expect(outside).toEqual([]);
    } finally {
      await context.close();
    }

    // The receipt names the invoice it paid.
    const paymentId = queryTestCopy(
      `select payment_id from private.customer_invoices where id = '${invoiceId}';`
    );
    const receiptId = queryTestCopy(
      `select id from private.outbox_events where kind = 'payment_completed' and subject_id = '${paymentId}';`
    );
    for (let run = 0; run < 20 && !outboxState(receiptId).processed; run++)
      expect((await runOpsJob(request)).retrying).toBe(0);
    const receipt = await caughtMailFor(customer.email, `foundation-outbox/${receiptId}`);
    expect(receipt.subject).toBe("Payment received");
    expect(receipt.text).toContain(`Invoice paid: ${number}`);
    expectNoOutboundSince(mark);
  });

  test("the member deletes the post, which frees the plan's slot", async ({ context, page }) => {
    const mark = readOutboundAttempts().length;
    const { outside, failures, reply } = await guard(context);
    await signInBrowser(context, member);
    await page.goto("/dashboard/listings");
    const item = page
      .getByRole("listitem")
      .filter({ hasText: business.name })
      // The post card: its Edit link stays while the delete confirmation shows.
      .filter({ has: page.getByRole("link", { name: "Edit", exact: true }) });
    await expect(item).toHaveCount(1);
    await item.getByRole("button", { name: "Delete", exact: true }).click();
    await item
      .getByRole("group", { name: "Delete this post?" })
      .getByRole("button", { name: "Yes, delete" })
      .click();
    await expect
      .poll(() => reply("/api/content/delete").map((entry) => entry.status))
      .toEqual([200]);
    expect(postExists(business.id)).toBe(false);
    // The plan's slot is free again for the rest of the plan.
    expect(
      queryTestCopy(
        "select count(*) from private.post_activations a " +
          "join private.entitlements e on e.id = a.entitlement_id " +
          `where e.payment_id = '${planPayment.id}' and a.released_at is null;`
      )
    ).toBe("0");
    expect(await allowance(page, "MZANSI_BUSINESS")).toMatchObject({
      status: 200,
      body: { used: 0, hasPaidPlan: true },
    });
    expect(failures).toEqual([]);
    expect(outside).toEqual([]);
    expectNoOutboundSince(mark);
  });
});
